/**
 * The person's undo across a peer's change (review M71, src/model-sync.ts
 * SyncOptions.undo): an import of a peer's change replaces the canvas and
 * erases the modeler's undo history, so Cmd/Ctrl+Z did nothing after it. The
 * binding keeps what the re-import took off that history as a step: once the
 * modeler's own history has nothing left, the key takes it back in the text,
 * merged with the peer's change, and the redo key brings it back. A step whose
 * lines the peer changed, or whose merge would break the model, is refused
 * with a message, and the text keeps the peer's change. The person is told
 * whose change started the history afresh.
 *
 * Two Y.Docs synced update by update, as two clients of a room are: the
 * peer's changes arrive as remote transactions of another client. The canvas
 * is a fake modeler with a history of its own that every import erases, as
 * bpmn-js's does, which hears the undo keys on the canvas host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as Y from "yjs";

import { bindBpmn } from "../src/bpmn-sync.ts";
import { bindDmn } from "../src/dmn-sync.ts";
import type { PeerAwareness } from "../src/model-sync.ts";
import { updateText } from "../src/text-diff.ts";

// importFromY's validity gate uses DOMParser; the stub checks the one rule of
// XML these tests break: every namespace prefix in use is declared
(globalThis as Record<string, unknown>).DOMParser = class {
  parseFromString(text: string) {
    const declared = new Set([...text.matchAll(/xmlns:([\w-]+)=/g)].map((match) => match[1]));
    const used = [...text.matchAll(/<\/?([\w-]+):|\s([\w-]+):[\w-]+=/g)].map((match) => match[1] ?? match[2]);
    const bound = used.every((prefix) => prefix === "xmlns" || declared.has(prefix));
    return { getElementsByTagName: () => (bound ? [] : [{}]) };
  }
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** one line per task; `colored` tasks carry a fill in the color namespace, which the root declares where `declared` */
function model(names: Record<string, string>, colored: readonly string[] = [], declared = colored.length > 0): string {
  const namespace = declared ? ' xmlns:color="http://www.omg.org/spec/BPMN/non-normative/color/1.0"' : "";
  return [
    `<definitions id="D"${namespace}>`,
    ...Object.entries(names).map(
      ([id, name]) => `  <task id="${id}" name="${name}"${colored.includes(id) ? ' color:fill="#ffd"' : ""} />`,
    ),
    "</definitions>",
    "",
  ].join("\n");
}

const BASE = model({ A: "Alpha", B: "Beta", C: "Gamma" });

/**
 * A canvas whose history the import erases, and whose undo key acts on the
 * canvas host as diagram-js's does: `listen` after the binding, whose key
 * listener a browser runs first (the window's capture phase)
 */
function fakeCanvas(host: EventTarget, initial: string) {
  let xml = initial;
  let history: string[] = [];
  const listeners: Array<() => void> = [];
  const changed = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    listen(): void {
      host.addEventListener("keydown", (event) => {
        const key = event as Event & { key: string; shiftKey?: boolean };
        if (key.key.toLowerCase() !== "z" || key.shiftKey) return;
        const previous = history.pop();
        if (previous === undefined) return; // nothing in its own history: no change event
        xml = previous;
        changed();
      });
    },
    xml: () => xml,
    /** an edit on the canvas: on the history, then the change event */
    edit(next: string): void {
      history.push(xml);
      xml = next;
      changed();
    },
    get: () => ({ viewbox: () => ({ x: 0, y: 0, width: 100, height: 100 }), zoom: () => undefined }),
    on: (_event: string, listener: () => void) => void listeners.push(listener),
    off: (_event: string, listener: () => void) => {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    },
    importXML: async (next: string) => {
      xml = next;
      history = []; // bpmn-js clears its command stack on every import
    },
    saveXML: async () => ({ xml }),
  };
}

/** Cmd/Ctrl+Z (`shift`: Cmd/Ctrl+Shift+Z) pressed on the canvas host */
function pressUndo(host: EventTarget, shift = false): void {
  host.dispatchEvent(Object.assign(new Event("keydown"), { key: shift ? "Z" : "z", ctrlKey: true, shiftKey: shift }));
}

/**
 * the person's client and a peer's, synced update by update; the peer
 * announces itself as Bea, unless `states` says who is in the room (the
 * peer's client id is handed in)
 */
