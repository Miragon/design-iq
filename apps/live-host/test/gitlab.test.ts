/**
 * The GitLab connector (src/adapters/gitlab/) against an in-process stub of the
 * GitLab API v4, and the composed source (src/repos/sources.ts) that routes each
 * repository to its connection. Checked against a real GitLab CE too (the PR says
 * how); this suite runs offline.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";

import { issueDescription, parseGitLabTemplate } from "../src/adapters/gitlab/issue-templates.ts";
import { createGitLabIssueTracker } from "../src/adapters/gitlab/issues.ts";
import { createGitLabProvider, gitlabReason } from "../src/adapters/gitlab/provider.ts";
import { escapeQuickActions, unescapeQuickActions } from "../src/adapters/gitlab/quick-actions.ts";
import { createGitLabSource, GITLAB_CONNECTION_REF, permissionOf } from "../src/adapters/gitlab/source.ts";
import { parseBody, todoBody } from "../src/domain/todo-body.ts";
import { DefiniteDenial, type RepoConnectionSource } from "../src/ports/connection-source.ts";
import { GitHostError } from "../src/ports/git-provider.ts";
import { composeSources } from "../src/repos/sources.ts";
import { outsideCode } from "./outside-code.ts";

const TOKEN = "glpat-test";
const requests: Array<{ method: string; url: string; body: string; token: string }> = [];
const issues: Array<Record<string, unknown>> = [];
/** the merge requests opened on the stub, each with the quick actions its description ran */
const mergeRequests: Array<Record<string, unknown>> = [];
let base = "";
/** what the next merge request POST answers (absent: it is opened) */
let mrAnswer: { status: number; body: unknown; headers?: Record<string, string> } | undefined;

/** the issue templates of acme/models as GitLab's templates API serves them: the
 *  project's own on the first page, a group template of the same name on the second */
const TEMPLATES: Record<string, string> = {
  Bug:
    "## Summary\n\n(What went wrong?)\n\n```\n/not-run-in-a-code-block\n```\n\n" +
    '/label ~bug ~"needs triage"\n/confidential\n/assign me\n/close\n/relabel ~other\n',
  "Feature idea": "Describe the idea.\n/milestone %v2\n",
  Todo: "/label ~todo\nA todo by hand.\n",
  "Security report": "What can be exploited?\n\n/confidential\n/label ~security\n",
  // GitLab's route takes a name of word characters and `( ) % . + -` only, percent-encoded or not
  "Don't panic! *now* ~v2": "Keep calm.\n",
};
let templateReads = 0;

/** a fence line of CommonMark: up to three spaces, then three or more ` or ~, and what follows */
function fenceLine(line: string): { char: string; length: number; rest: string } | null {
  let start = 0;
  while (start < 3 && line[start] === " ") start++;
  const char = line[start];
  if (char !== "`" && char !== "~") return null;
  let end = start;
  while (line[end] === char) end++;
  return end - start >= 3 ? { char, length: end - start, rest: line.slice(end) } : null;
}

/**
 * What GitLab (19.6) does with the quick actions of a description (POST and PUT) or a
 * note, as far as these tests need it: it drops every carriage return; then a line
 * that starts with `/` and a command runs (with the token's rights) and leaves the
 * text, unless it is inside a fenced code block or an HTML comment by CommonMark's
 * rules (a closing fence of the same character, at least as long, with nothing after
 * it; a backtick fence's info string without a backtick; a comment to the line with
 * `-->`; either one unclosed to the end); every other line stays. `/close`,
 * `/label ~a ~"b c"`, `/confidential` and `/assign @x` act on the record, and every
 * command that runs is listed in its `ran`. Stricter than GitLab, which runs only a
 * top-level paragraph's line (none in a list item or a table).
 */
function runQuickActions(issue: Record<string, unknown>, description: string): string {
  const kept: string[] = [];
  let open: { char: string; length: number } | "comment" | null = null;
  for (const line of description.replaceAll("\r", "").split("\n")) {
    const fence = fenceLine(line);
    let command: RegExpExecArray | null = null;
    if (open === "comment") {
      if (line.includes("-->")) open = null;
    } else if (open) {
      if (fence && fence.char === open.char && fence.length >= open.length && fence.rest.trim() === "") open = null;
    } else if (fence && !(fence.char === "`" && fence.rest.includes("`"))) {
      open = fence;
    } else if (line.trimStart().startsWith("<!--")) {
      if (!line.slice(line.indexOf("<!--") + 4).includes("-->")) open = "comment";
    } else {
      command = /^\/([a-z_]+)(?: (.*))?$/i.exec(line);
    }
    if (!command) {
      kept.push(line);
      continue;
    }
    ((issue.ran ??= []) as string[]).push(line);
    const args = (command[2] ?? "").match(/~"[^"]*"|~\S+|@\S+/g) ?? [];
    if (command[1] === "close") issue.state = "closed";
    if (command[1] === "confidential") issue.confidential = true;
    if (command[1] === "label" || command[1] === "labels") {
      (issue.labels as string[]).push(...args.map((a) => a.slice(1).replace(/^"|"$/g, "")));
    }
    if (command[1] === "assign") (issue.assignees as Array<{ username: string }>).push({ username: "group_bot" });
  }
  return kept.join("\n");
}

/**
 * What GitLab's rich text editor (19.6) saves of a description it opened, as far as
 * these tests need it: Markdown's reading written back, so a paragraph's lines become
 * one line, each without the blanks before it (a fenced code block's lines keep
 * theirs), and an HTML comment's text is trimmed, `<!--` and `-->` right at it (the
 * content editor's extensions/html_comment.js and serializer/html_comment.js). Seen on
 * a real GitLab 19.6: a line escaped with a space ran its `/label` on that save, an
 * escaped line came back joined to the line before it, and the anchor as
 * `<!--bpmiq:todo v1` … `-->` at the end of its last field.
 */
