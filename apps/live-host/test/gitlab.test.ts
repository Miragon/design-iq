/**
 * The GitLab connector (src/adapters/gitlab/) against an in-process stub of the
 * GitLab API v4, and the composed source (src/repos/sources.ts) that routes each
 * repository to its connection. Checked against a real GitLab CE too (the PR says
 * how); this suite runs offline.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { createGitHubIssueTracker } from "../src/adapters/github/issues.ts";
import { issueDescription, parseGitLabTemplate } from "../src/adapters/gitlab/issue-templates.ts";
import { createGitLabIssueTracker, undoEditorEscapes } from "../src/adapters/gitlab/issues.ts";
import { createGitLabProvider, gitlabReason } from "../src/adapters/gitlab/provider.ts";
import { escapeQuickActions, unescapeQuickActions } from "../src/adapters/gitlab/quick-actions.ts";
import {
  createGitLabSource,
  GITLAB_CONNECTION_REF,
  GitLabTokenRefused,
  pendingDeletion,
  permissionOf,
} from "../src/adapters/gitlab/source.ts";
import { parseBody, todoBody } from "../src/domain/todo-body.ts";
import { DefiniteDenial, type RepoConnectionSource } from "../src/ports/connection-source.ts";
import { GitHostError, hostPerson } from "../src/ports/git-provider.ts";
import { composeSources } from "../src/repos/sources.ts";
import { cpuMs } from "./cpu-time.ts";
import { outsideCode } from "./outside-code.ts";
import { tempDir } from "./temp-dir.ts";

const TOKEN = "glpat-test";
const requests: Array<{ method: string; url: string; body: string; token: string }> = [];
const issues: Array<Record<string, unknown>> = [];
/** the merge requests opened on the stub, each with the quick actions its description ran */
const mergeRequests: Array<Record<string, unknown>> = [];
let base = "";
/** what the next merge request POST answers (absent: it is opened) */
let mrAnswer: { status: number; body: unknown; headers?: Record<string, string> } | undefined;
/** answers the next merge request POSTs take first, one each */
const mrAnswerQueue: Array<{ status: number; body: unknown }> = [];
/** open merge requests of earlier releases on acme/models, by the token's bot (user 99) */
const earlierMrs: Array<{ iid: number; source_branch: string; files: string[]; state: string; notes: string[] }> = [];
/** projects the listing's second page carries besides other/notes */
let moreProjects: Array<Record<string, unknown>> = [];
/** project id → the content files its default branch has (HEAD …/repository/files/<name>) */
const contentFiles: Record<string, string[]> = { "1": ["designiq.yml"], "3": ["bpmiq.yml"] }; // legacy-name-ok
/** what HEAD …/repository/files answers instead, per project id */
const fileAnswer: Record<string, number> = {};
let fileReads = 0;
/** what GET /personal_access_tokens/self answers for TOKEN */
let tokenSelf: { status: number; body: unknown } = {
  status: 200,
  body: {
    id: 14,
    name: "designiq",
    revoked: false,
    active: true,
    scopes: ["api"],
    user_id: 99,
    expires_at: "2027-01-29",
  },
};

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

/** the GitLab's users by id: the username each has now, their state, whether they are a bot
 *  (an access token's) or an internal account (the ghost user, which GitLab names no bot) */
const glUsers: Record<number, { username: string; state: string; bot?: boolean; internal?: boolean }> = {
  2: { username: "petra", state: "active" },
  3: { username: "max", state: "active" },
  4: { username: "blocked.bea", state: "blocked" },
  5: { username: "group_4_bot_5f2c0a", state: "active", bot: true },
  6: { username: "ghost", state: "active", internal: true },
  8: { username: "rena", state: "active" },
  10: { username: "dormant.dora", state: "deactivated" },
};
/** answers the next user listings (GET /users) take first, one each */
const usersAnswerQueue: Array<{ status: number; body: unknown }> = [];
/** what members/all answers for a user id instead of the membership */
const memberAnswer: Record<string, { status: number; body: unknown }> = {};
/** the user lookups a test's requests made: the listing by a username, GET /users/:id */
const userLookups = (from: number) =>
  requests
    .slice(from)
    .map((r) => r.url.replace(/^\/api\/v4/, ""))
    .filter((url) => /^\/users(?:\?|\/\d)/.test(url));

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
  // a token without the rights for this (GitLab's 403): a definite no
  if (token === "glpat-noscope") return reply(res, 403, { error: "insufficient_scope" });
  if (token !== TOKEN) {
    return reply(res, 401, {
      error: "invalid_token",
      error_description: "Token was revoked. You have to re-authorize from the user.",
    });
  }
  const url = new URL(req.url ?? "/", "http://stub");
  const path = url.pathname.replace(/^\/api\/v4/, "");
  if (path === "/personal_access_tokens/self") return reply(res, tokenSelf.status, tokenSelf.body);
  if (path === "/user") return reply(res, 200, { id: 99, username: "group_4_bot" });
  const file = /^\/projects\/(\d+)\/repository\/files\/([^/]+)$/.exec(path);
  if (file && req.method === "HEAD") {
    fileReads++;
    const answer = fileAnswer[file[1]!];
    if (answer) return reply(res, answer, {});
    const has = (contentFiles[file[1]!] ?? []).includes(decodeURIComponent(file[2]!));
    return reply(res, has ? 200 : 404, {});
  }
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
        : [
            {
              id: 3,
              path_with_namespace: "other/notes",
              default_branch: "main",
              visibility: "public",
              avatar_url: null,
            },
            ...moreProjects,
          ];
    return reply(res, 200, rows, page === "1" ? { "x-next-page": "2" } : {});
  }
  if (path === "/users") {
    const queued = usersAnswerQueue.shift();
    if (queued) return reply(res, queued.status, queued.body);
    // GitLab finds a username in any case and answers with its own spelling; web_url
    // carries the host GitLab names itself by (its external URL, not the API's address).
    // As GitLab CE 19.6 answers a token that is no administrator's: no blocked or banned
    // user, no `bot` field; `humans=true` leaves out the bots and the internal accounts
    const name = url.searchParams.get("username")?.toLowerCase() ?? "";
    const humans = url.searchParams.get("humans") === "true";
    const found = Object.entries(glUsers).filter(
      ([, u]) =>
        u.username.toLowerCase() === name &&
        u.state !== "blocked" &&
        u.state !== "banned" &&
        !(humans && (u.bot || u.internal)),
    );
    return reply(
      res,
      200,
      found.map(([id, u]) => ({
        id: Number(id),
        username: u.username,
        state: u.state,
        web_url: `https://gitlab.example:8443/${u.username}`,
      })),
    );
  }
  const glUser = /^\/users\/(\d+)$/.exec(path);
  if (glUser) {
    // GET /users/:id: a bot says so, a blocked user too; the ghost user is no bot
    const u = glUsers[Number(glUser[1])];
    return u
      ? reply(res, 200, { id: Number(glUser[1]), username: u.username, state: u.state, bot: u.bot === true })
      : reply(res, 404, { message: "404 User Not Found" });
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
  // acme/models, and acme/team-1 to acme/team-8 with the same members
  const member = /^\/projects\/acme%2F(?:models|team-[1-8])\/members\/all\/(\d+)$/.exec(path);
  if (member) {
    const answer = memberAnswer[member[1]!];
    if (answer) return reply(res, answer.status, answer.body);
    // as GitLab CE 19.6 answers (UserBasic and the role): a blocked or deactivated user with
    // their state; a bot (an access token's) and the ghost user an administrator added as
    // active as anyone; a deleted user not at all
    const levels: Record<string, number> = {
      "2": 30,
      "3": 20,
      "4": 30,
      "5": 40,
      "6": 30,
      "8": 30,
      "9": 30,
      "10": 30,
    };
    const level = levels[member[1]!];
    const u = glUsers[Number(member[1])];
    return level && u
      ? reply(res, 200, {
          id: Number(member[1]),
          username: u.username,
          state: u.state,
          web_url: `https://gitlab.example:8443/${u.username}`,
          access_level: level,
        })
      : reply(res, 404, { message: "404 Not found" });
  }
  if (path === "/projects/acme%2Fmodels/merge_requests" && req.method === "POST") {
    const queued = mrAnswerQueue.shift();
    if (queued) return reply(res, queued.status, queued.body);
    if (mrAnswer) return reply(res, mrAnswer.status, mrAnswer.body, mrAnswer.headers);
    const input = JSON.parse(body) as { title: string; description: string; source_branch: string };
    const mr: Record<string, unknown> = {
      title: input.title,
      source_branch: input.source_branch,
      state: "opened",
      labels: [],
      assignees: [],
      ran: [],
    };
    mr.description = runQuickActions(mr, input.description);
    mergeRequests.push(mr);
    return reply(res, 201, { iid: 7, web_url: `${base}/acme/models/-/merge_requests/7` });
  }
  if (path === "/projects/acme%2Fmodels/merge_requests" && req.method === "GET" && url.searchParams.has("author_id")) {
    const mine = url.searchParams.get("author_id") === "99" && url.searchParams.get("state") === "opened";
    return reply(
      res,
      200,
      mine
        ? earlierMrs
            .filter((mr) => mr.state === "opened")
            .map((mr) => ({
              iid: mr.iid,
              web_url: `${base}/acme/models/-/merge_requests/${mr.iid}`,
              source_branch: mr.source_branch,
              target_branch: "main",
            }))
        : [],
    );
  }
  if (path === "/projects/acme%2Fmodels/repository/compare") {
    // a merge request's own diff is computed after it is opened; the compare of its
    // branch is there at once
    const compared = earlierMrs.find((mr) => mr.source_branch === url.searchParams.get("to"));
    const known = compared && url.searchParams.get("from") === "main";
    return reply(res, known ? 200 : 404, {
      diffs: known ? compared.files.map((f) => ({ old_path: f, new_path: f })) : [],
    });
  }
  const earlier = /^\/projects\/acme%2Fmodels\/merge_requests\/(\d+)(\/notes)?$/.exec(path);
  const earlierMr = earlier ? earlierMrs.find((mr) => mr.iid === Number(earlier[1])) : undefined;
  if (earlierMr && !earlier![2] && req.method === "GET") {
    return reply(res, 200, { iid: earlierMr.iid, state: earlierMr.state });
  }
  if (earlierMr && earlier![2] === "/notes" && req.method === "POST") {
    earlierMr.notes.push((JSON.parse(body) as { body: string }).body);
    return reply(res, 201, { id: 1 });
  }
  if (earlierMr && !earlier![2] && req.method === "PUT") {
    if ((JSON.parse(body) as { state_event?: string }).state_event === "close") earlierMr.state = "closed";
    return reply(res, 200, { iid: earlierMr.iid });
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
  assert.match(
    requests.findLast((r) => r.url.includes("/projects?"))!.url,
    /[?&]active=true(?:&|$)/,
    "GitLab is asked for active projects only (neither archived nor pending deletion)",
  );
});

