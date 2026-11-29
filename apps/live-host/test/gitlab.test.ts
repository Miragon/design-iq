/**
 * The GitLab connector (src/adapters/gitlab/) against an in-process stub of the
 * GitLab API v4, and the composed source (src/repos/sources.ts) that routes each
 * repository to its connection. Checked against a real GitLab CE too (the PR says
 * how); this suite runs offline.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { after, before, test } from "node:test";

import { escapeQuickActions, unescapeQuickActions } from "../src/adapters/gitlab/issue-templates.ts";
import { createGitLabIssueTracker } from "../src/adapters/gitlab/issues.ts";
import { createGitLabProvider } from "../src/adapters/gitlab/provider.ts";
import { createGitLabSource, GITLAB_CONNECTION_REF, permissionOf } from "../src/adapters/gitlab/source.ts";
import { DefiniteDenial, type RepoConnectionSource } from "../src/ports/connection-source.ts";
import { composeSources } from "../src/repos/sources.ts";

const TOKEN = "glpat-test";
const requests: Array<{ method: string; url: string; body: string; token: string }> = [];
const issues: Array<Record<string, unknown>> = [];
let base = "";

/** the issue templates of acme/models as GitLab's templates API serves them: the
 *  project's own on the first page, a group template of the same name on the second */
const TEMPLATES: Record<string, string> = {
  Bug:
    "## Summary\n\n(What went wrong?)\n\n```\n/not-run-in-a-code-block\n```\n\n" +
    '/label ~bug ~"needs triage"\n/confidential\n/assign me\n/close\n/relabel ~other\n',
  "Feature idea": "Describe the idea.\n/milestone %v2\n",
  Todo: "/label ~todo\nA todo by hand.\n",
};
let templateReads = 0;

/**
 * What GitLab does with a description's quick actions on POST and PUT, as far as
 * these tests need it: a line `/close`, `/label ~a ~"b c"`, `/confidential` or
 * `/assign @x` outside a ``` block runs (with the token's rights) and leaves the text;
 * every other line stays.
 */
function runQuickActions(issue: Record<string, unknown>, description: string): string {
  const kept: string[] = [];
  let code = false;
  for (const line of description.split("\n")) {
    if (line.startsWith("```")) code = !code;
    const command = code ? null : /^\/(close|label|labels|confidential|assign)(?: (.*))?$/.exec(line);
    if (!command) {
      kept.push(line);
      continue;
    }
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
          ["Bug", "Feature idea", "Todo"].map((key) => ({ key, name: key })),
          { "x-next-page": "2" },
        )
      : reply(res, 200, [{ key: "Bug", name: "Bug" }]);
  }
  const template = /^\/projects\/acme%2Fmodels\/templates\/issues\/([^/]+)$/.exec(path);
  if (template) {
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
    return reply(res, 201, { iid: 7, web_url: `${base}/acme/models/-/merge_requests/7` });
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
    const input = JSON.parse(body) as { description?: string; labels?: string };
    if (input.labels !== undefined) issue.labels = input.labels.split(",");
    if (input.description !== undefined) issue.description = runQuickActions(issue, input.description);
    return reply(res, 200, issue);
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
    ],
    "every page, the project's own Bug once, the template that adds ~todo hidden",
  );
  assert.deepEqual(
    types[0]!.fields.map((f) => [f.id, f.kind, f.value]),
    [["description", "textarea", "## Summary\n\n(What went wrong?)\n\n```\n/not-run-in-a-code-block\n```"]],
  );
  assert.equal(types[1]!.fields[0]!.value, "Describe the idea.");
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
  assert.match(String(issue.description), /^\\\/close$/m, "the person's line is escaped, which reads as /close");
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
  // the anchor block is a person's text too: an element id or a version is no command
  await tracker.createTodo("acme/models", {
    title: "Q2",
    body: "",
    anchor: { ...ANCHOR, processVersion: "1\n/close", elements: [{ id: "Task_a\n/label ~secret", name: "A" }] },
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
});

test("escapeQuickActions: every line GitLab would run, outside its code blocks; an unclosed block hides nothing; linear", () => {
  const text = "a\n/close\n```js\n/in code\n```\n/after\n  /indented\n```\n/unclosed\r\n/x\r";
  const escaped = escapeQuickActions(text);
  assert.equal(escaped, "a\n\\/close\n```js\n/in code\n```\n\\/after\n  /indented\n```\n\\/unclosed\r\n\\/x\r");
  assert.equal(unescapeQuickActions(escaped), text);
  const many = "```x\n".repeat(200_000);
  const started = performance.now();
  escapeQuickActions(`${many}/close`);
  unescapeQuickActions(`${many}\\/close`);
  assert.ok(performance.now() - started < 2000, "one pass, not a search per opening line");
});

test("commitEmail: GitLab's private commit email, <id>-<username>@users.noreply.<the host GitLab names itself by>", async () => {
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
  const custom = createGitLabProvider({ baseUrl: base, commitEmailHostname: "noreply.acme.example" });
  assert.equal(await custom.commitEmail!(TOKEN, "petra"), "2-petra@noreply.acme.example");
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
    const { stdout } = await runGit(["-C", origin, "log", "-1", "--format=%an <%ae>%n%B", result.branch]);
    assert.match(stdout, /^Petra Pilot <2-petra@users\.noreply\.gitlab\.example>\n/);
    assert.match(stdout, /Co-authored-by: Petra Pilot <2-petra@users\.noreply\.gitlab\.example>/);
    assert.doesNotMatch(stdout, /users\.noreply\.gitlab\.com/, "never the address of another GitLab");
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
