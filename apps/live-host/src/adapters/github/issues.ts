/**
 * GitHub implementation of the IssueTracker port — todos are repo ISSUES in
 * the customer's own repository, never rows in a platform database. Each todo
 * carries the `todo` label plus one for the anchored model (`bpmn:<id>`,
 * `wardley:<id>`, … — @designiq/github-app/todos modelLabel); the
 * platform anchor block (the codec lives in @designiq/contracts/todo-anchor (mcp needs it too)) lives invisibly
 * at the top of the issue body, followed by the author's text and a textual
 * attribution line (issues are bot-authored via the installation token, the
 * human stays attributed — same model as releases, ADR 0001).
 *
 * Deps are INJECTED (composed in server.ts): `tokenFor` resolves a repo to its
 * installation token through the registry + TokenService, so this module never
 * reads env and works identically in standalone (local app key) and cell mode
 * (remote mint). Nothing GitHub-specific leaks through the port — GitLab/Jira
 * implement the same contract against their own issue APIs.
 */
import { anchorModel, parseAnchor, type TodoModelRef } from "@designiq/contracts/todo-anchor";
import { GitHubHttpError, paginate, tokenRest } from "@designiq/github-app";
import {
  type GitHubIssueRow,
  isPullRequestRow,
  modelLabel,
  TODO_LABEL,
  todoLabelQuery,
} from "@designiq/github-app/todos";
import { AppError } from "@designiq/http-kit";
import { byId } from "@designiq/notations";

import { closeAttributionLine, parseAuthor, parseBody, retargetBody, todoBody } from "../../domain/todo-body.ts";
import {
  type IssueTracker,
  networkFailure,
  type Todo,
  TrackerRateLimited,
  trackerUnavailable,
} from "../../ports/issue-tracker.ts";
import { githubApi } from "./app-auth.ts";
import {
  type IssueTemplateSet,
  issueTemplateSet,
  renderTemplateBody,
  TEMPLATE_FILE,
  type TemplateFile,
} from "./issue-templates.ts";

const TEMPLATE_DIR = ".github/ISSUE_TEMPLATE";

// the todo's text, the same in every tracker (domain/todo-body.ts); re-exported for the callers of this module
export {
  attributionLine,
  closeAttributionLine,
  type DeepLinkTarget,
  parseAuthor,
  parseBody,
  retargetBody,
  stripDeepLinks,
  todoBody,
} from "../../domain/todo-body.ts";

/** GitHub's "slow down": a 403/429 carrying retry-after, an exhausted primary
 *  quota, or the secondary-rate-limit message — the wait it asks for, else
 *  undefined (a real refusal). */
export function rateLimitWait(
  res: Pick<Response, "status" | "headers">,
  text: string,
  now = Date.now(),
): number | undefined {
  if (res.status !== 403 && res.status !== 429) return undefined;
  const retryAfter = Number(res.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    return Number.isFinite(reset) && reset > now ? reset - now : 60_000;
  }
  // secondary limits without headers: GitHub asks for at least a minute
  return /rate limit/i.test(text) ? 60_000 : undefined;
}

export interface GitHubIssueRowsDeps {
  /** REST base, e.g. https://api.github.com */
  apiUrl: string;
  /** installation token for ONE repo — server.ts composes registry → TokenService */
  tokenFor(repoFullName: string): Promise<string>;
  /** the live host's public URL — when set, issue bodies carry 📍 deep links
   * into the web app's editor for every anchored element */
  publicUrl?: string;
  /** how long a repo's issue templates are reused before they are read again */
  templateTtlMs?: number;
  now?: () => number;
}

/** the slice of GitHub's issue wire shape this adapter maps */
/** a 403 here means the app was registered without the Issues permission
 * (apps created before the manifest gained `issues: write`) — user-actionable */
