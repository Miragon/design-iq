/**
 * The source view's undo (review M71, src/lib/source-undo.ts): Monaco's own
 * history replayed the person's edits by offsets that a peer's change, which
 * y-monaco applies off that history, had moved. Cmd/Ctrl+Z now takes back the
 * person's own typing where it is now, whatever a peer changed meanwhile, and
 * Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Y bring it back. Two Y.Docs synced update by
 * update stand for two clients; a stand-in editor records the actions the
 * binding adds, with their keys.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { applyHunks, lineDiffHunks } from "@designiq/live-client/text";
import * as Y from "yjs";

import { bindSourceUndo, SOURCE_REDO_REFUSED, SOURCE_UNDO_REFUSED } from "../src/lib/source-undo.ts";

/** Monaco's key codes as the binding uses them */
const KeyMod = { CtrlCmd: 2048, Shift: 1024 } as never;
const KeyCode = { KeyZ: 56, KeyY: 55 } as never;

function editor() {
  const actions = new Map<number, () => void>();
  let disposed = 0;
  return {
    actions,
    disposed: () => disposed,
    addAction(action: { keybindings?: number[]; run: () => void }) {
      for (const key of action.keybindings ?? []) actions.set(key, action.run);
      return { dispose: () => void disposed++ };
    },
  };
}

function room(text = "line one\nline two\nline three\n") {
  const mine = new Y.Doc();
  const peer = new Y.Doc();
  mine.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(peer, update, "wire");
  });
  peer.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(mine, update, "wire");
  });
  mine.getText("content").insert(0, text);
  return { mine, peer };
}

/** the person replaces `from` by `to` in the source, as y-monaco writes a typed-over selection */
function replace(doc: Y.Doc, origin: unknown, from: string, to: string): void {
  const text = doc.getText("content");
  const at = text.toString().indexOf(from);
  doc.transact(() => {
    text.delete(at, from.length);
    text.insert(at, to);
  }, origin);
}

/** a canvas's write: the changed lines whole (model-sync.ts), as one transaction */
function canvasWrite(doc: Y.Doc, next: string): void {
  const text = doc.getText("content");
  doc.transact(() => applyHunks(text, lineDiffHunks(text.toString(), next, { shrink: false })), "bpm-canvas");
}

/** an AI client's write over MCP: the Live Host's minimal line-wise edit (content.ts textChange) */
function agentWrite(doc: Y.Doc, next: string): void {
  const text = doc.getText("content");
  doc.transact(() => applyHunks(text, lineDiffHunks(text.toString(), next)));
}

test("Cmd/Ctrl+Z takes back the person's typing where it is now; the peer's change above it stays; redo brings it back", () => {
  const { mine, peer } = room();
  const binding = { name: "the MonacoBinding" };
  const shown = editor();
  const undo = bindSourceUndo(shown as never, mine.getText("content"), binding, { KeyMod, KeyCode });
  const text = mine.getText("content");
  // the person types at the end of line three (the binding's origin)
  mine.transact(() => text.insert(text.toString().indexOf("three") + 5, " (mine)"), binding);
  // the peer inserts a line above it: everything below moves
  peer.getText("content").insert(0, "a peer's line\n");
  assert.equal(text.toString(), "a peer's line\nline one\nline two\nline three (mine)\n");

  shown.actions.get(2048 | 56)?.();
  assert.equal(text.toString(), "a peer's line\nline one\nline two\nline three\n", "only the person's typing goes");
  shown.actions.get(2048 | 1024 | 56)?.();
  assert.equal(
    text.toString(),
    "a peer's line\nline one\nline two\nline three (mine)\n",
    "Cmd/Ctrl+Shift+Z brings it back",
  );
  shown.actions.get(2048 | 56)?.();
  shown.actions.get(2048 | 55)?.();
  assert.equal(text.toString(), "a peer's line\nline one\nline two\nline three (mine)\n", "and so does Cmd/Ctrl+Y");

  undo.dispose();
  assert.equal(shown.disposed(), 2, "the keys go with the source");
});

test("the canvas's writes and an agent's are no undo step of the source", () => {
  const { mine } = room();
  const binding = {};
  const shown = editor();
  bindSourceUndo(shown as never, mine.getText("content"), binding, { KeyMod, KeyCode });
  const text = mine.getText("content");
  mine.transact(() => text.insert(0, "canvas: "), "bpm-canvas");
  shown.actions.get(2048 | 56)?.();
  assert.equal(text.toString(), "canvas: line one\nline two\nline three\n");
});