function richTextSave(description: string): string {
  let text = description;
  const open = text.indexOf("<!--");
  const close = open === -1 ? -1 : text.indexOf("-->", open + 4);
  if (close !== -1) text = `${text.slice(0, open)}<!--${text.slice(open + 4, close).trim()}-->${text.slice(close + 3)}`;
  const out: string[] = [];
  let comment = false;
  let fenced = false;
  let paragraph = false;
  for (const line of text.split("\n")) {
    const kept = comment || fenced || fenceLine(line) !== null || line.startsWith("<!--");
    if (comment) comment = !line.includes("-->");
    else if (fenced) fenced = fenceLine(line) === null;
    else if (fenceLine(line)) fenced = true;
    else if (line.startsWith("<!--")) comment = !line.includes("-->");
    if (kept || line.trim() === "") {
      out.push(kept ? line : "");
      paragraph = false;
    } else if (paragraph) {
      out[out.length - 1] += ` ${line.trimStart()}`;
    } else {
      out.push(line.trimStart());
      paragraph = true;
    }
  }
  return out.join("\n");
}

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString();
  const token = String(req.headers["private-token"] ?? "");
  requests.push({ method: req.method ?? "", url: req.url ?? "", body, token });
  if (token !== TOKEN) return reply(res, 401, { message: "401 Unauthorized" });
  const url = new URL(req.url ?? "/", "http://stub");
  const path = url.pathname.replace(/^\/api\/v4/, "");
  if (path === "/projects") {
    const page = url.searchParams.get("page");
    const rows =
      page === "1"
        ? [
            {
              id: 1,
              path_with_namespace: "acme/models",
              default_branch: "main",
              visibility: "private",
              avatar_url: null,
              namespace: { avatar_url: "/uploads/acme.png" },
            },
            {
              id: 2,
              path_with_namespace: "acme/archive",
              default_branch: "main",
              visibility: "private",
              avatar_url: null,
              archived: true,
            },
          ]
        : [{ id: 3, path_with_namespace: "other/notes", default_branch: null, visibility: "public", avatar_url: null }];
    return reply(res, 200, rows, page === "1" ? { "x-next-page": "2" } : {});
  }
  if (path === "/users") {
    // GitLab finds a username in any case and answers with its own spelling; web_url
    // carries the host GitLab names itself by (its external URL, not the API's address)
    const name = url.searchParams.get("username")?.toLowerCase() ?? "";
    const users: Record<string, number> = { petra: 2, max: 3 };
    return reply(
      res,
      200,
      users[name]
        ? [{ id: users[name], username: name, state: "active", web_url: `https://gitlab.example:8443/${name}` }]
        : [],
    );
  }
  if (path === "/projects/acme%2Fmodels/templates/issues") {
    templateReads++;
    const page = url.searchParams.get("page");
    return page === "1"
      ? reply(
          res,
          200,
          ["Bug", "Feature idea", "Todo", "Security report", "Don't panic! *now* ~v2"].map((key) => ({
            key,
            name: key,
          })),
          { "x-next-page": "2" },
        )
      : reply(res, 200, [{ key: "Bug", name: "Bug" }]);
  }
  const template = /^\/projects\/acme%2Fmodels\/templates\/issues\/([^/]+)$/.exec(path);
  if (template) {
    // GitLab's route requirement for the name (lib/api/project_templates.rb): no match, no route
    if (!/^[\w()%.+-]+$/.test(template[1]!)) return reply(res, 404, { error: "404 Not Found" });
    const key = decodeURIComponent(template[1]!);
    return key in TEMPLATES
      ? reply(res, 200, { name: key, content: TEMPLATES[key] })
      : reply(res, 404, { message: "404 Template Not Found" });
  }
  const member = /^\/projects\/acme%2Fmodels\/members\/all\/(\d+)$/.exec(path);
  if (member) {
    const levels: Record<string, number> = { "2": 30, "3": 20 };
    const level = levels[member[1]!];
    return level
      ? reply(res, 200, { access_level: level, state: "active" })
      : reply(res, 404, { message: "404 Not found" });
  }
  if (path === "/projects/acme%2Fmodels/merge_requests" && req.method === "POST") {
    if (mrAnswer) return reply(res, mrAnswer.status, mrAnswer.body, mrAnswer.headers);
    const input = JSON.parse(body) as { title: string; description: string };
    const mr: Record<string, unknown> = { title: input.title, state: "opened", labels: [], assignees: [], ran: [] };
    mr.description = runQuickActions(mr, input.description);
    mergeRequests.push(mr);
    return reply(res, 201, { iid: 7, web_url: `${base}/acme/models/-/merge_requests/7` });
  }
  if (path === "/projects/acme%2Fmodels/merge_requests" && req.method === "GET") {
    const open = url.searchParams.get("state") === "opened" && url.searchParams.get("source_branch") === "release/x";
    return reply(res, 200, open ? [{ iid: 8, web_url: `${base}/acme/models/-/merge_requests/8` }] : []);
  }
  if (path === "/projects/acme%2Fmodels/issues" && req.method === "POST") {
    const input = JSON.parse(body) as { title: string; description: string; labels: string };
    const issue: Record<string, unknown> = {
      iid: issues.length + 1,
      web_url: `${base}/acme/models/-/issues/${issues.length + 1}`,
      title: input.title,
      state: "opened",
      confidential: false,
      labels: input.labels.split(","),
      assignees: [],
      created_at: "2026-11-28T10:00:00Z",
    };
    issue.description = runQuickActions(issue, input.description);
    issues.push(issue);
    return reply(res, 201, issue);
  }
  const one = /^\/projects\/acme%2Fmodels\/issues\/(\d+)$/.exec(path);
  const issue = one ? issues.find((i) => i.iid === Number(one[1])) : undefined;
  if (one && !issue) return reply(res, 404, { message: "404 Issue Not Found" });
  if (issue && req.method === "GET") return reply(res, 200, issue);
  if (issue && req.method === "PUT") {
    const input = JSON.parse(body) as { description?: string; labels?: string; state_event?: string };
    if (input.state_event === "close") issue.state = "closed";
    if (input.labels !== undefined) issue.labels = input.labels.split(",");
    if (input.description !== undefined) issue.description = runQuickActions(issue, input.description);
    return reply(res, 200, issue);
  }
  const notes = /^\/projects\/acme%2Fmodels\/issues\/(\d+)\/notes$/.exec(path);
  const noted = notes ? issues.find((i) => i.iid === Number(notes[1])) : undefined;
  if (noted && req.method === "POST") {
    // a note's quick actions act on its issue
    const note = runQuickActions(noted, (JSON.parse(body) as { body: string }).body);
    ((noted.notes ??= []) as string[]).push(note);
    return reply(res, 201, { id: 1, body: note });
  }
  if (path === "/projects/acme%2Fmodels/issues" && req.method === "GET") {
    const wanted = (url.searchParams.get("labels") ?? "").split(",");
    return reply(
      res,
      200,
      issues.filter((i) => i.state === "opened" && wanted.every((l) => (i.labels as string[]).includes(l))),
    );
  }
  return reply(res, 404, { message: "404 Not found" });
}

const server = createServer((req, res) => void handle(req, res));
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

const ANCHOR = {
  v: 1 as const,
  notation: "bpmn",
  model: "order-to-cash",
  file: "processes/order-to-cash.bpmn",
  processVersion: null,
  elements: [{ id: "Task_a", name: "A" }],
};

test("listConnectedRepos: every page, archived projects out, the GitLab's one reference, absolute avatars", async () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN });
  const snap = await src.listConnectedRepos();
  assert.deepEqual(
    snap.repos.map((r) => [r.fullName, r.defaultBranch, r.private, r.connectionRef]),
    [
      ["acme/models", "main", true, GITLAB_CONNECTION_REF],
      ["other/notes", "main", false, GITLAB_CONNECTION_REF],
    ],
  );
  assert.equal(snap.repos[0]!.avatarUrl, `${base}/uploads/acme.png`);
  assert.deepEqual([...snap.enumeratedRefs], [GITLAB_CONNECTION_REF]);
  const grouped = await createGitLabSource({ baseUrl: base, token: TOKEN, groups: ["acme"] }).listConnectedRepos();
  assert.deepEqual(
    grouped.repos.map((r) => r.fullName),
    ["acme/models"],
    "GITLAB_GROUPS narrows the set",
  );
});

