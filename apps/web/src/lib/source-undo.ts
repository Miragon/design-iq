/**
 * The source view's undo (review M71): Monaco's own undo history replays the
 * person's edits by their offsets, and a peer's change arrives through
 * y-monaco off that history, so after one Cmd/Ctrl+Z took back text at the
 * wrong place, in the shared document. A Y.UndoManager over the shared text
 * takes back the person's own edits alone (those the binding made, its
 * origin), where they are now, whatever peers, the canvas or an agent
 * changed meanwhile, and Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Y bring them back.
 * Typing within half a second is one step, as in Monaco.
 */
import type * as monaco from "monaco-editor";
import * as Y from "yjs";

/** the undo steps a pause in typing ends, as Monaco groups them */
const CAPTURE_MS = 500;

export function bindSourceUndo(
  editor: Pick<monaco.editor.IStandaloneCodeEditor, "addAction">,
  ytext: Y.Text,
  /** the transaction origin of the person's edits in this editor (the MonacoBinding) */
  origin: unknown,
  keys: { KeyMod: typeof monaco.KeyMod; KeyCode: typeof monaco.KeyCode },
): { manager: Y.UndoManager; dispose(): void } {
  const manager = new Y.UndoManager(ytext, { trackedOrigins: new Set([origin]), captureTimeout: CAPTURE_MS });
  const { KeyMod, KeyCode } = keys;
  const actions = [
    editor.addAction({
      id: "designiq.sourceUndo",
      label: "Undo",
      keybindings: [KeyMod.CtrlCmd | KeyCode.KeyZ],
      run: () => void manager.undo(),
    }),
    editor.addAction({
      id: "designiq.sourceRedo",
      label: "Redo",
      keybindings: [KeyMod.CtrlCmd | KeyMod.Shift | KeyCode.KeyZ, KeyMod.CtrlCmd | KeyCode.KeyY],
      run: () => void manager.redo(),
    }),
  ];
  return {
    manager,
    dispose() {
      for (const action of actions) action.dispose();
      manager.destroy();
    },
  };
}