test("listConnectedRepos: only content repositories, none pending deletion; a project GitLab cannot be asked about stays", async (t) => {
  moreProjects = [
    // a code project in the same group: no designiq.yml
    { id: 4, path_with_namespace: "acme/code", default_branch: "main", visibility: "private", avatar_url: null },
    // an empty project: no default branch, no file
    { id: 5, path_with_namespace: "acme/empty", default_branch: null, visibility: "private", avatar_url: null },
    // deleted in GitLab, kept for its delayed deletion (an older GitLab ignores `active`)
    {
      id: 6,
      path_with_namespace: "acme/gl-extra-deletion_scheduled-6",
      default_branch: "main",
      visibility: "private",
      avatar_url: null,
      marked_for_deletion_at: "2026-11-30",
    },
    // in a group whose deletion is scheduled
    {
      id: 7,
      path_with_namespace: "old-deletion_scheduled-33/flows",
      default_branch: "main",
      visibility: "private",
      avatar_url: null,
    },
    // a content repository whose file GitLab could not be asked about
    { id: 8, path_with_namespace: "acme/flaky", default_branch: "main", visibility: "private", avatar_url: null },
  ];
  Object.assign(contentFiles, { "4": [], "6": ["designiq.yml"], "7": ["designiq.yml"], "8": ["designiq.yml"] });
  t.after(() => {
    moreProjects = [];
    delete fileAnswer["8"];
  });
  let clock = 1_000_000;
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, now: () => clock });
  const names = async () => (await src.listConnectedRepos()).repos.map((r) => r.fullName);
  assert.deepEqual(await names(), ["acme/models", "other/notes", "acme/flaky"], "designiq.yml, the legacy name too");
  // a yes is reused for an hour: a sync of many projects stays cheap; a no is asked again
  const reads = fileReads;
  assert.deepEqual(await names(), ["acme/models", "other/notes", "acme/flaky"]);
  assert.equal(fileReads - reads, 2, "only acme/code asked again (designiq.yml, then the legacy name)");
  // a code project that gains a designiq.yml shows up with the next sync (GitLab does not
  // move its last activity for the push at once: nothing of it may wait)
  contentFiles["4"] = ["designiq.yml"];
  assert.ok((await names()).includes("acme/code"));
  // GitLab cannot be asked (a 500): the last answer stands, a failure never takes a repository away
  fileAnswer["8"] = 500;
  clock += 2 * 60 * 60_000;
  assert.ok((await names()).includes("acme/flaky"));
  assert.equal(pendingDeletion({ path_with_namespace: "acme/x-deletion_scheduled-12" }), true);
  assert.equal(pendingDeletion({ path_with_namespace: "acme-deletion_scheduled-4/sub/x" }), true);
  assert.equal(pendingDeletion({ path_with_namespace: "acme/deletion_scheduled" }), false);
  assert.equal(pendingDeletion({ path_with_namespace: "acme/x", marked_for_deletion_on: "2026-12-07" }), true);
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
  // a token GitLab refuses (401) says nothing about petra: no answer, never a definite no
  const revoked = createGitLabSource({ baseUrl: base, token: "glpat-revoked" });
  await assert.rejects(revoked.checkUserPermission!(ref, "petra", "acme/models"), (e) => {
    assert.ok(e instanceof GitLabTokenRefused && !(e instanceof DefiniteDenial), String(e));
    assert.match(String(e), /GITLAB_TOKEN/);
    return true;
  });
  // a token GitLab takes but whose rights do not reach (403): a definite no
  const noScope = createGitLabSource({ baseUrl: base, token: "glpat-noscope" });
  await assert.rejects(noScope.checkUserPermission!(ref, "petra", "acme/models"), DefiniteDenial);
  assert.deepEqual([50, 40, 30, 20, 10, 0].map(permissionOf), ["admin", "maintain", "write", "read", "read", "none"]);
});

/** a person signed in with LIVE_OIDC_GITLAB_ID_CLAIM: their designIQ login (an Entra ID
 *  object id) and the GitLab user id their token carries */
const byGitLabId = (gitlabId: number | null) => ({
  login: "11111111-2222-4333-8444-555555555555",
  name: "Somebody",
  avatarUrl: null,
  provider: "oidc",
  gitlabId,
});

test("checkUserPermission by the GitLab user id: the membership first, then GitLab's word that the account is a person's; never GET /users/:id", async () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  const ref = GITLAB_CONNECTION_REF;
  const check = (gitlabId: number | null, repo = "acme/models") =>
    src.checkUserPermission!(ref, "11111111-2222-4333-8444-555555555555", repo, byGitLabId(gitlabId));
  const before = requests.length;
  assert.equal(await check(2), "write", "petra, a Developer, by their id");
  const asked = requests.slice(before).map((r) => r.url.replace(/^\/api\/v4/, ""));
  assert.deepEqual(asked, [
    // the membership names the user of the id now (username, state, role), then GitLab's
    // listing of people says the account is a person's
    "/projects/acme%2Fmodels/members/all/2",
    "/users?username=petra&humans=true",
  ]);
  assert.ok(!asked.some((url) => url.includes("11111111")), "the designIQ login is never taken for a GitLab username");
  assert.equal(await check(3), "read", "max, a Reporter: reads, writes nothing");
  const elsewhere = requests.length;
  assert.equal(await check(2, "elsewhere/x"), "none", "no membership there");
  assert.deepEqual(userLookups(elsewhere), [], "no member: no user asked about");
  // a membership GitLab shows as active all the same: the bot of an access token holds
  // Maintainer, an administrator made the ghost user a Developer. The listing of people
  // names neither
  assert.equal(await check(5), "none", "a bot user is nobody's GitLab identity");
  assert.equal(await check(6), "none", "the ghost user neither");
  // the membership's state decides on its own: GitLab's listing names a deactivated person
  const dormant = requests.length;
  assert.equal(await check(10), "none", "a deactivated user");
  assert.deepEqual(userLookups(dormant), [], "a state that is not active: nothing else asked");
  assert.equal(await check(4), "none", "a blocked user");
  assert.equal(await check(7), "none", "a deleted user (GitLab names no such member)");
  // the claim is configured and the token had none: no request at all
  const quiet = requests.length;
  assert.equal(await check(null), "none");
  assert.equal(requests.length, quiet, "no GitLab identity, nothing to ask");
  // that the account is a person's stays known for ten minutes: the next check asks for
  // the membership only
  const again = requests.length;
  assert.equal(await check(2), "write");
  assert.deepEqual(
    requests.slice(again).map((r) => r.url.replace(/^\/api\/v4/, "")),
    ["/projects/acme%2Fmodels/members/all/2"],
  );
  assert.ok(
    !requests.slice(before).some((r) => /\/users\/\d/.test(r.url)),
    "GET /users/:id (300 in 10 minutes per token user) is never asked",
  );
  // the existing rules: a refused token is no answer, a token whose rights do not reach a definite no
  const revoked = createGitLabSource({ baseUrl: base, token: "glpat-revoked", byUserId: true });
  await assert.rejects(revoked.checkUserPermission!(ref, "x", "acme/models", byGitLabId(2)), GitLabTokenRefused);
  const noScope = createGitLabSource({ baseUrl: base, token: "glpat-noscope", byUserId: true });
  await assert.rejects(noScope.checkUserPermission!(ref, "x", "acme/models", byGitLabId(2)), DefiniteDenial);
});

