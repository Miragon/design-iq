/**
 * The source view's undo (review M71): Monaco's own undo history replays the
 * person's edits by their offsets, and a peer's change arrives through
 * y-monaco off that history, so after one Cmd/Ctrl+Z took back text at the
 * wrong place, in the shared document. A Y.UndoManager over the shared text
 * takes back the person's own edits alone (those the binding made, its
 * origin), where they are now, and Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Y bring
 * them back. Typing within half a second is one step, as in Monaco.
 *
 * Where another writer (a peer, the canvas, an AI client over MCP) changed
 * the same part of the text meanwhile, a step is refused, as the canvas's undo
 * refuses it (model-sync.ts): Yjs would put back what the person deleted
 * where it stood, between text that writer took away, and splice the
 * person's old words into theirs. A step counts as changed by another writer
 * once that writer deleted text the step inserted, or changed the text on
 * either side of what the step deleted. Such a step is dropped when the key
 * reaches it, and the person is told why.
 */
import type * as monaco from "monaco-editor";
import * as Y from "yjs";

/** the undo steps a pause in typing ends, as Monaco groups them */
const CAPTURE_MS = 500;

/** an undo of a step another writer changed the text around since */
export const SOURCE_UNDO_REFUSED = "Your earlier edit cannot be undone: that part of the text has changed since.";
/** a redo of such a step */
export const SOURCE_REDO_REFUSED = "Your edit cannot be redone: that part of the text has changed since.";

/** what the source's undo tells the person */
export interface SourceUndoNotices {
  /** an undo or redo the text cannot take now: the message says why */
  onRefused?(message: string): void;
}

/** ids of items, by client: what a transaction deleted, what a step inserted or deleted */
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
/** one step of a Y.UndoManager: what it inserted and what it deleted, by the items' ids */
type Step = Y.UndoManager["undoStack"][number];

/** whether two delete sets (sorted and merged, as Yjs keeps a transaction's and a step's) share an id */
function overlap(a: DeleteSet, b: DeleteSet): boolean {
  for (const [client, ranges] of a.clients) {
    const others = b.clients.get(client);
    if (!others) continue;
    for (const range of ranges) {
      for (const other of others) {
        if (range.clock < other.clock + other.len && other.clock < range.clock + range.len) return true;
      }
    }
  }
  return false;
}

/**
 * Whether `tx` changed the text on one side of `item` (one of a step's
 * deleted items): walking that way past the text deleted before it, it meets
 * text `tx` inserted or deleted before it meets text that stayed
 */
function sideChanged(tx: Y.Transaction, item: Y.Item, toLeft: boolean): boolean {
  for (let at = toLeft ? item.left : item.right; at !== null; at = toLeft ? at.left : at.right) {
    const inserted = at.id.clock >= (tx.beforeState.get(at.id.client) ?? 0);
    if (inserted || Y.isDeleted(tx.deleteSet, at.id)) return true;
    if (!at.deleted) return false;
  }
  return false;
}

/** whether `tx`, another writer's change of `ytext`, changed the part of the text `step` changed */
function touches(tx: Y.Transaction, ytext: Y.Text, step: Step): boolean {
  // text the person wrote, which that writer deleted
  if (overlap(step.insertions, tx.deleteSet)) return true;
  // text the person deleted: what stood beside it changed
  for (const [client, ranges] of step.deletions.clients) {
    const structs = tx.doc.store.clients.get(client);
    if (!structs) continue;
    for (const { clock, len } of ranges) {
      let at: number;
      try {
        at = Y.findIndexSS(structs, clock);
      } catch {
        continue;
      }
      for (; at < structs.length && (structs[at]?.id.clock ?? Infinity) < clock + len; at++) {
        const item = structs[at];
        if (!(item instanceof Y.Item) || item.parent !== ytext) continue;
        if (sideChanged(tx, item, true) || sideChanged(tx, item, false)) return true;
      }
    }
  }
  return false;
}

export function bindSourceUndo(
  editor: Pick<monaco.editor.IStandaloneCodeEditor, "addAction">,
  ytext: Y.Text,
  /** the transaction origin of the person's edits in this editor (the MonacoBinding) */
  origin: unknown,
  keys: { KeyMod: typeof monaco.KeyMod; KeyCode: typeof monaco.KeyCode },
  notices: SourceUndoNotices = {},
): { manager: Y.UndoManager; dispose(): void } {
  const manager = new Y.UndoManager(ytext, { trackedOrigins: new Set([origin]), captureTimeout: CAPTURE_MS });
  /** the steps another writer changed the text around since: refused when the key reaches them */
  const changed = new WeakSet<Step>();
  const doc = ytext.doc;
  // after every transaction of another writer's, before Yjs merges its items
  const onTransaction = (tx: Y.Transaction): void => {
    if (tx.origin === origin || tx.origin === manager) return;
    if (!(tx.changed as ReadonlyMap<unknown, unknown>).has(ytext)) return;
    let marked = false;
    for (const step of [...manager.undoStack, ...manager.redoStack]) {
      if (changed.has(step) || !touches(tx, ytext, step)) continue;
      changed.add(step);
      marked = true;
    }
    // the person's next typing is a step of its own, which that change did not touch
    if (marked) manager.stopCapturing();
  };
  doc?.on("afterTransaction", onTransaction);

  /** takes the next step back (or forward again), unless another writer changed its part of the text */
  const take = (redo: boolean): void => {
    const stack = redo ? manager.redoStack : manager.undoStack;
    const step = stack.at(-1);
    if (step && changed.has(step)) {
      stack.pop();
      notices.onRefused?.(redo ? SOURCE_REDO_REFUSED : SOURCE_UNDO_REFUSED);
      return;
    }
    if (redo) manager.redo();
    else manager.undo();
  };

  const { KeyMod, KeyCode } = keys;
  const actions = [
    editor.addAction({
      id: "designiq.sourceUndo",
      label: "Undo",
      keybindings: [KeyMod.CtrlCmd | KeyCode.KeyZ],
      run: () => take(false),
    }),
    editor.addAction({
      id: "designiq.sourceRedo",
      label: "Redo",
      keybindings: [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyZ, KeyMod.CtrlCmd | KeyCode.KeyY],
      run: () => take(true),
    }),
  ];
  return {
    manager,
    dispose() {
      for (const action of actions) action.dispose();
      doc?.off("afterTransaction", onTransaction);
      manager.destroy();
    },
  };
}
