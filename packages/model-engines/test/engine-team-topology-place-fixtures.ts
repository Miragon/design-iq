/**
 * The Team Topology arrangement's and placement's fixtures
 * (engine-team-topology-place.test.ts): every Team Topology fixture of the
 * repository, the placement pass driven as the operations drive it, the boxes
 * and pairs the tests read. Shared with designIQ's host on them
 * (engine-kit-team-topology-place.test.ts). Not a test file itself, and like the
 * engine-level tests it imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq).
 */
import assert from "node:assert/strict";

import type { ModelLayoutMode } from "@miragon/modeler-operations";
import { cut } from "@miragon/modeler-operations";
import { KIT_FILE_SYNTAX, KIT_WORDS } from "@miragon/modeler-operations/conformance";
import { type InteractionMode, type TeamType, Topology } from "@miragon/team-topologies-schema-model";

import type { TtDocument } from "../src/team-topology/draft.ts";
import { PairEnds } from "../src/team-topology/ends.ts";
import { Placement } from "../src/team-topology/place.ts";
import { TopologyText } from "../src/team-topology/read.ts";
import type { PlaceRequest } from "../src/team-topology/requests.ts";
import { TopologyDraft } from "../src/team-topology/topology-draft.ts";
import { endsOf, rectOf } from "./engine-team-topology-fixtures.ts";
import { input } from "./engine-team-topology-inputs.ts";

export const SAMPLE = input("sample.tt");
export const RIDE_HAILING = input("ride-hailing.tt");
export const ONLINE_SHOP = input("online-shop.tt");

/** every Team Topology fixture of the repository, by name, with the path it runs under */
export const FIXTURES: readonly { name: string; path: string; text: string }[] = [
  { name: "sample.tt", path: "kit/sample.tt", text: SAMPLE },
  { name: "ride-hailing.tt", path: "kit/ride-hailing.tt", text: RIDE_HAILING },
  { name: "online-shop.tt", path: "kit/online-shop.tt", text: ONLINE_SHOP },
  { name: "online-shop.v2.tt", path: "kit/online-shop.v2.tt", text: input("online-shop.v2.tt") },
  { name: "online-shop.loose.tt", path: "kit/online-shop.loose.tt", text: input("online-shop.loose.tt") },
  { name: "online-shop.foreign.tt", path: "kit/online-shop.foreign.tt", text: input("online-shop.foreign.tt") },
  {
    name: "the validator's team-topology.tt",
    path: "landscape/team-topology.tt",
    text: input("team-topology.tt"),
  },
  {
    // check-schema-model.test.ts runs it under this path as well
    name: "the validator's team-topology.tt as .ttm.json",
    path: "landscape/team-topology.ttm.json",
    text: input("team-topology.tt"),
  },
  {
    name: "team-topology.corridor.tt",
    path: "kit/team-topology.corridor.tt",
    text: input("team-topology.corridor.tt"),
  },
];

export const MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

export const parsed = (text: string): TtDocument => {
  return Topology.parse(text.replaceAll("\r\n", "\n")).document as TtDocument;
};

export type Box = { x: number; y: number; width: number; height: number };

/** every element's box by id */
export function boxes(doc: TtDocument): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const e of [...doc.nodes, ...doc.interactions, ...doc.flows, ...doc.annotations]) out.set(e.id, rectOf(e));
  return out;
}

/** each interaction's ends, `a|b` in reading order, or `-` for none */
export const pairs = (doc: TtDocument): Map<string, string> =>
  new Map([...endsOf(doc)].map(([id, e]) => [id, e.between ? e.between.join("|") : "-"]));