function room(base = BASE, states?: (peer: number) => Map<number, unknown>) {
  const mine = new Y.Doc();
  const peer = new Y.Doc();
  mine.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(peer, update, "wire");
  });
  peer.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(mine, update, "wire");
  });
  mine.getText("content").insert(0, base);
  const awareness: PeerAwareness = {
    on: () => undefined,
    off: () => undefined,
    getStates: () => states?.(peer.clientID) ?? new Map([[peer.clientID, { user: { name: "Bea", color: "#0b6bcb" } }]]),
  };
  const host = new EventTarget();
  const canvas = fakeCanvas(host, base);
  const resets: string[][] = [];
  const refused: string[] = [];
  const unbind = bindBpmn(canvas as never, mine.getText("content"), mine, undefined, undefined, {
    awareness,
    undo: {
      host: host as unknown as Element,
      onReset: (by) => resets.push(by),
      onRefused: (message) => refused.push(message),
    },
  });
  canvas.listen();
  const peerEdit = (next: string): void => updateText(peer.getText("content"), next);
  return {
    mine,
    peer,
    host,
    canvas,
    resets,
    refused,
    unbind,
    peerEdit,
    text: () => mine.getText("content").toString(),
  };
}

test("after a peer's change, the undo key takes back the person's edit, merged with the peer's, and redo brings it back", async () => {
  const r = room();
  await wait(700); // the first import
  r.canvas.edit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));
  await wait(50);
  assert.equal(r.text(), model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));

  r.peerEdit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }));
  await wait(1000); // the canvas takes the peer's change in: its own history starts afresh
  assert.equal(r.canvas.xml(), model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }));
  assert.deepEqual(r.resets, [["Bea"]], "the person is told whose change it was");

  pressUndo(r.host);
  await wait(50);
  assert.equal(r.text(), model({ A: "Alpha", B: "Beta", C: "Gamma (Bea)" }), "the edit goes, the peer's change stays");
  assert.equal(r.peer.getText("content").toString(), r.text(), "the peer has it too");
  await wait(100);
  assert.equal(r.canvas.xml(), r.text(), "the canvas draws it");

  pressUndo(r.host, true);
  await wait(150);
  assert.equal(r.text(), model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }), "redo brings it back");
  assert.deepEqual(r.refused, []);
  r.unbind();
});

test("while the modeler's own history holds an edit, the undo key is the modeler's alone", async () => {
  const r = room();
  await wait(700);
  r.canvas.edit(model({ A: "Alpha (one)", B: "Beta", C: "Gamma" }));
  await wait(50);
  r.peerEdit(model({ A: "Alpha (one)", B: "Beta", C: "Gamma (Bea)" }));
  await wait(1000);
  // a second edit after the peer's change: the modeler's own history has it
  r.canvas.edit(model({ A: "Alpha (one)", B: "Beta (two)", C: "Gamma (Bea)" }));
  await wait(700);

  pressUndo(r.host);
  await wait(100);
  assert.equal(r.text(), model({ A: "Alpha (one)", B: "Beta", C: "Gamma (Bea)" }), "only the second edit goes");
  await wait(700);
  pressUndo(r.host);
  await wait(100);
  assert.equal(
    r.text(),
    model({ A: "Alpha", B: "Beta", C: "Gamma (Bea)" }),
    "then the one from before the peer's change",
  );
  r.unbind();
});

test("an edit whose lines the peer changed since is not undone: the peer's change stays, the person is told", async () => {
  const r = room();
  await wait(700);
  r.canvas.edit(model({ A: "Alpha", B: "Beta (mine)", C: "Gamma" }));
  await wait(50);
  r.peerEdit(model({ A: "Alpha", B: "Beta (mine, Bea)", C: "Gamma" }));
  await wait(1000);

  pressUndo(r.host);
  await wait(100);
  assert.equal(r.text(), model({ A: "Alpha", B: "Beta (mine, Bea)", C: "Gamma" }));
  assert.equal(r.refused.length, 1);
  assert.match(r.refused[0] ?? "", /changed the same part/);
  r.unbind();
});

test("an undo whose merge would break the model is refused, and nothing is written", async () => {
  const r = room(model({ A: "Alpha", B: "Beta" }));
  await wait(700);
  // the person colors A: the root declares the color namespace
  r.canvas.edit(model({ A: "Alpha", B: "Beta" }, ["A"]));
  await wait(50);
  // the peer colors B as well, under the declaration the person's edit brought
  r.peerEdit(model({ A: "Alpha", B: "Beta" }, ["A", "B"]));
  await wait(1000);
  const before = r.text();

  // taking the person's edit back would drop the declaration B's fill needs
  pressUndo(r.host);
  await wait(100);
  assert.equal(r.text(), before, "nothing written");
  assert.equal(r.refused.length, 1);
  assert.match(r.refused[0] ?? "", /break the model/);
  r.unbind();
});

test("a key in a text field (a label editor) is the field's: the binding takes no step", async () => {
  const r = room();
  await wait(700);
  r.canvas.edit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));
  await wait(50);
  r.peerEdit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }));
  await wait(1000);

  const field = Object.assign(new EventTarget(), {
    closest: (selector: string) => (selector.includes("textarea") ? {} : null),
  });
  // the event's target is the label editor inside the canvas host
  const key = Object.assign(new Event("keydown"), { key: "z", ctrlKey: true });
  Object.defineProperty(key, "target", { value: field });
  r.host.dispatchEvent(key);
  await wait(100);
  assert.equal(r.text(), model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }));
  r.unbind();
});