test("checkUserPermission: the checks a gated request sends for every repository at once share one user lookup, and a failed one is kept by nobody", async () => {
  const ref = GITLAB_CONNECTION_REF;
  const repos = ["acme/models", ...Array.from({ length: 8 }, (_, i) => `acme/team-${i + 1}`)];
  // by the user id: one listing of people for nine memberships
  const byId = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  let before = requests.length;
  const answers = await Promise.all(repos.map((repo) => byId.checkUserPermission!(ref, "x", repo, byGitLabId(2))));
  assert.deepEqual(new Set(answers), new Set(["write"]));
  assert.deepEqual(userLookups(before), ["/users?username=petra&humans=true"], "one user lookup, no GET /users/:id");
  assert.equal(requests.slice(before).filter((r) => r.url.includes("/members/all/2")).length, repos.length);
  // by a username: one listing too
  const byName = createGitLabSource({ baseUrl: base, token: TOKEN });
  before = requests.length;
  const named = await Promise.all(repos.map((repo) => byName.checkUserPermission!(ref, "petra", repo)));
  assert.deepEqual(new Set(named), new Set(["write"]));
  assert.deepEqual(userLookups(before), ["/users?username=petra&humans=true"]);
  // a lookup that fails: every check waiting on it has no answer, and the next one asks
  // again. On the username route every check asks for the user first, in the same tick, so
  // all of them wait on the one failing lookup. (On the id route each check asks after its
  // own membership answer, so one that comes after the failure asks again: no guess either)
  const fresh = createGitLabSource({ baseUrl: base, token: TOKEN });
  usersAnswerQueue.push({ status: 500, body: { message: "500 Internal Server Error" } });
  before = requests.length;
  const failed = await Promise.allSettled(repos.map((repo) => fresh.checkUserPermission!(ref, "petra", repo)));
  assert.ok(
    failed.every((r) => r.status === "rejected"),
    "no answer, never a guess",
  );
  assert.equal(userLookups(before).length, 1, "the failing lookup was shared too");
  assert.equal(await fresh.checkUserPermission!(ref, "petra", "acme/models"), "write", "asked again");
  assert.equal(userLookups(before).length, 2);
  // the id route keeps no failed lookup either: the check after it asks again
  const freshById = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  usersAnswerQueue.push({ status: 500, body: { message: "500 Internal Server Error" } });
  before = requests.length;
  await assert.rejects(
    freshById.checkUserPermission!(ref, "x", "acme/models", byGitLabId(2)),
    "no answer, never a guess",
  );
  assert.equal(await freshById.checkUserPermission!(ref, "x", "acme/models", byGitLabId(2)), "write", "asked again");
  assert.equal(userLookups(before).length, 2);
});

test("checkUserPermission: the route in force decides, so a session stored on the other one has no GitLab project until the next sign-in", async () => {
  const ref = GITLAB_CONNECTION_REF;
  const oid = "11111111-2222-4333-8444-555555555555";
  // LIVE_OIDC_GITLAB_ID_CLAIM set: a session from the username route carries no user id
  const byId = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  const stored = { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc", gitlabLogin: "petra" };
  let before = requests.length;
  assert.equal(await byId.checkUserPermission!(ref, "petra", "acme/models", stored), "none");
  assert.equal(await byId.checkUserPermission!(ref, "petra", "acme/models"), "none", "no claims at all");
  const { gitlabLogin: _, ...noClaim } = stored;
  assert.equal(await byId.checkUserPermission!(ref, "petra", "acme/models", noClaim), "none");
  assert.equal(requests.length, before, "nothing asked: no user id, no GitLab identity");
  // the username route in force: a stored user id is not read, the username decides
  const byName = createGitLabSource({ baseUrl: base, token: TOKEN });
  before = requests.length;
  assert.equal(await byName.checkUserPermission!(ref, oid, "acme/models", byGitLabId(2)), "none");
  assert.ok(!requests.slice(before).some((r) => r.url.includes("/members/all/2")), "the id is not asked about");
  assert.equal(
    await byName.checkUserPermission!(ref, "petra", "acme/models", { ...byGitLabId(2), login: "petra" }),
    "write",
    "the login is GitLab's on that route, as before",
  );
});

test("a bearer token (an AI client's) with the GitLab user id: its session carries the id to GitLab's membership check; one without it has no GitLab project and its login is never asked about", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
  const { SessionStore } = await import("../src/adapters/sqlite/sessions.ts");
  const { makeOidcVerifier } = await import("../src/auth/oidc.ts");
  const { startApi } = await import("../src/http/api.ts");
  const { AccessCache } = await import("../src/repos/access.ts");
  type Api = Parameters<typeof startApi>[1];
  t.mock.method(console, "log", () => {});
  // the IdP's key and the verifier with this route's claims (docs/on-prem/entra-id.md)
  const pair = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const jwks = createServer((_req, res) => reply(res, 200, { keys: [jwk] }));
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => jwks.close(resolve)));
  const verify = makeOidcVerifier({
    issuer: "https://idp.example",
    jwksUrl: `http://127.0.0.1:${(jwks.address() as { port: number }).port}/jwks`,
    audience: "designiq",
    loginClaim: "oid",
    gitlabIdClaim: "extn.gitlabUserId",
  });
  const jwt = (claims: Record<string, unknown>) =>
    new SignJWT({ name: "Petra", ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer("https://idp.example")
      .setAudience("designiq")
      .setSubject(`pairwise-${String(claims.oid)}-${String(claims["extn.gitlabUserId"])}`)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(pair.privateKey);
  // the GitLab connection as server.ts builds it with LIVE_OIDC_GITLAB_ID_CLAIM, its checks recorded
  const source = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  const checked: unknown[] = [];
  const recorded: RepoConnectionSource = {
    ...source,
    checkUserPermission: (ref, username, repo, user) => {
      checked.push(user?.gitlabId);
      return source.checkUserPermission!(ref, username, repo, user);
    },
  };
  const models = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  };
  const webDist = tempDir("designiq-gitlab-bearer-");
  const server = startApi(0, {
    webDist,
    publicUrl: "http://live.test",
    github: { id: "github" } as unknown as Api["github"],
    sessions: new SessionStore(new DatabaseSync(":memory:")),
    registry: {
      list: () => [models],
      get: (name: string) => (name.toLowerCase() === models.fullName ? models : undefined),
    } as unknown as Api["registry"],
    workspaces: { dir: () => `${webDist}/none`, changedPaths: async () => [] } as unknown as Api["workspaces"],
    access: new AccessCache(recorded),
    providerFor: () => source.providerFor!(GITLAB_CONNECTION_REF),
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: async () => {
      throw new Error("no rooms here");
    },
    maxDocBytes: 8_000_000,
    oidc: { issuer: "https://idp.example", verify },
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const api = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const repos = async (claims: Record<string, unknown>) => {
    const res = await fetch(`${api}/api/repos`, { headers: { authorization: `Bearer ${await jwt(claims)}` } });
    assert.equal(res.status, 200);
    return ((await res.json()) as Array<{ fullName: string }>).map((r) => r.fullName);
  };
  const oid = "11111111-2222-4333-8444-555555555555";
  let before = requests.length;
  assert.deepEqual(await repos({ oid, "extn.gitlabUserId": 2 }), ["acme/models"], "petra, a Developer, by their id");
  assert.deepEqual(checked, [2], "the bearer's session carries the user id");
  assert.ok(requests.slice(before).some((r) => r.url.endsWith("/projects/acme%2Fmodels/members/all/2")));
  // a token without the claim (or with no user id in it): no GitLab project, and the login
  // ("petra", a GitLab username too) is never asked about as one
  before = requests.length;
  assert.deepEqual(await repos({ oid: "petra" }), []);
  assert.deepEqual(await repos({ oid: "petra", "extn.gitlabUserId": "042" }), []);
  // "042" is no user id either: the same person as the token before (no GitLab identity),
  // whose answer stands, so the source is not asked again (a user id would have been)
  assert.deepEqual(checked, [2, null]);
  assert.deepEqual(requests.slice(before), [], "nothing asked of GitLab");
});

test("checkUserPermission by a username: GitLab is asked for people only, so a claim naming a bot or the ghost user is nobody", async () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN });
  const ref = GITLAB_CONNECTION_REF;
  assert.equal(await src.checkUserPermission!(ref, "group_4_bot_5f2c0a", "acme/models"), "none", "a bot's username");
  assert.equal(await src.checkUserPermission!(ref, "ghost", "acme/models"), "none", "the ghost user's");
  assert.equal(await src.checkUserPermission!(ref, "blocked.bea", "acme/models"), "none", "a blocked user's");
  assert.equal(await src.checkUserPermission!(ref, "dormant.dora", "acme/models"), "none", "a deactivated user's");
  assert.equal(await src.checkUserPermission!(ref, "petra", "acme/models"), "write", "a person's, as before");
  assert.ok(
    requests.some((r) => r.url.endsWith("/users?username=group_4_bot_5f2c0a&humans=true")),
    "the username asked for with GitLab's filter for people",
  );
});

