/**
 * Live canvas presence (#115) — remote cursors and selection outlines on any
 * diagram-js canvas, plus publishing the LOCAL pointer/selection. Same
 * ownership rule and structural typing as todo-canvas: framework-free, one
 * controller per modeler, created by the notation engine on mount and torn
 * down in its destroy. Works on bpmn-js and on the diagram every Miragon
 * renderer wraps (`modeler.diagram`; all diagram-js: canvas +
 * elementRegistry + eventBus-backed on/off).
 *
 * Coordinates travel in MODEL space (@designiq/contracts/live CanvasPresence),
 * so peers at different zoom/pan see each cursor on the right spot. The
 * drawing layer is a named diagram-js layer INSIDE the viewport transform:
 * outlines drawn at model coordinates land automatically; cursor glyphs get
 * `scale(1/zoom)` so they keep their screen size. Canvas._clear (re-import)
 * leaves named layers alone, but elements change — render re-runs on
 * import.done / elements.changed and rebuilds from the last peer states.
 *
 * Agents (PresenceUser.kind "agent" — the Live Host's MCP clients, published
 * server-side) have no pointer: their selection is the elements their last
 * save changed. They render as dashed outlines, so "where the AI worked"
 * reads at a glance. Every peer without a cursor (an agent, a VS Code editor
 * that shares its selection only) has its name pill anchored to the first
 * outlined element.
 *
 * A shape is outlined by a box around it. A connection (a BPMN sequence flow)
 * has no box: it is traced along its own waypoints, since the box around a
 * bent flow would frame elements nobody selected. A name pill it anchors
 * starts at the middle of its length.
 *
 * The cursor speaks in the ROOT view's coordinates (CanvasPresence): on a
 * bpmn-js drill-down plane (a collapsed sub-process opened) the pointer
 * publishes null, and no peer's cursor is drawn, since neither would land on
 * the spot it means. Outlines and their name pills draw only for elements of
 * the plane on screen: the registry holds every plane's elements, each at its
 * own plane's DI coordinates, and the presence layer is one for all planes,
 * so an element of another plane would be outlined over unrelated ones.
 *
 * What it publishes keeps the caps every presence publisher keeps
 * (normalizeCanvas of @designiq/live-client/presence: PRESENCE_MAX_SELECTION
 * ids, deduped, PRESENCE_MAX_CANVAS_BYTES), as the VS Code extension and the
 * Live Host's agents do.
 *
 * A modeler behind @miragon/modeler-api hands in its element surface: the
 * selection then travels as the DOCUMENT's element ids, the ones every peer
 * and the Live Host read from the same text, and an id this canvas does not
 * know is looked up as an element name, as a todo anchor is
 * (lib/todo-surface-canvas.ts): until #275 the Live Host named a Wardley
 * map's components, the canvas ids them `cmp_<name>`. Every element that
 * carries the name is outlined (a Wardley pipeline carries its
 * component's). The outline is the box the surface reports (contract 1.2
 * `bounds`; a connection's lies around its waypoints), read from the live
 * canvas: an element created or renamed here has a document id the canvas's
 * own registry learns only at the next import. What the surface does not
 * address is not shared: a selected Wardley note, annotation, region or
 * drawing, or an Event Storming note or drawing, publishes nothing, because
 * the ids the text gives those move to another element when a line above
 * them changes.
 */
import { type CanvasPresence, PRESENCE_MAX_SELECTION, type PresenceUser } from "@designiq/contracts/live";
import { normalizeCanvas } from "@designiq/live-client/presence";
import { CD, FONT_SANS } from "@designiq/ui-kit/lib/tokens";

// relative on purpose: the MCP-App engines import this controller and the
// node --test suites import THEM — no vite alias there
import { safePresenceColor, safePresenceLabel } from "./presence-format.ts";

/** a remote peer as the shell surfaces it — user always present (peers that
 *  have not announced themselves yet are filtered out upstream) */
export interface RemotePresence {
  clientId: number;
  user: PresenceUser;
  canvas?: CanvasPresence;
}

/** the shell's presence surface (EditorContext.presence) — publish local,
 *  subscribe remote; the subscribe calls back immediately with the current
 *  peers and returns the unsubscribe */
