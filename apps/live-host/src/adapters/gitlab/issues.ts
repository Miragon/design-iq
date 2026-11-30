/**
 * Model-anchored todos as GitLab issues of the project: the same text as on GitHub
 * (domain/todo-body.ts: anchor block, the author's text, 📍 deep links, the
 * attribution), the label `todo`, and a label per model (`<notation>:<id>`) that
 * narrows a listing to one model. GitLab creates a label on the first issue that
 * names it. Issues are authored by the token's bot user, the person is named in the
 * text, as on GitHub (ADR 0001). The project's issue templates are its todo types
 * (issue-templates.ts), and no quick action in a person's text runs as that bot: not
 * in a description, not in the note a close leaves (quick-actions.ts).
 *
 * What GitLab answers is said in the tracker's terms (call): a rate limit to wait out,
 * the platform's token refused (401) or short of rights (403), a todo that is not
 * there (404), any other refusal as a 502 that names GitLab's reason, and GitLab
 * failing (5xx) or not answering at all as a 502 whose detail is only the log's. A todo is closed only when it is one: an open issue of the project labelled
 * `todo`; one already closed is left as it is.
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
import { type IssueTracker, type Todo, TrackerRateLimited, trackerUnavailable } from "../../ports/issue-tracker.ts";
import { encodedPath, type GitLabApi, GitLabHttpError, gitlabJson, gitlabPaginate, gitlabReason } from "./api.ts";
import {
  fencedLines,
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

/** an issue's id as GitLab numbers them in a project (its iid): digits only */
const ISSUE_IID = /^[1-9][0-9]{0,9}$/;

/** how the anchor's comment opens once GitLab's rich text editor saved it: trimmed. The
 *  todo's own (todo-body.ts) opens with `<!-- ` */
const RICH_ANCHOR_OPEN = "<!--bpmiq:todo"; // legacy-name-ok: stored in customer issue bodies