test("checkUserPermission: the effective membership; the GitLab username where it differs; a revoked token is a definite no", async () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN });
  const ref = GITLAB_CONNECTION_REF;
  assert.equal(await src.checkUserPermission!(ref, "petra", "acme/models"), "write");
  assert.equal(await src.checkUserPermission!(ref, "max", "acme/models"), "read");
  assert.equal(await src.checkUserPermission!(ref, "nobody", "acme/models"), "none");
  assert.equal(await src.checkUserPermission!(ref, "petra", "elsewhere/x"), "none", "no membership there");
  const viaClaim = await src.checkUserPermission!(ref, "petra-gh", "acme/models", {
    login: "petra-gh",
    name: "Petra",
    avatarUrl: null,
    provider: "oidc",
    gitlabLogin: "petra",
  });
  assert.equal(viaClaim, "write");
  // the GitLab claim is configured and this person has none: no GitLab identity, the
  // GitHub login (a name anyone picks) is never asked for
  const noGitLab = await src.checkUserPermission!(ref, "petra", "acme/models", {
    login: "petra",
    name: "Somebody",
    avatarUrl: null,
    provider: "oidc",
    gitlabLogin: null,
  });
  assert.equal(noGitLab, "none");
  const revoked = createGitLabSource({ baseUrl: base, token: "glpat-revoked" });
  await assert.rejects(revoked.checkUserPermission!(ref, "petra", "acme/models"), DefiniteDenial);
  assert.deepEqual([50, 40, 30, 20, 10, 0].map(permissionOf), ["admin", "maintain", "write", "read", "read", "none"]);
});

test("webhooks: the X-Gitlab-Token decides, a membership event resyncs, a push does not", () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, webhookSecret: "s3cret" });
  assert.deepEqual(
    src.verifyWebhook({ "x-gitlab-token": "s3cret", "x-gitlab-event": "Member Hook" }, Buffer.from("")),
    {
      authentic: true,
      membershipChanged: true,
    },
  );
  assert.equal(
    src.verifyWebhook({ "x-gitlab-token": "s3cret", "x-gitlab-event": "Push Hook" }, Buffer.from(""))
      ?.membershipChanged,
    false,
  );
  assert.equal(src.verifyWebhook({ "x-gitlab-token": "wrong" }, Buffer.from(""))?.authentic, false);
  assert.equal(createGitLabSource({ baseUrl: base, token: TOKEN }).verifyWebhook({}, Buffer.from("")), undefined);
});

test("provider: the push URL carries the token as oauth2's password; a release is a merge request", async () => {
  const provider = createGitLabProvider({ baseUrl: base });
  assert.equal(provider.pushUrl("tok", "acme/models"), `${base.replace("://", "://oauth2:tok@")}/acme/models.git`);
  const mr = await provider.createPullRequest(TOKEN, "acme/models", {
    branch: "release/x",
    base: "main",
    title: "T",
    body: "B",
  });
  assert.deepEqual(mr, { url: `${base}/acme/models/-/merge_requests/7`, number: 7 });
  const sent = JSON.parse(requests.findLast((r) => r.url.endsWith("/merge_requests"))!.body) as Record<string, unknown>;
  assert.deepEqual(sent, {
    source_branch: "release/x",
    target_branch: "main",
    title: "T",
    description: "B",
    remove_source_branch: true,
  });
});

/** every quick action GitLab documents that a merge request's text could carry, CE and EE */
const MR_ACTIONS = [
  "/merge",
  "/approve",
  "/close",
  "/assign @max",
  "/assign_reviewer @max",
  "/label ~secret",
  "/unlabel ~todo",
  "/target_branch elsewhere",
  "/title Hijacked",
  "/draft",
  "/copy_metadata !1",
  "/relate #1",
  "/spend 1d",
  "/due tomorrow",
  "/lock",
  "/rebase",
  "/submit_review",
];

test("provider: a merge request's description runs no quick action, wherever its lines stand, and reads as written", async () => {
  const provider = createGitLabProvider({ baseUrl: base });
  const body = [
    "Release of **`order`**.",
    ...MR_ACTIONS,
    "",
    "| Case | Before | After |",
    "| --- | --- | --- |",
    "| x",
    "",
    "/merge | `1` | `2` |",
    "",
    "- a finding",
    "",
    "/approve",
    "```",
    "/close",
    "````",
    "/label ~fooled",
    "\r/lock",
  ].join("\n");
  await provider.createPullRequest(TOKEN, "acme/models", { branch: "release/x", base: "main", title: "T", body });
  const mr = mergeRequests.at(-1)!;
  assert.deepEqual(mr.ran, [], "no quick action ran as the token's bot");
  assert.deepEqual([mr.labels, mr.assignees, mr.state], [[], [], "opened"]);
  const sent = String(mr.description);
  assert.doesNotMatch(sent, /^[ \t]*\//m, "no line GitLab could run, nor one an editor takes the blanks off");
  // a word joiner shows nothing: each line reads as written
  assert.deepEqual(sent.replaceAll("\u2060/", "/").split("\n"), body.replace(/\r\n?/g, "\n").split("\n"));
});

test("closeTodo: the note that names who closed it runs no quick action", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const todo = await tracker.createTodo("acme/models", { title: "Q", body: "x", anchor: ANCHOR, author: "petra" });
  await tracker.closeTodo("acme/models", todo.id, "petra\n/label ~secret\n/assign @max\n/move other/notes");
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  assert.equal(issue.state, "closed");
  assert.deepEqual(issue.ran ?? [], []);
  assert.deepEqual([issue.labels, issue.assignees], [["todo", "bpmn:order-to-cash"], []]);
  assert.match(
    String((issue.notes as string[])[0]),
    /^_Closed from the designIQ live model by @petra\n\u2060\/label ~secret/,
  );
});

