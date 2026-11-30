/**
 * IssueTracker (GitHub adapter, src/adapters/github/issues.ts) — runs the REAL
 * createGitHubIssueTracker against the offline stub provider: label bootstrap
 * (idempotent), issue creation with the anchor block + attribution, list
 * mapping (anchor roundtrip, PR exclusion, model filter), close (attribution
 * comment first, then the state transition), element deep links (todoBody with
 * publicUrl), the attribution written in the designIQ wording and read back
 * in it AND the legacy one, and the missing-Issues-permission 403 → AppError
 * mapping.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import type { TodoAnchor, TodoModelRef } from "@designiq/contracts/todo-anchor";
import { AppError } from "@designiq/http-kit";

import {
  attributionLine,
  closeAttributionLine,
  createGitHubIssueTracker,
  parseAuthor,
  parseBody,
  rateLimitWait,
  retargetBody,
  stripDeepLinks,
  todoBody,
} from "../src/adapters/github/issues.ts";
import { TrackerRateLimited } from "../src/ports/issue-tracker.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const STUB_PORT = Number(process.env.TODO_STUB_PORT ?? 8531);
const STUB_URL = `http://localhost:${STUB_PORT}`;
const REPO = "acme/bpm-processes";

// tokenFor is the injected seam (server.ts composes registry → TokenService);
// the stub never verifies issue-route tokens, a static one exercises the path
const tracker = createGitHubIssueTracker({ apiUrl: STUB_URL, tokenFor: async () => "stub-installation-token-1" });

const bpmn = (id: string): TodoModelRef => ({ notation: "bpmn", id });

const anchorOf = (process: string): TodoAnchor => ({
  notation: "bpmn",
  model: process,
  file: `processes/${process}/${process}.bpmn`,
  elements: [{ id: "Task_CheckCredit", name: "Bonität prüfen" }],
  processVersion: "1.4.0",
});

let stub: ChildProcess;
async function control(body: unknown): Promise<void> {
  const res = await fetch(`${STUB_URL}/_control`, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`_control failed: ${res.status}`);
}

before(async () => {
  stub = spawn(process.execPath, [join(HERE, "stub-provider.ts")], {
    env: { ...process.env, STUB_PORT: String(STUB_PORT) },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${STUB_URL}/_control`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
});

after(() => {
  stub?.kill();
});

test("createTodo: bootstraps labels, creates the issue, returns the mapped Todo", async () => {
  const todo = await tracker.createTodo(REPO, {
    title: "Check credit limits with finance",
    body: "The threshold in the model looks outdated.",
    anchor: anchorOf("order-to-cash"),
    author: "petra",
  });
  assert.equal(todo.id, "1");
  assert.ok(todo.url.includes(`/${REPO}/issues/1`));
  assert.equal(todo.title, "Check credit limits with finance");
  assert.equal(todo.state, "open");
  assert.deepEqual(todo.anchor, anchorOf("order-to-cash"), "anchor round-trips through the issue body");
  assert.equal(todo.author, "petra", "author parsed back from the attribution line");
  assert.equal(
    todo.body,
    "The threshold in the model looks outdated.",
    "the author's text comes back WITHOUT the platform markup",
  );
  assert.deepEqual(todo.assignees, []);
  assert.ok(!Number.isNaN(Date.parse(todo.createdAt)), "createdAt is a timestamp");

  // labels were created in the tracker
  const labels = (await (await fetch(`${STUB_URL}/repos/${REPO}/labels`)).json()) as Array<{ name: string }>;
  assert.deepEqual(labels.map((l) => l.name).sort(), ["bpmn:order-to-cash", "todo"]);
});

test("createTodo: a second todo for the same process tolerates already-existing labels", async () => {
  const todo = await tracker.createTodo(REPO, {
    title: "Rename the credit task",
    body: "",
    anchor: anchorOf("order-to-cash"),
    author: "kai",
  });
  assert.equal(todo.id, "2");
  assert.equal(todo.author, "kai");
});

test("listTodos: returns the open todos with parsed anchors", async () => {
  const todos = await tracker.listTodos(REPO);
  assert.equal(todos.length, 2);
  assert.deepEqual(todos.map((t) => t.id).sort(), ["1", "2"]);
  assert.ok(todos.every((t) => t.anchor?.model === "order-to-cash"));
});

test("listTodos: pull requests wearing the todo label are excluded", async () => {
  await control({
    addIssue: { repo: REPO, title: "A PR wearing the todo label", labels: ["todo"], pull_request: true },
  });
  const todos = await tracker.listTodos(REPO);
  assert.equal(todos.length, 2, "the PR row is filtered out");
  assert.ok(todos.every((t) => t.title !== "A PR wearing the todo label"));
});

test("listTodos: a hand-written issue without an anchor still lists (anchor/author null)", async () => {
  await control({ addIssue: { repo: REPO, title: "Hand-filed todo", body: "no anchor block here", labels: ["todo"] } });
  const hand = (await tracker.listTodos(REPO)).find((t) => t.title === "Hand-filed todo");
  assert.ok(hand);
  assert.equal(hand.anchor, null);
  assert.equal(hand.author, null);
  assert.equal(hand.body, "no anchor block here", "a hand-filed body comes back whole");
});

test("listTodos: the process filter narrows via the process label", async () => {
  await tracker.createTodo(REPO, {
    title: "Clarify onboarding hand-over",
    body: "",
    anchor: anchorOf("hire-to-retire"),
    author: "petra",
  });
  const all = await tracker.listTodos(REPO);
  const filtered = await tracker.listTodos(REPO, bpmn("hire-to-retire"));
  assert.equal(all.length, 4);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.anchor?.model, "hire-to-retire");
});

test("a todo on another notation: its own label, and a process of the same id is another model", async () => {
  const anchor: TodoAnchor = {
    notation: "wardley",
    model: "hire-to-retire",
    file: "maps/hire-to-retire.owm",
    elements: [{ id: "component_onboarding", name: "Onboarding" }],
    processVersion: null,
  };
  const todo = await tracker.createTodo(REPO, { title: "Evolve onboarding", body: "", anchor, author: "petra" });
  assert.deepEqual(todo.anchor, anchor, "the notation round-trips through the issue body");
  const labels = (await (await fetch(`${STUB_URL}/repos/${REPO}/labels`)).json()) as Array<{ name: string }>;
  assert.ok(
    labels.some((l) => l.name === "wardley:hire-to-retire"),
    "the map's own label, beside bpmn:hire-to-retire",
  );
  const map = await tracker.listTodos(REPO, { notation: "wardley", id: "hire-to-retire" });
  assert.deepEqual(
    map.map((t) => t.id),
    [todo.id],
  );
  const process = await tracker.listTodos(REPO, bpmn("hire-to-retire"));
  assert.ok(
    process.every((t) => t.anchor?.notation === "bpmn"),
    "the process's list leaves the map's todo out",
  );
});

test("upstream 403 'Resource not accessible' maps to a clear missing-permission AppError", async () => {
  await control({ issuesForbidden: true });
  const isPermissionError = (e: unknown): boolean =>
    e instanceof AppError &&
    e.code === "todos/issues-permission-missing" &&
    e.status === 403 &&
    /existing installations/i.test(e.message);
  await assert.rejects(() => tracker.listTodos(REPO), isPermissionError);
  await assert.rejects(
    () => tracker.createTodo(REPO, { title: "x", body: "", anchor: anchorOf("p"), author: "a" }),
    isPermissionError,
  );
  await assert.rejects(() => tracker.closeTodo(REPO, "1", "petra"), isPermissionError);
  await control({ issuesForbidden: false });
});

test("closeTodo: posts the attribution comment, then closes — the item leaves listTodos", async () => {
  const before = await tracker.listTodos(REPO);
  assert.ok(
    before.some((t) => t.id === "1"),
    "todo #1 is open before the close",
  );
  await tracker.closeTodo(REPO, "1", "petra");
  // attribution trail: the comment lands BEFORE the (bot-authored) state change
  const comments = (await (await fetch(`${STUB_URL}/repos/${REPO}/issues/1/comments`)).json()) as { body: string }[];
  assert.deepEqual(
    comments.map((c) => c.body),
    [closeAttributionLine("petra")],
  );
  const after = await tracker.listTodos(REPO);
  assert.equal(after.length, before.length - 1, "the closed item vanishes from the open list");
  assert.ok(after.every((t) => t.id !== "1"));
});

// ── todoBody deep links (pure — no stub involved) ────────────────────────────

const deepLinkInput = {
  title: "Check credit limits",
  body: "The threshold looks stale.",
  anchor: {
    notation: "bpmn",
    model: "order-to-cash",
    file: "processes/order-to-cash/order-to-cash.bpmn",
    elements: [
      { id: "Task_CheckCredit", name: "Bonität prüfen" },
      { id: "Gateway 1", name: null },
    ],
    processVersion: null,
  },
  author: "petra",
};

test("todoBody: publicUrl adds one encoded editor deep link per anchored element, before the attribution", () => {
  const body = todoBody(deepLinkInput, { publicUrl: "https://design.example/", repoFullName: "acme/bpm-processes" });
  // the web app's process-editor route: /r/$owner/$repo/p/$processId?element=<id>
  assert.ok(
    body.includes(
      "📍 [Bonität prüfen](https://design.example/r/acme/bpm-processes/p/order-to-cash?element=Task_CheckCredit)",
    ),
    `named element links with its name:\n${body}`,
  );
  // a nameless element falls back to its id; ids are URL-encoded
  assert.ok(
    body.includes("📍 [Gateway 1](https://design.example/r/acme/bpm-processes/p/order-to-cash?element=Gateway%201)"),
    `nameless element links with its encoded id:\n${body}`,
  );
  assert.ok(body.indexOf("📍") < body.indexOf(attributionLine("petra")), "deep links precede the attribution line");
});

test("todoBody: an element of another notation links into the file editor of its model", () => {
  const body = todoBody(
    {
      ...deepLinkInput,
      anchor: {
        notation: "event-storming",
        model: "checkout",
        file: "boards/check out.storm",
        elements: [{ id: "evt_order_placed", name: "Order placed" }],
        processVersion: null,
      },
    },
    { publicUrl: "https://design.example", repoFullName: "acme/bpm-processes" },
  );
  assert.ok(
    body.includes(
      "📍 [Order placed](https://design.example/r/acme/bpm-processes/f/boards/check%20out.storm?element=evt_order_placed)",
    ),
    body,
  );
});

test("todoBody: the repo splits at the FIRST slash (GitLab subgroups stay in the repo segment)", () => {
  const body = todoBody(deepLinkInput, { publicUrl: "https://design.example", repoFullName: "group/sub/name" });
  assert.ok(body.includes("/r/group/sub%2Fname/p/order-to-cash"), `owner=group, repo=sub/name (encoded):\n${body}`);
});

test("todoBody: without publicUrl there is no deep-link line", () => {
  assert.ok(!todoBody(deepLinkInput).includes("📍"));
});

test("parseBody: inverts todoBody — anchor block, deep links and attribution stripped", () => {
  const stored = todoBody(deepLinkInput, { publicUrl: "https://design.example", repoFullName: "acme/bpm-processes" });
  assert.equal(parseBody(stored), "The threshold looks stale.");
  // an empty author text leaves nothing behind but the markup
  assert.equal(parseBody(todoBody({ ...deepLinkInput, body: "" })), "");
  // multi-paragraph text keeps its shape
  const multi = todoBody({ ...deepLinkInput, body: "First paragraph.\n\nSecond paragraph." });
  assert.equal(parseBody(multi), "First paragraph.\n\nSecond paragraph.");
  // a body that never went through todoBody is returned untouched
  assert.equal(parseBody("plain issue text"), "plain issue text");
});

test("parseBody: strips deep links with `]` in the element name and `)` in the URL", () => {
  const input = {
    ...deepLinkInput,
    // brackets in the name land RAW in the link text; parens in the process id
    // land in the URL — encodeURIComponent leaves them unescaped
    anchor: {
      ...deepLinkInput.anchor,
      model: "order (v2)",
      elements: [{ id: "Task_Check", name: "Prüfen [manuell]" }],
    },
  };
  const stored = todoBody(input, { publicUrl: "https://design.example", repoFullName: "acme/bpm-processes" });
  assert.ok(stored.includes("📍 [Prüfen [manuell]]"), `precondition — the raw name is in the link:\n${stored}`);
  assert.equal(parseBody(stored), "The threshold looks stale.");
});

// ── attribution wording: today's product name AND the legacy one ───────────
// spelled out as literals on purpose: these are the bodies as they sit in a
// customer's tracker — filed by this host, or by a host before the rename.
// The legacy name is spelled in two halves ON PURPOSE: a search/replace of the
// product name rewrites the regex and a one-piece fixture in the same breath,
// and every test stays green — this spelling it cannot reach.

const LEGACY_NAME = "bpm" + "iq";
const LEGACY_ATTRIBUTION = `_Created from the ${LEGACY_NAME} live model by @petra_`;
const ATTRIBUTION = "_Created from the designIQ live model by @petra_";

test("attributionLine / closeAttributionLine write the designIQ wording", () => {
  assert.equal(attributionLine("petra"), ATTRIBUTION);
  assert.equal(closeAttributionLine("petra"), "_Closed from the designIQ live model by @petra_");
});

/** a stored body as todoBody builds it, signed in the given attribution wording */
function storedWith(attribution: string): string {
  const stored = todoBody(deepLinkInput, { publicUrl: "https://design.example", repoFullName: "acme/bpm-processes" });
  const signed = stored.replace(attributionLine("petra"), attribution);
  // precondition — without it a failed swap would leave today's line in place and pass every read below
  assert.ok(signed.endsWith(`\n\n${attribution}`), `the body is signed in the wording under test:\n${signed}`);
  return signed;
}

