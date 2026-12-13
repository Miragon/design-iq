/**
 * designIQ local's Back (src/mcp-app/core/models-actions.ts back();
 * docs/local-designiq-design.md "Widget changes" 11): the menu entry returns
 * to the model the modeler showed before, the newest of the record's `back`.
 * It saves the canvas first, passes over a model that is gone
 * (`model_version` null) and says so, stays when nothing is left or the
 * canvas holds work that does not save, and writes the move as `back`, so
 * the record's stack pops; a modeler mounted again after a chat reload goes
 * Back by the record.
 *
 * On the real lifecycle over the local ports, composed as core/widget.ts
 * composes it (test/modeler-host.ts), with recording Apps whose replies read
 * and write one shared server.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { backSkipped } from "../src/mcp-app/core/models-actions.ts";
import { switchModel } from "../src/mcp-app/core/switch.ts";
import { tick } from "./fakes.ts";
import {
  A,
  B,
  C,
  ID,
  modeler,
  openText,
  P,
  REPO,
  ROOT,
  type Server,
  server,
  shows,
  stopModelers,
  until,
} from "./modeler-host.ts";

afterEach(stopModelers);

/** a modeler Claude opened on A, with the id in its result, then the user opened `to` one after the other */
async function walked(s: Server, to: readonly string[], o: Parameters<typeof modeler>[1] = {}) {
  s.mint(ID);
  const w = modeler(s, o);
  w.gate.input({ path: A });
  w.result({
    content: [{ type: "text", text: openText(ID) }],
    structuredContent: { modelerId: ID },
    _meta: { "designiq/repo": REPO, "designiq/modeler": ID },
  });
  await until(() => shows(w, A) && w.moves().length === 1, "the modeler on A");
  for (const path of to) {
    const before = w.moves().length;
    assert.equal((await switchModel(w.host, { repo: REPO, path })).ok, true, path);
    await until(() => w.moves().length === before + 1, `the move to ${path}`);
  }
  await w.memory.settled();
  return w;
}

test("backSkipped names one gone model, both of two, and the first of more with a count", () => {
  const said = (skipped: string[]) => backSkipped(A, skipped);
  assert.deepEqual(said([B]), {
    tone: "info",
    title: "Back went to tea.owm",
    detail: "coffee.owm is gone: it was moved, renamed or deleted.",
    key: "back",
  });
  assert.equal(said([B, C]).detail, "coffee.owm and water.owm are gone: they were moved, renamed or deleted.");
  assert.equal(
    said([B, C, "maps/milk.owm"]).detail,
    "coffee.owm and 2 other models are gone: they were moved, renamed or deleted.",
  );
  assert.equal(said([B, C, "maps/milk.owm"]).title, "Back went to tea.owm");
});

test("Back saves first, opens the model before and writes via back; the stack pops", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  assert.deepEqual(s.records.get(ID)?.back, [B, A]);
  assert.deepEqual(w.memory.back(), [B, A], "the menu's Back to coffee");
  w.engine.fire.dirty();
  const from = w.f.calls.length;
  await w.actions.back();
  await until(() => shows(w, B) && w.moves().length === 4, "back on B");
  await w.memory.settled();
  assert.deepEqual(
    w.names().slice(from),
    [`save_model_content ${C}`, `model_version ${B}`, `get_model_content ${B}`, `widget_modeler_moved ${B}`],
    "the canvas saved, then the model before checked, read and written",
  );
  assert.equal(w.f.calls[from]?.args.content, "canvas#1", "the edit went out with the save");
  assert.deepEqual(w.moves().at(-1), { modeler: ID, notation: "wardley", repo: REPO, path: B, via: "back" });
  assert.equal(s.records.get(ID)?.shows, B);
  assert.deepEqual(s.records.get(ID)?.back, [A], "the stack pops: Back from B goes to A");
  assert.deepEqual(w.memory.back(), [A], "the mirror agrees");
  assert.equal(w.f.contexts.at(-1), `The user opened \`${B}\` in the designIQ modeler.`, "the switch report");
  assert.deepEqual(w.chrome.toasts, [], "nothing to say");

  await w.actions.back();
  await until(() => shows(w, A) && w.moves().length === 5, "back on A");
  await w.memory.settled();
  assert.deepEqual(s.records.get(ID)?.back, [], "nothing before A");
  assert.deepEqual(w.memory.back(), []);
  const calls = w.f.calls.length;
  await w.actions.back();
  await tick(10);
  assert.equal(w.f.calls.length, calls, "an empty stack does nothing (the menu shows Back disabled)");
});

