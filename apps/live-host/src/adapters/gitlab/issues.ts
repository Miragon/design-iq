/**
 * Model-anchored todos as GitLab issues of the project: the same text as on GitHub
 * (domain/todo-body.ts: anchor block, the author's text, 📍 deep links, the
 * attribution), the label `todo`, and a label per model (`<notation>:<id>`) that
 * narrows a listing to one model. GitLab creates a label on the first issue that
 * names it. Issues are authored by the token's bot user, the person is named in the
 * text, as on GitHub (ADR 0001). The project's issue templates are its todo types
 * (issue-templates.ts), and no quick action in a person's text runs as that bot: not
 * in a description, not in the note a close leaves (quick-actions.ts).
 */
import { anchorModel, parseAnchor, type TodoModelRef } from "@designiq/contracts/todo-anchor";
import { AppError } from "@designiq/http-kit";

import {
  closeAttributionLine,
  type DeepLinkTarget,
  parseAuthor,
  parseBody,
  retargetBody,
  todoBody,
} from "../../domain/todo-body.ts";
import { type IssueTracker, type Todo, TrackerRateLimited } from "../../ports/issue-tracker.ts";
import { encodedPath, type GitLabApi, GitLabHttpError, gitlabJson, gitlabPaginate } from "./api.ts";
import {
  type GitLabTemplateFile,
  type GitLabTemplateSet,
  gitlabTemplateSet,
  issueDescription,
  templateDescription,
} from "./issue-templates.ts";
import { escapeQuickActions, unescapeQuickActions } from "./quick-actions.ts";

const TODO_LABEL = "todo";

/** a template's name as the one path segment GitLab's templates route takes: its
 *  pattern allows word characters and `( ) % . + -`, so `! ' * ~`, which
 *  encodeURIComponent leaves, are percent-encoded too (`Bug!` was a 404, `Bug%21` is found) */