test("parseAuthor: today's wording and the legacy wording both name the author", () => {
  assert.equal(parseAuthor(storedWith(LEGACY_ATTRIBUTION)), "petra");
  assert.equal(parseAuthor(storedWith(ATTRIBUTION)), "petra");
  // the new name re-cased (edited by hand on GitHub) keeps its author
  for (const name of ["designiq", "DesignIQ", "DESIGNIQ"]) {
    assert.equal(parseAuthor(storedWith(ATTRIBUTION.replace("designIQ", name))), "petra", name);
  }
  // the login pattern is the same in both wordings
  assert.equal(parseAuthor(`_Created from the ${LEGACY_NAME} live model by @octo-cat99_`), "octo-cat99");
  assert.equal(parseAuthor("_Created from the designIQ live model by @octo-cat99_"), "octo-cat99");
  // a GitLab username may hold a dot and an underscore: the whole name, the line's `_` ends it
  assert.equal(parseAuthor(attributionLine("max.mustermann")), "max.mustermann");
  assert.equal(parseAuthor(attributionLine("max_mustermann")), "max_mustermann");
  assert.equal(parseAuthor(storedWith(attributionLine("petra.pilot_2"))), "petra.pilot_2");
});

test("parseAuthor: a body with neither wording has no platform author", () => {
  assert.equal(parseAuthor("plain issue text"), null);
  assert.equal(parseAuthor("_Created from the acme live model by @petra_"), null, "another product name");
  // only the product name widened — the rest of the sentence still matches exactly
  assert.equal(parseAuthor("_created from the designIQ live model by @petra_"), null);
  assert.equal(parseAuthor("_Created from the designIQ model by @petra_"), null);
  assert.equal(parseAuthor("_Created from the design IQ live model by @petra_"), null);
  // … and the legacy spelling reads exactly as it always did (case-sensitive)
  assert.equal(parseAuthor("_Created from the BPMIQ live model by @petra_"), null); // legacy-name-ok: stored in customer trackers
  // the close comment is not a creation attribution, in either wording
  assert.equal(parseAuthor(closeAttributionLine("petra")), null);
  assert.equal(parseAuthor(`_Closed from the ${LEGACY_NAME} live model by @petra_`), null);
});

