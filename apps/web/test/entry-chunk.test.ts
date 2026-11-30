/**
 * What the start page and a repository's page load (review M41, M47, M65):
 * the production build's entry chunk with every chunk it imports statically.
 * The editor routes imported Monaco statically, so all of it (and the
 * language services) sat in the entry chunk: 4.5 MB of script before the
 * repository list showed. The editor now loads with its own chunk
 * (router.tsx, lazyRouteComponent), and so do the engines behind it.
 *
 * Builds the app in memory with its own Vite config (a few seconds), as
 * `pnpm build` does; the budget leaves room to grow, not for an editor.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { build, type Rolldown } from "vite";

/** the start page's script, every chunk it imports statically included */
const ENTRY_BUDGET = 1_000_000;
/** ... and its stylesheet (the modelers' own stay in it: the app's rules come after them) */
const STYLE_BUDGET = 250_000;
/** the editors' engines: none of them belongs to the start page (ADR 0006) */
const ENGINES = [
  "/node_modules/monaco-editor/",
  "/node_modules/y-monaco/",
  "/node_modules/bpmn-js/",
  "/node_modules/dmn-js",
  "/node_modules/diagram-js/",
  "/node_modules/mermaid/",
  "/node_modules/@xyflow/",
  "/node_modules/@miragon/board-renderer/",
  "/node_modules/@miragon/wardley-renderer/",
];

const root = fileURLToPath(new URL("..", import.meta.url));

test("the start page loads a small entry chunk without an editor in it", { timeout: 120_000 }, async () => {
  const out = await build({
    root,
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    logLevel: "silent",
    build: { write: false },
  });
  const files = (Array.isArray(out) ? out : [out as Rolldown.RolldownOutput]).flatMap((o) => o.output);
  const chunks = new Map(
    files.filter((f): f is Rolldown.OutputChunk => f.type === "chunk").map((c) => [c.fileName, c] as const),
  );
  const closure = (from: Rolldown.OutputChunk): Rolldown.OutputChunk[] => {
    const seen = new Map<string, Rolldown.OutputChunk>();
    const walk = (chunk: Rolldown.OutputChunk): void => {
      if (seen.has(chunk.fileName)) return;
      seen.set(chunk.fileName, chunk);
      for (const name of chunk.imports) {
        const next = chunks.get(name);
        if (next) walk(next);
      }
    };
    walk(from);
    return [...seen.values()];
  };
  const entry = [...chunks.values()].find((c) => c.isEntry && c.facadeModuleId?.endsWith("/index.html"));
  assert.ok(entry, "the app's entry chunk");
  const eager = closure(entry);
  const bytes = eager.reduce((sum, c) => sum + Buffer.byteLength(c.code), 0);
  // a stylesheet the entry imports is no script: the style budget holds it
  const modules = eager.flatMap((c) => c.moduleIds).filter((id) => !id.endsWith(".css"));
  for (const engine of ENGINES) {
    assert.deepEqual(
      modules.filter((id) => id.includes(engine)),
      [],
      `${engine} is in the start page's script (${eager.map((c) => c.fileName).join(", ")})`,
    );
  }
  assert.ok(bytes <= ENTRY_BUDGET, `the start page's script is ${bytes} bytes, over its budget of ${ENTRY_BUDGET}`);
  const css = new Set(eager.flatMap((c) => [...(c.viteMetadata?.importedCss ?? [])]));
  const styleBytes = files
    .filter((f): f is Rolldown.OutputAsset => f.type === "asset" && css.has(f.fileName))
    .reduce((sum, a) => sum + Buffer.byteLength(a.source), 0);
  assert.ok(css.size > 0 && styleBytes > 0, "the start page's stylesheet");
  assert.ok(
    styleBytes <= STYLE_BUDGET,
    `the start page's stylesheet is ${styleBytes} bytes, over its budget of ${STYLE_BUDGET}`,
  );

  // the editor comes with its own chunk, and Monaco with it
  const editor = [...chunks.values()].find((c) => c.facadeModuleId?.endsWith("/src/routes/editor.tsx"));
  assert.ok(editor && !editor.isEntry, "the editor routes' chunk");
  assert.ok(
    closure(editor).some((c) => c.moduleIds.some((id) => id.includes("/node_modules/monaco-editor/"))),
    "Monaco loads with the editor",
  );
});