test("a todo on the GitLab names the person as GitLab knows them, filed and closed, and reads their name back whole", async (t) => {
  t.mock.method(console, "log", () => {});
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { closeTodoFor, fileTodo, todoPerson } = await import("../src/application/todos.ts");
  const ws = mkdtempSync(join(tmpdir(), "designiq-gitlab-todo-"));
  mkdirSync(join(ws, "processes"), { recursive: true });
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  writeFileSync(join(ws, "processes", "who-signs.bpmn"), "<definitions/>");
  const repo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  };
  const gitlab = createGitLabSource({ baseUrl: base, token: TOKEN }).providerFor!(GITLAB_CONNECTION_REF)!;
  // a designIQ login (GitHub's) and a GitLab username with a dot, as GitLab allows
  const session = {
    id: "s1",
    user: { login: "petra-gh", name: "Petra Pilot", avatarUrl: null, provider: "oidc", gitlabLogin: "petra.pilot" },
    createdAt: Date.now(),
  };
  const deps = { workspaces: { ensure: async () => ws }, providerFor: () => gitlab } as unknown as Parameters<
    typeof fileTodo
  >[0];
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const todo = await fileTodo(deps, tracker, session, repo, { title: "Who signs?", model: "who-signs" }, "rest");
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  assert.match(String(issue.description), /\n_Created from the designIQ live model by @petra\.pilot_$/);
  assert.doesNotMatch(String(issue.description), /petra-gh/, "never the name of another host");
  assert.equal(todo.author, "petra.pilot", "read back whole, its dot too");
  await closeTodoFor(deps, tracker, session, repo, todo.id, "mcp");
  assert.equal(issue.state, "closed");
  assert.equal((issue.notes as string[]).at(-1), "_Closed from the designIQ live model by @petra.pilot_");
  // the one helper a deletion's closes name the person with (http/api.ts): GitHub's
  // repositories, and a GitLab without its own claim, name the login
  assert.equal(todoPerson(deps, session, repo), "petra.pilot");
  assert.equal(todoPerson({}, session, repo), "petra-gh");
  assert.equal(todoPerson({ providerFor: () => ({ id: "github" }) }, session, repo), "petra-gh");
  assert.equal(todoPerson(deps, { ...session, user: { ...session.user, gitlabLogin: undefined } }, repo), "petra-gh");
});

test("provider: a refused merge request is a GitHostError with GitLab's reason, a rate limit with its wait; an open one is found by its branch (review M69)", async () => {
  const provider = createGitLabProvider({ baseUrl: base });
  const pr = { branch: "release/x", base: "main", title: "T", body: "B" };
  mrAnswer = {
    status: 409,
    body: { message: ["Another open merge request already exists for this source branch: !8"] },
  };
  await assert.rejects(
    provider.createPullRequest(TOKEN, "acme/models", pr),
    (e) =>
      e instanceof GitHostError &&
      e.host === "GitLab" &&
      e.status === 409 &&
      e.reason === "Another open merge request already exists for this source branch: !8",
  );
  mrAnswer = { status: 429, body: { message: "Retry later" }, headers: { "retry-after": "30" } };
  await assert.rejects(
    provider.createPullRequest(TOKEN, "acme/models", pr),
    (e) => e instanceof GitHostError && e.status === 429 && e.retryAfterMs === 30_000,
  );
  mrAnswer = undefined;
  assert.deepEqual(await provider.findPullRequest?.(TOKEN, "acme/models", "release/x"), {
    url: `${base}/acme/models/-/merge_requests/8`,
    number: 8,
  });
  assert.equal(await provider.findPullRequest?.(TOKEN, "acme/models", "release/y"), undefined);
  assert.equal(
    gitlabReason('{"message":{"source_branch":["is invalid"]}}'),
    "source_branch is invalid",
    "a field's messages name the field",
  );
});

test("issue tracker: a todo is an issue labelled todo and by model, read back with its anchor and author", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN, publicUrl: "https://designiq.example" });
  const anchor = ANCHOR;
  const todo = await tracker.createTodo("acme/models", {
    title: "Who signs?",
    body: "Ask Max.",
    anchor,
    author: "petra",
  });
  assert.equal(todo.author, "petra");
  assert.equal(todo.body, "Ask Max.");
  assert.deepEqual(issues.at(-1)!.labels, ["todo", "bpmn:order-to-cash"]);
  assert.match(String(issues.at(-1)!.description), /📍 \[A\]\(https:\/\/designiq\.example\//);
  const listed = await tracker.listTodos("acme/models", { notation: "bpmn", id: "order-to-cash" });
  assert.deepEqual(
    listed.map((t) => [t.id, t.anchor?.elements[0]?.id]),
    [[todo.id, "Task_a"]],
  );
  assert.deepEqual(await tracker.listTodos("acme/models", { notation: "dmn", id: "x" }), []);
});

test("todo types: the project's issue templates, each a prefilled description without its quick actions; the manual todo form hidden; read once per TTL", async () => {
  let clock = 0;
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN, templateTtlMs: 1000, now: () => clock });
  const reads = templateReads;
  const { types, blankAllowed } = await tracker.listTodoTypes("acme/models");
  assert.equal(blankAllowed, true, "GitLab always files an issue without a template too");
  assert.deepEqual(
    types.map((t) => [t.id, t.name]),
    [
      ["Bug.md", "Bug"],
      ["Feature idea.md", "Feature idea"],
      ["Security report.md", "Security report"],
      ["Don't panic! *now* ~v2.md", "Don't panic! *now* ~v2"],
    ],
    "every page, the project's own Bug once, the template that adds ~todo hidden, a name of ! ' * ~ read too",
  );
  assert.deepEqual(
    types[0]!.fields.map((f) => [f.id, f.kind, f.value]),
    [["description", "textarea", "## Summary\n\n(What went wrong?)\n\n```\n/not-run-in-a-code-block\n```"]],
  );
  assert.equal(types[1]!.fields[0]!.value, "Describe the idea.");
  assert.equal(types[3]!.fields[0]!.value, "Keep calm.");
  await Promise.all([tracker.listTodoTypes("acme/models"), tracker.listTodoTypes("acme/models")]);
  assert.equal(templateReads - reads, 2, "one read (two pages) within the TTL");
  clock = 1001;
  await tracker.listTodoTypes("acme/models");
  assert.equal(templateReads - reads, 4, "read again after it");
  assert.deepEqual(await tracker.listTodoTypes("other/notes"), { types: [], blankAllowed: true }, "none shown: none");
});

test("a todo filed with a template: the person's text runs no quick action, the template's own field actions apply", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const todo = await tracker.createTodo("acme/models", {
    title: "Wrong total",
    body: "",
    anchor: { ...ANCHOR, type: { id: "Bug.md", name: "Bug" } },
    author: "petra",
    fields: { description: "## Summary\n\nThe total is off.\n/close\n/label ~wontfix\n\n```\n/kept as code\n```" },
  });
  const issue = issues.at(-1)!;
  assert.equal(issue.state, "opened", "the person's /close did not close it");
  assert.deepEqual(issue.labels, ["todo", "bpmn:order-to-cash", "bug", "needs triage"], "the template's labels only");
  assert.equal(issue.confidential, true, "the template's /confidential applies");
  assert.deepEqual(issue.assignees, [], "the template's `/assign me` would assign the bot: left out");
  assert.doesNotMatch(String(issue.description), /^\/(close|relabel)/m, "nothing left to run on a later edit");
  assert.match(String(issue.description), /^\u2060\/close$/m, "the person's line is escaped, which reads as /close");
  assert.equal(
    todo.body,
    "## Summary\n\nThe total is off.\n/close\n/label ~wontfix\n\n```\n/kept as code\n```",
    "read back as the person wrote it",
  );
  assert.equal(todo.anchor?.type?.id, "Bug.md");
  await assert.rejects(
    tracker.createTodo("acme/models", {
      title: "x",
      body: "",
      anchor: { ...ANCHOR, type: { id: "Gone.md", name: "Gone" } },
      author: "petra",
      fields: {},
    }),
    (e: unknown) => (e as { code?: string }).code === "todos/unknown-type",
  );
});