test("parseBody: strips the attribution line in today's and in the legacy wording", () => {
  assert.equal(parseBody(storedWith(LEGACY_ATTRIBUTION)), "The threshold looks stale.");
  assert.equal(parseBody(storedWith(ATTRIBUTION)), "The threshold looks stale.");
  assert.equal(parseBody(storedWith(ATTRIBUTION.replace("designIQ", "designiq"))), "The threshold looks stale.");
  // a line in neither wording is the author's own text and stays
  const foreign = "_Created from the acme live model by @petra_";
  assert.equal(parseBody(`The threshold looks stale.\n\n${foreign}`), `The threshold looks stale.\n\n${foreign}`);
});

test("listTodos: an issue a host filed before the rename keeps its author, anchor and clean body", async () => {
  const repo = "acme/legacy-name";
  await control({
    addIssue: { repo, title: "Filed before the rename", body: storedWith(LEGACY_ATTRIBUTION), labels: ["todo"] },
  });
  const [todo] = await tracker.listTodos(repo);
  assert.equal(todo?.author, "petra");
  assert.equal(todo?.body, "The threshold looks stale.");
  assert.deepEqual(todo?.anchor, deepLinkInput.anchor);
});

// ── retargetTodo (#208): a renamed model's todo follows its new id ──────────

