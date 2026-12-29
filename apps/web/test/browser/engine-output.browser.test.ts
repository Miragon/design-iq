/**
 * The browser round trip of the model engines' output (docs/local-designiq-phase-2.md, PR 3):
 * every text the Context Map engine (@miragon/context-maps-operations, ADR 0011, S1) writes for an
 * example of its catalog or in a layout mode
 * (packages/model-engines/test/fixtures/engine-out/context-map/: example-N, place-*, tidy-* and
 * redraw-*, which engine-out-context-map.test.ts there holds current) is imported
 * into the Context Map renderer as designIQ mounts it, and its export gives the same bytes back.
 * So the canvas opens what the engine writes, and would write it the same way: an engine's change
 * and a person's later save in the modeler differ by their edits only. The Team Topology engine's
 * output (@miragon/team-topologies-operations; engine-out/team-topology/: the catalog examples,
 * tidy-*, redraw-* and repair-*, which engine-out-team-topology.test.ts there holds current) takes
 * the same trip into the Team Topology renderer; it catches an import or export normalization only,
 * as the renderer has no seating function to compare the engine's seats with. The output of the Board
 * engine (@miragon/board-operations; engine-out/board/: the catalog examples, tidy-* and repair-*,
 * which engine-out-board.test.ts there holds current) takes the same trip into the board as designIQ
 * mounts it (src/notations/board/editor.ts), on a live document of its own and without linked files,
 * so a model node says that it cannot be shown here: what is measured is the board's import and
 * export, not the model editors in it.
 *
 * The placement check: a Context Map stores no line, so the engine places a context by where the
 * renderer draws one, straight from middle to middle, and by the size of the letters and role chips
 * on it (the engine's src/engine/lines.ts, and the gap in slots.ts, in Miragon/modeler-suite). Of
 * every context it placed in those files, the drawing itself is measured here: no box on another, no
 * line under a box, no letter or chip under a box or under another of its line. A renderer that draws them
 * otherwise fails here, not in a person's eyes. Not measured: the renderer's warning triangle, which
 * it hangs on the corner of a chip, on a slanted line over the letter behind it (example-1's C).
 *
 * The layouter check (PR 7a, PR 7b): every Value Chain the engine lays out or edits
 * (@miragon/value-chain-operations; packages/model-engines/test/fixtures/engine-out/value-chain/,
 * which engine-out-value-chain.test.ts there holds current: the layout modes' files, redraw's
 * included, and every catalog example's) is imported into the Value Chain renderer, and the
 * renderer's own layouter (VcLayouter.layoutConnection) routes every connection as the engine
 * wrote it, at the format's three decimals (as the canvas's own save writes a route); a failure
 * lists every connection that differs. The engine routes with a port of that layouter (E21 (c)); this check is the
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

/** the contexts the Context Map engine placed, by the file it wrote */
const PLACED: Record<string, readonly string[]> = {
  "example-0.cm.json": ["ctx_payments", "ctx_ordering"],
  "example-1.cm.json": ["ctx_payments"],
  "place-grid.cm.json": ["ctx_identity"],
  "place-hub.cm.json": ["ctx_hub", ...[1, 2, 3, 4, 5, 6, 7].map((i) => `ctx_client_${i}`)],
  "place-near.cm.json": ["ctx_loyalty"],
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** a relationship as drawn: its ends, the points of its line and the boxes of its letters and chips */
interface DrawnLine {
  id: string;
  ends: string[];
  points: { x: number; y: number }[];
  marks: Box[];
}

/** the map a Context Map renderer drew, in the diagram's coordinates */
function drawnMap(modeler: MiragonModeler): { boxes: Map<string, Box>; lines: DrawnLine[] } {
  type Element = Box & {
    id: string;
    cmKind?: string;
    source: Element;
    target: Element;
    waypoints: DrawnLine["points"];
  };
  const { get } = modeler.diagram as { get(name: string): unknown };
  const elements = (get.call(modeler.diagram, "elementRegistry") as { getAll(): Element[] }).getAll();
  const canvas = get.call(modeler.diagram, "canvas") as { getGraphics(element: Element): SVGElement };
  const boxes = new Map<string, Box>();
  const lines: DrawnLine[] = [];
  for (const e of elements) {
    if (e.cmKind === "context") boxes.set(e.id, { x: e.x, y: e.y, width: e.width, height: e.height });
    if (e.cmKind !== "relationship") continue;
    const visual = canvas.getGraphics(e).querySelector(".djs-visual")!;
    const chips = [...visual.querySelectorAll<SVGGraphicsElement>(".cm-role-frame, .cm-pattern-chip")];
    const letters = [...visual.querySelectorAll<SVGGraphicsElement>(":scope > text")].filter((t) =>
      /^[UDSC]$/.test(t.textContent ?? ""),
    );
    const [from, to] = [e.waypoints[0]!, e.waypoints.at(-1)!];
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
    lines.push({
      id: e.id,
      ends: [e.source.id, e.target.id],
      points: Array.from({ length: steps + 1 }, (_, i) => ({
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      })),
      marks: [
        ...chips.map((chip) => chip.getBBox()),
        // a letter's ink: a capital in the middle of the text's box, which also holds the room for a descender
        ...letters.map((t) => t.getBBox()).map((b) => ({ ...b, y: b.y + b.height / 2 - 4.5, height: 9 })),
      ],
    });
  }
  return { boxes, lines };
}

const overlap = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** what a person would see wrong around a context the engine placed */
function wrongAround(id: string, { boxes, lines }: ReturnType<typeof drawnMap>): string[] {
  const own = boxes.get(id)!;
  const wrong = [...boxes].filter(([o, box]) => o !== id && overlap(own, box)).map(([o]) => `${o} overlaps it`);
  for (const line of lines) {
    const mine = line.ends.includes(id);
    for (const [other, box] of mine ? boxes : [[id, own] as const]) {
      const inside = (p: { x: number; y: number }): boolean => overlap({ ...p, width: 0, height: 0 }, box);
      if (!line.ends.includes(other) && line.points.some(inside)) wrong.push(`${line.id} runs under ${other}`);
      if (line.marks.some((mark) => overlap(mark, box))) wrong.push(`${other} covers a mark of ${line.id}`);
    }
    if (mine && line.marks.some((a, i) => line.marks.slice(i + 1).some((b) => overlap(a, b)))) {
      wrong.push(`a mark of ${line.id} covers another`);
    }
  }
  return wrong;
}

describe("the contexts the context-map engine placed, as the renderer draws them", () => {
  const files = new Map(
    Object.entries(ENGINE_OUT["context-map"]!).map(([path, text]) => [path.slice(path.lastIndexOf("/") + 1), text]),
  );
  test("every file of a placement batch is looked at", () => {
    const placements = [...files.keys()].filter((name) => name.startsWith("place-"));
    expect(Object.keys(PLACED)).toEqual(expect.arrayContaining(placements));
  });
  for (const [name, ids] of Object.entries(PLACED)) {
    test(`${name}: no box overlaps, no line runs under one, no letter or chip is covered by a box or another`, async () => {
      const drawn = drawnMap(await mount("context-map", files.get(name)!));
      for (const id of ids) {
        expect(drawn.lines.filter((line) => line.ends.includes(id)).every((line) => line.marks.length >= 2)).toBe(true);
        expect(wrongAround(id, drawn), id).toEqual([]);
      }
    });
  }
});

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
