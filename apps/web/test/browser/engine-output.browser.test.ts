/**
 * The browser round trip of the model engines' output (docs/local-designiq-phase-2.md, PR 3):
 * every text the Context Map engine writes for an example of its catalog
 * (packages/model-engines/test/fixtures/engine-out/context-map/, which the engine's kit test
 * holds current) is imported into the Context Map renderer as designIQ mounts it, and its export
 * gives the same bytes back. So the canvas opens what the engine writes, and would write it the
 * same way: an engine's change and a person's later save in the modeler differ by their edits
 * only.
 *
 * The files are read as fixtures, as this folder's other fixtures are: apps/web may not import
 * @designiq/model-engines, its tests included (pnpm arch, model-engines-not-in-browser).
 */
import type { CollaborativeModeler } from "@miragon/modeler-api";
import { attachedHost } from "@miragon/modeler-api/conformance";
import { afterEach, describe, expect, test } from "vitest";

import { MIRAGON_RENDERERS } from "../../src/notations/miragon/index.ts";

/** the engines' output by notation: the spec id, and the files the kit writes for it */
const ENGINE_OUT: Record<string, Record<string, string>> = {
  "context-map": import.meta.glob("../../../../packages/model-engines/test/fixtures/engine-out/context-map/*.cm.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

const mounted: { modeler: CollaborativeModeler; host: HTMLElement }[] = [];

afterEach(() => {
  for (const { modeler, host } of mounted.splice(0)) {
    modeler.destroy();
    (host.parentElement ?? host).remove();
  }
});

for (const [id, files] of Object.entries(ENGINE_OUT)) {
  describe(`the ${id} engine's output in its renderer`, () => {
    test("the kit wrote at least two examples", () => {
      expect(Object.keys(files).length).toBeGreaterThanOrEqual(2);
    });
    for (const [path, text] of Object.entries(files)) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      test(`${name}: imported and exported, the same bytes`, async () => {
        const spec = MIRAGON_RENDERERS.find((s) => s.id === id);
        if (spec === undefined) throw new Error(`no Miragon renderer spec '${id}'`);
        const renderer = await spec.load();
        const host = attachedHost(800, 600);
        host.classList.add(spec.canvasClassName);
        const modeler = renderer.create({ fitOnImport: false });
        mounted.push({ modeler, host });
        modeler.attachTo(host);
        const result = await modeler.importText(text);
        expect(result.warnings).toEqual([]);
        expect(modeler.exportText()).toBe(text);
      });
    }
  });
}