test("a GitLab user renamed: their rights stay with their id, and what designIQ writes names their new username at once", async (t) => {
  t.after(() => {
    glUsers[8] = { username: "rena", state: "active" };
    delete glUsers[9];
    delete memberAnswer["8"];
  });
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true });
  const gitlab = src.providerFor!(GITLAB_CONNECTION_REF)!;
  const rena = byGitLabId(8);
  assert.deepEqual(await hostPerson(rena, gitlab, "acme/models"), {
    login: "rena",
    account: { id: 8, username: "rena", webUrl: "https://gitlab.example:8443/rena" },
  });
  // GitLab renames them, and someone else takes their old name, with a role of their own
  glUsers[8] = { username: "rena.neu", state: "active" };
  glUsers[9] = { username: "rena", state: "active" };
  assert.equal(await src.checkUserPermission!(GITLAB_CONNECTION_REF, rena.login, "acme/models", rena), "write");
  const before = requests.length;
  assert.equal(
    (await hostPerson(rena, gitlab, "acme/models")).login,
    "rena.neu",
    "their username now, never the taken one",
  );
  assert.deepEqual(
    requests.slice(before).map((r) => r.url.replace(/^\/api\/v4/, "")),
    ["/projects/acme%2Fmodels/members/all/8"],
    "read from the repository's membership at the write, no user looked up by a name",
  );
  // a todo filed and closed on the GitLab names them by it
  const { closeTodoFor, fileTodo, todoPerson } = await import("../src/application/todos.ts");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  t.mock.method(console, "log", () => {});
  const ws = tempDir("designiq-gitlab-id-todo-");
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
  const session = { id: "s-rena", user: rena, createdAt: Date.now() };
  const deps = { workspaces: { ensure: async () => ws }, providerFor: () => gitlab } as unknown as Parameters<
    typeof fileTodo
  >[0];
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const todo = await fileTodo(deps, tracker, session, repo, { title: "Who signs?", model: "who-signs" }, "rest");
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  assert.match(String(issue.description), /\n_Created from the designIQ live model by @rena\.neu_$/);
  await closeTodoFor(deps, tracker, session, repo, todo.id, "rest");
  assert.equal((issue.notes as string[]).at(-1), "_Closed from the designIQ live model by @rena.neu_");
  assert.equal(await todoPerson(deps, session, repo), "rena.neu", "the note a deletion's closes leave");
  // GitLab names no such member (removed, deleted) or does not answer: nothing is filed,
  // and no text names a placeholder such as `@unknown`
  const filed = issues.length;
  memberAnswer["8"] = { status: 404, body: { message: "404 Not found" } };
  await assert.rejects(
    fileTodo(deps, tracker, session, repo, { title: "Gone?", model: "who-signs" }, "rest"),
    (e) => e instanceof AppError && e.status === 403 && /GitLab user 8 as no active member/.test(e.message),
  );
  memberAnswer["8"] = { status: 503, body: { message: "503 Service Unavailable" } };
  await assert.rejects(
    closeTodoFor(deps, tracker, session, repo, todo.id, "rest"),
    (e) => e instanceof AppError && e.status === 502 && /Try again in a moment/.test(e.message),
  );
  assert.equal(issues.length, filed, "no todo filed");
  assert.ok(
    !issues.some((i) => /@unknown/.test(`${String(i.description)} ${(i.notes as string[] | undefined)?.join(" ")}`)),
  );
  await assert.rejects(hostPerson(byGitLabId(7), gitlab, "acme/models"), /GitLab user 7 as no active member/);
  await assert.rejects(hostPerson(byGitLabId(null), gitlab, "acme/models"), /no GitLab identity/);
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
  const refused = src.verifyWebhook({ "x-gitlab-token": "wrong", "x-gitlab-event": "System Hook" }, Buffer.from(""));
  assert.equal(refused?.authentic, false);
  assert.equal(refused?.refusal, "X-Gitlab-Token does not match GITLAB_WEBHOOK_SECRET (event System Hook)");
  assert.doesNotMatch(refused?.refusal ?? "", /s3cret|wrong/, "the log line names no secret");
  assert.equal(src.verifyWebhook({}, Buffer.from(""))?.refusal, "no X-Gitlab-Token (event unnamed)");
  assert.equal(createGitLabSource({ baseUrl: base, token: TOKEN }).verifyWebhook({}, Buffer.from("")), undefined);
});

test("webhooks: an instance system hook counts by its event_name, so a push anywhere in the GitLab syncs nothing", () => {
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, webhookSecret: "s3cret" });
  const system = (body: unknown) =>
    src.verifyWebhook(
      { "x-gitlab-token": "s3cret", "x-gitlab-event": "System Hook" },
      Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    )?.membershipChanged;
  // GitLab's default triggers of a system hook (repository_update on): every push of every project
  for (const event_name of [
    "push",
    "tag_push",
    "repository_update",
    "user_create",
    "key_create",
    "user_failed_login",
  ]) {
    assert.equal(system({ event_name }), false, event_name);
  }
  assert.equal(system({ object_kind: "merge_request" }), false, "a merge request event has no event_name");
  assert.equal(system("not json"), false);
  for (const event_name of [
    "project_create",
    "project_destroy",
    "project_rename",
    "project_transfer",
    "project_update",
    "user_add_to_team",
    "user_remove_from_team",
    "user_update_for_team",
    "user_add_to_group",
    "user_remove_from_group",
    "user_update_for_group",
    "group_create",
    "group_destroy",
    "group_rename",
    "user_destroy",
    "user_rename",
  ]) {
    assert.equal(system({ event_name }), true, event_name);
  }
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
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { closeTodoFor, fileTodo, todoPerson } = await import("../src/application/todos.ts");
  const ws = tempDir("designiq-gitlab-todo-");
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
  assert.equal(await todoPerson(deps, session, repo), "petra.pilot");
  assert.equal(await todoPerson({}, session, repo), "petra-gh");
  assert.equal(await todoPerson({ providerFor: () => ({ id: "github" }) }, session, repo), "petra-gh");
  assert.equal(
    await todoPerson(deps, { ...session, user: { ...session.user, gitlabLogin: undefined } }, repo),
    "petra-gh",
  );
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
  // openers no closing fence is long enough for, then fences that close each other; in
  // CPU time, not the wall clock's (test/cpu-time.ts): a busy machine does not stretch it
  const took = cpuMs(() => actions(`${"`````x\n".repeat(100_000)}${"```\n/label ~a\n".repeat(100_000)}`));
  assert.ok(took < 2000, `one pass, not a search per opening line: ${Math.round(took)} ms of CPU time`);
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
  // a person known by their user id: the address names that id, and no user is looked up
  // by a name (a username someone else took since would credit them)
  const before = requests.length;
  const rena = { id: 8, username: "rena.neu", webUrl: "https://gitlab.example:8443/rena.neu" };
  assert.equal(await provider.commitEmail!(TOKEN, "rena", rena), "8-rena.neu@users.noreply.gitlab.example");
  assert.equal(await custom.commitEmail!(TOKEN, "rena", rena), "8-rena.neu@noreply.acme.example");
  assert.equal(
    await provider.commitEmail!(TOKEN, "rena", { id: 8, username: "rena.neu" }),
    "8-rena.neu@users.noreply.127.0.0.1",
    "no profile address: the GitLab's own host",
  );
  assert.equal(requests.length, before, "nothing asked");
});

test("a release on the GitLab: the commit is the person's under their private commit email, the merge request opened", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { release } = await import("../src/release.ts");
  const root = tempDir("designiq-gitlab-release-");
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

test("a release on the GitLab by a person known by their user id: the request and the commit name their username now", async (t) => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { release } = await import("../src/release.ts");
  // renamed in GitLab before the release; their old name is someone else's now
  glUsers[8] = { username: "rena.neu", state: "active" };
  glUsers[9] = { username: "rena", state: "active" };
  t.after(() => {
    glUsers[8] = { username: "rena", state: "active" };
    delete glUsers[9];
  });
  const root = tempDir("designiq-gitlab-id-release-");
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
  const before = requests.length;
  try {
    const result = await release(
      {
        workspaces: {
          ensure: async () => workspace,
          changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" }],
        },
        connectionSource: { cloneToken: async () => TOKEN },
      },
      { id: "s-rena", user: { ...byGitLabId(8), name: "Rena Neu" }, createdAt: Date.now() },
      createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true }).providerFor!(GITLAB_CONNECTION_REF)!,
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
    const description = String(mergeRequests.at(-1)!.description);
    assert.match(description, /, by @rena\.neu\.\n/, "the releaser by the username their id has now");
    assert.doesNotMatch(description, /@rena\.\n|11111111/, "never their old name, never the designIQ login");
    const { stdout } = await runGit(["-C", origin, "log", "-1", "--format=%an <%ae>", result.branch]);
    assert.equal(stdout.trim(), "Rena Neu <8-rena.neu@users.noreply.gitlab.example>");
    // the commit email by the id, no user looked up by a name, no GET /users/:id
    assert.deepEqual(userLookups(before), []);
    // GitLab does not answer for their membership: refused before anything is done, no
    // merge request, no `@unknown`
    memberAnswer["8"] = { status: 503, body: { message: "503 Service Unavailable" } };
    const opened = mergeRequests.length;
    await assert.rejects(
      release(
        {
          workspaces: {
            ensure: async () => workspace,
            changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" }],
          },
          connectionSource: { cloneToken: async () => TOKEN },
        },
        { id: "s-rena", user: { ...byGitLabId(8), name: "Rena Neu" }, createdAt: Date.now() },
        createGitLabSource({ baseUrl: base, token: TOKEN, byUserId: true }).providerFor!(GITLAB_CONNECTION_REF)!,
        {
          fullName: "acme/models",
          defaultBranch: "main",
          private: true,
          avatarUrl: null,
          installationId: GITLAB_CONNECTION_REF,
          suspended: false,
        },
        "order",
      ),
      (e) => e instanceof AppError && e.status === 502 && e.code === "repo/host-unreachable",
    );
    assert.equal(mergeRequests.length, opened, "nothing released");
  } finally {
    delete process.env.LIVE_PUSH_URL_OVERRIDE;
    delete memberAnswer["8"];
  }
});