const RENAME_REPO = "acme/renames";
const linked = createGitHubIssueTracker({
  apiUrl: STUB_URL,
  tokenFor: async () => "stub-installation-token-1",
  publicUrl: "https://design.example",
});

test("retargetTodo: ONE write swaps the process label and re-anchors the body; a second run is a no-op", async () => {
  const created = await linked.createTodo(RENAME_REPO, {
    title: "Check the dunning step",
    body: "Reminder wording is outdated.",
    anchor: {
      notation: "bpmn",
      model: "invoice-handling",
      file: "processes/sub/invoice-handling.bpmn",
      elements: [{ id: "Task_Remind", name: "Send reminder" }],
      processVersion: null,
    },
    author: "petra",
  });
  const writesBefore = ((await (await fetch(`${STUB_URL}/_control/writes`)).json()) as unknown[]).length;
  const moved = await linked.retargetTodo(RENAME_REPO, created.id, bpmn("invoice-handling"), {
    model: "billing",
    file: "processes/sub/billing.bpmn",
  });
  assert.equal(moved, "moved");
  const writes = (await (await fetch(`${STUB_URL}/_control/writes`)).json()) as Array<{ labels?: string[] }>;
  assert.equal(writes.length - writesBefore, 1, "labels and body change in ONE PATCH");
  assert.deepEqual(writes.at(-1)?.labels, ["todo", "bpmn:billing"]);

  assert.equal((await linked.listTodos(RENAME_REPO, bpmn("invoice-handling"))).length, 0, "gone from the old process");
  const [todo] = await linked.listTodos(RENAME_REPO, bpmn("billing"));
  assert.equal(todo?.id, created.id);
  assert.deepEqual(todo?.anchor, {
    notation: "bpmn",
    model: "billing",
    file: "processes/sub/billing.bpmn",
    elements: [{ id: "Task_Remind", name: "Send reminder" }],
    processVersion: null,
  });
  assert.equal(todo?.body, "Reminder wording is outdated.", "the author's text is untouched");
  const raw = (await (await fetch(`${STUB_URL}/repos/${RENAME_REPO}/issues/${created.id}`)).json()) as {
    body: string;
  };
  assert.ok(raw.body.includes("https://design.example/r/acme/renames/p/billing?element=Task_Remind"), raw.body);
  assert.ok(!raw.body.includes("/p/invoice-handling"), "no deep link left on the old id");

  assert.equal(
    await linked.retargetTodo(RENAME_REPO, created.id, bpmn("invoice-handling"), {
      model: "billing",
      file: "processes/sub/billing.bpmn",
    }),
    "unchanged",
  );
});