export const apart = (a: Box, b: Box): boolean =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/** `id` as a word of `line` */
const names = (line: string, id: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_$-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`).test(line);

/** K8 for a change: every element whose box changed is new or named in a format line, as far as a line shows its id */
export function assertNamed(
  where: string,
  before: TtDocument,
  after: TtDocument,
  format: readonly string[],
  fresh: ReadonlySet<string> = new Set(),
): void {
  const was = boxes(before);
  for (const [id, box] of boxes(after)) {
    if (fresh.has(id) || !was.has(id)) continue;
    if (JSON.stringify(was.get(id)) === JSON.stringify(box)) continue;
    const shown = cut(id);
    assert.ok(
      format.some((line) => (shown === id ? names(line, id) : line.includes(shown))),
      `${where}: ${shown} moved and a format line names it`,
    );
  }
}

/** the hard rule for what a host shows: no coordinate, no file syntax, no canary or a part of one */
export function assertClean(where: string, shown: string, canaries: readonly string[] = []): void {
  for (const c of canaries) {
    for (let i = 0; i + 8 <= c.length; i++) {
      assert.ok(!shown.includes(c.slice(i, i + 8)), `${where}: a part of a canary in what the host shows`);
    }
  }
  for (const syntax of KIT_FILE_SYNTAX) {
    const hit = typeof syntax === "string" ? shown.includes(syntax) : syntax.test(shown);
    assert.ok(!hit, `${where}: file syntax (${String(syntax)}) in what the host shows`);
  }
  assert.ok(!/\b(x|y|width|height)\b ?[:=] ?-?\d/.test(shown), `${where}: a coordinate in what the host shows`);
}

// ── the placement pass, driven as the operations will drive it ─────────────

export type Fresh =
  | { team: string; type: TeamType; label?: string }
  | { interaction: string; mode: InteractionMode }
  | { flow: string }
  | { annotation: string; on: string };

/** the topology of a text as the engine reads it */
export const read = (text: string): TtDocument => new TopologyText(text).read(KIT_WORDS).doc;

/** the topology of a text with the `fresh` elements added at their default size, not placed yet */
export function drafted(text: string, fresh: readonly Fresh[]): TopologyDraft {
  const draft = new TopologyDraft(read(text));
  for (const f of fresh) {
    if ("team" in f) draft.addTeam(f.team, f.type, f.label ?? f.team);
    else if ("interaction" in f) draft.addInteraction(f.interaction, f.mode);
    else if ("flow" in f) draft.addFlow(f.flow, "Flow of change");
    else draft.addAnnotation(f.annotation, "A note", f.on);
  }
  return draft;
}

/** the placement pass on a draft, as a batch runs it: its lines */
export function place({ doc, fresh }: TopologyDraft, requests: readonly PlaceRequest[]): string[] {
  return new Placement(doc, fresh, new PairEnds(doc, fresh).byId).run(requests);
}

/**
 * `text` read, the `fresh` elements added at their default size, then the pass: its lines and the document.
 * Every placement is held to K8 on the way: an element that was there and moved is named in a format line.
 */
export function pass(
  text: string,
  fresh: readonly Fresh[],
  requests: readonly PlaceRequest[],
): { format: string[]; doc: TtDocument } {
  const draft = drafted(text, fresh);
  const format = place(draft, requests);
  assertNamed("the placement", read(text), draft.doc, format, draft.fresh);
  return { format, doc: draft.doc };
}

/** a topology's text: teams, interactions, flows and annotations as given, canonical */
export function topology(
  nodes: { id: string; type: TeamType; x: number; y: number; width?: number; height?: number }[],
  interactions: { id: string; mode: InteractionMode; x: number; y: number; width?: number; height?: number }[] = [],
): string {
  return Topology.of({
    version: 3,
    title: "Kit",
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.id,
      position: { x: n.x, y: n.y },
      size: {
        width: n.width ?? { "stream-aligned": 240, enabling: 120, "complicated-subsystem": 170, platform: 380 }[n.type],
        height:
          n.height ?? { "stream-aligned": 96, enabling: 200, "complicated-subsystem": 150, platform: 130 }[n.type],
      },
    })),
    interactions: interactions.map((i) => ({
      id: i.id,
      mode: i.mode,
      position: { x: i.x, y: i.y },
      size: {
        width: i.width ?? { collaboration: 112, "x-as-a-service": 88, facilitating: 84 }[i.mode],
        height: i.height ?? { collaboration: 72, "x-as-a-service": 78, facilitating: 84 }[i.mode],
      },
    })),
    flows: [],
    annotations: [],
  }).text();
}

/**
 * A topology whose long ids carry the canaries `k[0]` to `k[3]` in the tail the
 * outline cuts, a canary key `k[4]` in the document and `k[5]` inside a
 * position, which the serializer drops: what no line or refusal may show.
 */
export function canaryTopology(k: readonly string[]): { text: string; longA: string; longP: string } {
  const longA = `team_${"a".repeat(150)}${k[0]}`;
  const longB = `team_${"b".repeat(150)}${k[1]}`;
  const longP = `team_${"p".repeat(150)}${k[2]}`;
  const longI = `int_${"i".repeat(150)}${k[3]}`;
  const text = `${JSON.stringify(
    {
      version: 3,
      title: "Canary topology",
      [k[4]!]: true,
      nodes: [
        {
          id: longA,
          type: "stream-aligned",
          label: "A",
          position: { x: 240, y: 200, [k[5]!]: 1 },
          size: { width: 240, height: 96 },
        },
        {
          id: longB,
          type: "stream-aligned",
          label: "B",
          position: { x: 400, y: 200 },
          size: { width: 240, height: 96 },
        },
        { id: longP, type: "platform", label: "P", position: { x: 240, y: 350 }, size: { width: 800, height: 130 } },
      ],
      interactions: [
        { id: longI, mode: "x-as-a-service", position: { x: 564, y: 284 }, size: { width: 88, height: 78 } },
      ],
      flows: [],
    },
    null,
    2,
  )}\n`;
  return { text, longA, longP };
}