test("Back skips a gone model and says so", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  s.roots[ROOT]!.files.delete(B);
  const from = w.f.calls.length;
  await w.actions.back();
  await until(() => shows(w, A) && w.moves().length === 4, "back on A");
  await w.memory.settled();
  assert.deepEqual(w.names().slice(from), [
    `model_version ${B}`,
    `model_version ${A}`,
    `get_model_content ${A}`,
    `widget_modeler_moved ${A}`,
  ]);
  assert.equal(w.moves().at(-1)?.via, "back");
  assert.deepEqual(s.records.get(ID)?.back, [], "the gone model left the stack with the step past it");
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "info",
      title: "Back went to tea.owm",
      detail: "coffee.owm is gone: it was moved, renamed or deleted.",
      key: "back",
    },
  ]);
});

test("Back passes over a model the server refuses as over a gone one; only no answer leaves it to the read", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  // B renamed to another spelling on a file system that ignores case (macOS, Windows): the path gate refuses it
  const spelling = `Refused: ${B} differs from the name on disk in letter case or Unicode form.`;
  const version = (args: Record<string, unknown>) =>
    args.path === B
      ? new Error(spelling)
      : { baseVersion: s.roots[ROOT]!.files.has(args.path as string) ? "b1" : null };
  w.f.reply("model_version", version);
  const from = w.f.calls.length;
  await w.actions.back();
  await until(() => shows(w, A) && w.moves().length === 4, "back on A");
  await w.memory.settled();
  assert.deepEqual(w.names().slice(from), [
    `model_version ${B}`,
    `model_version ${A}`,
    `get_model_content ${A}`,
    `widget_modeler_moved ${A}`,
  ]);
  assert.deepEqual(w.failures, [], "no card: the canvas shows A");
  assert.equal(w.moves().at(-1)?.via, "back");
  assert.deepEqual(s.records.get(ID)?.back, [], "the refused model left the stack with the step past it");
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "info",
      title: "Back went to tea.owm",
      detail: "coffee.owm is gone: it was moved, renamed or deleted.",
      key: "back",
    },
  ]);

  // no answer at all (no connection, a timeout) says nothing of the file: the switch's own read decides
  const w2 = await walked(server(), [B, C]);
  w2.f.reply("model_version", () => {
    throw new Error("Request timed out");
  });
  await w2.actions.back();
  await until(() => shows(w2, B) && w2.moves().length === 4, "back on B");
  assert.deepEqual(w2.chrome.toasts, []);
});

test("Back whose every check the server refuses for the folder or the key stays and says the server's words, not that the models are gone", async () => {
  for (const words of [
    "The modeler's folder models@1a2b3c4d is not one this designIQ server has open now; open the model again.",
    "model_version: the widget key was rotated since this designIQ server started; restart it.",
  ]) {
    const s = server();
    const w = await walked(s, [B, C]);
    w.f.reply("model_version", () => new Error(words));
    const from = w.f.calls.length;
    await w.actions.back();
    await tick(10);
    await w.memory.settled();
    assert.deepEqual(w.names().slice(from), [`model_version ${B}`, `model_version ${A}`], "nothing read or written");
    assert.ok(shows(w, C), "the model stays open");
    assert.deepEqual(w.chrome.toasts, [{ tone: "warning", title: "Back did not go", detail: words, key: "back" }]);
    assert.deepEqual(w.failures, []);
  }
});

test("Back with no model left stays and says so", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  s.roots[ROOT]!.files.delete(B);
  s.roots[ROOT]!.files.delete(A);
  const from = w.f.calls.length;
  await w.actions.back();
  await tick(10);
  await w.memory.settled();
  assert.deepEqual(w.names().slice(from), [`model_version ${B}`, `model_version ${A}`], "nothing read or written");
  assert.ok(shows(w, C), "the model stays open");
  assert.deepEqual(w.chrome.toasts, [
    {
      tone: "warning",
      title: "No earlier model to go back to",
      detail: "The models this modeler showed before were moved, renamed or deleted.",
      key: "back",
    },
  ]);
  assert.deepEqual(s.records.get(ID)?.back, [B, A], "the record keeps them: a file may come back");
  // A comes back: the user's own switch to it is an open, not a Back left over
  s.roots[ROOT]!.files.add(A);
  assert.equal((await switchModel(w.host, { repo: REPO, path: A })).ok, true);
  await until(() => w.moves().length === 4, "the move to A");
  await w.memory.settled();
  assert.equal(w.moves().at(-1)?.via, "open");
  assert.deepEqual(s.records.get(ID)?.back, [C, B]);
});