/** GitLab's default issue_closing_pattern (config/initializers/1_settings.rb), for `#<n>` */
const GITLAB_CLOSING =
  /\b(?:[Cc]los(?:e[sd]?|ing)|[Ff]ix(?:e[sd]|ing)?|[Rr]esolv(?:e[sd]?|ing)|[Ii]mplement(?:s|ed|ing)?):? +(?:issues? +)?#\d/;

test("a release on the GitLab: a test case name, a model's text and the title act on nothing there, and the merge request names the releaser as GitLab knows them", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { releaseFiles } = await import("../src/release.ts");
  const root = tempDir("designiq-gitlab-release-text-");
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
  assert.deepEqual(
    partial.failed?.map((f) => f.source),
    ["gitlab"],
    "the registry hears which connection failed (/healthz, the startup report)",
  );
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

test("an expired or revoked GITLAB_TOKEN is no one losing access: the access cache keeps the stored answers and ends no connection, the log names GITLAB_TOKEN once (ERROR)", async (t) => {
  const { AccessCache } = await import("../src/repos/access.ts");
  const { createGitLabToken } = await import("../src/adapters/gitlab/token.ts");
  const errors: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => void errors.push(args.join(" ")));
  t.mock.method(console, "log", () => {});
  const revoked = "glpat-revoked";
  const token = createGitLabToken({ baseUrl: base, token: revoked });
  const src = createGitLabSource({ baseUrl: base, token: revoked, watch: token.watch });
  // petra could write an hour ago (live.db's access_answers)
  const stored = new Map([["oidc:petra|acme/models", { ok: true, at: Date.now() - 60 * 60_000 }]]);
  const access = new AccessCache(src, {
    get: (user, repo) => stored.get(`${user}|${repo}`),
    set: (user, repo, ok, at) => void stored.set(`${user}|${repo}`, { ok, at }),
  });
  const repo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  };
  const session = (id: string, login: string) => ({
    id,
    user: { login, name: login, avatarUrl: null, provider: "oidc" },
    createdAt: Date.now(),
  });
  assert.equal(await access.canWrite(session("s1", "petra"), repo), true, "the stored answer stands in");
  // the access check's own 401 told the token's watch: refused at once, not at the next daily check
  assert.equal(token.state().state, "refused");
  assert.equal(await access.revoked(session("s2", "petra"), repo), false, "an open connection stays");
  assert.equal(stored.get("oidc:petra|acme/models")?.ok, true, "no denial is stored over it");
  // someone with no known answer is not let in, and not told no for good either
  assert.equal(await access.canWrite(session("s3", "max"), repo), false);
  assert.equal(await access.revoked(session("s4", "max"), repo), false);
  await token.check();
  assert.equal(token.state().state, "refused");
  const named = errors.filter((line) => line.includes("GITLAB_TOKEN"));
  assert.equal(named.length, 1, errors.join("\n"));
  assert.match(named[0]!, /^GITLAB_TOKEN was refused by .* \(401: invalid_token; Token was revoked\./);
  assert.match(token.problem() ?? "", /GitLab refused its access token/);
});