test("the person's own edits alone tell nobody anything: no peer, no notice", async () => {
  const r = room();
  await wait(700);
  r.canvas.edit(model({ A: "Alpha (one)", B: "Beta", C: "Gamma" }));
  await wait(700);
  r.canvas.edit(model({ A: "Alpha (one)", B: "Beta (two)", C: "Gamma" }));
  await wait(700);
  assert.deepEqual(r.resets, []);
  r.unbind();
});

test("a change the Live Host wrote (an AI client over MCP) is named after the agents in the room, never 'a colleague'", async () => {
  // the writer has no presence of its own: the room's document writes for the
  // agent, whose presence a lease of its own publishes (agent-presence.ts)
  const lease = 424242;
  const r = room(BASE, () => new Map([[lease, { user: { name: "AI · Ada", color: "#0b6bcb", kind: "agent" } }]]));
  await wait(700);
  r.canvas.edit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));
  await wait(50);
  r.peerEdit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (AI)" }));
  await wait(1000);
  assert.deepEqual(r.resets, [["AI · Ada"]]);
  r.unbind();

  // a writer nobody can be named for (no agent present, a peer without a name): nobody is named
  const unnamed = room(BASE, (peer) => new Map([[peer, { user: undefined }]]));
  await wait(700);
  unnamed.canvas.edit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));
  await wait(50);
  unnamed.peerEdit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (someone)" }));
  await wait(1000);
  assert.deepEqual(unnamed.resets, [[]]);
  unnamed.unbind();
});

/**
 * A dmn-js modeler on its decision table: every import erases the table's
 * command stack, an edit of a cell is a command, and the table's keyboard,
 * bound on its container ahead of the cells, undoes the stack, never the
 * cell's typing (dmn-js-decision-table's Keyboard)
 */
function fakeDecisionTable(host: EventTarget, initial: string) {
  let xml = initial;
  let history: string[] = [];
  const listeners: Array<() => void> = [];
  const viewer = {
    get: () => undefined,
    on: (_event: string, listener: () => void) => void listeners.push(listener),
    off: (_event: string, listener: () => void) => {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  const changed = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return {
    xml: () => xml,
    edit(next: string): void {
      history.push(xml);
      xml = next;
      changed();
    },
    listen(): void {
      host.addEventListener("keydown", (event) => {
        const key = event as Event & { key: string; shiftKey?: boolean };
        if (key.key.toLowerCase() !== "z" || key.shiftKey) return;
        const previous = history.pop();
        if (previous === undefined) return;
        xml = previous;
        changed();
      });
    },
    getActiveView: () => ({ type: "decisionTable" }),
    getActiveViewer: () => viewer,
    getViews: () => [{ type: "decisionTable" }],
    open: async () => undefined,
    on: () => undefined,
    off: () => undefined,
    importXML: async (next: string) => {
      xml = next;
      history = [];
    },
    saveXML: async () => ({ xml }),
  };
}

test("Ctrl+Z in a decision table's cell reaches back across a peer's change, as on the DRD", async () => {
  const mine = new Y.Doc();
  const peer = new Y.Doc();
  mine.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(peer, update, "wire");
  });
  peer.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(mine, update, "wire");
  });
  mine.getText("content").insert(0, BASE);
  const host = new EventTarget();
  const table = fakeDecisionTable(host, BASE);
  const resets: string[][] = [];
  const unbind = bindDmn(table as never, mine.getText("content"), mine, undefined, undefined, {
    awareness: {
      on: () => undefined,
      off: () => undefined,
      getStates: () => new Map([[peer.clientID, { user: { name: "Bea", color: "#0b6bcb" } }]]),
    },
    undo: { host: host as unknown as Element, onReset: (by) => resets.push(by) },
  });
  table.listen();
  await wait(700);
  table.edit(model({ A: "Alpha (mine)", B: "Beta", C: "Gamma" }));
  await wait(50);
  updateText(peer.getText("content"), model({ A: "Alpha (mine)", B: "Beta", C: "Gamma (Bea)" }));
  await wait(1000);
  assert.deepEqual(resets, [["Bea"]]);

  // the key comes from a cell: contenteditable, inside the table's container
  const cell = Object.assign(new EventTarget(), {
    closest: (selector: string) =>
      selector.includes('[contenteditable="true"]') || selector.includes(".dmn-decision-table-container") ? {} : null,
  });
  const key = Object.assign(new Event("keydown"), { key: "z", ctrlKey: true });
  Object.defineProperty(key, "target", { value: cell });
  host.dispatchEvent(key);
  await wait(100);
  assert.equal(
    mine.getText("content").toString(),
    model({ A: "Alpha", B: "Beta", C: "Gamma (Bea)" }),
    "the edit from before the peer's change goes, the peer's stays",
  );
  unbind();
});
