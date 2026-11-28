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
import { modelDeepLink } from "@designiq/contracts/deep-link";
import {
  anchorModel,
  anchorsModel,
  encodeAnchor,
  parseAnchor,
  replaceAnchor,
  stripAnchor,
  type TodoAnchor,
  type TodoModelRef,
} from "@designiq/contracts/todo-anchor";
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

import {
  type IssueTracker,
  type Todo,
  type TodoInput,
  type TodoTarget,
  TrackerRateLimited,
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

/** attribution line appended to every created issue (items are bot-authored) */
export const attributionLine = (author: string): string => `_Created from the designIQ live model by @${author}_`;

/**
 * Reads the attribution in BOTH product spellings — "designIQ", which
 * attributionLine writes, and the legacy one every host before the rename
 * wrote. The legacy alternative stays for good — those bodies are stored in
 * customer trackers and are never rewritten. Only the new name matches
 * case-insensitively (`(?i:…)` scopes the flag to it): a line re-cased by hand
 * must not lose its author, while the legacy spelling and the rest of the
 * sentence keep matching exactly as they always did.
 */
const ATTRIBUTION_RE = /_Created from the (?:bpmiq|(?i:designiq)) live model by @([A-Za-z0-9-]+)_/; // legacy-name-ok: stored in customer trackers

/** attribution comment posted before closing (the close itself is bot-authored) */
export const closeAttributionLine = (closedBy: string): string =>
  `_Closed from the designIQ live model by @${closedBy}_`;

/** every attribution line of `body`; todoBody writes its own LAST, after the author's text */
const ATTRIBUTIONS = new RegExp(ATTRIBUTION_RE.source, "g");

/** where the platform's attribution line starts in `body`: the last one (the author's
 *  own text may carry a line that reads like one), -1 for none */
function attributionAt(body: string): { index: number; length: number; login: string } | undefined {
  let last: RegExpExecArray | undefined;
  for (const match of body.matchAll(ATTRIBUTIONS)) last = match;
  return last ? { index: last.index, length: last[0].length, login: last[1]! } : undefined;
}

/** parse the platform author back out of an issue body (null: created by hand). The
 *  last attribution counts: a line in the author's text that reads like one is the
 *  author's text, never who filed it (review L69, L76) */
export function parseAuthor(body: string): string | null {
  return attributionAt(body)?.login ?? null;
}

/** where a line ends for a multiline `^`/`$`: the line terminators */
const LINE_BREAK = /(\r\n?|[\n\u2028\u2029])/;

/**
 * Whether `line` is one 📍 deep-link line as todoBody writes it (below): the
 * line /^📍 \[.*\]\(.*\)$/ reads, greedy on purpose (the link text carries
 * the RAW element name, which may contain `]`, and encodeURIComponent leaves
 * parentheses in the URL unescaped). As a pattern over the whole body it took
 * quadratic time on a line of many `](` without a closing `)`: an issue body is
 * anyone's text, up to 65 536 characters, read at every todo listing (review M58).
 */
const isDeepLinkLine = (line: string): boolean => {
  if (!line.startsWith("📍 [") || !line.endsWith(")")) return false;
  const close = line.indexOf("](", "📍 [".length);
  return close !== -1 && close <= line.length - 3;
};

/** `body` without its deep-link lines (their text only: the line breaks stay, as the pattern left them) */
export function stripDeepLinks(body: string): string {
  return body
    .split(LINE_BREAK)
    .map((part, i) => (i % 2 === 0 && isDeepLinkLine(part) ? "" : part))
    .join("");
}

/** the AUTHOR's text: the stored body minus everything todoBody added around it
 *  (anchor block, element deep links, attribution). A hand-filed issue carries
 *  none of that and comes back whole. */
export function parseBody(body: string): string {
  const text = stripDeepLinks(stripAnchor(body));
  // only the platform's own (last) attribution goes; one the author wrote stays text
  const own = attributionAt(text);
  const withoutOwn = own ? text.slice(0, own.index) + text.slice(own.index + own.length) : text;
  return withoutOwn.replace(/\n{3,}/g, "\n\n").trim();
}

/** where a todo's deep links point: the web app served at the live host's public URL */
export interface DeepLinkTarget {
  /** the live host's public origin (PUBLIC_URL in server.ts), no trailing slash needed */
  publicUrl: string;
  repoFullName: string;
}

/** the link of one anchored element into the web app's editor of its model —
 * the URL shape is the shared @designiq/contracts/deep-link builder (the
 * widget button and the open_modeler result build the very same links) */
const elementLink = (target: DeepLinkTarget, model: TodoModelRef, file: string | null, elementId: string): string =>
  modelDeepLink(target.publicUrl, target.repoFullName, { ...model, file }, elementId);

/** one 📍 line per anchored element */
function deepLinkLines(anchor: TodoAnchor, target: DeepLinkTarget): string {
  return anchor.elements
    .map((el) => `📍 [${el.name ?? el.id}](${elementLink(target, anchorModel(anchor), anchor.file, el.id)})`)
    .join("\n");
}

/** anchor block + author text + element deep links + attribution, blank-line separated */
export function todoBody(input: TodoInput, deepLink?: DeepLinkTarget): string {
  return [
    encodeAnchor(input.anchor),
    input.body.trim(),
    deepLink ? deepLinkLines(input.anchor, deepLink) : "",
    attributionLine(input.author),
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/**
 * The body of a todo re-anchored from model `from` to `to` (#208): the
 * anchor block names the new model id and file, the element deep links point
 * at the renamed model — every other byte (the author's text, human edits
 * made on GitHub, the attribution) stays as it is. A body whose anchor names
 * another model (or none — filed by hand) comes back unchanged.
 */
export function retargetBody(body: string, from: TodoModelRef, to: TodoTarget, deepLink?: DeepLinkTarget): string {
  const anchor = parseAnchor(body);
  if (!anchor || !anchorsModel(anchor, from)) return body;
  let out = replaceAnchor(body, { ...anchor, model: to.model, file: to.file });
  if (deepLink) {
    const renamed = { notation: from.notation, id: to.model };
    for (const el of anchor.elements) {
      const before = elementLink(deepLink, from, anchor.file, el.id);
      out = out.split(`(${before})`).join(`(${elementLink(deepLink, renamed, to.file, el.id)})`);
    }
  }
  return out;
}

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

  const rest = (token: string, path: string, init: RequestInit = {}): Promise<Response> =>
    tokenRest(token, ghApi, path, init);

  /** read the error body and throw — mapping the missing-permission 403 to an
   *  AppError and a rate limit to TrackerRateLimited (the caller waits) */
  async function raise(res: Response, repoFullName: string, what: string): Promise<never> {
    const text = await res.text();
    if (res.status === 403 && text.includes("Resource not accessible")) throw issuesPermissionError(repoFullName);
    const wait = rateLimitWait(res, text);
    if (wait !== undefined) throw new TrackerRateLimited(wait, `${what} → rate limited (${res.status})`);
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
    const rows = (await paginate(ghApi, `/repos/${repoFullName}/labels?per_page=100`, { token })) as Array<{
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
        issues = (await paginate(ghApi, path, { token })) as GitHubIssueRow[];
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