test("while GitLab refuses GITLAB_TOKEN, no permission check is sent within a minute of its last refusal: overviews do not ask GitLab about every connected repository each, and the log names the refusal once per connection (review of combining security, review of the access cache)", async (t) => {
  const { AccessCache } = await import("../src/repos/access.ts");
  const { createGitLabToken } = await import("../src/adapters/gitlab/token.ts");
  const { authorizeRepo } = await import("../src/application/authz.ts");
  const logs: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  t.mock.method(console, "error", () => {});
  const expired = "glpat-expired";
  let clock = Date.now();
  // the token's watch and the connector send the same token, each with its own options
  const own = { baseUrl: base, token: expired };
  const token = createGitLabToken(own, { now: () => clock });
  const cfg = { baseUrl: base, token: expired, watch: token.watch };
  const src = createGitLabSource(cfg);
  // ten connected repositories petra could write an hour ago (live.db's access_answers)
  const names = ["acme/models", ...Array.from({ length: 9 }, (_, i) => `acme/more-${i}`)];
  const repos = names.map((fullName) => ({
    fullName,
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  }));
  const stored = new Map(names.map((name) => [`oidc:petra|${name}`, { ok: true, at: Date.now() - 60 * 60_000 }]));
  const access = new AccessCache(src, {
    get: (user, repo) => stored.get(`${user}|${repo}`),
    set: (user, repo, ok, at) => void stored.set(`${user}|${repo}`, { ok, at }),
  });
  const deps = {
    registry: { get: (name: string) => repos.find((r) => r.fullName === name), list: () => repos },
    access,
  };
  const petra = {
    id: "s-petra",
    user: { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" },
    createdAt: Date.now(),
  };
  const from = requests.length;
  /** the permission checks GitLab got, its token's own check aside */
  const checks = (): number =>
    requests.slice(from).filter((r) => !r.url.startsWith("/api/v4/personal_access_tokens/")).length;
  /** the repositories the access cache's lines name as errored, one entry per line */
  const errored = (): string[] =>
    logs.flatMap((line) => /^app-side access check (\S+) for @petra errored/.exec(line)?.[1] ?? []);
  /** one gated request, and an overview, which reads every repository */
  const gated = async (): Promise<void> => {
    assert.equal((await authorizeRepo(deps, petra, "acme/models")).fullName, "acme/models");
    for (const repo of repos) await access.canWrite(petra, repo);
  };

  // the web app's lists poll gated routes: twenty requests within the minute
  for (let i = 0; i < 20; i++) await gated();
  assert.equal(token.state().state, "refused");
  assert.ok(checks() <= names.length, `${checks()} permission checks for 20 gated requests`);
  assert.deepEqual(errored(), ["acme/models"], "one line for the connection, not one per check or repository");
  assert.match(logs.find((line) => line.includes(" errored ")) ?? "", /not logged until the provider answers again/);

  // the minute over, GitLab is asked again: a refusal that sticks keeps no check from it for longer
  clock += 60_000;
  const before = checks();
  await gated();
  assert.ok(checks() > before && checks() - before <= names.length, `${checks() - before} checks after the minute`);
  assert.equal(errored().length, 1, "the same refusal: nothing more in the log");

  // GitLab takes the token again: the next check after the minute is answered, and so is the token's
  own.token = TOKEN;
  cfg.token = TOKEN;
  clock += 60_000;
  await gated();
  for (let i = 0; i < 50 && token.state().state !== "ok"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(token.state().state, "ok");
  assert.equal(await access.canWrite(petra, repos[0]!), true, "acme/models answered by GitLab");
  assert.ok(stored.get("oidc:petra|acme/models")!.at > Date.now() - 60_000, "a fresh answer is stored");
  const answered = checks();
  await gated();
  assert.equal(checks(), answered, "the answers are cached for five minutes again");

  // a new refusal (after a webhook dropped the answers) is named again, once for the connection
  own.token = expired;
  cfg.token = expired;
  access.invalidate();
  await gated();
  assert.equal(errored().length, 2);
});

test("the token's expiry: read from GitLab, a WARN line within 14 days, the state for /healthz; a refused token works again once GitLab takes it", async (t) => {
  const { createGitLabToken, daysUntil } = await import("../src/adapters/gitlab/token.ts");
  const warns: string[] = [];
  const logs: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => void warns.push(args.join(" ")));
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  t.mock.method(console, "error", () => {});
  t.after(() => {
    tokenSelf = {
      status: 200,
      body: { id: 14, name: "designiq", active: true, scopes: ["api"], user_id: 99, expires_at: "2027-01-29" },
    };
  });
  let clock = Date.parse("2026-11-30T09:00:00Z");
  const token = createGitLabToken({ baseUrl: base, token: TOKEN }, { now: () => clock, recheckMs: 0 });
  assert.deepEqual(token.state(), { state: "unchecked" });
  const ok = await token.check();
  assert.equal(ok.state, "ok");
  assert.deepEqual(ok.state === "ok" && ok.info, {
    name: "designiq",
    expiresAt: "2027-01-29",
    userId: 99,
    scopes: ["api"],
  });
  assert.equal(token.expiryWarning(), undefined, "60 days ahead: nothing to say");
  assert.deepEqual(warns, []);
  // two weeks before it expires
  clock = Date.parse("2027-01-16T09:00:00Z");
  await token.check();
  assert.equal(
    token.expiryWarning(),
    "GITLAB_TOKEN expires on 2027-01-29 (in 13 days): create a new one (scope api, role Developer) and set it " +
      "before then, or designIQ loses its access to GitLab that day",
  );
  assert.deepEqual(warns, [token.expiryWarning()], "a warn line (the log marks its level)");
  assert.equal(daysUntil("2027-01-29", Date.parse("2027-01-29T08:00:00Z")), 0);
  // a token without an expiry
  tokenSelf = { status: 200, body: { name: "bot", active: true, scopes: ["api"], user_id: 99, expires_at: null } };
  await token.check();
  assert.equal(token.expiryWarning(), undefined);
  // refused (an odd 401 on one request), then GitLab takes it again
  token.watch.refused("/projects", JSON.stringify({ message: "401 Unauthorized" }));
  assert.equal(token.state().state, "refused");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(token.state().state, "ok", "GitLab's own word about its token ends the refusal");
  assert.ok(logs.some((line) => line.startsWith("GitLab takes GITLAB_TOKEN again")));
  // GitLab without the endpoint, or no answer: unknown, nothing claimed
  tokenSelf = { status: 404, body: { message: "404 Not Found" } };
  const unknown = await token.check();
  assert.equal(unknown.state, "unknown");
});

test("a token GitLab did not answer about at boot is asked again once GitLab answers a request: ok with its expiry, named in the log; a GitLab without the endpoint is not asked on every request", async (t) => {
  const { createGitLabToken } = await import("../src/adapters/gitlab/token.ts");
  const logs: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  const usual = tokenSelf;
  t.after(() => {
    tokenSelf = usual;
  });
  // the boot of the review's run: GitLab not up yet after a site restart (nothing listens)
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const down = `http://127.0.0.1:${(closed.address() as { port: number }).port}`;
  await new Promise((resolve) => closed.close(resolve));
  const gitlab = { baseUrl: down, token: TOKEN };
  const token = createGitLabToken(gitlab, { recheckMs: 0 });
  // the connector's requests, which reach GitLab once it is up
  const src = createGitLabSource({ baseUrl: base, token: TOKEN, watch: token.watch });
  const boot = await token.check();
  assert.equal(boot.state, "unknown");
  assert.match(boot.state === "unknown" ? boot.reason : "", /ECONNREFUSED/);
  // GitLab is up and the registry's retry lists: the token is asked about again, unprompted
  gitlab.baseUrl = base;
  await src.listConnectedRepos();
  for (let i = 0; i < 50 && token.state().state !== "ok"; i++) await new Promise((r) => setTimeout(r, 10));
  const now = token.state();
  assert.equal(now.state, "ok", "GitLab answers again: the boot's unknown and its reason are gone");
  assert.equal(now.state === "ok" && now.info.expiresAt, "2027-01-29");
  assert.ok(
    logs.some((line) => /^GitLab takes GITLAB_TOKEN \(.*\): it expires on 2027-01-29$/.test(line)),
    logs.join("\n"),
  );
  // at most once a minute (here 150 ms): an answer within it is asked about at its end, not dropped
  const late = { baseUrl: down, token: TOKEN };
  const minute = createGitLabToken(late, { recheckMs: 150 });
  const lateSrc = createGitLabSource({ baseUrl: base, token: TOKEN, watch: minute.watch });
  assert.equal((await minute.check()).state, "unknown");
  late.baseUrl = base;
  await lateSrc.listConnectedRepos();
  assert.equal(minute.state().state, "unknown", "within the minute of the boot's check: not yet");
  for (let i = 0; i < 100 && minute.state().state !== "ok"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(minute.state().state, "ok", "asked at the minute's end, with no request after it");
  // GitLab while it starts: its proxy answers 502, the next request it answers asks again
  tokenSelf = { status: 502, body: { message: "502 Bad Gateway" } };
  assert.equal((await token.check()).state, "unknown");
  tokenSelf = usual;
  await src.listConnectedRepos();
  for (let i = 0; i < 50 && token.state().state !== "ok"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(token.state().state, "ok");
  // a GitLab without the endpoint (before 15.5): unknown, and not asked on every request
  tokenSelf = { status: 404, body: { message: "404 Not Found" } };
  assert.equal((await token.check()).state, "unknown");
  const asks = (): number => requests.filter((r) => r.url.startsWith("/api/v4/personal_access_tokens/self")).length;
  const before = asks();
  await src.listConnectedRepos();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asks(), before);
});

test("provider: a merge request GitLab refuses because it does not see the pushed branch yet is opened on the next try; another refusal is not tried again", async (t) => {
  t.mock.method(console, "log", () => {});
  const waits: number[] = [];
  const provider = createGitLabProvider({
    baseUrl: base,
    retryDelaysMs: [500, 1000, 2000],
    sleep: async (ms) => void waits.push(ms),
  });
  const pr = { branch: "release/x", base: "main", title: "T", body: "B" };
  const notSeen = { status: 400, body: { message: { source_branch: ["does not exist"] } } };
  mrAnswerQueue.push(notSeen, notSeen);
  assert.deepEqual(await provider.createPullRequest(TOKEN, "acme/models", pr), {
    url: `${base}/acme/models/-/merge_requests/7`,
    number: 7,
  });
  assert.deepEqual(waits, [500, 1000]);
  // GitLab never sees it: the last refusal is the answer
  waits.length = 0;
  mrAnswerQueue.push(notSeen, notSeen, notSeen, notSeen);
  await assert.rejects(
    provider.createPullRequest(TOKEN, "acme/models", pr),
    (e) => e instanceof GitHostError && e.status === 400 && e.reason === "source_branch does not exist",
  );
  assert.deepEqual(waits, [500, 1000, 2000]);
  // any other refusal is the answer at once
  waits.length = 0;
  mrAnswerQueue.push({ status: 400, body: { message: { target_branch: ["is invalid"] } } });
  await assert.rejects(provider.createPullRequest(TOKEN, "acme/models", pr), GitHostError);
  assert.deepEqual(waits, []);
});

test("issue tracker: close_todo closes an open todo only, once; an id that is no issue number, an issue that is no todo or none at all is a 404 that names it", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN });
  const anchor = { ...ANCHOR, model: "closing", file: "processes/closing.bpmn" };
  const todo = await tracker.createTodo("acme/models", { title: "Close me", body: "x", anchor, author: "petra" });
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  await tracker.closeTodo("acme/models", todo.id, "ana");
  await tracker.closeTodo("acme/models", todo.id, "ana");
  assert.equal(issue.state, "closed");
  assert.equal((issue.notes as string[]).length, 1, "a repeated close leaves no second note");
  // a plain issue of the project (filed by hand, no todo label)
  issues.push({
    iid: issues.length + 1,
    web_url: `${base}/acme/models/-/issues/${issues.length + 1}`,
    title: "A bug",
    description: "not a todo",
    state: "opened",
    labels: ["bug"],
    assignees: [],
    created_at: "2026-11-28T10:00:00Z",
  });
  const plain = issues.at(-1)!;
  const notFound = (code: string, message: RegExp) => (e: unknown) =>
    e instanceof AppError && e.code === code && e.status === 404 && message.test(e.message);
  await assert.rejects(
    tracker.closeTodo("acme/models", String(plain.iid), "ana"),
    notFound("todos/not-found", /^#\d+ in acme\/models is no designIQ todo/),
  );
  assert.equal(plain.state, "opened", "never closed");
  assert.equal(plain.notes, undefined, "no note on it either");
  await assert.rejects(
    tracker.closeTodo("acme/models", "999", "ana"),
    notFound("todos/not-found", /^todo #999 not found in acme\/models$/),
  );
  const before = requests.length;
  await assert.rejects(
    tracker.closeTodo("acme/models", "../../projects", "ana"),
    notFound("todos/not-found", /a todo's id is its issue number/),
  );
  assert.equal(requests.length, before, "an id that is no issue number never reaches GitLab");
});

test("issue tracker: GitLab's failures in a person's words: a refused token, a 5xx, no answer and a refusal are 502s that say what to do", async () => {
  const revoked = createGitLabIssueTracker({ baseUrl: base, token: "glpat-revoked" });
  await assert.rejects(revoked.listTodos("acme/models"), (e) => {
    assert.ok(e instanceof AppError, String(e));
    assert.equal(e.code, "todos/gitlab-token-refused");
    assert.equal(e.status, 502);
    assert.match(e.message, /GitLab refused designIQ's access token.*GITLAB_TOKEN/);
    return true;
  });
  // no answer and a 5xx: the reason (GitLab's address, its answer) is the log's alone
  const down = createGitLabIssueTracker({ baseUrl: "http://127.0.0.1:1", token: TOKEN });
  await assert.rejects(down.listTodos("acme/models"), (e) => {
    assert.ok(e instanceof AppError, String(e));
    assert.equal(e.code, "todos/provider-unreachable");
    assert.equal(e.status, 502);
    assert.equal(e.message, "GitLab did not answer the request for the todos of acme/models: try again in a moment");
    assert.doesNotMatch(e.message, /\/api\/v4|127\.0\.0\.1|ECONNREFUSED/, "no API path, no address");
    return true;
  });
  let answer = { status: 502, body: { message: "502 Bad Gateway" } as unknown };
  const failingServer = createServer((_req, res) => reply(res, answer.status, answer.body));
  await new Promise<void>((resolve) => failingServer.listen(0, "127.0.0.1", resolve));
  try {
    const failing = createGitLabIssueTracker({
      baseUrl: `http://127.0.0.1:${(failingServer.address() as { port: number }).port}`,
      token: TOKEN,
    });
    await assert.rejects(failing.listTodos("acme/models"), (e) => {
      assert.ok(e instanceof AppError, String(e));
      assert.equal(e.code, "todos/provider-unreachable");
      assert.equal(e.status, 502);
      assert.doesNotMatch(e.message, /Bad Gateway/, "GitLab's answer is the log's");
      return true;
    });
    // a refusal of the request itself names GitLab's reason
    answer = { status: 422, body: { message: { title: ["is too long (maximum is 255 characters)"] } } };
    await assert.rejects(failing.listTodos("acme/models"), (e) => {
      assert.ok(e instanceof AppError, String(e));
      assert.equal(e.code, "todos/gitlab-failed");
      assert.equal(e.status, 502);
      assert.match(e.message, /^GitLab answered 422 \(.*is too long.*\) for the todos of acme\/models\./);
      return true;
    });
  } finally {
    failingServer.close();
  }
});

test("a todo saved from GitLab's rich text editor reads back as written: its 📍 shortcode is no text, its escapes are undone", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN, publicUrl: "https://designiq.example" });
  const anchor = { ...ANCHOR, model: "rich", file: "processes/rich.bpmn" };
  const todo = await tracker.createTodo("acme/models", {
    title: "Rich",
    body: "Is ~dunning missing? Check *all* of it_now.",
    anchor,
    author: "petra",
  });
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  // what GitLab 19.6's rich text editor saved: the emoji as its shortcode, Markdown's specials escaped
  issue.description = String(issue.description)
    .replace("📍 [", ":round_pushpin: [")
    .replace("~dunning", "\\~dunning")
    .replace("*all*", "\\*all\\*");
  const back = (await tracker.listTodos("acme/models", { notation: "bpmn", id: "rich" })).find((x) => x.id === todo.id);
  assert.equal(back?.body, "Is ~dunning missing? Check *all* of it_now.");
  assert.equal(back?.author, "petra");
  assert.equal(back?.anchor?.elements[0]?.id, "Task_a");
});

