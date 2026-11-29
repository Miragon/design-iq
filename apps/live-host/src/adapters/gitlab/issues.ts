/**
 * Model-anchored todos as GitLab issues of the project: the same text as on GitHub
 * (domain/todo-body.ts: anchor block, the author's text, 📍 deep links, the
 * attribution), the label `todo`, and a label per model (`<notation>:<id>`) that
 * narrows a listing to one model. GitLab creates a label on the first issue that
 * names it. Issues are authored by the token's bot user, the person is named in the
 * text, as on GitHub (ADR 0001). The project's issue templates are not offered yet:
 * a todo is a title and a text.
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

const TODO_LABEL = "todo";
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
      body: parseBody(text),
      state: issue.state === "closed" ? "done" : "open",
      anchor: parseAnchor(text),
      author: parseAuthor(text),
      assignees: (issue.assignees ?? []).map((a) => a.username),
      createdAt: issue.created_at,
    };
  };

  return {
    id: "gitlab-issues",

    async listTodoTypes() {
      return { types: [], blankAllowed: true };
    },

    async createTodo(repo, input) {
      const issue = await call(repo, () =>
        gitlabJson<GitLabIssue>(cfg, issuesOf(repo), {
          method: "POST",
          body: JSON.stringify({
            title: input.title,
            description: todoBody(input, deepLink(repo)),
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
          body: JSON.stringify({ body: closeAttributionLine(closedBy) }),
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
          body: JSON.stringify({ description: body, labels: labels.join(",") }),
        }),
      );
      return "moved";
    },
  };
}