/** a deep link's line as GitLab's rich text editor saves it: the 📍 as its shortcode */
const RICH_DEEP_LINK = /^:round_pushpin: \[/m;

/**
 * Whether GitLab's rich text editor saved this description. It writes back Markdown as
 * it rendered it: the anchor's comment trimmed (`<!--bpmiq:todo`), a deep link's 📍 as
 * `:round_pushpin:`, and a backslash before Markdown's specials in the text. A todo
 * filed or re-anchored from designIQ and edited only in GitLab's plain editor has
 * neither mark, and its backslashes are the person's own.
 */
export const savedByRichEditor = (description: string): boolean =>
  description.includes(RICH_ANCHOR_OPEN) || RICH_DEEP_LINK.test(description);

/** a character CommonMark lets a backslash escape: ASCII punctuation */
const ESCAPABLE = /^[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]$/;

/** where each run of backticks of a line starts (a run is as long as the backticks go,
 *  backslashes or not: inside a code span a backslash is text), by the run's length */
function backtickRuns(line: string): Map<number, number[]> {
  const runs = new Map<number, number[]>();
  for (let i = 0; i < line.length;) {
    if (line[i] !== "`") {
      i++;
      continue;
    }
    let end = i;
    while (line[end] === "`") end++;
    const list = runs.get(end - i) ?? [];
    list.push(i);
    runs.set(end - i, list);
    i = end;
  }
  return runs;
}

/** the first of `starts` (ascending) at or after `from`; undefined: none */
function firstFrom(starts: readonly number[], from: number): number | undefined {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return starts[lo];
}

/**
 * A line's backslash escapes undone outside its inline code spans, by CommonMark's rules:
 * a span opens at a run of backticks and closes at the next run exactly as long, and a
 * backslash in it is text; a run without such a close is text. In one pass, each close
 * found by a binary search over the runs of its length.
 */
function undoEscapesOutsideCodeSpans(line: string): string {
  const runs = backtickRuns(line);
  let out = "";
  for (let i = 0; i < line.length;) {
    const char = line[i]!;
    if (char === "\\" && i + 1 < line.length && ESCAPABLE.test(line[i + 1]!)) {
      out += line[i + 1];
      i += 2;
      continue;
    }
    if (char !== "`") {
      out += char;
      i++;
      continue;
    }
    let end = i;
    while (line[end] === "`") end++;
    const close = firstFrom(runs.get(end - i) ?? [], end);
    const to = close === undefined ? end : close + (end - i);
    out += line.slice(i, to);
    i = to;
  }
  return out;
}

/**
 * What GitLab's rich text editor wrote of a person's text, as the person wrote it: it
 * escapes what Markdown could read as markup (`\~`, `\*`, `\[`, a paragraph's leading
 * `\-\>`, a backslash as `\\`), so every backslash escape of CommonMark is undone,
 * outside a fenced code block and an inline code span, which that editor keeps as they
 * were. Only for a description savedByRichEditor: in any other, a backslash is the
 * person's.
 */
export function undoEditorEscapes(text: string): string {
  const lines = text.split("\n");
  const code = fencedLines(lines);
  return lines.map((line, i) => (code.has(i) ? line : undoEscapesOutsideCodeSpans(line))).join("\n");
}

/**
 * `next` (the description a re-anchor writes) still marked as saved by the rich text
 * editor when `text` was: the anchor's comment comes back in the todo's own form
 * (`<!-- `), and without a deep link left to mark it, the editor's escapes would show.
 */
function keepRichMark(text: string, next: string): string {
  if (!savedByRichEditor(text) || savedByRichEditor(next)) return next;
  const at = next.indexOf("<!-- bpmiq:todo"); // legacy-name-ok: stored in customer issue bodies
  return at === -1 ? next : `${next.slice(0, at + "<!--".length)}${next.slice(at + "<!-- ".length)}`;
}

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

  /** GitLab's answer in the tracker's terms: a rate limit to wait out, a refusal that
   *  names its fix, a todo that is not there (`what` names it), any other refusal of the
   *  request as a 502 with GitLab's reason, GitLab failing (a 5xx) or not answering as
   *  the 502 that names neither its answer nor its address (trackerUnavailable) */
  async function call<T>(repo: string, run: () => Promise<T>, what?: string): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof AppError || e instanceof TrackerRateLimited) throw e;
      if (e instanceof GitLabHttpError && e.rateLimited) throw new TrackerRateLimited(e.retryAfterMs ?? 60_000);
      if (e instanceof GitLabHttpError && e.status === 401) {
        throw new AppError(
          "todos/gitlab-token-refused",
          `GitLab refused designIQ's access token, so the todos of ${repo} cannot be read or changed: ` +
            "it expired or was revoked. Ask your administrator to set a new one (GITLAB_TOKEN).",
          { status: 502, expose: true, cause: e },
        );
      }
      // GitLab failed (a 5xx: an outage, a restart, its proxy): its answer is the log's
      if (e instanceof GitLabHttpError && e.status >= 500) throw trackerUnavailable("GitLab", repo, e);
      if (e instanceof GitLabHttpError && e.status === 403) {
        throw new AppError(
          "todos/issues-permission-missing",
          `GitLab refused issue access on ${repo}: the token needs the "api" scope and at least the Reporter role, ` +
            "and the project needs issues enabled",
          { status: 403, expose: true, cause: e },
        );
      }
      if (e instanceof GitLabHttpError && e.status === 404 && what) {
        throw new AppError("todos/not-found", `${what} not found in ${repo}`, { status: 404, expose: true, cause: e });
      }
      if (e instanceof GitLabHttpError) {
        throw new AppError(
          "todos/gitlab-failed",
          `GitLab answered ${e.status} (${gitlabReason(e.body)}) for the todos of ${repo}. Try again in a moment.`,
          { status: 502, expose: true, cause: e },
        );
      }
      // no answer (a refused connection, an untrusted certificate, a timeout): the
      // network's reason, which names GitLab's address, is the log's
      throw trackerUnavailable("GitLab", repo, e);
    }
  }

  /** a todo's id as GitLab numbers issues, else a 404 that names it */
  const todoIid = (repo: string, id: string): string => {
    if (ISSUE_IID.test(id)) return id;
    throw new AppError(
      "todos/not-found",
      `todo #${id.slice(0, 40)} not found in ${repo}: a todo's id is its issue number`,
      {
        status: 404,
        expose: true,
      },
    );
  };

  const toTodo = (issue: GitLabIssue): Todo => {
    const text = issue.description ?? "";
    return {
      id: String(issue.iid),
      url: issue.web_url,
      title: issue.title,
      body: unescapeQuickActions(savedByRichEditor(text) ? undoEditorEscapes(parseBody(text)) : parseBody(text)),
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
      const iid = todoIid(repo, id);
      const what = `todo #${iid}`;
      // a todo is an issue labelled todo: any other issue of the project is none of designIQ's
      const issue = await call(repo, () => gitlabJson<GitLabIssue>(cfg, `${issuesOf(repo)}/${iid}`), what);
      if (!issue.labels.includes(TODO_LABEL)) {
        throw new AppError(
          "todos/not-found",
          `#${iid} in ${repo} is no designIQ todo (it has no label "${TODO_LABEL}")`,
          {
            status: 404,
            expose: true,
          },
        );
      }
      // closed already (by hand, or a close before): nothing to do, and no second note
      if (issue.state === "closed") return;
      await call(
        repo,
        () =>
          gitlabJson(cfg, `${issuesOf(repo)}/${iid}/notes`, {
            method: "POST",
            // a note runs quick actions too: the name of who closed it is no command
            body: JSON.stringify({ body: escapeQuickActions(closeAttributionLine(closedBy)) }),
          }),
        what,
      );
      await call(
        repo,
        () =>
          gitlabJson(cfg, `${issuesOf(repo)}/${iid}`, {
            method: "PUT",
            body: JSON.stringify({ state_event: "close" }),
          }),
        what,
      );
    },

    async retargetTodo(repo, id, from, to) {
      const iid = todoIid(repo, id);
      const issue = await call(repo, () => gitlabJson<GitLabIssue>(cfg, `${issuesOf(repo)}/${iid}`), `todo #${iid}`);
      const text = issue.description ?? "";
      const body = keepRichMark(text, retargetBody(text, from, to, deepLink(repo)));
      const fromLabel = modelLabel(from);
      const toLabel = modelLabel({ notation: from.notation, id: to.model });
      const labels = [
        ...issue.labels.filter((l) => l !== fromLabel),
        ...(issue.labels.includes(toLabel) ? [] : [toLabel]),
      ];
      if (body === text && !issue.labels.includes(fromLabel) && issue.labels.includes(toLabel)) return "unchanged";
      await call(repo, () =>
        gitlabJson(cfg, `${issuesOf(repo)}/${iid}`, {
          method: "PUT",
          // an edit runs quick actions too: the new anchor's path is no command either
          body: JSON.stringify({ description: issueDescription(body, undefined), labels: labels.join(",") }),
        }),
      );
      return "moved";
    },
  };
}
