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

import * as Y from "yjs";

import { bindSourceUndo } from "../src/lib/source-undo.ts";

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

function room() {
  const mine = new Y.Doc();
  const peer = new Y.Doc();
  mine.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(peer, update, "wire");
  });
  peer.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(mine, update, "wire");
  });
  mine.getText("content").insert(0, "line one\nline two\nline three\n");
  return { mine, peer };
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