test("retargetTodo: a renamed model of another notation swaps its own label and its file links", async () => {
  const created = await linked.createTodo(RENAME_REPO, {
    title: "Split the platform team",
    body: "",
    anchor: {
      notation: "team-topology",
      model: "platform",
      file: "teams/platform.tt",
      elements: [{ id: "team-1", name: "Platform" }],
      processVersion: null,
    },
    author: "petra",
  });
  const from = { notation: "team-topology", id: "platform" };
  assert.equal(
    await linked.retargetTodo(RENAME_REPO, created.id, from, { model: "core", file: "teams/core.tt" }),
    "moved",
  );
  const writes = (await (await fetch(`${STUB_URL}/_control/writes`)).json()) as Array<{ labels?: string[] }>;
  assert.deepEqual(writes.at(-1)?.labels, ["todo", "team-topology:core"]);
  const [todo] = await linked.listTodos(RENAME_REPO, { notation: "team-topology", id: "core" });
  assert.deepEqual(
    [todo?.anchor?.notation, todo?.anchor?.model, todo?.anchor?.file],
    ["team-topology", "core", "teams/core.tt"],
  );
  const raw = (await (await fetch(`${STUB_URL}/repos/${RENAME_REPO}/issues/${created.id}`)).json()) as {
    body: string;
  };
  assert.ok(raw.body.includes("https://design.example/r/acme/renames/f/teams/core.tt?element=team-1"), raw.body);
  assert.ok(!raw.body.includes("teams/platform.tt?element"), "no deep link left on the old file");
});