test("a template's field actions open the issue's text: a code block or comment the person leaves open hides none", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  for (const description of ["Stack trace:\n```\nat x (y.ts:1)", "Draft:\n\n<!-- left open", "<!--\n/close"]) {
    const todo = await tracker.createTodo("acme/models", {
      title: "Leak",
      body: "",
      anchor: { ...ANCHOR, type: { id: "Security report.md", name: "Security report" } },
      author: "petra",
      fields: { description },
    });
    const issue = issues.at(-1)!;
    assert.equal(issue.confidential, true, `${JSON.stringify(description)}: filed confidential`);
    assert.deepEqual(issue.labels, ["todo", "bpmn:order-to-cash", "security"], JSON.stringify(description));
    assert.equal(issue.state, "opened", JSON.stringify(description));
    assert.equal(todo.body, description, "the person's text read back as written, the actions gone");
  }
});

test("a plain todo's quick actions never run as the platform's bot (no /close, /move or /label of its own)", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const text = "Ask Max.\n/close\n/label ~secret\n/assign @max";
  const todo = await tracker.createTodo("acme/models", { title: "Q", body: text, anchor: ANCHOR, author: "petra" });
  const issue = issues.at(-1)!;
  assert.equal(issue.state, "opened");
  assert.deepEqual(issue.labels, ["todo", "bpmn:order-to-cash"]);
  assert.deepEqual(issue.assignees, []);
  assert.equal(todo.body, text);
  const listed = await tracker.listTodos("acme/models", { notation: "bpmn", id: "order-to-cash" });
  assert.equal(listed.find((t) => t.id === todo.id)?.body, text);
  // the anchor block is a person's text too: an element id or a version is no command,
  // also when it ends the block's HTML comment early
  const q2 = await tracker.createTodo("acme/models", {
    title: "Q2",
    body: "",
    anchor: {
      ...ANCHOR,
      processVersion: "1 -->\n/close",
      elements: [{ id: "Task_a -->\n/label ~secret", name: "A" }],
    },
    author: "petra",
  });
  assert.equal(issues.at(-1)!.state, "opened");
  assert.deepEqual(issues.at(-1)!.labels, ["todo", "bpmn:order-to-cash"]);
  // re-anchoring edits the text, and GitLab runs an edit's quick actions too
  const moved = await tracker.retargetTodo(
    "acme/models",
    todo.id,
    { notation: "bpmn", id: "order-to-cash" },
    { model: "order", file: "processes/x\n/close\n/order.bpmn" },
  );
  assert.equal(moved, "moved");
  const after = issues.find((i) => String(i.iid) === todo.id)!;
  assert.equal(after.state, "opened");
  assert.deepEqual(after.labels, ["todo", "bpmn:order"]);
  assert.equal((await tracker.listTodos("acme/models", { notation: "bpmn", id: "order" }))[0]?.body, text);
  await tracker.retargetTodo(
    "acme/models",
    q2.id,
    { notation: "bpmn", id: "order-to-cash" },
    { model: "order", file: "processes/x -->\n/close\n/label ~secret" },
  );
  const q2After = issues.find((i) => String(i.iid) === q2.id)!;
  assert.equal(q2After.state, "opened", "a path that ends the anchor's comment runs nothing either");
  assert.deepEqual(q2After.labels, ["todo", "bpmn:order"]);
});

/** what a person may write that fooled a guess at GitLab's code blocks (review): a fence
 *  closed by a longer, an indented, a four-backtick or a trailing-space line, an opener
 *  with a backtick in its info string, a ``` inside a ~~~ block or an HTML block, a lone
 *  carriage return; each one followed by lines GitLab reads as a paragraph */
const FOOLED = {
  "longer closer": "```\ncode\n`````\n/close\n/label ~secret\n```",
  "indented closer": "```\ncode\n ```\n/close\n```",
  "four backticks": "```\ncode\n````\n/close\n```",
  "backtick in the info string": "```x`\n/close\n```",
  "trailing spaces": "```\ncode\n```  \n/close\n```",
  "``` inside ~~~": "~~~\n```\n~~~\n/close\n```",
  "HTML block": "<div>\n```\n</div>\n\n/close\n```",
  "carriage return": "Note\n\r/close\r\n/label ~secret",
};

test("a person's text runs no quick action however it opens and closes its code blocks", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  for (const [name, text] of Object.entries(FOOLED)) {
    const todo = await tracker.createTodo("acme/models", { title: name, body: text, anchor: ANCHOR, author: "petra" });
    const issue = issues.at(-1)!;
    assert.equal(issue.state, "opened", `${name}: not closed`);
    assert.deepEqual(issue.labels, ["todo", "bpmn:order-to-cash"], `${name}: no label of its own`);
    assert.equal(todo.body, text.replace(/\r\n?/g, "\n"), `${name}: read back as written (GitLab's line ends)`);
  }
});

test("a todo saved again from GitLab's rich text editor runs none of its lines and keeps its anchor and its text", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const text = "Ask Max.\n/label ~secret\n\n /close\n\n\t/assign @max\n\n```\n/in code\n```";
  // a model of its own: the todo stays open, and no other test lists it
  const anchor = { ...ANCHOR, model: "edited", file: "processes/edited.bpmn" };
  const todo = await tracker.createTodo("acme/models", { title: "Q", body: text, anchor, author: "petra" });
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  // a person opens the issue on the GitLab, in its rich text editor, and saves it
  const saved = richTextSave(String(issue.description));
  assert.match(saved, /^<!--bpm/m, "the editor's own form of the anchor");
  const put = await fetch(`${base}/api/v4/projects/acme%2Fmodels/issues/${todo.id}`, {
    method: "PUT",
    headers: { "private-token": TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ description: saved }),
  });
  assert.equal(put.status, 200);
  assert.deepEqual(issue.ran ?? [], [], "no escaped line ran, its blanks gone");
  assert.deepEqual([issue.state, issue.labels, issue.assignees], ["opened", ["todo", "bpmn:edited"], []]);
  const listed = await tracker.listTodos("acme/models", { notation: "bpmn", id: "edited" });
  const back = listed.find((t) => t.id === todo.id);
  assert.deepEqual(back?.anchor, {
    notation: "bpmn",
    model: "edited",
    file: "processes/edited.bpmn",
    elements: [{ id: "Task_a", name: "A" }],
    processVersion: null,
  });
  assert.equal(back?.author, "petra");
  assert.equal(
    back?.body,
    "Ask Max. /label ~secret\n\n/close\n\n/assign @max\n\n```\n/in code\n```",
    "as the person wrote it, as Markdown showed it (a paragraph's lines one line), no word joiner left",
  );
  // and a rename re-anchors it: the editor's form of the block is found and replaced
  assert.equal(
    await tracker.retargetTodo(
      "acme/models",
      todo.id,
      { notation: "bpmn", id: "edited" },
      { model: "edited-again", file: "processes/edited-again.bpmn" },
    ),
    "moved",
  );
  assert.deepEqual(issue.ran ?? [], []);
  const moved = (await tracker.listTodos("acme/models", { notation: "bpmn", id: "edited-again" })).find(
    (t) => t.id === todo.id,
  );
  assert.equal(moved?.anchor?.file, "processes/edited-again.bpmn");
  assert.equal(moved?.body, back?.body);
});