test("Back held by an unsaved change keeps the model and says why", async () => {
  const s = server();
  let refuse = false;
  const w = await walked(s, [B], {
    save: (args) =>
      refuse ? new Error("Refused: too large") : { ok: true, path: args.path, baseVersion: "b2", warnings: [] },
  });
  refuse = true;
  w.engine.fire.dirty();
  const from = w.f.calls.length;
  await w.actions.back();
  await w.memory.settled();
  assert.equal(w.names()[from], `save_model_content ${B}`, "the save first");
  assert.ok(
    !w
      .names()
      .slice(from)
      .some((n) => /^(model_version|get_model_content|widget_modeler_moved) /.test(n)),
    "no model checked, read or written",
  );
  assert.ok(shows(w, B), "the model stays open");
  const said = w.chrome.toasts.filter((t) => t.key === "back");
  assert.equal(said.length, 1, "the save's own toast aside, Back says once why it stayed");
  const toast = said[0]!;
  assert.deepEqual([toast.tone, toast.title], ["warning", "Stayed on coffee.owm"]);
  assert.match(toast.detail ?? "", /Your last change could not be saved, so this model stays open\./);

  // saved at last: Back goes, and the move that follows is a back, never one left over from before
  refuse = false;
  await w.lc.save();
  await w.actions.back();
  await until(() => shows(w, A) && w.moves().length === 3, "back on A");
  await w.memory.settled();
  assert.equal(w.moves().at(-1)?.via, "back");
  assert.equal((await switchModel(w.host, { repo: REPO, path: C })).ok, true);
  await until(() => w.moves().length === 4, "the move to C");
  await w.memory.settled();
  assert.equal(w.moves().at(-1)?.via, "open", "a switch after Back is an open");
  assert.deepEqual(s.records.get(ID)?.back, [A]);
});

test("a Back whose switch does not go ahead leaves no back behind: the next switch writes an open", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  // B is there for the version check and gone for the read: the load shows its card, nothing lands
  const release = s.hold(B);
  const from = w.f.calls.length;
  const back = w.actions.back();
  await until(() => w.names().slice(from).includes(`get_model_content ${B}`), "B's read");
  s.roots[ROOT]!.files.delete(B);
  release();
  await back;
  await tick(10);
  assert.equal(w.failures.length, 1, "the read's card");
  assert.ok(!shows(w, B));
  s.roots[ROOT]!.files.add(B);
  assert.equal((await switchModel(w.host, { repo: REPO, path: B })).ok, true);
  await until(() => w.moves().length === 4, "the move to B");
  await w.memory.settled();
  assert.equal(w.moves().at(-1)?.via, "open", "the user's own switch, not the Back that failed");
});

test("a model the user opens while Back checks the models before wins: Back gives up, the record keeps every step", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  // Back waits for B's version check while the user opens A (Open…, the origin line)
  let release!: () => void;
  const checked = new Promise<void>((r) => (release = r));
  w.f.reply("model_version", async (args) => {
    if (args.path === B) await checked;
    return { baseVersion: s.roots[ROOT]!.files.has(args.path as string) ? "b1" : null };
  });
  const from = w.f.calls.length;
  const back = w.actions.back();
  await until(() => w.names().slice(from).includes(`model_version ${B}`), "Back's check of B");
  assert.equal((await switchModel(w.host, { repo: REPO, path: A })).ok, true);
  await until(() => w.moves().length === 4, "the move to A");
  release();
  await back;
  await tick(10);
  await w.memory.settled();
  assert.ok(shows(w, A), "the user's later choice stays");
  assert.deepEqual(
    w.moves().map((m) => `${String(m.via)} ${String(m.path)}`),
    [`shown ${A}`, `open ${B}`, `open ${C}`, `open ${A}`],
    "Back moved nothing",
  );
  assert.deepEqual(s.records.get(ID)?.back, [C, B], "the user's open kept the models before");
  assert.deepEqual(w.chrome.toasts, [], "Back says nothing over the user's move");
});

test("a model the user opens while Back's read runs is written as the open it is, and Back says nothing", async () => {
  const s = server();
  const w = await walked(s, [B, C]);
  const release = s.hold(B);
  const from = w.f.calls.length;
  const back = w.actions.back();
  await until(() => w.names().slice(from).includes(`get_model_content ${B}`), "Back's read of B");
  assert.equal((await switchModel(w.host, { repo: REPO, path: A })).ok, true);
  await until(() => shows(w, A) && w.moves().length === 4, "the move to A");
  release();
  await back;
  await tick(10);
  await w.memory.settled();
  assert.ok(shows(w, A), "the newer load took the widget");
  assert.deepEqual(w.moves().at(-1), { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "open" });
  assert.deepEqual(s.records.get(ID)?.back, [C, B], "C, the model the user left, is on the stack");
  assert.deepEqual(w.chrome.toasts, [], "no Stayed on water.owm over a canvas that shows tea.owm");
});