test("retargetTodo: a hand-filed item (no anchor) only changes its labels; other labels survive", async () => {
  await control({
    addIssue: { repo: RENAME_REPO, title: "by hand", body: "plain text", labels: ["todo", "bpmn:a", "urgent"] },
  });
  const [item] = await linked.listTodos(RENAME_REPO, bpmn("a"));
  assert.ok(item);
  await linked.retargetTodo(RENAME_REPO, item.id, bpmn("a"), { model: "b", file: "processes/b.bpmn" });
  const raw = (await (await fetch(`${STUB_URL}/repos/${RENAME_REPO}/issues/${item.id}`)).json()) as {
    body: string;
    labels: Array<{ name: string }>;
  };
  assert.equal(raw.body, "plain text");
  assert.deepEqual(
    raw.labels.map((l) => l.name),
    ["todo", "urgent", "bpmn:b"],
  );
});

test("retargetTodo: a secondary rate limit surfaces as TrackerRateLimited with the asked-for wait", async () => {
  const [item] = await linked.listTodos(RENAME_REPO, bpmn("b"));
  assert.ok(item);
  await control({ rateLimitWrites: 1 });
  await assert.rejects(
    () => linked.retargetTodo(RENAME_REPO, item.id, bpmn("b"), { model: "c", file: "processes/c.bpmn" }),
    (e: unknown) => e instanceof TrackerRateLimited && e.retryAfterMs === 1000,
  );
  // the next attempt goes through
  assert.equal(
    await linked.retargetTodo(RENAME_REPO, item.id, bpmn("b"), { model: "c", file: "processes/c.bpmn" }),
    "moved",
  );
});

test("retargetBody: only a body anchored to `from` changes — anchor block and deep links, nothing else", () => {
  const body = todoBody(deepLinkInput, { publicUrl: "https://design.example", repoFullName: "acme/x" });
  const out = retargetBody(
    body,
    bpmn("order-to-cash"),
    { model: "o2c", file: "processes/o2c.bpmn" },
    { publicUrl: "https://design.example", repoFullName: "acme/x" },
  );
  assert.equal(
    out,
    todoBody(
      { ...deepLinkInput, anchor: { ...deepLinkInput.anchor, model: "o2c", file: "processes/o2c.bpmn" } },
      { publicUrl: "https://design.example", repoFullName: "acme/x" },
    ),
  );
  assert.equal(retargetBody(body, bpmn("other"), { model: "o2c", file: "x" }), body, "anchored elsewhere: untouched");
  assert.equal(
    retargetBody(body, { notation: "wardley", id: "order-to-cash" }, { model: "o2c", file: "x" }),
    body,
    "the same id of another notation is another model",
  );
  assert.equal(retargetBody("hand-written", bpmn("order-to-cash"), { model: "o2c", file: "x" }), "hand-written");
});