test("issueDescription: no line starts with / but the template's field actions, which open the text", () => {
  const template = parseGitLabTemplate({ key: "S", content: TEMPLATES["Security report"]! });
  assert.deepEqual(template.quickActions, ["/confidential", "/label ~security"]);
  const fragments = [
    "/close",
    "```",
    "````",
    "~~~",
    " ```",
    "```x`",
    "<!--",
    "-->",
    "<div>",
    "",
    "\r/move a/b",
    "\\/x",
    " /own",
  ];
  const texts = [...Object.values(FOOLED), "Stack trace:\n```\nat x", "Draft:\n\n<!-- left open"];
  for (const a of fragments) for (const b of fragments) for (const c of fragments) texts.push([a, b, c].join("\n"));
  for (const text of texts) {
    const body = todoBody({ body: text, anchor: ANCHOR, author: "petra" });
    const plain = issueDescription(body, undefined);
    assert.ok(!/^[ \t]*\//m.test(plain), `${JSON.stringify(text)}: no line GitLab could run, nor its rich text editor`);
    assert.ok(!plain.includes("\r"), `${JSON.stringify(text)}: no carriage return, GitLab drops them`);
    const filed = issueDescription(body, template);
    assert.ok(filed.startsWith("/confidential\n/label ~security\n\n"), "the template's actions, a paragraph first");
    assert.equal(filed.slice("/confidential\n/label ~security\n\n".length), plain);
    // every text reads back as written, a line of the person's own that starts with ` /` too
    const asWritten = text
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    assert.equal(unescapeQuickActions(parseBody(plain)), asWritten, `${JSON.stringify(text)}: read back`);
  }
});

test("escapeQuickActions: a word joiner before every line's leading /, after its blanks, in a code block too, GitLab's line ends", () => {
  const text = "a\n/close\n```js\n/in code\n```\n/after\n  /indented\n\t/tab\n\\/own\n /own\nx /y\n/unclosed\r\n/x\r/y";
  const escaped = escapeQuickActions(text);
  const WJ = "\u2060";
  assert.equal(
    escaped,
    `a\n${WJ}/close\n\`\`\`js\n${WJ}/in code\n\`\`\`\n${WJ}/after\n  ${WJ}/indented\n\t${WJ}/tab\n\\/own\n ${WJ}/own\nx /y\n` +
      `${WJ}/unclosed\n${WJ}/x\n${WJ}/y`,
  );
  assert.equal(unescapeQuickActions(escaped), text.replace(/\r\n?/g, "\n"), "as written, GitLab's line ends");
  assert.equal(escapeQuickActions(escaped), escaped, "escaping an escaped text again (a re-anchor) changes nothing");
  assert.equal(
    unescapeQuickActions(`Ask Max. ${WJ}/label ~x`),
    "Ask Max. /label ~x",
    "an escaped line GitLab's rich text editor joined to the line before it",
  );
});

test("a template's quick actions are told from its code examples by CommonMark's fences; linear", () => {
  const actions = (content: string): string[] => parseGitLabTemplate({ key: "t", content }).quickActions;
  assert.deepEqual(actions("```\n/label ~a\n```\n/label ~b"), ["/label ~b"]);
  assert.deepEqual(actions("````\n/label ~a\n```\n/label ~b\n````\n/label ~c"), ["/label ~c"], "closed by four");
  assert.deepEqual(actions("~~~\n/label ~a\n```\n~~~\n/label ~b"), ["/label ~b"], "``` inside ~~~ is code");
  assert.deepEqual(actions("```x`\n/label ~a\n```"), ["/label ~a"], "no fence: a backtick in its info string");
  assert.deepEqual(actions("    ```\n/label ~a\n```"), ["/label ~a"], "indented four: no fence");
  assert.deepEqual(actions("```\n/label ~a\n``` x\n/label ~b"), ["/label ~a", "/label ~b"], "unclosed: hides nothing");
  assert.deepEqual(actions("/label ~a\r/confidential"), ["/label ~a", "/confidential"], "GitLab's line ends");
  const started = performance.now();
  // openers no closing fence is long enough for, then fences that close each other
  actions(`${"`````x\n".repeat(100_000)}${"```\n/label ~a\n".repeat(100_000)}`);
  assert.ok(performance.now() - started < 2000, "one pass, not a search per opening line");
});

test("commitEmail: GitLab's private commit email, <id>-<username>@users.noreply.<the host GitLab names itself by>", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const named = (): string[] => info.mock.calls.map((call) => String(call.arguments[0]));
  const provider = createGitLabProvider({ baseUrl: base });
  assert.equal(await provider.commitEmail!(TOKEN, "petra"), "2-petra@users.noreply.gitlab.example");
  assert.equal(
    await provider.commitEmail!(TOKEN, "Petra"),
    "2-petra@users.noreply.gitlab.example",
    "GitLab's spelling",
  );
  assert.equal(
    await provider.commitEmail!(TOKEN, "nobody"),
    "nobody@users.noreply.127.0.0.1",
    "a user GitLab does not know: an address that names nobody",
  );
  // GitLab keeps the hostname it was installed with: the log names the one derived, once
  // each, so an operator sees it differ from the GitLab's own after a move
  assert.equal(named().length, 2, "users.noreply.gitlab.example and users.noreply.127.0.0.1, once each");
  assert.match(
    named()[0]!,
    /private commit emails at users\.noreply\.gitlab\.example; set GITLAB_COMMIT_EMAIL_HOSTNAME/,
  );
  assert.match(named()[1]!, /at users\.noreply\.127\.0\.0\.1;/);
  const custom = createGitLabProvider({ baseUrl: base, commitEmailHostname: "noreply.acme.example" });
  assert.equal(await custom.commitEmail!(TOKEN, "petra"), "2-petra@noreply.acme.example");
  assert.equal(named().length, 2, "a configured hostname is the operator's own: nothing to name");
  await assert.rejects(provider.commitEmail!("glpat-revoked", "petra"), /401/);
});