function issuesPermissionError(repoFullName: string): AppError {
  return new AppError(
    "todos/issues-permission-missing",
    `GitHub refused issue access on ${repoFullName}: the GitHub App lacks the "Issues: Read and write" permission. ` +
      `Add it in the app's settings — EXISTING installations must then approve the added permission ` +
      `(GitHub prompts the org owner) before todos work.`,
    { status: 403, expose: true },
  );
}

export function createGitHubIssueTracker(deps: GitHubIssueRowsDeps): IssueTracker {
  const api = deps.apiUrl.replace(/\/$/, "");
  const ghApi = githubApi(api);

  /** GitHub failing (a 5xx) or out of reach: the 502 a caller can word (finding 2) */
  const unavailable = (e: unknown, repoFullName: string): unknown =>
    (e instanceof GitHubHttpError && e.status >= 500) || networkFailure(e)
      ? trackerUnavailable("GitHub", repoFullName, e)
      : e;
  /** the repository a REST path is about ("/repos/<owner>/<repo>/…") */
  const repoOfPath = (path: string): string => /^\/repos\/([^/]+\/[^/?]+)/.exec(path)?.[1] ?? "the repository";

  const rest = (token: string, path: string, init: RequestInit = {}): Promise<Response> =>
    tokenRest(token, ghApi, path, init).catch((e: unknown) => {
      throw unavailable(e, repoOfPath(path));
    });
  /** every page of a listing; a page GitHub fails or cannot deliver is a 502 */
  const pages = (path: string, token: string, repoFullName: string): Promise<unknown[]> =>
    paginate(ghApi, path, { token }).catch((e: unknown) => {
      throw unavailable(e, repoFullName);
    });

  /** read the error body and throw — mapping the missing-permission 403 to an
   *  AppError and a rate limit to TrackerRateLimited (the caller waits) */
  async function raise(res: Response, repoFullName: string, what: string): Promise<never> {
    const text = await res.text();
    if (res.status === 403 && text.includes("Resource not accessible")) throw issuesPermissionError(repoFullName);
    const wait = rateLimitWait(res, text);
    if (wait !== undefined) throw new TrackerRateLimited(wait, `${what} → rate limited (${res.status})`);
    if (res.status >= 500)
      throw trackerUnavailable("GitHub", repoFullName, new Error(`${what} → ${res.status} ${text}`));
    throw new Error(`${what} → ${res.status} ${text}`);
  }

  /** labels this process already made sure of — a re-anchoring batch would
   *  otherwise spend one extra write per item on the same 422 */
  const ensured = new Set<string>();

  /** the label of one model, as ensureLabel creates it */
  const labelOf = (model: TodoModelRef) => ({
    name: modelLabel(model),
    color: "ededed",
    description: `designIQ ${byId(model.notation)?.noun.singular ?? model.notation} ${model.id}`,
  });

  /** create a label, tolerating "already exists" (422) — labels are idempotent state */
  async function ensureLabel(
    token: string,
    repoFullName: string,
    label: { name: string; color: string; description: string },
  ): Promise<void> {
    const res = await rest(token, `/repos/${repoFullName}/labels`, { method: "POST", body: JSON.stringify(label) });
    if (res.ok) {
      await res.text(); // drain the body (undici keep-alive hygiene)
      return;
    }
    if (res.status === 422) {
      // only "already exists" is fine: another 422 (a name too long, say) would
      // otherwise surface later as a todo that cannot be filed (review M36)
      const text = await res.text();
      let codes: string[] = [];
      try {
        codes = ((JSON.parse(text) as { errors?: Array<{ code?: string }> }).errors ?? []).map((e) => e.code ?? "");
      } catch {
        /* no JSON: treated as a refusal below */
      }
      if (codes.includes("already_exists")) return;
      throw new Error(`label '${label.name}' creation in ${repoFullName} refused: 422 ${text.slice(0, 300)}`);
    }
    await raise(res, repoFullName, `label '${label.name}' creation in ${repoFullName}`);
  }

  const templateTtlMs = deps.templateTtlMs ?? 5 * 60_000;
  const now = deps.now ?? Date.now;
  /** per repo: the templates read last (or being read), shared by concurrent callers */
  const templateCache = new Map<string, { at: number; set: Promise<IssueTemplateSet> }>();

  /** a refused template read — in its own words: it is no missing Issues permission */
  async function unreadable(res: Response, repoFullName: string, path: string): Promise<never> {
    throw new Error(`reading ${path} of ${repoFullName} → ${res.status} ${await res.text()}`);
  }

  async function readTemplateFiles(token: string, repoFullName: string): Promise<TemplateFile[]> {
    const listing = await rest(token, `/repos/${repoFullName}/contents/${TEMPLATE_DIR}`);
    if (listing.status === 404) {
      await listing.text();
      return [];
    }
    if (!listing.ok) await unreadable(listing, repoFullName, TEMPLATE_DIR);
    const entries = (await listing.json()) as Array<{ type: string; name: string; path: string }>;
    const files = Array.isArray(entries) ? entries.filter((e) => e.type === "file" && TEMPLATE_FILE.test(e.name)) : [];
    return Promise.all(
      files.map(async (file) => {
        const res = await rest(token, `/repos/${repoFullName}/contents/${file.path}`, {
          headers: { accept: "application/vnd.github.raw+json" },
        });
        if (!res.ok) await unreadable(res, repoFullName, file.path);
        return { name: file.name, text: await res.text() };
      }),
    );
  }

  function templatesOf(repoFullName: string): Promise<IssueTemplateSet> {
    const cached = templateCache.get(repoFullName);
    if (cached && now() - cached.at < templateTtlMs) return cached.set;
    const set = deps
      .tokenFor(repoFullName)
      .then((token) => readTemplateFiles(token, repoFullName))
      .then(issueTemplateSet);
    templateCache.set(repoFullName, { at: now(), set });
    // a failed read is not remembered — the next caller tries again
    set.catch(() => {
      if (templateCache.get(repoFullName)?.set === set) templateCache.delete(repoFullName);
    });
    return set;
  }

  /** the template's labels the repo HAS, in the repo's spelling — GitHub
   *  would create the others, and a todo must not invent a repo's labels */
  async function existingLabels(token: string, repoFullName: string, wanted: string[]): Promise<string[]> {
    if (wanted.length === 0) return [];
    const rows = (await pages(`/repos/${repoFullName}/labels?per_page=100`, token, repoFullName)) as Array<{
      name: string;
    }>;
    const byLowerName = new Map(rows.map((row) => [row.name.toLowerCase(), row.name]));
    return wanted.map((l) => byLowerName.get(l.toLowerCase())).filter((l): l is string => l !== undefined);
  }

  function toTodo(issue: GitHubIssueRow): Todo {
    const body = issue.body ?? "";
    return {
      id: String(issue.number),
      url: issue.html_url,
      title: issue.title,
      body: parseBody(body),
      state: issue.state === "closed" ? "done" : "open",
      anchor: parseAnchor(body),
      author: parseAuthor(body),
      assignees: (issue.assignees ?? []).map((a) => a.login),
      createdAt: issue.created_at,
    };
  }

  return {
    id: "github-issues",

    async listTodoTypes(repoFullName) {
      const set = await templatesOf(repoFullName);
      return { types: set.templates.map((t) => t.type), blankAllowed: set.blankAllowed };
    },

    async createTodo(repoFullName, input) {
      const token = await deps.tokenFor(repoFullName);
      const typeId = input.anchor.type?.id;
      const template = typeId
        ? (await templatesOf(repoFullName)).templates.find((t) => t.type.id === typeId)
        : undefined;
      if (typeId && !template) {
        throw new AppError("todos/unknown-type", `${repoFullName} has no issue template '${typeId}' (any more)`, {
          status: 400,
          expose: true,
        });
      }
      await ensureLabel(token, repoFullName, {
        name: TODO_LABEL,
        color: "fa8100",
        description: "designIQ model-anchored todo",
      });
      const label = labelOf(anchorModel(input.anchor));
      await ensureLabel(token, repoFullName, label);
      const text = template ? renderTemplateBody(template, input.fields ?? {}) : input.body;
      const templateLabels = template ? await existingLabels(token, repoFullName, template.labels) : [];
      const res = await rest(token, `/repos/${repoFullName}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: input.title,
          body: todoBody(
            { ...input, body: text },
            deps.publicUrl ? { publicUrl: deps.publicUrl, repoFullName } : undefined,
          ),
          labels: [...new Set([TODO_LABEL, label.name, ...templateLabels])],
        }),
      });
      if (!res.ok) await raise(res, repoFullName, `issue creation in ${repoFullName}`);
      return toTodo((await res.json()) as GitHubIssueRow);
    },

    async listTodos(repoFullName, model) {
      const token = await deps.tokenFor(repoFullName);
      const path = `/repos/${repoFullName}/issues?state=open&labels=${encodeURIComponent(todoLabelQuery(model))}&per_page=100`;
      let issues: GitHubIssueRow[];
      try {
        issues = (await pages(path, token, repoFullName)) as GitHubIssueRow[];
      } catch (e) {
        // paginate throws GitHubHttpError with the response status/body attached
        if (e instanceof GitHubHttpError && e.status === 403 && e.body.includes("Resource not accessible")) {
          throw issuesPermissionError(repoFullName);
        }
        throw e;
      }
      return issues.filter((issue) => !isPullRequestRow(issue)).map(toTodo);
    },

    async retargetTodo(repoFullName, id, from, to) {
      const token = await deps.tokenFor(repoFullName);
      const res = await rest(token, `/repos/${repoFullName}/issues/${id}`);
      if (!res.ok) await raise(res, repoFullName, `todo #${id} read`);
      const issue = (await res.json()) as GitHubIssueRow & { labels?: Array<string | { name?: string }> };
      const labels = (issue.labels ?? []).map((l) => (typeof l === "string" ? l : (l.name ?? ""))).filter(Boolean);
      const label = labelOf({ notation: from.notation, id: to.model });
      const nextLabels = [...new Set([...labels.filter((l) => l !== modelLabel(from)), label.name])];
      const body = issue.body ?? "";
      const nextBody = retargetBody(
        body,
        from,
        to,
        deps.publicUrl ? { publicUrl: deps.publicUrl, repoFullName } : undefined,
      );
      const labelsChanged = nextLabels.length !== labels.length || nextLabels.some((l) => !labels.includes(l));
      if (!labelsChanged && nextBody === body) return "unchanged";
      const key = `${repoFullName}\n${label.name}`;
      if (!ensured.has(key)) {
        await ensureLabel(token, repoFullName, label);
        ensured.add(key);
      }
      // ONE write: GitHub replaces the label set as a whole — computed from
      // the labels read a moment ago, so a label added by hand in between is
      // the only thing that could get lost
      const patch = await rest(token, `/repos/${repoFullName}/issues/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ labels: nextLabels, ...(nextBody !== body ? { body: nextBody } : {}) }),
      });
      if (!patch.ok) await raise(patch, repoFullName, `todo #${id} re-anchor`);
      await patch.text();
      return "moved";
    },

    async closeTodo(repoFullName, id, closedBy) {
      const token = await deps.tokenFor(repoFullName);
      // attribution first — a closed issue without the trail would look bot-arbitrary
      const comment = await rest(token, `/repos/${repoFullName}/issues/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: closeAttributionLine(closedBy) }),
      });
      if (!comment.ok) await raise(comment, repoFullName, `todo #${id} close attribution`);
      await comment.text();
      const res = await rest(token, `/repos/${repoFullName}/issues/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ state: "closed" }),
      });
      if (!res.ok) await raise(res, repoFullName, `todo #${id} close`);
      await res.text();
    },
  };
}
