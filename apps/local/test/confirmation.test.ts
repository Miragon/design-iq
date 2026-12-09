/**
 * The user's yes before designIQ writes what the model alone may not decide
 * (src/domain/confirmation.ts, docs/local-designiq-design.md#confirmation-forms):
 * init_content_repo's designiq.yml and a write outside the client's roots.
 *
 * Several clients declare MCP form elicitation and never show the form: the Desktop
 * Code tab and the VS Code extension answer "decline" within milliseconds
 * (anthropics/claude-code#105334, #98256), Cowork answers "cancel" in about 50 ms or
 * never (anthropics/claude-ai-mcp#1085). The server runs in this process with short
 * bounds, against fake clients that answer the way those hosts do: at once, after a
 * pause (a person), with a ticked accept, with a cancel, never, and without forms.
 */
import assert from "node:assert/strict";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { type BpmnEngineRunner, InlineRunner } from "@designiq/model-engines";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { type Confirmation, FORM_TIMEOUT_MS, FORM_UNSEEN_UNDER_MS, judgeForm } from "../src/domain/confirmation.ts";
import type { Kind } from "../src/domain/folder.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";
import { tempDir } from "./temp-dir.ts";

/** the bounds the in-process server runs with: a fake person answers after PAUSE */
const UNSEEN_UNDER = 300;
const PAUSE = 700;
const TIMEOUT = 1500;

type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, boolean> };
type Reply = (message: string) => Answer | Promise<Answer>;

const later = (ms: number, answer: Answer) => () => new Promise<Answer>((done) => setTimeout(() => done(answer), ms));
const ticked: Answer = { action: "accept", content: { confirm: true } };
const never: Reply = () => new Promise<Answer>(() => undefined);
/** the first form gets the first reply, the second the second, and so on; the last one repeats */
const inTurn = (...replies: Reply[]): Reply => {
  let n = 0;
  return (message) => replies[Math.min(n++, replies.length - 1)]!(message);
};

interface Fake {
  readonly client: Client;
  /** the messages of every form the server sent */
  readonly asked: string[];
  /** the form requests the server withdrew (notifications/cancelled) */
  readonly withdrawn: number[];
  call(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ isError: boolean; text: string; structured: Record<string, unknown> }>;
  close(): Promise<void>;
}

/** designIQ local in this process, and a client that answers its forms with `reply` (none: no elicitation declared) */
async function fake(opts: {
  reply?: Reply;
  project?: string;
  roots?: readonly string[];
  root?: string;
  kind?: Kind;
}): Promise<Fake> {
  const engine: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this test")) };
  const { server } = createLocalServer({
    kind: opts.kind ?? "plugin",
    version: "0.0.0-test",
    env: {
      cwd: tempDir("designiq-cwd-"),
      home: tempDir("designiq-home-"),
      ...(opts.project !== undefined ? { claudeProjectDir: opts.project } : {}),
      ...(opts.root !== undefined ? { designiqRoot: opts.root } : {}),
    },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn: engine, runner: new InlineRunner({}) },
    log: () => undefined,
    runtime: {
      pid: 0,
      node: process.version,
      platform: "test",
      startedAt: "",
      kindSource: "test",
      envNames: [],
      build: { from: "source", commit: null },
    },
    form: { timeoutMs: TIMEOUT, unseenUnderMs: UNSEEN_UNDER },
  });
  const capabilities: Record<string, unknown> = {};
  if (opts.reply !== undefined) capabilities.elicitation = { form: {} };
  if (opts.roots !== undefined) capabilities.roots = { listChanged: true };
  const client = new Client({ name: "designiq-confirmation-test", version: "0.0.0" }, { capabilities });
  const asked: string[] = [];
  const withdrawn: number[] = [];
  const reply = opts.reply;
  if (reply !== undefined) {
    client.setRequestHandler("elicitation/create", async (request) => {
      asked.push(String((request.params as { message?: unknown }).message ?? ""));
      return reply(asked.at(-1)!);
    });
  }
  if (opts.roots !== undefined) {
    const uris = opts.roots.map((p) => ({ uri: pathToFileURL(p).href }));
    client.setRequestHandler("roots/list", async () => ({ roots: uris }));
  }
  client.setNotificationHandler("notifications/cancelled", async () => {
    withdrawn.push(Date.now());
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client,
    asked,
    withdrawn,
    async call(name, args) {
      const r = await client.callTool({ name, arguments: args });
      const content = (r.content ?? []) as Array<{ type: string; text?: string }>;
      return {
        isError: r.isError === true,
        text: content.map((c) => c.text ?? "").join("\n"),
        structured: (r.structuredContent ?? {}) as Record<string, unknown>,
      };
    },
    async close() {
      await client.close();
    },
  };
}