test("a release on the GitLab: the commit is the person's under their private commit email, the merge request opened", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { release } = await import("../src/release.ts");
  const root = mkdtempSync(join(tmpdir(), "designiq-gitlab-release-"));
  const origin = join(root, "origin.git");
  const workspace = join(root, "workspace");
  const id = ["-c", "user.name=t", "-c", "user.email=t@test"];
  await runGit(["init", "--bare", "-b", "main", origin]);
  await runGit(["clone", origin, workspace]);
  mkdirSync(join(workspace, "processes"), { recursive: true });
  writeFileSync(join(workspace, "designiq.yml"), "models: processes\n");
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v1/>");
  await runGit(["-C", workspace, "add", "--all"]);
  await runGit(["-C", workspace, ...id, "commit", "-m", "initial"]);
  await runGit(["-C", workspace, "push", "origin", "main"]);
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v2/>");
  process.env.LIVE_PUSH_URL_OVERRIDE = origin;
  try {
    const result = await release(
      {
        workspaces: {
          ensure: async () => workspace,
          changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" }],
        },
        connectionSource: { cloneToken: async () => TOKEN },
      },
      {
        id: "s1",
        user: { login: "petra-gh", name: "Petra Pilot", avatarUrl: null, provider: "oidc", gitlabLogin: "petra" },
        createdAt: Date.now(),
      },
      createGitLabSource({ baseUrl: base, token: TOKEN }).providerFor!(GITLAB_CONNECTION_REF)!,
      {
        fullName: "acme/models",
        defaultBranch: "main",
        private: true,
        avatarUrl: null,
        installationId: GITLAB_CONNECTION_REF,
        suspended: false,
      },
      "order",
    );
    assert.equal(result.pr, `${base}/acme/models/-/merge_requests/7`);
    const description = String(mergeRequests.at(-1)!.description);
    assert.match(description, /, by @petra\.\n/, "the releaser by their GitLab name, never the GitHub one");
    assert.doesNotMatch(description, /@petra-gh/);
    const { stdout } = await runGit(["-C", origin, "log", "-1", "--format=%an <%ae>%n%B", result.branch]);
    assert.match(stdout, /^Petra Pilot <2-petra@users\.noreply\.gitlab\.example>\n/);
    assert.match(stdout, /Co-authored-by: Petra Pilot <2-petra@users\.noreply\.gitlab\.example>/);
    assert.doesNotMatch(stdout, /users\.noreply\.gitlab\.com/, "never the address of another GitLab");
  } finally {
    delete process.env.LIVE_PUSH_URL_OVERRIDE;
  }
});

/** GitLab's default issue_closing_pattern (config/initializers/1_settings.rb), for `#<n>` */
const GITLAB_CLOSING =
  /\b(?:[Cc]los(?:e[sd]?|ing)|[Ff]ix(?:e[sd]|ing)?|[Rr]esolv(?:e[sd]?|ing)|[Ii]mplement(?:s|ed|ing)?):? +(?:issues? +)?#\d/;