export interface PresenceSurface {
  setLocal(presence: CanvasPresence | null): void;
  onRemote(cb: (peers: RemotePresence[]) => void): () => void;
}

interface Point {
  x: number;
  y: number;
}

/** an element's box in model space */
interface Box extends Point {
  width: number;
  height: number;
}

/** what is drawn for a selected element: the box around it, or the line a
 *  connection takes */
type Mark = { box: Box } | { line: Point[] };

/** the slice of a collaborative modeler's element surface presence reads */
export interface PresenceElements {
  list(): Array<{ id: string; name?: string }>;
  onSelection(callback: (ids: string[]) => void): () => void;
  bounds?(id: string): Box | undefined;
}

/** minimal structural view of the diagram-js services we touch */
interface ElementLike {
  id: string;
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** a connection's path; a shape has none */
  waypoints?: Point[];
  labelTarget?: ElementLike;
  /** diagram-js: the element it sits in, up to its plane's root */
  parent?: ElementLike;
}
interface CanvasLike {
  getContainer(): HTMLElement;
  /** created on first use; default index = utility layer, ABOVE elements */
  getLayer(name: string): SVGElement;
  viewbox(): { x: number; y: number; scale: number };
  /** the root on screen; on a canvas without any root it CREATES one */
  getRootElement?(): unknown;
  /** every plane's root, none on a canvas not imported yet; creates nothing */
  getRootElements?(): unknown[];
}
interface RegistryLike {
  get(id: string): ElementLike | undefined;
}
interface ModelerLike {
  get(service: string): unknown;
  on(event: string, callback: (event?: unknown) => void): void;
  off(event: string, callback: (event?: unknown) => void): void;
}

/** the named diagram-js layer the peers are drawn on; diagram-js gives its
 *  group the class `layer-<name>` */
export const PRESENCE_LAYER = "designiq-presence";
const PRESENCE_LAYER_CLASS = `layer-${PRESENCE_LAYER}`;
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * A diagram's standalone SVG without the presence layer. The Miragon
 * renderers' saveSVG copies the whole live canvas, this layer included, and
 * an export is the diagram: no peer's cursor, outline or name belongs in
 * it. An SVG without the layer comes back as it was; one that cannot be
 * read is refused rather than exported with the peers in it.
 */
export function withoutPresence(drawing: string): string {
  if (!drawing.includes(PRESENCE_LAYER_CLASS)) return drawing;
  const parsed = new DOMParser().parseFromString(drawing, "image/svg+xml");
  if (parsed.getElementsByTagName("parsererror").length > 0) throw new Error("the diagram's SVG could not be read");
  for (const layer of parsed.querySelectorAll(`[class~="${PRESENCE_LAYER_CLASS}"]`)) layer.remove();
  return new XMLSerializer().serializeToString(parsed);
}

/** publish cadence for pointer moves — awareness is a broadcast, not a stream */
const PUBLISH_MS = 33;
/** outline cap per peer — a hostile select-all must not freeze the canvas;
 *  the selection cap every publisher keeps */
const MAX_OUTLINES = PRESENCE_MAX_SELECTION;

const svg = <K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] =>
  document.createElementNS(SVG_NS, tag);

/** a peer's name pill at (x, y) in the group's own coordinates — the width
 *  fits the text, measurable only once the group is in the live SVG, so the
 *  caller appends the group and THEN calls fit(). A chip: CI radius sm (6),
 *  Geist, white on the peer's color (presenceColor keeps that ≥ 4.5:1) —
 *  literal values from lib/tokens: SVG presentation attributes take no var(). */
function namePill(color: string, name: string, x: number, y: number): { group: SVGGElement; fit(): void } {
  const group = svg("g");
  const pill = svg("rect");
  pill.setAttribute("x", String(x));
  pill.setAttribute("y", String(y));
  pill.setAttribute("height", "16");
  pill.setAttribute("rx", "6");
  pill.setAttribute("fill", color);
  const label = svg("text");
  label.setAttribute("x", String(x + 6));
  label.setAttribute("y", String(y + 11.5));
  label.setAttribute("fill", CD.weiss);
  label.setAttribute("style", `font: 600 10px ${FONT_SANS}`);
  label.textContent = safePresenceLabel(name);
  group.append(pill, label);
  return { group, fit: () => pill.setAttribute("width", String(Math.ceil(label.getComputedTextLength()) + 12)) };
}