const folder = (): string => realpathSync.native(tempDir("designiq-confirm-"));
const created = (dir: string): boolean => existsSync(join(dir, "designiq.yml"));

// ── the rule ────────────────────────────────────────────────────────────────

test("the rule: a ticked accept is a yes; any other answer is a person's no only when it comes too late to be a host's", () => {
  const judge = (reply: Parameters<typeof judgeForm>[0]): Confirmation => judgeForm(reply, { timeoutMs: 30_000 });
  assert.equal(FORM_UNSEEN_UNDER_MS, 1500, "the documented threshold");
  assert.equal(FORM_TIMEOUT_MS, 30_000, "the documented bound, below the 60 s some hosts give a whole tool call");
  assert.equal(
    judge({ kind: "answer", action: "accept", ticked: true, ms: 3 }).outcome,
    "yes",
    "a ticked accept, however fast",
  );
  for (const action of ["decline", "cancel", "accept"] as const) {
    assert.equal(judge({ kind: "answer", action, ticked: false, ms: 8 }).outcome, "unseen", `${action} in 8 ms`);
    assert.equal(judge({ kind: "answer", action, ticked: false, ms: 1499 }).outcome, "unseen", `${action} in 1499 ms`);
    const no = judge({ kind: "answer", action, ticked: false, ms: 4200 });
    assert.deepEqual(no, { outcome: "no", action, ms: 4200 }, `${action} after 4.2 s: a person's no`);
  }
  const fast = judge({ kind: "answer", action: "decline", ticked: false, ms: 8 });
  assert.ok(
    fast.outcome === "unseen" && /"decline" after 8 ms/.test(fast.why),
    "the words say what came back, and when",
  );
  const late = judge({ kind: "timeout", ms: 30_000 });
  assert.ok(late.outcome === "unseen" && /no answer within 30 s/.test(late.why));
  const failed = judge({ kind: "error", code: "-32601", ms: 2 });
  assert.ok(failed.outcome === "unseen" && /error -32601/.test(failed.why));
});

// ── init_content_repo against the fake clients ──────────────────────────────

