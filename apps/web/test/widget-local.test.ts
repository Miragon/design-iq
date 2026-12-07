/**
 * The widgets in designIQ local (ADR 0010, docs/local-designiq-design.md
 * "Widget changes" 2, 3 and 5): the plan the boot picks (no live upgrade, no
 * Todos card, the change probe), the tool input a local open tool sends, the
 * root id the widget adopts from its first read or the open result, the ports
 * both servers get (core/ports.ts, driven with a recording App) and the "Ask
 * the assistant" prompt that never carries the parser's message. Each local
 * case has its Live Host twin, which must behave as it always did.
 *
 * Canaries are generated per run and never printed: a failure names the
 * fixture and the surface only.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

import { roomName } from "@designiq/contracts/live";

import { bindWidgetKey } from "../src/mcp-app/bridge.ts";
import { createWidgetLifecycle, type LifecycleDeps, LoadError } from "../src/mcp-app/core/lifecycle.ts";
import {
  acceptToolInput,
  errorSummary,
  localAskText,
  OPEN_RESULT_REPO_META,
  openedRepo,
  refusedOpen,
  widgetPlan,
} from "../src/mcp-app/core/local.ts";
import { widgetPorts } from "../src/mcp-app/core/ports.ts";
import { AUTOSAVE_NOTE, syncPopover } from "../src/mcp-app/core/sync-view.ts";
import {
  fakeApp,
  fakeBridge,
  fakeChrome,
  fakeClaim,
  type FakeEngine,
  fakeEngine,
  fakeMounts,
  tick,
  TIMING,
} from "./fakes.ts";

const ROOT = "models@1a2b3c4d";
const OTHER = "models@9f8e7d6c";
const PATH = "processes/order.owm";
const canary = (): string => `DIQ-${randomBytes(12).toString("hex")}`;

// ── the plan and the tool input ─────────────────────────────────────────────

test("plan: local mounts no live upgrade and no Todos card, but the change probe, Open… and New … and the empty card; the Live Host as before", () => {
  assert.deepEqual(widgetPlan({ local: true }), { live: false, todos: false, probe: true, models: true, empty: true });
  const host = { live: true, todos: true, probe: false, models: false, empty: false };
  assert.deepEqual(widgetPlan({}), host);
  assert.deepEqual(widgetPlan({ local: false }), host);
});

test("tool input, Live Host: the repo is required, the arguments pass untouched", () => {
  assert.deepEqual(acceptToolInput({ path: PATH }, false), { status: "Missing tool input (repo)", card: "no-repo" });
  const args = { repo: "acme/models", id: "order", scenario: { a: 1 } };
  const verdict = acceptToolInput(args, false);
  assert.ok("input" in verdict);
  assert.equal(verdict.input, args, "the same object, as wireApp passed it before");
});

test("tool input, local: {path, root?} without a repo; a repo or id the model added is dropped", () => {
  assert.deepEqual(acceptToolInput({ path: PATH }, true), { input: { path: PATH } });
  assert.deepEqual(acceptToolInput({ path: PATH, root: "/work/models" }, true), {
    input: { path: PATH, root: "/work/models" },
  });
  assert.deepEqual(acceptToolInput({ path: PATH, repo: "acme/models", id: "x", root: 7, scenario: { a: 1 } }, true), {
    input: { path: PATH, scenario: { a: 1 } },
  });
  for (const args of [{}, { root: "/work" }, { path: "" }, { path: 3 }]) {
    assert.deepEqual(acceptToolInput(args, true), { status: "Missing tool input (path)", card: "no-input" });
  }
});

test("the open result's root id, when its _meta made it through", () => {
  assert.equal(openedRepo({ _meta: { [OPEN_RESULT_REPO_META]: ROOT } }), ROOT);
  assert.equal(openedRepo({ _meta: { [OPEN_RESULT_REPO_META]: ROOT }, isError: true }), undefined);
  for (const result of [
    undefined,
    {},
    { _meta: null },
    { _meta: { [OPEN_RESULT_REPO_META]: "" } },
    { _meta: { x: ROOT } },
  ]) {
    assert.equal(openedRepo(result), undefined);
  }
});

test("a refused open's reason, as the result's text; nothing for an open that went through", () => {
  const refusal = "Refused: processes/a.bpmn is not a Wardley map (.owm .wmap). Open it with open_bpmn_modeler.";
  assert.equal(refusedOpen({ isError: true, content: [{ type: "text", text: refusal }] }), refusal);
  assert.equal(refusedOpen({ isError: true }), "The open call was refused.", "a host that dropped the text");
  for (const result of [undefined, {}, { content: [{ type: "text", text: "Opened" }] }, { isError: false }]) {
    assert.equal(refusedOpen(result), undefined);
  }
});

// ── Ask the assistant ──────────────────────────────────────────────────────

test("ask the assistant, local: the path and a one-line error, no word of the parser's message, no 'fix the file'", () => {
  const secret = canary();
  const parsers = [
    `unparsable content <${secret}> detected; this may indicate an invalid BPMN 2.0 diagram file\n\tline: 12\n\tcolumn: 7\n\tnested error: ${secret}`,
    `Unexpected token 'D', "{"a": ${secret}"... is not valid JSON`,
    `Expected ']' at line 3 column 15 after ${secret}`,
    secret,
  ];
  for (const [i, message] of parsers.entries()) {
    const text = localAskText("Wardley Map", PATH, message);
    assert.ok(!text.includes(secret), `ask text ${i}: parser message leaked`);
    assert.ok(!text.includes("\n"), `ask text ${i}: one line`);
    assert.ok(text.includes(PATH), `ask text ${i}: names the path`);
    assert.match(text, /\bvalidate\b/);
    assert.match(text, /\bget_outline\b/);
    assert.doesNotMatch(text, /fix the file/i);
    assert.match(text, /Do not read or print the file itself\./);
  }
  assert.equal(errorSummary(parsers[0]!), "the modeler could not read it near line 12, column 7");
  assert.equal(errorSummary(parsers[2]!), "the modeler could not read it near line 3, column 15");
  assert.equal(errorSummary(parsers[1]!), "the modeler could not read it");
});

test("ask the assistant, local: a path is one bounded line", () => {
  const text = localAskText("model", `a\nb${"x".repeat(1000)}.bpmn`, "boom");
  assert.ok(!text.includes("\n"));
  assert.ok(text.length < 900);
});

// ── the ports (core/ports.ts) with a recording App ──────────────────────────

test("ports, local: the read names the root first and the root id once known, and the widget's notation; the key rides along, no live port", async () => {
  const f = fakeApp();
  const widgetKey = canary();
  bindWidgetKey(f.app, widgetKey);
  f.reply("get_model_content", (args) => ({ repo: ROOT, path: args.path, content: "text", baseVersion: "v1" }));
  f.reply("model_version", (args) => ({ repo: args.repo, path: args.path, baseVersion: "v2" }));
  const ports = widgetPorts(f.app, { readonly: false, local: true, widgetKey }, { notation: "wardley" });
  assert.equal(ports.live, undefined, "no live upgrade in local mode");
  const read = await ports.bridge.load({ path: PATH, root: "/work/models", scenario: 1 });
  assert.equal(read.repo, ROOT);
  await ports.bridge.load({ path: PATH, root: "/work/models", repo: ROOT });
  await ports.bridge.load({ path: PATH });
  await ports.bridge.save({ repo: ROOT, path: PATH }, "next", "v1");
  assert.equal(await ports.version?.({ repo: ROOT, path: PATH }), "v2");
  const strip = ({ widgetKey: key, ...rest }: Record<string, unknown>) => {
    assert.ok(key === widgetKey, "app-only call carries the key");
    return rest;
  };
  assert.deepEqual(
    f.calls.map((c) => [c.name, strip(c.args)]),
    [
      ["get_model_content", { path: PATH, root: "/work/models", notation: "wardley" }],
      ["get_model_content", { path: PATH, repo: ROOT, notation: "wardley" }],
      ["get_model_content", { path: PATH, notation: "wardley" }],
      ["save_model_content", { repo: ROOT, path: PATH, content: "next", baseVersion: "v1", lint: "warn" }],
      ["model_version", { repo: ROOT, path: PATH }],
    ],
  );
  ports.bridge.saved({ repo: ROOT, path: PATH });
  await tick(0);
  assert.deepEqual(f.contexts, [`User saved ${PATH} in the modeler widget.`]);
});

test("ports, Live Host: the read and the report as before, a live port, no version port, no key", async () => {
  const f = fakeApp();
  f.reply("get_model_content", () => ({
    repo: "acme/models",
    path: "processes/a.bpmn",
    content: "x",
    baseVersion: "b1",
  }));
  const ports = widgetPorts(f.app, { readonly: false, publicUrl: "https://designiq.example" }, { notation: "bpmn" });
  assert.equal(typeof ports.live, "function");
  assert.equal(ports.version, undefined);
  await ports.bridge.load({ repo: "acme/models", id: "a", scenario: 1 });
  assert.deepEqual(f.calls[0], {
    name: "get_model_content",
    args: { repo: "acme/models", id: "a", path: undefined, notation: "bpmn" },
  });
  ports.bridge.saved({ repo: "acme/models", path: "processes/a.bpmn" });
  await tick(0);
  assert.deepEqual(f.contexts, ["User saved acme/models/processes/a.bpmn in the modeler widget."]);
});

// ── the lifecycle on those ports ────────────────────────────────────────────

function localSetup(o: { engine?: FakeEngine; local?: boolean } = {}) {
  const local = o.local ?? true;
  const f = fakeApp();
  const engine = o.engine ?? fakeEngine();
  const chrome = fakeChrome();
  const claim = fakeClaim();
  let disk = { repo: ROOT, content: "v1", baseVersion: "b1" };
  f.reply("get_model_content", (args) => ({ path: args.path ?? "processes/a.owm", ...disk }));
  f.reply("save_model_content", (args) => ({ ok: true, path: args.path, baseVersion: "b2", warnings: [] }));
  // the Live Host's ticket tool refuses here: tryLive stays on autosave, but the attempt shows
  f.reply("mint_ws_ticket", () => new Error("no tickets in this test"));
  const boot = local ? { readonly: false, local: true } : { readonly: false, publicUrl: "https://designiq.example" };
  const ports = widgetPorts(f.app, boot, { notation: "wardley" });
  const docs: string[] = [];
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: false,
    noun: "Wardley Map",
    local,
    mountEngine: fakeMounts(engine).mount,
    bridge: ports.bridge,
    ...(ports.live ? { live: ports.live } : {}),
    claim: claim.claim,
    chrome: chrome.port,
    extras: () => ({
      onRead: (doc) => void docs.push(`read ${doc.repo} ${doc.path}`),
      onDocument: (doc) => void docs.push(`doc ${doc.repo} ${doc.path}`),
      destroy: () => {},
    }),
    timing: TIMING,
  };
  const lc = createWidgetLifecycle(deps);
  return {
    lc,
    f,
    engine,
    chrome,
    claim,
    docs,
    setDisk: (next: Partial<typeof disk>) => void (disk = { ...disk, ...next }),
  };
}

test("local load: the read resolves the root id; the claim, the menu and every later read use it", async () => {
  const { lc, f, chrome, claim, docs, engine } = localSetup();
  await lc.load({ path: PATH, root: "/work/models" });
  // provisional without a repo, then the root id the read named
  assert.deepEqual(chrome.docs, [{ path: PATH }, { repo: ROOT, path: PATH }]);
  assert.deepEqual(claim.keys, [roomName(ROOT, PATH)]);
  assert.deepEqual(lc.document(), { repo: ROOT, path: PATH });
  assert.equal(lc.lastInput()?.repo, ROOT, "the input adopted it");
  // the extras hear of the document once its repo is known, never with a hole in it
  assert.deepEqual(docs, [`read ${ROOT} ${PATH}`, `doc ${ROOT} ${PATH}`]);
  assert.deepEqual(engine.imported, ["v1"]);
  await lc.reload();
  assert.deepEqual(
    f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args),
    [
      { path: PATH, root: "/work/models", notation: "wardley" },
      { path: PATH, repo: ROOT, notation: "wardley" },
    ],
  );
});

test("local load: no live attempt, the pill names a file on disk, a save reports the one line", async () => {
  const { lc, f, chrome, engine } = localSetup();
  await lc.load({ path: PATH });
  assert.ok(!f.calls.some((c) => c.name === "mint_ws_ticket"), "no live attempt");
  assert.equal(lc.sync().mode, "autosave-local");
  assert.deepEqual(syncPopover(lc.sync(), { dirty: false, saving: false, editable: true, deepLink: false }).lines, [
    AUTOSAVE_NOTE["autosave-local"],
  ]);
  assert.doesNotMatch(AUTOSAVE_NOTE["autosave-local"], /live|shared document|chat client/i);
  engine.fire.dirty();
  await tick(40);
  const save = f.calls.find((c) => c.name === "save_model_content");
  assert.equal(save?.args.repo, ROOT);
  assert.deepEqual(f.contexts, [`User saved ${PATH} in the modeler widget.`]);
  assert.equal(chrome.sync.at(-1)?.kind, "saved");
});

test("Live Host load on the same ports: the live upgrade is attempted, the pill and the report as before", async () => {
  const { lc, f, engine } = localSetup({ local: false });
  await lc.load({ repo: "acme/models", path: PATH });
  assert.ok(
    f.calls.some((c) => c.name === "mint_ws_ticket"),
    "the live upgrade was attempted",
  );
  assert.equal(lc.sync().mode, "autosave-unavailable");
  engine.fire.dirty();
  await tick(40);
  assert.deepEqual(f.contexts, [`User saved acme/models/${PATH} in the modeler widget.`]);
});

test("a read that names no repository for an input without one fails as a read", async () => {
  const bridge = fakeBridge(); // its reads name no repo
  const lc = createWidgetLifecycle({
    readonly: false,
    noun: "model",
    local: true,
    mountEngine: fakeMounts(fakeEngine()).mount,
    bridge: bridge.bridge,
    claim: fakeClaim().claim,
    chrome: fakeChrome().port,
    timing: TIMING,
  });
  await assert.rejects(lc.load({ path: PATH }), (err: unknown) => err instanceof LoadError && err.stage === "read");
  assert.equal(lc.document(), undefined);
});

// ── a refused open (refuse) ─────────────────────────────────────────────────

test("a refused open: the read in flight never reaches the canvas, nothing saves, a later input loads nothing", async () => {
  const { lc, f, engine, claim, chrome } = localSetup();
  const first = lc.load({ path: PATH });
  lc.refuse();
  await first;
  assert.deepEqual(engine.imported, [], "the file never reached the canvas");
  assert.deepEqual(claim.keys, []);
  assert.equal(lc.document(), undefined);
  await lc.load({ path: PATH });
  assert.equal(f.calls.filter((c) => c.name === "get_model_content").length, 1, "no read after the refusal");
  assert.equal(chrome.sync.at(-1)?.kind, "inactive");

  // a canvas that landed before the refusal arrived saves nothing either
  const landed = localSetup();
  await landed.lc.load({ path: PATH });
  landed.lc.refuse();
  landed.engine.fire.dirty();
  await tick(40);
  assert.ok(!landed.f.calls.some((c) => c.name === "save_model_content"), "no autosave");
  await landed.lc.save();
  assert.ok(!landed.f.calls.some((c) => c.name === "save_model_content"), "no save on request");
});

// ── the open result's root id (bindRepo) ────────────────────────────────────

test("bound before the first load: the first read names that root id, not the input's root", async () => {
  const { lc, f } = localSetup();
  await lc.bindRepo(ROOT);
  await lc.load({ path: PATH, root: "/work/models" });
  assert.deepEqual(f.calls[0]?.args, { path: PATH, repo: ROOT, notation: "wardley" });
});

test("bound while the first read is out, which came from another root: the widget reads again from the bound one", async () => {
  const { lc, f, engine, claim, setDisk } = localSetup();
  setDisk({ repo: OTHER, content: "from the other root" });
  const first = lc.load({ path: PATH });
  void lc.bindRepo(ROOT);
  setDisk({ repo: ROOT, content: "v1" });
  await first;
  assert.deepEqual(
    f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args),
    [
      { path: PATH, notation: "wardley" },
      { path: PATH, repo: ROOT, notation: "wardley" },
    ],
  );
  assert.deepEqual(engine.imported, ["v1"], "only the bound root's file reached the canvas");
  assert.deepEqual(claim.keys, [roomName(ROOT, PATH)]);
  assert.equal(lc.lastInput()?.repo, ROOT);
});

test("bound after landing: the same root changes nothing; another one reloads a clean canvas, never a dirty one", async () => {
  const clean = localSetup();
  await clean.lc.load({ path: PATH });
  await clean.lc.bindRepo(ROOT);
  assert.equal(clean.f.calls.filter((c) => c.name === "get_model_content").length, 1);
  clean.setDisk({ repo: OTHER, content: "v9" });
  await clean.lc.bindRepo(OTHER);
  assert.deepEqual(clean.f.calls.at(-1)?.args, { path: PATH, repo: OTHER, notation: "wardley" });
  assert.deepEqual(clean.engine.imported, ["v1", "v9"]);
  assert.deepEqual(clean.lc.document(), { repo: OTHER, path: PATH });

  const dirty = localSetup();
  await dirty.lc.load({ path: PATH });
  // an edit the autosave has not taken yet
  dirty.engine.fire.dirty();
  await dirty.lc.bindRepo(OTHER);
  assert.equal(dirty.f.calls.filter((c) => c.name === "get_model_content").length, 1, "no read over an edit");
  assert.deepEqual(dirty.lc.document(), { repo: ROOT, path: PATH });
});