const templateSegment = (key: string): string =>
  encodeURIComponent(key).replace(/[!'*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const modelLabel = (model: TodoModelRef): string => `${model.notation}:${model.id}`;

interface GitLabIssue {
  iid: number;
  web_url: string;
  title: string;
  description: string | null;
  state: "opened" | "closed";
  labels: string[];
  assignees?: Array<{ username: string }>;
  created_at: string;
}

export interface GitLabIssuesConfig extends GitLabApi {
  /** the live host's public URL: issue texts deep-link anchored elements into its editor */
  publicUrl?: string;
  /** how long a project's issue templates are reused before they are read again */
  templateTtlMs?: number;
  now?: () => number;
}

export function createGitLabIssueTracker(cfg: GitLabIssuesConfig): IssueTracker {
  const deepLink = (repo: string): DeepLinkTarget | undefined =>
    cfg.publicUrl ? { publicUrl: cfg.publicUrl, repoFullName: repo } : undefined;
  const issuesOf = (repo: string): string => `/projects/${encodedPath(repo)}/issues`;

  /** GitLab's answer in the tracker's terms: a rate limit to wait out, a refusal that names its fix */
  async function call<T>(repo: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof GitLabHttpError && e.rateLimited) throw new TrackerRateLimited(e.retryAfterMs ?? 60_000);
      if (e instanceof GitLabHttpError && (e.status === 403 || e.status === 401)) {
        throw new AppError(
          "todos/issues-permission-missing",
          `GitLab refused issue access on ${repo}: the token needs the "api" scope and at least the Reporter role, ` +
            "and the project needs issues enabled",
          { status: 403, expose: true },
        );
      }
      throw e;
    }
  }

  const toTodo = (issue: GitLabIssue): Todo => {
    const text = issue.description ?? "";
    return {
      id: String(issue.iid),
      url: issue.web_url,
      title: issue.title,
      body: unescapeQuickActions(parseBody(text)),
      state: issue.state === "closed" ? "done" : "open",
      anchor: parseAnchor(text),
      author: parseAuthor(text),
      assignees: (issue.assignees ?? []).map((a) => a.username),
      createdAt: issue.created_at,
    };
  };

  const templateTtlMs = cfg.templateTtlMs ?? 5 * 60_000;
  const now = cfg.now ?? Date.now;
  /** per project: the templates read last (or being read), shared by concurrent callers */
  const templateCache = new Map<string, { at: number; set: Promise<GitLabTemplateSet> }>();

  /** the project's issue templates through GitLab's templates API: the project's own
   *  `.gitlab/issue_templates/*.md` first, then any of its group or instance. A
   *  project that shows none (404) has none, and a template gone since the listing is skipped */
  async function readTemplates(repo: string): Promise<GitLabTemplateFile[]> {
    const path = `/projects/${encodedPath(repo)}/templates/issues`;
    const gone = (e: unknown): null => {
      if (e instanceof GitLabHttpError && e.status === 404) return null;
      throw e;
    };
    const listed = (await gitlabPaginate<{ key?: unknown }>(cfg, path).catch(gone)) ?? [];
    const keys = [
      ...new Set(listed.map((t) => t.key).filter((key): key is string => typeof key === "string" && key !== "")),
    ];
    const files = await Promise.all(
      keys.map(async (key) => {
        const template = await gitlabJson<{ content?: string | null }>(cfg, `${path}/${templateSegment(key)}`).catch(
          gone,
        );
        return template ? { key, content: template.content ?? "" } : null;
      }),
    );
    return files.filter((file): file is GitLabTemplateFile => file !== null);
  }

  function templatesOf(repo: string): Promise<GitLabTemplateSet> {
    const cached = templateCache.get(repo);
    if (cached && now() - cached.at < templateTtlMs) return cached.set;
    const set = call(repo, () => readTemplates(repo)).then(gitlabTemplateSet);
    templateCache.set(repo, { at: now(), set });
    // a failed read is not remembered: the next caller tries again
    set.catch(() => {
      if (templateCache.get(repo)?.set === set) templateCache.delete(repo);
    });
    return set;
  }

  return {
    id: "gitlab-issues",

    async listTodoTypes(repo) {
      const set = await templatesOf(repo);
      return { types: set.templates.map((t) => t.type), blankAllowed: set.blankAllowed };
    },

    async createTodo(repo, input) {
      const typeId = input.anchor.type?.id;
      const template = typeId ? (await templatesOf(repo)).templates.find((t) => t.type.id === typeId) : undefined;
      if (typeId && !template) {
        throw new AppError("todos/unknown-type", `${repo} has no issue template '${typeId}' (any more)`, {
          status: 400,
          expose: true,
        });
      }
      const own = template ? templateDescription(input.fields ?? {}) : input.body;
      const issue = await call(repo, () =>
        gitlabJson<GitLabIssue>(cfg, issuesOf(repo), {
          method: "POST",
          body: JSON.stringify({
            title: input.title,
            // GitLab runs a description's quick actions as the token's bot: only the template's own
            description: issueDescription(todoBody({ ...input, body: own }, deepLink(repo)), template),
            labels: [TODO_LABEL, modelLabel(anchorModel(input.anchor))].join(","),
          }),
        }),
      );
      return toTodo(issue);
    },

    async listTodos(repo, model) {
      const labels = [TODO_LABEL, ...(model ? [modelLabel(model)] : [])].join(",");
      const rows = await call(repo, () =>
        gitlabPaginate<GitLabIssue>(cfg, `${issuesOf(repo)}?state=opened&labels=${encodeURIComponent(labels)}`),
      );
      return rows.map(toTodo);
    },

    async closeTodo(repo, id, closedBy) {
      await call(repo, () =>
        gitlabJson(cfg, `${issuesOf(repo)}/${encodeURIComponent(id)}/notes`, {
          method: "POST",
          // a note runs quick actions too: the name of who closed it is no command
          body: JSON.stringify({ body: escapeQuickActions(closeAttributionLine(closedBy)) }),
        }),
      );
      await call(repo, () =>
        gitlabJson(cfg, `${issuesOf(repo)}/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({ state_event: "close" }),
        }),
      );
    },

    async retargetTodo(repo, id, from, to) {
      const issue = await call(repo, () => gitlabJson<GitLabIssue>(cfg, `${issuesOf(repo)}/${encodeURIComponent(id)}`));
      const text = issue.description ?? "";
      const body = retargetBody(text, from, to, deepLink(repo));
      const fromLabel = modelLabel(from);
      const toLabel = modelLabel({ notation: from.notation, id: to.model });
      const labels = [
        ...issue.labels.filter((l) => l !== fromLabel),
        ...(issue.labels.includes(toLabel) ? [] : [toLabel]),
      ];
      if (body === text && !issue.labels.includes(fromLabel) && issue.labels.includes(toLabel)) return "unchanged";
      await call(repo, () =>
        gitlabJson(cfg, `${issuesOf(repo)}/${encodeURIComponent(id)}`, {
          method: "PUT",
          // an edit runs quick actions too: the new anchor's path is no command either
          body: JSON.stringify({ description: issueDescription(body, undefined), labels: labels.join(",") }),
        }),
      );
      return "moved";
    },
  };
}
