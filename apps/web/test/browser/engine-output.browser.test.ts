/**
 * The browser round trip of the model engines' output (docs/local-designiq-phase-2.md, PR 3):
 * every text the Context Map engine writes for an example of its catalog or in a layout mode
 * (packages/model-engines/test/fixtures/engine-out/context-map/: example-N, tidy-* and redraw-*,
 * which the engine's engine-level test, engine-context-map.test.ts, holds current) is imported
 * into the Context Map renderer as designIQ mounts it, and its export gives the same bytes back.
 * So the canvas opens what the engine writes, and would write it the same way: an engine's change
 * and a person's later save in the modeler differ by their edits only. The Team Topology engine's
 * output (engine-out/team-topology/, PR 8b: the catalog examples, which its engine-level test
 * holds current, and tidy-*, redraw-* and repair-*, which its placement test does) takes the same
 * trip into the Team Topology renderer; it catches an import or export normalization only, as the
 * renderer has no seating function to compare the engine's seats with. The Board engine's output
 * (engine-out/board/: the catalog examples, tidy-* and repair-*, which its engine-level test holds
 * current) takes the same trip into the board as designIQ mounts it (src/notations/board/editor.ts),
 * on a live document of its own and without linked files, so a model node says that it cannot be
 * shown here: what is measured is the board's import and export, not the model editors in it.
 *
 * The layouter check (PR 7a, PR 7b): every Value Chain the engine lays out or edits
 * (packages/model-engines/test/fixtures/engine-out/value-chain/: its layout test holds the
 * layout modes' files current, redraw's included, its engine-level test every catalog example's) is
 * imported into the Value Chain renderer, and the renderer's own layouter
 * (VcLayouter.layoutConnection) routes every connection as the engine wrote it, at the format's
 * three decimals (as the canvas's own save writes a route); a failure lists every connection
 * that differs. The engine routes with a port of that layouter (E21 (c)); this check is the
 * port's drift guard on every renderer bump.
 *
 * The DRD check (PR 11): every decision the DMN engine draws (engine-out/dmn/: the catalog's DRD
 * examples and the layout modes' outputs, which its dmn-drd test holds current) opens in dmn-js's
 * DRD view as the decision modeler opens it, without an import warning, with a shape for every
 * decision, input data, knowledge source and business knowledge model and a connection for every
 * requirement: dmn-js draws a requirement only where the file has its DMNEdge (F41).
 *
 * The files are read as fixtures, as this folder's other fixtures are: apps/web may not import
 * @designiq/model-engines, its tests included (pnpm arch, model-engines-not-in-browser).
 */
import "dmn-js/dist/assets/diagram-js.css";
import "dmn-js/dist/assets/dmn-js-shared.css";
import "dmn-js/dist/assets/dmn-js-drd.css";

import { CONTENT_KEY } from "@designiq/contracts/live";
import type { CollaborativeModeler } from "@miragon/modeler-api";
import { attachedHost } from "@miragon/modeler-api/conformance";
import DmnModeler from "dmn-js/lib/Modeler";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import * as Y from "yjs";

import { createDesignIqBoard } from "../../src/notations/board/editor.ts";
import { MIRAGON_RENDERERS, type MiragonModeler } from "../../src/notations/miragon/index.ts";
import { type EditorContext, webPlugin } from "../../src/notations/registry.ts";