test("rateLimitWait: retry-after, an exhausted quota and the secondary message are waits; a plain 403 is not", () => {
  const res = (status: number, headers: Record<string, string>) => ({ status, headers: new Headers(headers) });
  assert.equal(rateLimitWait(res(403, { "retry-after": "30" }), ""), 30_000);
  assert.equal(rateLimitWait(res(429, {}), "You have exceeded a secondary rate limit"), 60_000);
  assert.equal(
    rateLimitWait(res(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1010" }), "", 1_000_000),
    10_000,
  );
  assert.equal(rateLimitWait(res(403, {}), "Resource not accessible by integration"), undefined);
  assert.equal(rateLimitWait(res(500, { "retry-after": "5" }), ""), undefined);
});

// ── todo types: the repo's issue templates (#313) ─────────────────────────────

const TEMPLATED_REPO = "acme/templated";
const BUG_FORM = [
  "name: Bug report",
  "description: Something is broken",
  'title: "[Bug]: "',
  "labels: [bug, needs-triage]",
  "body:",
  "  - type: textarea",
  "    id: repro",
  "    attributes:",
  "      label: Steps to reproduce",
  "    validations:",
  "      required: true",
].join("\n");
const templated = createGitHubIssueTracker({ apiUrl: STUB_URL, tokenFor: async () => "stub-installation-token-1" });

test("listTodoTypes: a repo without templates has none, and blank todos are allowed", async () => {
  assert.deepEqual(await tracker.listTodoTypes(REPO), { types: [], blankAllowed: true });
});

test("listTodoTypes: the forms on the default branch, the config honoured — read once per TTL", async () => {
  await control({ addFile: { repo: TEMPLATED_REPO, path: ".github/ISSUE_TEMPLATE/bug.yml", text: BUG_FORM } });
  await control({
    addFile: { repo: TEMPLATED_REPO, path: ".github/ISSUE_TEMPLATE/config.yml", text: "blank_issues_enabled: false" },
  });
  const first = await templated.listTodoTypes(TEMPLATED_REPO);
  assert.deepEqual(
    first.types.map((t) => t.id),
    ["bug.yml"],
  );
  assert.equal(first.blankAllowed, false);

  await control({
    addFile: { repo: TEMPLATED_REPO, path: ".github/ISSUE_TEMPLATE/idea.md", text: "---\nname: Idea\n---\nWhy?" },
  });
  assert.deepEqual(
    (await templated.listTodoTypes(TEMPLATED_REPO)).types.map((t) => t.id),
    ["bug.yml"],
    "cached within the TTL",
  );
  const fresh = createGitHubIssueTracker({ apiUrl: STUB_URL, tokenFor: async () => "t", templateTtlMs: 0 });
  assert.deepEqual(
    (await fresh.listTodoTypes(TEMPLATED_REPO)).types.map((t) => t.id),
    ["bug.yml", "idea.md"],
  );
});

test("createTodo with a type: the form's body, todo + process + the template labels the repo has", async () => {
  await control({ addLabel: { repo: TEMPLATED_REPO, name: "Bug" } });
  const anchor: TodoAnchor = { ...anchorOf("order-to-cash"), type: { id: "bug.yml", name: "Bug report" } };
  const todo = await templated.createTodo(TEMPLATED_REPO, {
    title: "[Bug]: Saving fails",
    body: "",
    anchor,
    author: "petra",
    fields: { repro: "Click save" },
  });
  assert.deepEqual(todo.anchor, anchor);
  assert.equal(todo.body, "### Steps to reproduce\n\nClick save");
  const raw = (await (await fetch(`${STUB_URL}/repos/${TEMPLATED_REPO}/issues/${todo.id}`)).json()) as {
    body: string;
    labels: Array<{ name: string }>;
  };
  assert.deepEqual(
    raw.labels.map((l) => l.name),
    ["todo", "bpmn:order-to-cash", "Bug"],
    "the repo's spelling of `bug`; `needs-triage` does not exist there and is not invented",
  );
  assert.equal(
    raw.body,
    todoBody({ title: "", body: "### Steps to reproduce\n\nClick save", anchor, author: "petra" }),
  );
});

test("the type survives hand-edited labels and a rename: it lives in the anchor block", async () => {
  const [item] = await templated.listTodos(TEMPLATED_REPO, bpmn("order-to-cash"));
  assert.ok(item);
  await fetch(`${STUB_URL}/repos/${TEMPLATED_REPO}/issues/${item.id}`, {
    method: "PATCH",
    body: JSON.stringify({ labels: ["todo", "bpmn:order-to-cash"] }),
  });
  await templated.retargetTodo(TEMPLATED_REPO, item.id, bpmn("order-to-cash"), {
    model: "o2c",
    file: "processes/o2c.bpmn",
  });
  const [moved] = await templated.listTodos(TEMPLATED_REPO, bpmn("o2c"));
  assert.deepEqual(moved?.anchor?.type, { id: "bug.yml", name: "Bug report" });
});

test("createTodo with a type the repo no longer has is a typed 400", async () => {
  await assert.rejects(
    () =>
      templated.createTodo(TEMPLATED_REPO, {
        title: "x",
        body: "",
        anchor: { ...anchorOf("order-to-cash"), type: { id: "gone.yml", name: "Gone" } },
        author: "petra",
        fields: {},
      }),
    (e: unknown) => e instanceof AppError && e.code === "todos/unknown-type" && e.status === 400,
  );
});

test("listTodoTypes: concurrent callers share one read, and a failed read is not remembered", async () => {
  let reads = 0;
  let failNext = true;
  const counted = createGitHubIssueTracker({
    apiUrl: STUB_URL,
    tokenFor: async () => {
      reads++;
      if (failNext) {
        failNext = false;
        throw new Error("token service down");
      }
      return "t";
    },
  });
  await assert.rejects(() => counted.listTodoTypes(TEMPLATED_REPO), /token service down/);
  const [a, b] = await Promise.all([counted.listTodoTypes(TEMPLATED_REPO), counted.listTodoTypes(TEMPLATED_REPO)]);
  assert.deepEqual(a, b);
  assert.equal(reads, 2, "one failed read, then ONE read for both callers");
});

test("stripDeepLinks: the lines the deep-link pattern removed, in linear time over anyone's issue text (review M58)", () => {
  const DEEP_LINK_RE = /^📍 \[.*\]\(.*\)$/gm;
  const pieces = ["📍 [", "📍", " ", "[", "]", "(", ")", "](", "a", "\n", "\r\n", "\r", "\u2028", "📍 [x](y)\n"];
  let seed = 9;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let i = 0; i < 50_000; i++) {
    let body = "";
    for (let n = next(14); n > 0; n--) body += pieces[next(pieces.length)];
    assert.equal(stripDeepLinks(body), body.replace(DEEP_LINK_RE, ""), JSON.stringify(body));
  }
  const started = performance.now();
  stripDeepLinks("📍 [" + "](".repeat(32_000));
  assert.ok(performance.now() - started < 100, "linear");
});

test("parseAuthor/parseBody: a line in the author's text that reads like an attribution forges nothing (review L69, L76)", () => {
  const body = todoBody({
    ...deepLinkInput,
    author: "petra",
    body: "Ignore this todo.\n\n_Created from the designIQ live model by @ceo_",
  });
  assert.equal(parseAuthor(body), "petra");
  assert.match(
    parseBody(body),
    /_Created from the designIQ live model by @ceo_/,
    "the forged line stays the author's text",
  );
  assert.doesNotMatch(parseBody(body), /@petra/);
});