const PROCESS = [
  '<process id="P">',
  '  <sequenceFlow id="f1" />',
  '  <task id="t1" name="Validate order" />',
  "</process>",
  "",
].join("\n");

test("a step whose line a peer's canvas rewrote is refused: the text keeps their line, nothing is spliced into it", () => {
  const { mine, peer } = room(PROCESS);
  const binding = {};
  const shown = editor();
  const refused: string[] = [];
  bindSourceUndo(
    shown as never,
    mine.getText("content"),
    binding,
    { KeyMod, KeyCode },
    {
      onRefused: (message) => void refused.push(message),
    },
  );
  replace(mine, binding, "Validate order", "Check order");
  // the peer's canvas writes the task's line whole (it colored the task)
  const theirs = PROCESS.replace('name="Validate order" />', 'name="Check order" color="#ffd" />');
  canvasWrite(peer, theirs);
  assert.equal(mine.getText("content").toString(), theirs);

  shown.actions.get(2048 | 56)?.();
  assert.equal(mine.getText("content").toString(), theirs, "their line stays as they wrote it");
  assert.deepEqual(refused, [SOURCE_UNDO_REFUSED]);
});

test("a step whose word an AI client rewrote is refused; an AI client's change elsewhere on the line is no conflict", () => {
  const prose = "The order is checked by the back office within a day.\n";
  const touched = room(prose);
  const binding = {};
  const shown = editor();
  const refused: string[] = [];
  bindSourceUndo(
    shown as never,
    touched.mine.getText("content"),
    binding,
    { KeyMod, KeyCode },
    {
      onRefused: (message) => void refused.push(message),
    },
  );
  replace(touched.mine, binding, "checked", "approved");
  // the agent's minimal edit rewrites the same word (the Live Host keeps what the two share)
  agentWrite(touched.peer, "The order is reviewed by the back office within a day.\n");
  shown.actions.get(2048 | 56)?.();
  assert.equal(touched.mine.getText("content").toString(), "The order is reviewed by the back office within a day.\n");
  assert.deepEqual(refused, [SOURCE_UNDO_REFUSED]);

  const apart = room(prose);
  const other = editor();
  bindSourceUndo(other as never, apart.mine.getText("content"), binding, { KeyMod, KeyCode });
  replace(apart.mine, binding, "checked", "approved");
  agentWrite(apart.peer, "The order is approved by the back office within a week.\n");
  other.actions.get(2048 | 56)?.();
  assert.equal(
    apart.mine.getText("content").toString(),
    "The order is checked by the back office within a week.\n",
    "the person's word goes back, the agent's change stays",
  );
});

test("a deletion whose surroundings a peer changed is refused; so is a redo whose text a peer rewrote", () => {
  const deleted = room(PROCESS);
  const binding = {};
  const shown = editor();
  const refused: string[] = [];
  bindSourceUndo(
    shown as never,
    deleted.mine.getText("content"),
    binding,
    { KeyMod, KeyCode },
    {
      onRefused: (message) => void refused.push(message),
    },
  );
  // the person deletes a word only, and the peer's canvas rewrites that line
  replace(deleted.mine, binding, " order", "");
  canvasWrite(deleted.peer, PROCESS.replace('name="Validate order" />', 'name="Validate" color="#ffd" />'));
  shown.actions.get(2048 | 56)?.();
  assert.equal(
    deleted.mine.getText("content").toString(),
    PROCESS.replace('name="Validate order" />', 'name="Validate" color="#ffd" />'),
  );
  assert.deepEqual(refused, [SOURCE_UNDO_REFUSED]);

  const redone = room(PROCESS);
  const other = editor();
  const told: string[] = [];
  bindSourceUndo(
    other as never,
    redone.mine.getText("content"),
    binding,
    { KeyMod, KeyCode },
    {
      onRefused: (message) => void told.push(message),
    },
  );
  replace(redone.mine, binding, "Validate order", "Check order");
  other.actions.get(2048 | 56)?.();
  assert.equal(redone.mine.getText("content").toString(), PROCESS, "undone");
  // the peer rewrites the line the redo would change again
  canvasWrite(redone.peer, PROCESS.replace('name="Validate order" />', 'name="Validate the order" />'));
  other.actions.get(2048 | 1024 | 56)?.();
  assert.equal(
    redone.mine.getText("content").toString(),
    PROCESS.replace('name="Validate order" />', 'name="Validate the order" />'),
  );
  assert.deepEqual(told, [SOURCE_REDO_REFUSED]);
});