/** the engines' output by notation: the spec id, and the files the engine's tests write for it */
const ENGINE_OUT: Record<string, Record<string, string>> = {
  "context-map": import.meta.glob("../../../../packages/model-engines/test/fixtures/engine-out/context-map/*.cm.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  "team-topology": import.meta.glob("../../../../packages/model-engines/test/fixtures/engine-out/team-topology/*.tt", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

/** the boards the Board engine wrote, for the board's round trip */
const BOARDS: Record<string, string> = import.meta.glob(
  "../../../../packages/model-engines/test/fixtures/engine-out/board/*.board",
  { query: "?raw", import: "default", eager: true },
);

/** the Value Chains the engine laid out, for the layouter check */
const LAID_OUT: Record<string, string> = import.meta.glob(
  "../../../../packages/model-engines/test/fixtures/engine-out/value-chain/*.vc.json",
  { query: "?raw", import: "default", eager: true },
);

/** the decisions the DMN engine drew, for the DRD check */
const DRAWN: Record<string, string> = import.meta.glob(
  "../../../../packages/model-engines/test/fixtures/engine-out/dmn/*.dmn",
  { query: "?raw", import: "default", eager: true },
);

const mounted: { modeler: CollaborativeModeler; host: HTMLElement }[] = [];

/** a Miragon renderer of `id`, mounted on a host of its own and imported with `text` */
async function mount(id: string, text: string): Promise<MiragonModeler> {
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
  return modeler;
}

afterEach(() => {
  for (const { modeler, host } of mounted.splice(0)) {
    modeler.destroy();
    (host.parentElement ?? host).remove();
  }
});

for (const [id, files] of Object.entries(ENGINE_OUT)) {
  describe(`the ${id} engine's output in its renderer`, () => {
    test("the engine's tests wrote at least two examples and a layout", () => {
      const names = Object.keys(files).map((path) => path.slice(path.lastIndexOf("/") + 1));
      expect(names.filter((name) => name.startsWith("example-")).length).toBeGreaterThanOrEqual(2);
      expect(names.filter((name) => /^(tidy|redraw|repair)-/.test(name)).length).toBeGreaterThanOrEqual(1);
    });
    for (const [path, text] of Object.entries(files)) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      test(`${name}: imported and exported, the same bytes`, async () => {
        const modeler = await mount(id, text);
        expect(modeler.exportText()).toBe(text);
      });
    }
  });
}

describe("the board engine's output in the board as designIQ mounts it", () => {
  // the Live Host's image route, which an image node reads: no server, so it draws its missing-file figure
  beforeAll(() => {
    const network = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("/api/repos/acme/models/image?")) return network(input, init);
      return Promise.resolve(new Response(null, { status: 404 }));
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  test("the engine's tests wrote at least two examples and a layout", () => {
    const names = Object.keys(BOARDS).map((path) => path.slice(path.lastIndexOf("/") + 1));
    expect(names.filter((name) => name.startsWith("example-")).length).toBeGreaterThanOrEqual(2);
    expect(names.filter((name) => /^(tidy|repair)-/.test(name)).length).toBeGreaterThanOrEqual(1);
  });
  for (const [path, text] of Object.entries(BOARDS)) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    test(`${name}: imported and exported, the same bytes`, async () => {
      const doc = new Y.Doc();
      const ctx: EditorContext = {
        ytext: doc.getText(CONTENT_KEY),
        doc,
        repo: "acme/models",
        docPath: "processes/kit.board",
        onSyncError: () => undefined,
        onImportFailed: () => undefined,
        onBadgeClick: () => undefined,
        onSelectionChanged: () => undefined,
      };
      const { modeler, host } = createDesignIqBoard(ctx, webPlugin);
      const element = attachedHost(800, 600);
      try {
        modeler.attachTo(element);
        await modeler.board.mounted;
        const result = await modeler.importText(text);
        expect(result.warnings).toEqual([]);
        expect(modeler.exportText()).toBe(text);
      } finally {
        modeler.destroy();
        await modeler.board.unmounted;
        await host.whenClosed();
        host.destroy();
        (element.parentElement ?? element).remove();
        doc.destroy();
      }
    });
  }
});

/** a connection on the Value Chain canvas, as its layouter reads it */
interface CanvasConnection {
  readonly id: string;
  readonly vcType?: string;
  readonly waypoints?: readonly { x: number; y: number }[];
}

describe("the value-chain engine's routes are the renderer's own layouter's", () => {
  test("the engine laid out at least two value chains", () => {
    expect(Object.keys(LAID_OUT).length).toBeGreaterThanOrEqual(2);
  });
  for (const [path, text] of Object.entries(LAID_OUT)) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    test(`${name}: layoutConnection routes every connection as the engine wrote it`, async () => {
      const modeler = await mount("value-chain", text);
      const layouter = modeler.diagram.get("layouter") as {
        layoutConnection(connection: CanvasConnection): { x: number; y: number }[];
      };
      const registry = modeler.diagram.get("elementRegistry") as {
        filter(fn: (element: CanvasConnection) => boolean): CanvasConnection[];
      };
      const connections = registry.filter((e) => Array.isArray(e.waypoints) && typeof e.vcType === "string");
      expect(connections.length).toBe((JSON.parse(text) as { connections: unknown[] }).connections.length);
      const xy = (points: readonly { x: number; y: number }[]) => points.map(({ x, y }) => ({ x, y }));
      // the format keeps three decimals (the schema model's serializer, the canvas's save): a route
      // the layouter computes between two of them is the route written once it is rounded as a save
      // rounds it
      const written = (n: number): number => Math.round(n * 1000) / 1000;
      const differing = connections.flatMap((connection) => {
        const routed = layouter.layoutConnection(connection).map(({ x, y }) => ({ x: written(x), y: written(y) }));
        const stored = xy(connection.waypoints ?? []);
        const same =
          routed.length === stored.length && routed.every((p, i) => p.x === stored[i]!.x && p.y === stored[i]!.y);
        return same ? [] : [{ id: connection.id, layouter: routed, written: stored }];
      });
      expect(differing).toEqual([]);
      expect(modeler.exportText()).toBe(text);
    });
  }
});

/** an element on the DRD canvas, as dmn-js's element registry holds it */
interface DrdElement {
  readonly id: string;
  readonly waypoints?: readonly { x: number; y: number }[];
}

describe("the DMN engine's requirements diagrams in dmn-js's DRD view", () => {
  test("the engine drew at least two decisions", () => {
    expect(Object.keys(DRAWN).length).toBeGreaterThanOrEqual(2);
  });
  for (const [path, text] of Object.entries(DRAWN)) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    test(`${name}: every element and every requirement drawn`, async () => {
      const host = attachedHost(1280, 780);
      const modeler = new DmnModeler({ container: host });
      try {
        const { warnings } = await modeler.importXML(text);
        expect(warnings).toEqual([]);
        expect(modeler.getActiveView()?.type).toBe("drd");
        const registry = modeler.getActiveViewer()!.get("elementRegistry") as {
          get(id: string): DrdElement | undefined;
        };
        const xml = new DOMParser().parseFromString(text, "application/xml");
        const ids = (tags: readonly string[]): string[] =>
          tags.flatMap((tag) => [...xml.getElementsByTagName(tag)].map((el) => el.getAttribute("id") ?? ""));
        const elements = ids(["decision", "inputData", "knowledgeSource", "businessKnowledgeModel"]);
        const requirements = ids(["informationRequirement", "knowledgeRequirement", "authorityRequirement"]);
        expect(requirements.length + elements.length).toBeGreaterThan(0);
        expect(elements.filter((id) => registry.get(id) === undefined)).toEqual([]);
        expect(
          requirements.filter((id) => {
            const connection = registry.get(id);
            return connection === undefined || (connection.waypoints?.length ?? 0) < 2;
          }),
        ).toEqual([]);
      } finally {
        modeler.destroy();
        (host.parentElement ?? host).remove();
      }
    });
  }
});