test("only a description GitLab's rich text editor saved has its escapes undone, every one of CommonMark's but in code; the person's own backslashes stay, also after a re-anchor", async () => {
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN, publicUrl: "https://designiq.example" });
  // what petra wrote in the acceptance run of the review, a todo anchored at its model (no 📍 line)
  const written = [
    "-> escalate to finance first",
    "",
    "Price is 5*3 per unit and the field is order_id_old.",
    "",
    "Use the [draft] label ~urgent.",
    "",
    "Path C:\\temp\\new and the regex a\\*b as written.",
    "",
    "Keep this line.",
  ].join("\n");
  const anchor = { ...ANCHOR, model: "rich-run", file: "processes/rich-run.bpmn", elements: [] };
  const todo = await tracker.createTodo("acme/models", {
    title: "Review rich text round trip",
    body: written,
    anchor,
    author: "petra",
  });
  const read = async (model: string) =>
    (await tracker.listTodos("acme/models", { notation: "bpmn", id: model })).find((x) => x.id === todo.id);
  // filed from designIQ and never saved in GitLab: every backslash is petra's
  assert.equal((await read("rich-run"))?.body, written);
  // what GitLab 19.6's rich text editor saved once petra typed one sentence there, byte for
  // byte as on the acceptance stack (but the model's name): the anchor's comment trimmed,
  // Markdown's specials escaped, the fenced code block as it was
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  issue.description = [
    "<!--bpmiq:todo v1", // legacy-name-ok: the anchor's marker
    "notation: bpmn",
    "model: rich-run",
    "file: processes/rich-run.bpmn-->",
    "",
    "\\-\\> escalate to finance first",
    "",
    "Price is 5\\*3 per unit and the field is order_id_old.",
    "",
    "Use the \\[draft\\] label \\~urgent.",
    "",
    "Path C:\\\\temp\\\\new and the regex a\\*b as written.",
    "",
    "Keep this line. Edited in GitLab rich text.",
    "",
    "```",
    "grep 'a\\*b' \\[log\\]",
    "```",
    "",
    "_Created from the designIQ live model by @petra_",
  ].join("\n");
  const saved =
    "-> escalate to finance first\n\nPrice is 5*3 per unit and the field is order_id_old.\n\n" +
    "Use the [draft] label ~urgent.\n\nPath C:\\temp\\new and the regex a*b as written.\n\n" +
    "Keep this line. Edited in GitLab rich text.\n\n```\ngrep 'a\\*b' \\[log\\]\n```";
  const back = await read("rich-run");
  assert.equal(back?.body, saved, "the editor's `\\-\\>` and `\\\\` too; a code block as it stands");
  assert.equal(back?.author, "petra");
  assert.equal(back?.anchor?.model, "rich-run");
  // a re-anchor writes the anchor in designIQ's form: the todo still reads as saved there
  assert.equal(
    await tracker.retargetTodo(
      "acme/models",
      todo.id,
      { notation: "bpmn", id: "rich-run" },
      { model: "rich-run-2", file: "processes/rich-run-2.bpmn" },
    ),
    "moved",
  );
  const moved = await read("rich-run-2");
  assert.equal(moved?.anchor?.model, "rich-run-2");
  assert.equal(moved?.body, saved);
});

test("an inline code span GitLab's rich text editor saved keeps its backslashes, as a fenced block does (review of wave A)", async () => {
  // the editor writes a code span as it stands and escapes the text around it
  assert.equal(
    undoEditorEscapes("Run `grep a\\*b log` first, then \\*all\\* of ``a\\`b`` and \\` alone."),
    "Run `grep a\\*b log` first, then *all* of ``a\\`b`` and ` alone.",
  );
  // CommonMark: a span closes at the next run of backticks exactly as long, a backslash in it is text
  assert.equal(undoEditorEscapes("`foo\\`bar\\*`"), "`foo\\`bar*`");
  // a run without a close is text: the escapes after it are the editor's
  assert.equal(undoEditorEscapes("a `` b \\* c ` d"), "a `` b * c ` d");
  // spans on one line each; a fenced block as before
  assert.equal(undoEditorEscapes("`x\\_y`\n```\nz\\_w\n```\nv\\_u"), "`x\\_y`\n```\nz\\_w\n```\nv_u");
  // many runs that never close stay linear (a description is a stranger's text)
  const runs = Array.from({ length: 3000 }, (_, i) => "`".repeat(i % 50 || 1)).join(" x ");
  const started = Date.now();
  assert.equal(undoEditorEscapes(runs).length, runs.length);
  assert.ok(Date.now() - started < 1000, "no quadratic search");

  // end to end: a todo whose text holds a code span, then saved in GitLab's rich text editor
  const tracker = createGitLabIssueTracker({ baseUrl: base, token: TOKEN, publicUrl: "https://designiq.example" });
  const anchor = { ...ANCHOR, model: "rich-code", file: "processes/rich-code.bpmn" };
  const written = "Check `a\\*b` in *the* log.";
  const todo = await tracker.createTodo("acme/models", { title: "Code", body: written, anchor, author: "petra" });
  const issue = issues.find((i) => String(i.iid) === todo.id)!;
  issue.description = String(issue.description).replace("📍 [", ":round_pushpin: [").replace("*the*", "\\*the\\*");
  const back = (await tracker.listTodos("acme/models", { notation: "bpmn", id: "rich-code" })).find(
    (x) => x.id === todo.id,
  );
  assert.equal(back?.body, written, "the span's backslash is the person's; the editor's escape around it is undone");
});

