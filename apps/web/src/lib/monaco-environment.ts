/**
 * Where Monaco starts its workers, set before the first editor asks for one.
 * Imported by the editor (components/live-editor.tsx, which also renders the
 * history diff's Monaco), so the workers' loaders ship in the editor's own
 * chunk with Monaco, never in the start page's (ADR 0006,
 * .dependency-cruiser.mjs monaco-loads-lazily).
 */
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";

// json worker: .tt/.vc.json models are edited as JSON (notation registry)
self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) => (label === "json" ? new jsonWorker() : new editorWorker()),
};