test("after a remount Back follows the record", async () => {
  const s = server();
  await walked(s, [B, C]);
  // the chat reloads: a new modeler finds the same id in the replayed text alone
  const w = modeler(s);
  w.gate.input({ path: A });
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => shows(w, C) && w.moves().length === 1, "the restored C");
  await w.memory.settled();
  assert.deepEqual(w.memory.back(), [B, A], "the record's stack");
  await w.actions.back();
  await until(() => shows(w, B) && w.moves().length === 2, "back on B");
  await w.memory.settled();
  assert.deepEqual(w.moves().at(-1), { modeler: ID, notation: "wardley", repo: REPO, path: B, via: "back" });
  assert.deepEqual(s.records.get(ID)?.back, [A]);
  assert.equal(s.records.get(ID)?.shows, B);
});

test("a late result adopted after the user moved keeps the models this mount showed ahead of the record's", async () => {
  // the record knows only A: the open result comes after the input opened alone and the user moved twice
  const s = server();
  s.mint(ID);
  const w = modeler(s);
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "the input alone after the grace");
  for (const path of [B, C]) assert.equal((await switchModel(w.host, { repo: REPO, path })).ok, true, path);
  assert.deepEqual(w.memory.back(), [B, A]);
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.memory.id() === ID, "the adopted id");
  await w.memory.settled();
  assert.ok(shows(w, C), "nothing restored over the user's moves");
  assert.equal(s.records.get(ID)?.shows, C);
  assert.deepEqual(s.records.get(ID)?.back, [B, A], "the record learnt this mount's steps");
  assert.deepEqual(w.memory.back(), [B, A], "the mirror agrees");
  await w.actions.back();
  await until(() => shows(w, B), "back on B");
  await w.memory.settled();
  assert.deepEqual(s.records.get(ID)?.back, [A]);

  // a record of an earlier mount (shows B, back [A]): this mount's steps go first, then the record's
  const s2 = server();
  s2.mint(ID);
  s2.records.set(ID, { ...s2.records.get(ID)!, shows: B, back: [A] });
  const w2 = modeler(s2);
  w2.gate.input({ path: A, root: ROOT });
  w2.timers.advance(5000);
  await until(() => shows(w2, A), "the input alone after the grace");
  assert.equal((await switchModel(w2.host, { repo: REPO, path: C })).ok, true);
  w2.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w2.memory.id() === ID, "the adopted id");
  await w2.memory.settled();
  assert.deepEqual(s2.records.get(ID)?.back, [A, B], "Back from C goes to A, which this mount showed, then B");
  assert.deepEqual(w2.memory.back(), [A, B]);
});

test("the one widget: Back to a model of another notation swaps the engine; each read and move names its path's notation", async () => {
  const s = server();
  s.roots[ROOT]!.files.add(P);
  const w = await walked(s, [P], { kit: true });
  assert.deepEqual(w.mounted, ["wardley", "bpmn"], "the open swapped the Wardley engine for bpmn-js");
  assert.deepEqual(
    w.moves().map((m) => [m.path, m.notation, m.via]),
    [
      [A, "wardley", "shown"],
      [P, "bpmn", "open"],
    ],
  );
  assert.equal(reads(w).at(-1)?.notation, "bpmn", "the .bpmn was read as one");
  const from = w.f.calls.length;
  await w.actions.back();
  await until(() => shows(w, A) && w.moves().length === 3, "back on A");
  await w.memory.settled();
  assert.deepEqual(w.mounted, ["wardley", "bpmn", "wardley"], "Back swapped back");
  assert.deepEqual(w.names().slice(from), [
    `model_version ${A}`,
    `get_model_content ${A}`,
    `widget_modeler_moved ${A}`,
  ]);
  assert.equal(reads(w).at(-1)?.notation, "wardley");
  assert.deepEqual(w.moves().at(-1), { modeler: ID, notation: "wardley", repo: REPO, path: A, via: "back" });
  assert.deepEqual(s.records.get(ID)?.back, []);
});

test("the one widget: a late record replays this mount's models of other notations, each move naming its own", async () => {
  const s = server();
  s.roots[ROOT]!.files.add(P);
  s.mint(ID);
  const w = modeler(s, { kit: true });
  w.gate.input({ path: A, root: ROOT });
  w.timers.advance(5000);
  await until(() => shows(w, A), "the input alone after the grace");
  for (const path of [P, B]) assert.equal((await switchModel(w.host, { repo: REPO, path })).ok, true, path);
  w.result({ content: [{ type: "text", text: openText(ID) }] });
  await until(() => w.memory.id() === ID, "the adopted id");
  await w.memory.settled();
  assert.deepEqual(
    w.moves().map((m) => [m.path, m.notation]),
    [
      [P, "bpmn"],
      [B, "wardley"],
    ],
    "the replayed .bpmn as a BPMN model, the move to B as a Wardley Map",
  );
  assert.deepEqual(s.records.get(ID)?.back, [P, A]);
});

/** the reads the modeler sent, as their arguments */
function reads(w: { f: { calls: Array<{ name: string; args: Record<string, unknown> }> } }) {
  return w.f.calls.filter((c) => c.name === "get_model_content").map((c) => c.args);
}