test("a client that declines at once: nobody declined, so a yes in the chat counts", async () => {
  const project = folder();
  const c = await fake({ reply: () => ({ action: "decline" }), project });
  const first = await c.call("init_content_repo", { path: project });
  assert.equal(first.structured.code, "init/unconfirmed", "no yes yet: refused");
  assert.match(first.text, /did not show designIQ's confirmation form/, "it says the form was not shown");
  assert.match(first.text, /"decline" after \d+ ms/, "and what came back");
  assert.match(first.text, /Ask the user in the chat .* confirmed: true/, "and what to do");
  assert.ok(!/The user did not agree/.test(first.text), "never that the user declined");
  assert.ok(!created(project), "nothing written");
  const second = await c.call("init_content_repo", { path: project, confirmed: true });
  assert.ok(!second.isError, `the chat's yes counts (${String(second.structured.code ?? "")})`);
  assert.ok(created(project), "designiq.yml written");
  assert.equal(second.structured.confirmedBy, "chat");
  assert.match(second.text, /yes in the chat/, "the result says which yes counted");
  assert.equal(c.asked.length, 1, "the client that showed no form is not sent another one");
  await c.close();
});

test("a client that declines after a pause: a person declined, and confirmed: true does not override it", async () => {
  const project = folder();
  const c = await fake({ reply: later(PAUSE, { action: "decline" }), project });
  const answer = await c.call("init_content_repo", { path: project, confirmed: true });
  assert.equal(answer.structured.code, "init/declined");
  assert.match(answer.text, /The user declined designIQ's confirmation form/);
  assert.match(answer.text, /nothing was written/);
  assert.ok(!created(project), "nothing written");
  assert.equal((answer.structured.form as Confirmation).outcome, "no", "structuredContent states the outcome");
  await c.close();
});

test(
  "a person's no holds for the next calls: a form that goes unseen after it leaves the chat's yes out, and forms go on",
  { timeout: 20_000 },
  async () => {
    // a steered model calls again with confirmed: true; the person dismisses the repeated form at once, then not at all
    const project = folder();
    const c = await fake({
      reply: inTurn(later(PAUSE, { action: "decline" }), () => ({ action: "decline" }), never, later(PAUSE, ticked)),
      project,
    });
    const no = await c.call("init_content_repo", { path: project, confirmed: true });
    assert.equal(no.structured.code, "init/declined", "the person's no");
    for (const how of ["dismissed at once", "left unanswered"]) {
      const again = await c.call("init_content_repo", { path: project, confirmed: true });
      assert.equal(again.structured.code, "init/declined", `${how}: the earlier no stands`);
      assert.ok(!created(project), `${how}: nothing written`);
      assert.equal((again.structured.form as Confirmation).outcome, "unseen", `${how}: this form's outcome as it was`);
      assert.equal((again.structured.declinedBefore as Confirmation | undefined)?.outcome, "no", "and the earlier no");
      assert.match(again.text, /The user declined designIQ's confirmation form .*earlier/, `${how}: it names the no`);
      assert.match(again.text, /yes in the chat does not override/i, `${how}: and why confirmed: true does not count`);
      assert.ok(!/confirmed: true only after/.test(again.text), `${how}: it does not ask for confirmed: true`);
    }
    assert.equal(c.asked.length, 3, "every call sent the form: an unseen form after a person's answer stops none");
    const yes = await c.call("init_content_repo", { path: project });
    assert.ok(!yes.isError, `the user changed their mind in the form (${String(yes.structured.code ?? "")})`);
    assert.equal(yes.structured.confirmedBy, "form");
    assert.equal(c.asked.length, 4, "the form was sent again");
    assert.ok(created(project));
    await c.close();
  },
);

test("a client that accepts: the form's yes is enough, for a folder the client did not name too", async () => {
  const unnamed = folder();
  const c = await fake({ reply: later(PAUSE, ticked) });
  const answer = await c.call("init_content_repo", { path: unnamed });
  assert.ok(!answer.isError, `accepted: created (${String(answer.structured.code ?? "")})`);
  assert.ok(created(unnamed));
  assert.equal(answer.structured.confirmedBy, "form");
  assert.ok(c.asked[0]?.includes(unnamed), "the form names the folder");
  const unticked = folder();
  const sloppy = await fake({ reply: later(PAUSE, { action: "accept", content: { confirm: false } }) });
  const no = await sloppy.call("init_content_repo", { path: unticked, confirmed: true });
  assert.equal(no.structured.code, "init/declined", "an accept without the box ticked is a person's no");
  assert.ok(!created(unticked));
  assert.equal((no.structured.form as { action?: unknown }).action, "accept");
  assert.ok(!/declined/.test(no.text), `the text does not call the accept a decline: ${no.text}`);
  assert.match(no.text, /"Create designiq\.yml" left unticked/, "it says what the user did");
  assert.match(no.text, /call init_content_repo again: the form shows again/, "and that the form shows again");
  assert.ok(!/Do not ask again/.test(no.text), "nothing tells Claude to drop it");
  await c.close();
  await sloppy.close();
});

test("a client that cancels: at once it showed nothing; after a pause the user closed the form", async () => {
  const project = folder();
  const fast = await fake({ reply: () => ({ action: "cancel" }), project });
  const counted = await fast.call("init_content_repo", { path: project, confirmed: true });
  assert.ok(
    !counted.isError,
    `a cancel at once is no answer: the chat's yes counts (${String(counted.structured.code ?? "")})`,
  );
  assert.ok(created(project));
  const other = folder();
  const slow = await fake({ reply: later(PAUSE, { action: "cancel" }), project: other });
  const closed = await slow.call("init_content_repo", { path: other, confirmed: true });
  assert.equal(closed.structured.code, "init/declined", "a person closed the form: no yes");
  assert.match(closed.text, /closed designIQ's confirmation form without agreeing/);
  assert.match(closed.text, /call init_content_repo again/, "and the form shows again when they still want it");
  assert.ok(!created(other));
  await fast.close();
  await slow.close();
});

test(
  "a client that never answers: designIQ stops waiting, withdraws the form and lets the chat's yes count",
  { timeout: 20_000 },
  async () => {
    const project = folder();
    const c = await fake({ reply: () => new Promise<Answer>(() => undefined), project });
    const started = Date.now();
    const first = await c.call("init_content_repo", { path: project });
    const waited = Date.now() - started;
    assert.ok(waited >= TIMEOUT && waited < TIMEOUT + 2000, `the wait is bounded (${waited} ms)`);
    assert.equal(first.structured.code, "init/unconfirmed");
    assert.match(first.text, /no answer within 1\.5 s/, "it says no answer came");
    assert.ok(!created(project));
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(c.withdrawn.length, 1, "the unanswered form is withdrawn (notifications/cancelled)");
    const again = Date.now();
    const second = await c.call("init_content_repo", { path: project, confirmed: true });
    assert.ok(!second.isError, `the chat's yes counts (${String(second.structured.code ?? "")})`);
    assert.ok(Date.now() - again < TIMEOUT, "and the second call does not wait for a form again");
    assert.equal(c.asked.length, 1, "one form only");
    assert.ok(created(project));
    await c.close();
  },
);

test("a client without forms: confirmed: true after the user's yes in the chat, for a folder the client named", async () => {
  const project = folder();
  const c = await fake({ project });
  const first = await c.call("init_content_repo", { path: project });
  assert.equal(first.structured.code, "init/unconfirmed");
  assert.match(first.text, /shows no confirmation forms/);
  const unnamed = folder();
  const elsewhere = await c.call("init_content_repo", { path: unnamed, confirmed: true });
  assert.equal(elsewhere.structured.code, "init/not-named", "the chat's yes counts only for a folder the client named");
  const second = await c.call("init_content_repo", { path: project, confirmed: true });
  assert.ok(!second.isError);
  assert.equal(second.structured.confirmedBy, "chat");
  assert.ok(created(project) && !created(unnamed));
  await c.close();
});

// ── a write outside the client's roots ──────────────────────────────────────

test("a write outside the roots: a form nobody saw leaves the `root` route; a person's no refuses", async () => {
  const repo = (): string => realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
  const elsewhere = folder();
  const a = repo();
  const fast = await fake({ reply: () => ({ action: "decline" }), root: a, roots: [elsewhere] });
  const unseen = await fast.call("create_model", { path: "processes/x.owm" });
  assert.equal(unseen.structured.code, "folder/outside-roots", "not the user's no: the write needs `root`");
  assert.match(unseen.text, /did not show designIQ's confirmation form/);
  const withRoot = await fast.call("create_model", { path: "processes/x.owm", root: a });
  assert.ok(!withRoot.isError, "with root it goes through");
  const b = repo();
  const slow = await fake({ reply: later(PAUSE, { action: "decline" }), root: b, roots: [elsewhere] });
  const no = await slow.call("create_model", { path: "processes/x.owm" });
  assert.equal(no.structured.code, "folder/declined", "a person's no");
  assert.match(no.text, /The user declined designIQ's confirmation form for writing to .* \(after \d+ ms\)/);
  assert.ok(!existsSync(join(b, "processes/x.owm")));
  const c = repo();
  const sloppy = await fake({
    reply: later(PAUSE, { action: "accept", content: { confirm: false } }),
    root: c,
    roots: [elsewhere],
  });
  const unticked = await sloppy.call("create_model", { path: "processes/x.owm" });
  assert.equal(unticked.structured.code, "folder/declined", "an accept without the box ticked is a person's no");
  assert.ok(!/declined/.test(unticked.text), `the text does not call the accept a decline: ${unticked.text}`);
  assert.match(unticked.text, /"Write to .*" left unticked/);
  assert.ok(!existsSync(join(c, "processes/x.owm")));
  await fast.close();
  await slow.close();
  await sloppy.close();
});

test(
  "a person's no to a write outside the roots holds against `root`: the form shows again and only its yes counts",
  { timeout: 20_000 },
  async () => {
    const b = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "a") }));
    const target = join(b, "processes/x.owm");
    const c = await fake({
      reply: inTurn(later(PAUSE, { action: "decline" }), never, () => ({ action: "decline" }), later(PAUSE, ticked)),
      root: b,
      roots: [folder()],
    });
    const no = await c.call("create_model", { path: "processes/x.owm" });
    assert.equal(no.structured.code, "folder/declined", "the person's no");
    assert.match(no.text, /`root` does not override/, "it says a retry with root does not help");
    for (const [how, args] of [
      ["with root, left unanswered", { path: "processes/x.owm", root: b }],
      ["without root, dismissed at once", { path: "processes/x.owm" }],
    ] as const) {
      const again = await c.call("create_model", args);
      assert.equal(again.structured.code, "folder/declined", `${how}: the earlier no stands`);
      assert.ok(!existsSync(target), `${how}: nothing written`);
      assert.equal((again.structured.form as Confirmation).outcome, "unseen", `${how}: this form's outcome as it was`);
      assert.equal((again.structured.declinedBefore as Confirmation | undefined)?.outcome, "no", "and the earlier no");
      assert.match(again.text, /declined designIQ's confirmation form for writing to .* earlier/, `${how}: the no`);
      assert.ok(!/pass its absolute path/.test(again.text), `${how}: it does not send Claude to \`root\``);
    }
    assert.equal(c.asked.length, 3, "each call asked in the form");
    const yes = await c.call("create_model", { path: "processes/x.owm", root: b });
    assert.ok(!yes.isError, `the user changed their mind in the form (${String(yes.structured.code ?? "")})`);
    assert.equal(c.asked.length, 4);
    assert.ok(existsSync(target));
    const next = await c.call("create_model", { path: "processes/y.owm", root: b });
    assert.ok(!next.isError, "after the yes, `root` alone goes through again");
    assert.equal(c.asked.length, 4, "without another form");
    await c.close();
  },
);