test("a release on the GitLab while another was pushed a moment before: its merge request is opened once GitLab sees the branch; earlier releases of its files are named, the one it supersedes closed", async (t) => {
  t.mock.method(console, "log", () => {});
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { releaseFiles } = await import("../src/release.ts");
  const root = tempDir("designiq-gitlab-race-");
  const origin = join(root, "origin.git");
  const workspace = join(root, "workspace");
  const id = ["-c", "user.name=t", "-c", "user.email=t@test"];
  await runGit(["init", "--bare", "-b", "main", origin]);
  await runGit(["clone", origin, workspace]);
  mkdirSync(join(workspace, "processes"), { recursive: true });
  writeFileSync(join(workspace, "designiq.yml"), "models: processes\n");
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v1/>");
  writeFileSync(join(workspace, "processes", "other.bpmn"), "<v1/>");
  await runGit(["-C", workspace, "add", "--all"]);
  await runGit(["-C", workspace, ...id, "commit", "-m", "initial"]);
  await runGit(["-C", workspace, "push", "origin", "main"]);
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v2/>");
  // open releases by the token's bot: one of order.bpmn alone (a conflict resolved since),
  // one of order.bpmn and another file, one of another file only
  earlierMrs.push(
    {
      iid: 2,
      source_branch: "release/notify-wording-2026-11-30-09-54-56-aaaaaa",
      files: ["processes/order.bpmn"],
      state: "opened",
      notes: [],
    },
    {
      iid: 3,
      source_branch: "release/both-2026-11-30-09-55-00-bbbbbb",
      files: ["processes/order.bpmn", "processes/other.bpmn"],
      state: "opened",
      notes: [],
    },
    {
      iid: 4,
      source_branch: "release/other-2026-11-30-09-56-00-cccccc",
      files: ["processes/other.bpmn"],
      state: "opened",
      notes: [],
    },
  );
  t.after(() => void earlierMrs.splice(0));
  // GitLab has not seen the pushed branch yet (another release's push is being processed)
  mrAnswerQueue.push({ status: 400, body: { message: { source_branch: ["does not exist"] } } });
  const repo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  };
  const deps = {
    workspaces: {
      ensure: async () => workspace,
      changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" as const }],
    },
    connectionSource: { cloneToken: async () => TOKEN },
  };
  const session = {
    id: "s1",
    user: { login: "ana", name: "Ana", avatarUrl: null, provider: "oidc" },
    createdAt: Date.now(),
  };
  const provider = createGitLabSource({ baseUrl: base, token: TOKEN }).providerFor!(GITLAB_CONNECTION_REF)!;
  process.env.LIVE_PUSH_URL_OVERRIDE = origin;
  try {
    const now = new Date("2026-11-30T09:54:56Z");
    const result = await releaseFiles(
      deps,
      session,
      provider,
      repo,
      { files: ["processes/order.bpmn"], title: "Notify wording" },
      now,
    );
    assert.equal(result.pr, `${base}/acme/models/-/merge_requests/7`, "opened on the second try");
    assert.match(result.branch, /^release\/notify-wording-2026-11-30-09-54-56-[0-9a-f]{6}$/, "a name of its own");
    const { stdout: branches } = await runGit(["-C", origin, "branch", "--list", "release/*"]);
    assert.ok(
      branches.split("\n").some((line) => line.trim() === result.branch),
      "its branch was not taken away again",
    );
    const description = String(mergeRequests.at(-1)!.description);
    assert.match(description, /### Earlier releases of these files\n/);
    assert.match(description, /^- !2: `processes\/order\.bpmn` \(closed: this one ships all of it\)$/m);
    assert.match(description, /^- !3: `processes\/order\.bpmn`$/m, "!3 ships another file too: named, not closed");
    assert.doesNotMatch(description, /!4/, "a release of other files only is none of its business");
    const [two, three, four] = earlierMrs;
    assert.equal(two!.state, "closed");
    assert.equal(
      two!.notes[0],
      `Superseded by ${base}/acme/models/-/merge_requests/7, released from designIQ by @ana: it ships the same ` +
        "files in their newer state, so this merge request is closed.",
    );
    assert.deepEqual([three!.state, three!.notes, four!.state], ["opened", [], "opened"]);
    // the same title in the same second again: another name, no collision
    writeFileSync(join(workspace, "processes", "order.bpmn"), "<v3/>");
    await runGit(["-C", workspace, "fetch", "origin"]);
    const again = await releaseFiles(
      deps,
      session,
      provider,
      repo,
      { files: ["processes/order.bpmn"], title: "Notify wording" },
      now,
    );
    assert.notEqual(again.branch, result.branch);
  } finally {
    delete process.env.LIVE_PUSH_URL_OVERRIDE;
  }
});

test("a release whose fetch GitLab refuses for its token (git asks for a user name) asks for a new GITLAB_TOKEN, nothing released", async (t) => {
  const { mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { runGit } = await import("../src/adapters/git/run.ts");
  const { releaseFiles } = await import("../src/release.ts");
  // GitLab's git over HTTP once the token is revoked: 401 for every request, as the run's
  const refusing = createServer((_req, res) => {
    res.writeHead(401, { "www-authenticate": 'Basic realm="GitLab"', "content-type": "text/plain" });
    res.end("HTTP Basic: Access denied.");
  });
  await new Promise<void>((resolve) => refusing.listen(0, "127.0.0.1", resolve));
  t.after(() => refusing.close());
  const root = tempDir("designiq-gitlab-refused-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace");
  const id = ["-c", "user.name=t", "-c", "user.email=t@test"];
  await runGit(["init", "-b", "main", workspace]);
  mkdirSync(join(workspace, "processes"), { recursive: true });
  writeFileSync(join(workspace, "designiq.yml"), "models: processes\n");
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v1/>");
  await runGit(["-C", workspace, "add", "--all"]);
  await runGit(["-C", workspace, ...id, "commit", "-m", "initial"]);
  const port = (refusing.address() as { port: number }).port;
  await runGit(["-C", workspace, "remote", "add", "origin", `http://127.0.0.1:${port}/acme/models.git`]);
  writeFileSync(join(workspace, "processes", "order.bpmn"), "<v2/>");
  const repo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: GITLAB_CONNECTION_REF,
    suspended: false,
  };
  const deps = {
    workspaces: {
      ensure: async () => workspace,
      changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" as const }],
    },
    connectionSource: { cloneToken: async () => "glpat-revoked" },
  };
  const session = { id: "s1", user: { login: "ana", name: "Ana", avatarUrl: null, provider: "oidc" }, createdAt: 0 };
  const provider = createGitLabSource({ baseUrl: base, token: TOKEN }).providerFor!(GITLAB_CONNECTION_REF)!;
  const before = mergeRequests.length;
  await assert.rejects(
    releaseFiles(deps, session, provider, repo, { files: ["processes/order.bpmn"], title: "Refused" }),
    (e: unknown) => {
      assert.ok(e instanceof AppError, String(e));
      assert.equal(e.code, "release/credential-refused", e.message);
      assert.equal(e.status, 502);
      assert.equal(
        e.message,
        "GitLab refused designIQ's access token (it expired or was revoked), so nothing was released. " +
          "Ask your administrator to set a new one (GITLAB_TOKEN).",
      );
      return true;
    },
  );
  assert.equal(mergeRequests.length, before, "no merge request");
});

test("closeTodoFor: an id that is no tracker id is refused before any tracker hears of it (MCP passes any string)", async () => {
  const { closeTodoFor } = await import("../src/application/todos.ts");
  const asked: string[] = [];
  const tracker = { closeTodo: async (_repo: string, id: string) => void asked.push(id) } as unknown as Parameters<
    typeof closeTodoFor
  >[1];
  const session = { id: "s1", user: { login: "ana", name: "Ana", avatarUrl: null, provider: "oidc" }, createdAt: 0 };
  const repo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: -1,
    suspended: false,
  };
  for (const bad of ["../../projects", "", "4/notes", "x".repeat(65)]) {
    await assert.rejects(closeTodoFor({}, tracker, session, repo, bad, "mcp"), (e) => {
      assert.ok(e instanceof AppError && e.code === "todos/invalid-id" && e.status === 400, String(e));
      return true;
    });
  }
  assert.deepEqual(asked, []);
  await closeTodoFor({}, tracker, session, repo, "PROJ-123", "mcp");
  assert.deepEqual(asked, ["PROJ-123"], "a Jira-style id is one");
});

test("an issue tracker failing (a 5xx) or out of reach is a 502 in words, its answer only the log's (finding 2)", async (t) => {
  // a GitLab behind a proxy that answers 502 while it restarts, and a GitHub API that fails too
  const failing = createServer((_req, res) => {
    res.writeHead(502, { "content-type": "text/html" });
    res.end("<html>502 Bad Gateway</html>");
  });
  await new Promise<void>((resolve) => failing.listen(0, "127.0.0.1", resolve));
  t.after(() => failing.close());
  const at = `http://127.0.0.1:${(failing.address() as { port: number }).port}`;
  // and one that is not there at all
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const dead = `http://127.0.0.1:${(probe.address() as { port: number }).port}`;
  await new Promise((resolve) => probe.close(resolve));

  const refusal = async (call: Promise<unknown>): Promise<AppError> => {
    const e = await call.then(
      () => assert.fail("the call went through"),
      (error: unknown) => error,
    );
    assert.ok(e instanceof AppError, String(e));
    assert.deepEqual([e.status, e.code, e.expose], [502, "todos/provider-unreachable", true]);
    assert.doesNotMatch(e.message, /\/projects\/|%2F|Bad Gateway|api\/v4|\/repos\//, "no API path, no answer body");
    return e;
  };
  const gitlab = await refusal(createGitLabIssueTracker({ baseUrl: at, token: TOKEN }).listTodos("acme/models"));
  assert.equal(gitlab.message, "GitLab did not answer the request for the todos of acme/models: try again in a moment");
  await refusal(createGitLabIssueTracker({ baseUrl: dead, token: TOKEN }).listTodoTypes("acme/models"));
  const github = createGitHubIssueTracker({ apiUrl: at, tokenFor: async () => "t" });
  await refusal(github.listTodos("acme/models"));
  await refusal(github.createTodo("acme/models", { title: "Q", body: "x", anchor: ANCHOR, author: "petra" }));
  await refusal(createGitHubIssueTracker({ apiUrl: dead, tokenFor: async () => "t" }).listTodos("acme/models"));
});