/** a shape's box — connections carry waypoints, not a box */
function shapeBox(element: ElementLike | undefined): Box | undefined {
  if (typeof element?.x !== "number" || typeof element.width !== "number") return undefined;
  return { x: element.x, y: element.y ?? 0, width: element.width, height: element.height ?? 0 };
}

/** a connection's path: the waypoints that are points (a NaN would poison the
 *  attribute), or undefined where they make no line */
function connectionLine(element: ElementLike): Point[] | undefined {
  if (!Array.isArray(element.waypoints)) return undefined;
  const line = element.waypoints.filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));
  return line.length > 1 ? line : undefined;
}

/** the point halfway along a line; the start of one without a length */
function middleOf(line: Point[]): Point {
  const segments = line.slice(1).map((to, i) => {
    const from = line[i]!;
    return { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) };
  });
  let left = segments.reduce((sum, { length }) => sum + length, 0) / 2;
  for (const { from, to, length } of segments) {
    if (left < length) {
      const share = left / length;
      return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
    }
    left -= length;
  }
  return line[0]!;
}

/** the root on screen, or undefined on a canvas that has none yet: asked for
 *  its root, such a canvas would create one */
function rootOnScreen(canvas: CanvasLike): unknown {
  return canvas.getRootElements?.().length ? (canvas.getRootElement?.() ?? undefined) : undefined;
}

/** the root of the plane an element sits on (the top of its parent chain), or
 *  undefined for an element without a parent: nothing says where it is */
function rootOf(element: ElementLike): ElementLike | undefined {
  if (!element.parent) return undefined;
  let top = element;
  // a bound against a parent chain that loops
  for (let depth = 0; top.parent && depth < 1000; depth++) top = top.parent;
  return top;
}

/** element name → the ids of every element carrying it */
function idsByName(list: ReadonlyArray<{ id: string; name?: string }>): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const { id, name } of list) {
    if (name !== undefined) names.set(name, [...(names.get(name) ?? []), id]);
  }
  return names;
}

/** a bpmn-js drill-down plane's root: its business object is the collapsed
 *  sub-process the plane shows, not the process or collaboration of the
 *  root view (BpmnImporter gives every plane a root of its own) */
export function isDrillDownRoot(root: unknown): boolean {
  try {
    const semantic = (root as { businessObject?: { $instanceOf?: unknown; $type?: unknown } } | null | undefined)
      ?.businessObject;
    if (!semantic) return false;
    return typeof semantic.$instanceOf === "function"
      ? (semantic.$instanceOf as (type: string) => boolean).call(semantic, "bpmn:SubProcess")
      : semantic.$type === "bpmn:SubProcess";
  } catch {
    return false;
  }
}