test("a release on the GitLab: a test case name, a model's text and the title act on nothing there, and the merge request names the releaser as GitLab knows them", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { releaseFiles } = await import("../src/release.ts");
  const root = mkdtempSync(join(tmpdir(), "designiq-gitlab-release-text-"));
  const origin = join(root, "origin.git");
  const workspace = join(root, "workspace");
  const id = ["-c", "user.name=t", "-c", "user.email=t@test"];
  /** a decision whose threshold moves, and a column whose label and expression a person wrote */
  const dmn = (threshold: string, label: string, expression: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_rabatt" name="Rabatt" namespace="http://bpmiq.dev/dmn/rabatt">
  <decision id="rabatt" name="Rabatt">
    <decisionTable id="DT_rabatt" hitPolicy="FIRST">
      <input id="Input_1" label="Bestellwert">
        <inputExpression id="IE_1" typeRef="number"><text>bestellwert</text></inputExpression>
      </input>
      <input id="Input_2" label="${label}">
        <inputExpression id="IE_2" typeRef="string"><text>${expression}</text></inputExpression>
      </input>
      <output id="Output_1" name="rabatt" typeRef="number" />
      <rule id="Rule_gross">
        <inputEntry id="e1"><text>&gt;= ${threshold}</text></inputEntry>
        <inputEntry id="e2"><text>-</text></inputEntry>
        <outputEntry id="e3"><text>10</text></outputEntry>
      </rule>
      <rule id="Rule_klein">
        <inputEntry id="e4"><text>-</text></inputEntry>
        <inputEntry id="e5"><text>-</text></inputEntry>
        <outputEntry id="e6"><text>0</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;
  const caseName = "Big order, ask @max: fixes #12\n\n/label ~secret\n/assign @max\n/merge\n\n| end |";
  await runGit(["init", "--bare", "-b", "main", origin]);
  await runGit(["clone", origin, workspace]);
  mkdirSync(join(workspace, "processes"), { recursive: true });
  writeFileSync(join(workspace, "designiq.yml"), "models: processes\n");
  writeFileSync(join(workspace, "processes", "rabatt.dmn"), dmn("1000", "Kanal", "kanal"));
  writeFileSync(
    join(workspace, "processes", "rabatt.tests.yaml"),
    `decision: rabatt\ncases:\n  - name: ${JSON.stringify(caseName)}\n    given: { bestellwert: 500 }\n`,
  );
  await runGit(["-C", workspace, "add", "--all"]);
  await runGit(["-C", workspace, ...id, "commit", "-m", "initial"]);
  await runGit(["-C", workspace, "push", "origin", "main"]);
  // the person's edit: the threshold moves, the column's label mentions and closes, its
  // expression (no valid FEEL: the analysis quotes it) carries quick actions on lines of their own
  writeFileSync(
    join(workspace, "processes", "rabatt.dmn"),
    dmn("100", "Order value @max, closes #13", "bestellwert ??\n\n/approve\n/target_branch elsewhere\n\nend"),
  );
  process.env.LIVE_PUSH_URL_OVERRIDE = origin;
  const opened = mergeRequests.length;
  try {
    const result = await releaseFiles(
      {
        workspaces: {
          ensure: async () => workspace,
          changedFiles: async () => [{ path: "processes/rabatt.dmn", status: "modified" }],
          fileAtCommit: async (_repo, path, ref) =>
            (await runGit(["-C", workspace, "show", `${ref}:${path}`]).catch(() => null))?.stdout ?? null,
        },
        connectionSource: { cloneToken: async () => TOKEN },
      },
      {
        id: "s1",
        // the name is the IdP's, which the person may edit: it closes, adds lines, names an address
        user: {
          login: "petra-gh",
          name: "Petra Pilot, fixes #15\nCloses #16 <max@evil.example>",
          avatarUrl: null,
          provider: "oidc",
          gitlabLogin: "petra",
        },
        createdAt: Date.now(),
      },
      createGitLabSource({ baseUrl: base, token: TOKEN }).providerFor!(GITLAB_CONNECTION_REF)!,
      {
        fullName: "acme/models",
        defaultBranch: "main",
        private: true,
        avatarUrl: null,
        installationId: GITLAB_CONNECTION_REF,
        suspended: false,
      },
      { files: ["processes/rabatt.dmn"], title: "Rabatt: resolves #14\n/label ~secret @max" },
    );
    assert.equal(result.pr, `${base}/acme/models/-/merge_requests/7`);
    assert.equal(mergeRequests.length, opened + 1);
    const mr = mergeRequests.at(-1)!;
    assert.deepEqual(mr.ran, [], "no line of the case name or the model ran as the token's bot");
    assert.deepEqual([mr.labels, mr.assignees], [[], []]);
    const description = String(mr.description);
    assert.match(description, /## Decision impact/);
    assert.match(
      description,
      /\| `Big order, ask @max: fixes\u00a0#12 {2}\/label ~secret \/assign @max \/merge {2}\\\| end \\\|` \| `0` \| `10` \|/,
      "the case name in one table cell: one line, its pipes escaped, its closing keyword inert",
    );
    assert.match(
      description,
      /- ❌ `input column 'Order value @max, closes\u00a0#13': 'bestellwert \?\? {2}\/approve /,
      "the model's text too, in a code span",
    );
    assert.doesNotMatch(outsideCode(description), /@max/, "no mention outside a code span");
    assert.doesNotMatch(description, GITLAB_CLOSING, "no closing keyword GitLab reads, in code or not");
    assert.match(description, /, by @petra\.\n/, "the releaser by their GitLab name, never the GitHub one");
    assert.doesNotMatch(description, /@petra-gh/);
    assert.equal(
      mr.title,
      "release: `Rabatt: resolves\u00a0#14 /label ~secret @max`",
      "one line, no mention, closes nothing",
    );
    const { stdout } = await runGit(["-C", origin, "log", "-1", "--format=%s", result.branch]);
    assert.equal(
      stdout.trim(),
      String(mr.title),
      "the commit says the same, which GitLab reads for closing keywords too",
    );
    // the releaser's name in the commit: one line, closing nothing, no address of its own
    const commit = (await runGit(["-C", origin, "log", "-1", "--format=%an <%ae>%n%B", result.branch])).stdout;
    const name = "Petra Pilot, fixes\u00a0#15 Closes\u00a0#16 max@evil.example";
    assert.ok(commit.startsWith(`${name} <2-petra@users.noreply.gitlab.example>\n`), commit);
    assert.ok(commit.includes(`\nReleased by ${name} (@petra) from the live workspace.\n`), commit);
    assert.ok(commit.includes(`\nCo-authored-by: ${name} <2-petra@users.noreply.gitlab.example>\n`), commit);
    assert.doesNotMatch(commit, GITLAB_CLOSING, "no closing keyword in the whole message");
    assert.doesNotMatch(commit, /^Closes/m, "no line of its own");
  } finally {
    delete process.env.LIVE_PUSH_URL_OVERRIDE;
  }
});

test("composeSources: each repository to its connection; a failed GitLab listing keeps its repositories, a failed GitHub one fails the sync", async () => {
  const github: RepoConnectionSource = {
    id: "github-app",
    canEnumerate: true,
    listConnectedRepos: async () => ({
      repos: [{ fullName: "acme/gh", defaultBranch: "main", private: true, avatarUrl: null, connectionRef: 42 }],
      knownRefs: new Set([42]),
      enumeratedRefs: new Set([42]),
      suspendedRefs: new Set(),
    }),
    cloneToken: async (ref) => `gh-${ref}`,
    connectUrl: () => "https://github.com/apps/x/installations/new",
    verifyWebhook: () => ({ authentic: false, membershipChanged: false }),
    checkUserPermission: async () => "admin",
  };
  const gitlab = createGitLabSource({ baseUrl: base, token: TOKEN });
  const both = composeSources(github, [
    { source: gitlab, owns: (ref) => ref === GITLAB_CONNECTION_REF, fixedRefs: [GITLAB_CONNECTION_REF] },
  ]);
  const snap = await both.listConnectedRepos();
  assert.deepEqual(snap.repos.map((r) => r.fullName).sort(), ["acme/gh", "acme/models", "other/notes"]);
  assert.equal(await both.cloneToken(42), "gh-42");
  assert.equal(await both.cloneToken(GITLAB_CONNECTION_REF), TOKEN);
  assert.equal(await both.checkUserPermission!(GITLAB_CONNECTION_REF, "max", "acme/models"), "read");
  assert.equal(await both.checkUserPermission!(42, "max", "acme/gh"), "admin");
  assert.equal(both.gitBaseUrl!(GITLAB_CONNECTION_REF), base);
  assert.equal(both.gitBaseUrl!(42), undefined, "GitHub keeps the host's default");
  assert.equal(both.providerFor!(GITLAB_CONNECTION_REF)?.id, "gitlab");

  const gitlabDown = composeSources(github, [
    {
      source: createGitLabSource({ baseUrl: "http://127.0.0.1:1", token: TOKEN }),
      owns: (ref) => ref === -1,
      fixedRefs: [-1],
    },
  ]);
  const partial = await gitlabDown.listConnectedRepos();
  assert.ok(partial.knownRefs.has(-1) && !partial.enumeratedRefs.has(-1), "known, not enumerated: nothing pruned");
  const githubDown = composeSources({ ...github, listConnectedRepos: () => Promise.reject(new Error("down")) }, [
    { source: gitlab, owns: (ref) => ref === -1, fixedRefs: [-1] },
  ]);
  await assert.rejects(githubDown.listConnectedRepos(), /down/);
});

test("registry: a name GitHub and the GitLab both list stays with the connection that has it, also while that one fails (review)", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { RepoRegistry } = await import("../src/repos/registry.ts");
  const row = (fullName: string, ref: number) => ({
    fullName,
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    connectionRef: ref,
  });
  let gitlabUp = true;
  const composed: RepoConnectionSource = {
    id: "both",
    canEnumerate: true,
    listConnectedRepos: async () => ({
      repos: [row("acme/models", 42), ...(gitlabUp ? [row("acme/models", -1), row("acme/flows", -1)] : [])],
      knownRefs: new Set([42, -1]),
      enumeratedRefs: new Set(gitlabUp ? [42, -1] : [42]),
      suspendedRefs: new Set(),
    }),
    cloneToken: async () => undefined,
    connectUrl: () => undefined,
    verifyWebhook: () => undefined,
  };
  const db = new DatabaseSync(":memory:");
  // the GitLab had acme/models first
  db.exec(`CREATE TABLE repos (full_name TEXT PRIMARY KEY, default_branch TEXT NOT NULL, private INTEGER NOT NULL DEFAULT 1,
    avatar_url TEXT, installation_id INTEGER, suspended INTEGER NOT NULL DEFAULT 0)`);
  db.prepare("INSERT INTO repos (full_name, default_branch, installation_id) VALUES ('acme/models', 'main', -1)").run();
  const registry = new RepoRegistry(db, composed, undefined);
  await registry.sync();
  assert.equal(registry.get("acme/models")?.installationId, -1, "the GitLab keeps it");
  gitlabUp = false;
  await registry.sync();
  assert.equal(registry.get("acme/models")?.installationId, -1, "never moved to GitHub while the GitLab fails to list");
  assert.equal(registry.get("acme/flows")?.installationId, -1, "nor pruned");
  // a fresh name both list: the first lister (GitHub, the primary) takes it
  const fresh = new RepoRegistry(new DatabaseSync(":memory:"), composed, undefined);
  gitlabUp = true;
  await fresh.sync();
  assert.equal(fresh.get("acme/models")?.installationId, 42);
});