export function attachPresenceCanvas(
  modeler: ModelerLike,
  presence: PresenceSurface,
  elements?: PresenceElements,
): { destroy(): void } {
  const canvas = modeler.get("canvas") as CanvasLike;
  const registry = modeler.get("elementRegistry") as RegistryLike;
  const container = canvas.getContainer();

  /** the root on screen: the canvas's at the attach (the BPMN widget goes live
   *  on a viewer already mounted, maybe drilled down, and a text that does not
   *  render brings no import), then root.set's; undefined before any import */
  let shownRoot = rootOnScreen(canvas);
  /** false on a drill-down plane */
  let rootView = !isDrillDownRoot(shownRoot);

  // ── local: pointer + selection → setLocal, throttled ───────────────────────
  const local: CanvasPresence = { cursor: null, selection: [] };
  // performance.now(), not Date.now(): a clock set back would hold the trailing
  // publish for as long as the step. It starts near 0 with the page, so the
  // first publish is due whatever it reads
  let lastPublish = -Infinity;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  const publish = (): void => {
    lastPublish = performance.now();
    presence.setLocal(normalizeCanvas({ cursor: local.cursor, selection: local.selection }));
  };
  const publishNow = (): void => {
    clearTimeout(trailing);
    trailing = undefined;
    publish();
  };
  const publishThrottled = (): void => {
    const due = lastPublish + PUBLISH_MS - performance.now();
    if (due <= 0) publishNow();
    else if (trailing === undefined) {
      trailing = setTimeout(() => {
        trailing = undefined;
        publish();
      }, due);
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!rootView) return; // the cursor stays null off the root view
    const rect = container.getBoundingClientRect();
    let vb;
    try {
      vb = canvas.viewbox();
    } catch {
      return; // nothing imported yet — no coordinate system to speak in
    }
    const scale = vb.scale || 1;
    local.cursor = {
      x: Math.round((vb.x + (e.clientX - rect.left) / scale) * 10) / 10,
      y: Math.round((vb.y + (e.clientY - rect.top) / scale) * 10) / 10,
    };
    publishThrottled();
  };
  const onPointerLeave = (): void => {
    local.cursor = null;
    publishNow();
  };
  const publishSelection = (ids: Iterable<string>): void => {
    // capped at the SOURCE, not only at render: awareness re-broadcasts the
    // full state with every cursor tick, and a select-all on a huge diagram
    // (~3,750+ elements) would exceed the server's ephemeral-message cap —
    // Hocuspocus then CLOSEs the doc and the session dies. Nobody renders
    // more than MAX_OUTLINES outlines anyway.
    local.selection = normalizeCanvas({ selection: [...ids] })?.selection ?? [];
    publishNow(); // selection is discrete — no reason to throttle
  };
  const onSelectionChanged = (event?: unknown): void => {
    const raw = (event as { newSelection?: ElementLike[] } | undefined)?.newSelection ?? [];
    const ids = new Set<string>();
    for (const el of raw) {
      // an external label stands in for its host element (todo-canvas rule)
      const target = el.type === "label" && el.labelTarget ? el.labelTarget : el;
      ids.add(target.id);
    }
    publishSelection(ids);
  };

  // ── remote: peers → cursors + outlines on the presence layer ───────────────
  let peers: RemotePresence[] = [];
  let raf = 0;
  const scheduleRender = (): void => {
    if (raf === 0)
      raf = requestAnimationFrame(() => {
        raf = 0;
        render();
      });
  };

  const render = (): void => {
    const layer = canvas.getLayer(PRESENCE_LAYER);
    while (layer.firstChild) layer.firstChild.remove();
    let vb;
    try {
      vb = canvas.viewbox();
    } catch {
      return;
    }
    const glyphScale = 1 / (vb.scale || 1);
    // a peer's cursor means a spot of the root view: none on another plane
    const cursors = rootView;
    // a peer's entry is an element id, else (with an element surface) an
    // element name; the names are read once per render, and only on a miss
    let names: Map<string, string[]> | undefined;
    // an element of another plane than the one on screen is not drawn; while
    // the canvas has named no root, a drill-down plane's is not either
    const onScreen = (element: ElementLike): boolean => {
      const root = rootOf(element);
      if (root === undefined) return true;
      return shownRoot === undefined ? !isDrillDownRoot(root) : root === shownRoot;
    };
    const markOf = (id: string): Mark | undefined => {
      if (elements?.bounds) {
        const box = elements.bounds(id);
        return box && { box };
      }
      const element = registry.get(id);
      if (!element || !onScreen(element)) return undefined;
      const box = shapeBox(element);
      if (box) return { box };
      const line = connectionLine(element);
      return line && { line };
    };
    const marksOf = (id: string): Mark[] => {
      const byId = markOf(id);
      if (byId || !elements) return byId ? [byId] : [];
      names ??= idsByName(elements.list());
      return (names.get(id) ?? []).flatMap((namedId) => markOf(namedId) ?? []);
    };

    for (const peer of peers) {
      if (!peer.canvas) continue;
      const color = safePresenceColor(peer.user.color);
      const agent = peer.user.kind === "agent";

      // the session boundary sanitizes CanvasPresence, but render() clears
      // the layer FIRST — a throw here would blank every peer's presence, so
      // the shape is re-checked (belt and suspenders against future callers)
      const selection = Array.isArray(peer.canvas.selection) ? peer.canvas.selection : [];
      let anchor: Point | undefined; // on the first outlined element
      const marks = selection
        .slice(0, MAX_OUTLINES)
        .flatMap((id) => (typeof id === "string" ? marksOf(id) : []))
        .slice(0, MAX_OUTLINES);
      for (const mark of marks) {
        let outline: SVGElement;
        if ("box" in mark) {
          const { box } = mark;
          outline = svg("rect");
          outline.setAttribute("x", String(box.x - 3));
          outline.setAttribute("y", String(box.y - 3));
          outline.setAttribute("width", String(box.width + 6));
          outline.setAttribute("height", String(box.height + 6));
          outline.setAttribute("rx", "3");
          outline.setAttribute("stroke-width", "1.5");
          anchor ??= { x: box.x - 3, y: box.y - 3 };
        } else {
          outline = svg("polyline");
          outline.setAttribute("points", mark.line.map(({ x, y }) => `${x},${y}`).join(" "));
          // it lies on the connection: wide enough to show over its line, and
          // the connection keeps the clicks
          outline.setAttribute("stroke-width", "3");
          outline.setAttribute("style", "pointer-events: none");
          anchor ??= middleOf(mark.line);
        }
        outline.setAttribute("fill", "none");
        outline.setAttribute("stroke", color);
        // constant screen width regardless of zoom
        outline.setAttribute("vector-effect", "non-scaling-stroke");
        if (agent) outline.setAttribute("stroke-dasharray", "5 3");
        layer.appendChild(outline);
      }

      const cursor = cursors ? peer.canvas.cursor : null;
      // isFinite, not typeof: translate(NaN) poisons the transform attribute
      if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
        const group = svg("g");
        group.setAttribute("transform", `translate(${cursor.x}, ${cursor.y}) scale(${glyphScale})`);
        group.setAttribute("style", "pointer-events: none");
        const arrow = svg("path");
        arrow.setAttribute("d", "M0,0 L0,14 L4,10.5 L6.5,16 L9,15 L6.5,9.5 L11,9.5 Z");
        arrow.setAttribute("fill", color);
        arrow.setAttribute("stroke", CD.weiss);
        arrow.setAttribute("stroke-width", "0.75");
        const pill = namePill(color, peer.user.name, 12, 14);
        group.append(arrow, pill.group);
        layer.appendChild(group);
        pill.fit();
      } else if (anchor) {
        // no pointer to hang the name on (an agent, an editor that shares its
        // selection only, or a cursor of another view): label the selection
        // instead, the pill just above the first outlined element, screen-sized
        const group = svg("g");
        group.setAttribute("transform", `translate(${anchor.x}, ${anchor.y}) scale(${glyphScale})`);
        group.setAttribute("style", "pointer-events: none");
        const pill = namePill(color, peer.user.name, 0, -20);
        group.appendChild(pill.group);
        layer.appendChild(group);
        pill.fit();
      }
    }
  };

  const offRemote = presence.onRemote((next) => {
    peers = next;
    scheduleRender();
  });

  container.addEventListener("pointermove", onPointerMove, { passive: true });
  container.addEventListener("pointerleave", onPointerLeave);
  let offSelection: () => void;
  if (elements) offSelection = elements.onSelection(publishSelection);
  else {
    modeler.on("selection.changed", onSelectionChanged);
    offSelection = () => modeler.off("selection.changed", onSelectionChanged);
  }
  // leaving the root view takes the cursor back at once; peers' cursors
  // show or hide with the view
  const onRootSet = (event?: unknown): void => {
    shownRoot = (event as { element?: unknown } | undefined)?.element;
    rootView = !isDrillDownRoot(shownRoot);
    if (!rootView && local.cursor !== null) {
      local.cursor = null;
      publishNow();
    }
    scheduleRender();
  };
  modeler.on("root.set", onRootSet);
  // zoom changes glyph scale; imports/edits move or replace outlined elements
  modeler.on("canvas.viewbox.changed", scheduleRender);
  modeler.on("import.done", scheduleRender);
  modeler.on("elements.changed", scheduleRender);

  return {
    destroy(): void {
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      offSelection();
      modeler.off("root.set", onRootSet);
      modeler.off("canvas.viewbox.changed", scheduleRender);
      modeler.off("import.done", scheduleRender);
      modeler.off("elements.changed", scheduleRender);
      offRemote();
      if (raf !== 0) cancelAnimationFrame(raf);
      clearTimeout(trailing);
      try {
        const layer = canvas.getLayer(PRESENCE_LAYER);
        while (layer.firstChild) layer.firstChild.remove();
      } catch {
        /* canvas already destroyed with the modeler */
      }
      presence.setLocal(null); // drop our cursor for peers right away
    },
  };
}
