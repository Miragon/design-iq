/**
 * The Team Topology arrangement and placement (src/team-topology/,
 * docs/local-designiq-phase-2.md 4.4 and PR 8a): K-TT of section 7 and the rules
 * the placement pass and the layout modes keep. The layout modes run through the
 * gate on a registry of this engine alone, the placement pass on a document a
 * test changes as the operations do (a team or an interaction added at the
 * schema model's default size, then placed); the operations themselves, and the
 * engine kit on them, are engine-kit-team-topology.test.ts's (PR 8b).
 *
 * - K-TT: interactionEnds resolves every fixture interaction; every layout mode
 *   keeps every pair on every fixture (the validator's fixture also under a
 *   .ttm.json path); `repair` leaves sample.tt, ride-hailing.tt and
 *   online-shop.tt byte-identical; the N4 golden of 4.4 under E19 (a).
 * - The rules: the arrangement (columns, lanes, columns for a new file), a new
 *   team's place by type, hints, pushes never through a seated pair, a move's
 *   seated interactions, the connect refusals, E19 (a)'s limits, and redraw's
 *   platforms: first in their row, widened under the columns they serve, a
 *   refusal naming the platform below a column another one cannot reach.
 * - The bounds: a file with an element outside them is no-room at once, and
 *   nothing the engine places or lays out goes past them.
 * - The hard rule: no line or refusal carries a coordinate, a canary, or an id
 *   the outline cuts beyond what it shows.
 * - K13: on topologies near 8 MB, each gated and timed: a placement with E19's
 *   widening and a push, a refusal that searches its hint, tidy and repair with
 *   work in every block, redraw drawing a whole topology, widening every block's
 *   platform (drawn twice) and refusing one.
 * - The browser round trip's inputs: the output of each layout mode on
 *   topologies it changes (tidy-*, redraw-*, repair-*) in
 *   test/fixtures/engine-out/team-topology/, beside the catalog examples'
 *   (engine-kit-team-topology.test.ts), which this file holds current
 *   (DESIGNIQ_ENGINE_OUT=write rewrites them) and
 *   apps/web/test/browser/engine-output.browser.test.ts imports into the renderer.
 *
 * A failing assertion names the fixture, the request or the id, never a canary.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { AppError } from "@designiq/http-kit";
import { interactionEnds } from "@designiq/notations/team-topology";
import { checkModel } from "@miragon/design-iq-validator";
import {
  type InteractionMode,
  parseDocument,
  serializeDocument,
  type TeamType,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";

import {
  type Applied,
  type EngineContext,
  type EngineOutput,
  type EngineRefusal,
  gatedApply,
  type GateTask,
  InlineRunner,
  isEngineRefusal,
  type Lint,
  type ModelEngine,
  type ModelLayoutMode,
} from "../src/index.ts";
import { cut } from "../src/kit/report.ts";
import { arrangementOf, BOUND, endsOf, rectOf } from "../src/team-topology/arrange.ts";
import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import {
  freshAnnotation,
  freshFlow,
  freshInteraction,
  freshTeam,
  placeAll,
  type PlaceRequest,
} from "../src/team-topology/place.ts";
import { readTopology, writeChanged } from "../src/team-topology/read.ts";
import { KIT_FILE_SYNTAX, KIT_MAX_DOC_BYTES, KIT_WORDS, kitBoundOn, kitTimed, kitTook } from "./engine-kit.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const WEB = "../../../apps/web/test/browser/fixtures/team-topology/";

const SAMPLE = read("../../notations/test/fixtures/sample.tt");
const RIDE_HAILING = read(`${WEB}ride-hailing.tt`);
const ONLINE_SHOP = read(`${WEB}online-shop.tt`);

/** every Team Topology fixture of the repository, by name, with the path it runs under */
const FIXTURES: readonly { name: string; path: string; text: string }[] = [
  { name: "sample.tt", path: "kit/sample.tt", text: SAMPLE },
  { name: "ride-hailing.tt", path: "kit/ride-hailing.tt", text: RIDE_HAILING },
  { name: "online-shop.tt", path: "kit/online-shop.tt", text: ONLINE_SHOP },
  { name: "online-shop.v2.tt", path: "kit/online-shop.v2.tt", text: read(`${WEB}online-shop.v2.tt`) },
  { name: "online-shop.loose.tt", path: "kit/online-shop.loose.tt", text: read(`${WEB}online-shop.loose.tt`) },
  { name: "online-shop.foreign.tt", path: "kit/online-shop.foreign.tt", text: read(`${WEB}online-shop.foreign.tt`) },
  {
    name: "the validator's team-topology.tt",
    path: "landscape/team-topology.tt",
    text: read("../../validator/test/fixtures/content-repo/landscape/team-topology.tt"),
  },
  {
    // check-schema-model.test.ts runs it under this path as well
    name: "the validator's team-topology.tt as .ttm.json",
    path: "landscape/team-topology.ttm.json",
    text: read("../../validator/test/fixtures/content-repo/landscape/team-topology.tt"),
  },
  {
    name: "team-topology.corridor.tt",
    path: "kit/team-topology.corridor.tt",
    text: read("../../notations/test/fixtures/team-topology.corridor.tt"),
  },
];

const MODES: readonly ModelLayoutMode[] = ["tidy", "redraw", "repair"];

// ── running the engine as a host does ───────────────────────────────────────

const REGISTRY = { "team-topology": teamTopologyEngine };

/** one attempt through the gate, the engine registered in this test alone */
function gate(text: string, task: GateTask, path = "kit/topology.tt", lint: Lint = "block"): Promise<Applied> {
  return gatedApply(text, {
    notation: "team-topology",
    engine: teamTopologyEngine,
    runner: new InlineRunner(REGISTRY),
    task,
    path,
    lint,
    words: KIT_WORDS,
  });
}

const layout = (text: string, mode: ModelLayoutMode, path?: string, lint?: Lint): Promise<Applied> =>
  gate(text, { kind: "layout", mode }, path, lint);

/** the AppError a call throws */
async function refusalOf(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof AppError, "refused with the house AppError");
    return e;
  }
  assert.fail("refused");
}

/** the EngineRefusal a call throws */
function refused(fn: () => unknown): EngineRefusal {
  try {
    fn();
  } catch (e) {
    assert.ok(isEngineRefusal(e), "refused with an EngineRefusal");
    return e;
  }
  assert.fail("refused");
}

const parsed = (text: string): TtDocument => {
  const out = parseDocument(JSON.parse(text.replaceAll("\r\n", "\n")));
  assert.ok(out.ok, "the text reads as a Team Topology");
  return out.document;
};

type Box = { x: number; y: number; width: number; height: number };

/** every element's box by id */
function boxes(doc: TtDocument): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const e of [...doc.nodes, ...doc.interactions, ...doc.flows, ...doc.annotations]) out.set(e.id, rectOf(e));
  return out;
}

/** each interaction's ends, `a|b` in reading order, or `-` for none */
const pairs = (doc: TtDocument): Map<string, string> =>
  new Map([...endsOf(doc)].map(([id, e]) => [id, e.between ? e.between.join("|") : "-"]));

const apart = (a: Box, b: Box): boolean =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/** the pairs of teams that overlap */
function teamOverlaps(doc: TtDocument): Set<string> {
  const out = new Set<string>();
  const teams = [...doc.nodes].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const [i, a] of teams.entries()) {
    for (const b of teams.slice(i + 1)) if (!apart(rectOf(a), rectOf(b))) out.add(`${a.id} ${b.id}`);
  }
  return out;
}

/** `id` as a word of `line` */
const names = (line: string, id: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_$-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`).test(line);

/** K8 for a change: every element whose box changed is new or named in a format line, as far as a line shows its id */
function assertNamed(
  where: string,
  before: TtDocument,
  after: TtDocument,
  format: readonly string[],
  fresh = new Set<string>(),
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
function assertClean(where: string, shown: string, canaries: readonly string[] = []): void {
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

type Fresh =
  | { team: string; type: TeamType; label?: string }
  | { interaction: string; mode: InteractionMode }
  | { flow: string }
  | { annotation: string; on: string };

/**
 * `text` read, the `fresh` elements added at their default size, then the pass: its lines and the document.
 * Every placement is held to K8 on the way: an element that was there and moved is named in a format line.
 */
function pass(
  text: string,
  fresh: readonly Fresh[],
  requests: readonly PlaceRequest[],
): { format: string[]; doc: TtDocument } {
  const { doc } = readTopology(text, KIT_WORDS);
  const ids = new Set<string>();
  for (const f of fresh) {
    if ("team" in f) {
      doc.nodes.push(freshTeam(f.team, f.type, f.label ?? f.team));
      ids.add(f.team);
    } else if ("interaction" in f) {
      doc.interactions.push(freshInteraction(f.interaction, f.mode));
      ids.add(f.interaction);
    } else if ("flow" in f) {
      doc.flows.push(freshFlow(f.flow, "Flow of change"));
      ids.add(f.flow);
    } else {
      doc.annotations.push(freshAnnotation(f.annotation, "A note", f.on));
      ids.add(f.annotation);
    }
  }
  const format = placeAll(doc, requests, { fresh: ids });
  assertNamed("the placement", readTopology(text, KIT_WORDS).doc, doc, format, ids);
  return { format, doc };
}

/** a topology's text: teams, interactions, flows and annotations as given, canonical */
function topology(
  nodes: { id: string; type: TeamType; x: number; y: number; width?: number; height?: number }[],
  interactions: { id: string; mode: InteractionMode; x: number; y: number; width?: number; height?: number }[] = [],
): string {
  return serializeDocument({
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
  });
}

// ── K-TT ────────────────────────────────────────────────────────────────────

test("K-TT: interactionEnds resolves every interaction of every fixture", () => {
  for (const f of FIXTURES) {
    const ends = interactionEnds(JSON.parse(f.text));
    assert.ok(ends.length > 0, `${f.name}: it has interactions`);
    for (const e of ends) assert.notEqual(e.seating, "unresolved", `${f.name}: ${e.id} resolves to a pair`);
  }
});

test("K-TT: repair leaves sample.tt, ride-hailing.tt and online-shop.tt byte-identical", async () => {
  for (const [name, text] of [
    ["sample.tt", SAMPLE],
    ["ride-hailing.tt", RIDE_HAILING],
    ["online-shop.tt", ONLINE_SHOP],
  ] as const) {
    const out = await teamTopologyEngine.layout(text, "repair", { path: "kit/t.tt", words: KIT_WORDS });
    assert.equal(out.text, text, `${name}: repair writes the bytes it read`);
    assert.equal(out.unchanged, true, `${name}: unchanged`);
    assert.deepEqual(out.report.format ?? [], [], `${name}: nothing moved`);
    const gated = await layout(text, "repair");
    assert.equal(gated.unchanged, true, `${name}: unchanged through the gate`);
  }
});

test("K-TT: every layout mode keeps every pair of every fixture, resizes no team but a platform redraw widens, and names what moved", async () => {
  for (const f of FIXTURES) {
    const before = parsed(f.text);
    for (const mode of MODES) {
      let out: Applied;
      try {
        out = await layout(f.text, mode, f.path, "warn");
      } catch (e) {
        // a mode may refuse a topology it cannot lay out without parting a pair; never as an engine bug
        assert.ok(e instanceof AppError && e.status < 500, `${mode} on ${f.name}: refused, never an engine bug`);
        assert.match(e.code, /^team-topology-edit\/(pair-broken|no-room)$/, `${mode} on ${f.name}: the refusal`);
        continue;
      }
      const after = parsed(out.text);
      assert.deepEqual(pairs(after), pairs(before), `${mode} on ${f.name}: every interaction keeps its pair`);
      for (const t of after.nodes) {
        const was = before.nodes.find((n) => n.id === t.id)!;
        // redraw widens a platform, never narrower, to reach a column it serves (the corridor fixture's)
        const widened = mode === "redraw" && t.type === "platform" && t.size.width > was.size.width;
        const size = widened ? { ...t.size, width: was.size.width } : t.size;
        assert.deepEqual(size, was.size, `${mode} on ${f.name}: ${t.id} keeps its size`);
      }
      const added = [...teamOverlaps(after)].filter((p) => !teamOverlaps(before).has(p));
      assert.deepEqual(added, [], `${mode} on ${f.name}: no overlap of teams added`);
      assertNamed(`${mode} on ${f.name}`, before, after, out.report.format ?? []);
      assert.deepEqual(out.report.warnings, [], `${mode} on ${f.name}: no finding added`);
    }
  }
});

test("K-TT: the N4 golden on sample.tt under E19 (a): Payments right of Fraud Detection, the platform widened under it", () => {
  const { format, doc } = pass(
    SAMPLE,
    [
      { team: "team_payments", type: "stream-aligned", label: "Payments" },
      { interaction: "int_platform_payments", mode: "x-as-a-service" },
    ],
    [
      { kind: "add", id: "team_payments", op: 0 },
      { kind: "connect", id: "int_platform_payments", op: 1, ends: ["team_platform", "team_payments"] },
    ],
  );
  assert.deepEqual(format, [
    "placed team_payments as the next column, right of team_fraud, the first slot that parts no seated pair",
    "widened team_platform to reach team_payments",
    "pushed ann_fraud_handover below team_platform",
    "seated int_platform_payments on team_payments and team_platform",
  ]);
  const at = boxes(doc);
  assert.deepEqual(at.get("team_payments"), { x: 1120, y: 202, width: 240, height: 96 }, "Payments right of Fraud");
  assert.deepEqual(at.get("team_platform"), { x: 240, y: 352, width: 1120, height: 110 }, "widened to x 1360 only");
  assert.deepEqual(at.get("ann_fraud_handover"), { x: 830, y: 502, width: 200, height: 64 }, "below the platform");
  assert.deepEqual(at.get("int_platform_payments"), { x: 1196, y: 286, width: 88, height: 78 }, "seated between");
  const before = boxes(parsed(SAMPLE));
  for (const [id, box] of before) {
    if (["team_platform", "ann_fraud_handover"].includes(id)) continue;
    assert.deepEqual(at.get(id), box, `${id} stays where it was`);
  }
  const ends = endsOf(doc);
  assert.deepEqual(
    pairs(doc),
    new Map([...pairs(parsed(SAMPLE)), ["int_platform_payments", "team_payments|team_platform"]]),
    "every old interaction keeps its pair, the new one sits on Payments and the platform",
  );
  assert.equal(ends.get("int_platform_payments")?.seating, "seated");
  assert.equal(ends.get("int_platform_payments")?.provider, "team_platform", "the platform provides, from below");
  const text = writeChanged(doc);
  const findings = (checkModel(text, { path: "kit/sample.tt", notation: "team-topology" }) ?? []).map((f) => f.ruleId);
  assert.deepEqual(
    findings,
    [],
    "the validator finds nothing: every interaction seated, none duplicated or upside down",
  );
});

test("4.4: an x-as-a-service from the platform to Fraud Detection is not-facing, even under E19 (a)", () => {
  const e = refused(() =>
    pass(
      SAMPLE,
      [{ interaction: "int_platform_fraud", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_platform_fraud", op: 0, ends: ["team_platform", "team_fraud"] }],
    ),
  );
  assert.equal(e.code, "not-facing");
  assert.equal(e.category, "model");
  assert.equal(e.details.op, 0);
  assert.match(e.message, /^op 0 \(connect\): team_platform and team_fraud do not face each other/);
  assert.match(e.message, /a person resizes or moves one of them in the Team Topology modeler/, "no move passes");
  assert.equal(e.details.send, undefined, "no op to send instead: none would pass");
});

// ── the arrangement ─────────────────────────────────────────────────────────

test("arrangement: columns in sample.tt, lanes in ride-hailing.tt, columns for a new file (E17 (a))", () => {
  const ids = (text: string) => {
    const a = arrangementOf(parsed(text).nodes);
    return [a.orientation, a.members.map((m) => m.id), a.gap];
  };
  assert.deepEqual(ids(SAMPLE), ["columns", ["team_discovery", "team_checkout"], 80]);
  assert.deepEqual(ids(RIDE_HAILING), ["lanes", ["team_onboarding", "team_booking", "team_payments"], 30]);
  assert.deepEqual(ids(topology([])), ["columns", [], 80]);
  assert.deepEqual(ids(topology([{ id: "team_a", type: "stream-aligned", x: 0, y: 0 }])), ["columns", ["team_a"], 80]);
});

test("a new stream-aligned team continues the arrangement: the first at the origin, then the next column", () => {
  const { format, doc } = pass(
    topology([]),
    [
      { team: "team_a", type: "stream-aligned" },
      { team: "team_b", type: "stream-aligned" },
    ],
    [
      { kind: "add", id: "team_a", op: 0 },
      { kind: "add", id: "team_b", op: 1 },
    ],
  );
  assert.deepEqual(format, ["placed team_a as the first stream-aligned team", "placed team_b as the next column"]);
  assert.deepEqual(boxes(doc).get("team_a"), { x: 240, y: 200, width: 240, height: 96 });
  assert.deepEqual(boxes(doc).get("team_b"), { x: 560, y: 200, width: 240, height: 96 });
});

test("a new lane goes below the last one, past the platform where a push would part its seated pair", () => {
  const { format, doc } = pass(
    RIDE_HAILING,
    [{ team: "team_rides", type: "stream-aligned" }],
    [{ kind: "add", id: "team_rides", op: 0 }],
  );
  assert.deepEqual(format, [
    "placed team_rides as the next lane, below team_platform, the first slot that parts no seated pair",
  ]);
  assert.deepEqual(boxes(doc).get("team_rides"), { x: 220, y: 692, width: 240, height: 96 });
  assert.deepEqual(pairs(doc), pairs(parsed(RIDE_HAILING)), "every pair kept");
});

test("a push carries a seated pair whole: both teams move alike, and their interaction follows, named", () => {
  // team_c over team_e, right of the row, int_ce seated between them beyond the new column's reach
  const stacked = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_c", type: "complicated-subsystem", x: 1000, y: 100, width: 400, height: 150 },
      { id: "team_e", type: "complicated-subsystem", x: 1000, y: 290, width: 400, height: 150 },
    ],
    [{ id: "int_ce", mode: "collaboration", x: 1144, y: 234 }],
  );
  assert.deepEqual(pairs(parsed(stacked)), new Map([["int_ce", "team_c|team_e"]]));
  const { format, doc } = pass(
    stacked,
    [{ team: "team_d", type: "stream-aligned" }],
    [{ kind: "add", id: "team_d", op: 0 }],
  );
  assert.deepEqual(format, [
    "placed team_d as the next column",
    "pushed team_c right of team_d",
    "pushed team_e right of team_d",
    "moved int_ce with team_c and team_e",
  ]);
  const at = boxes(doc);
  assert.deepEqual(at.get("team_d"), { x: 880, y: 200, width: 240, height: 96 });
  assert.deepEqual(at.get("team_c"), { x: 1160, y: 100, width: 400, height: 150 }, "40 right of the new column");
  assert.deepEqual(at.get("team_e"), { x: 1160, y: 290, width: 400, height: 150 }, "as far as team_c");
  assert.deepEqual(at.get("int_ce"), { x: 1304, y: 234, width: 112, height: 72 }, "with both its teams");
  assert.deepEqual(pairs(doc), new Map([["int_ce", "team_c|team_e"]]), "the pair moved whole");
});

test("a push moves what lies beyond the new column and names it; it never parts a seated pair", () => {
  const free = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
    { id: "team_c", type: "complicated-subsystem", x: 880, y: 173 },
  ]);
  const { format, doc } = pass(
    free,
    [{ team: "team_d", type: "stream-aligned" }],
    [{ kind: "add", id: "team_d", op: 0 }],
  );
  assert.deepEqual(format, ["placed team_d as the next column", "pushed team_c right of team_d"]);
  assert.deepEqual(boxes(doc).get("team_d"), { x: 880, y: 200, width: 240, height: 96 });
  assert.deepEqual(boxes(doc).get("team_c"), { x: 1160, y: 173, width: 170, height: 150 });

  // the same team seated with team_b: pushing it would part the pair, so the column goes past it
  const seated = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_c", type: "complicated-subsystem", x: 860, y: 173 },
    ],
    [{ id: "int_bc", mode: "collaboration", x: 774, y: 212 }],
  );
  assert.deepEqual(pairs(parsed(seated)), new Map([["int_bc", "team_b|team_c"]]));
  const past = pass(seated, [{ team: "team_d", type: "stream-aligned" }], [{ kind: "add", id: "team_d", op: 0 }]);
  assert.deepEqual(past.format, [
    "placed team_d as the next column, right of team_c, the first slot that parts no seated pair",
  ]);
  assert.deepEqual(boxes(past.doc).get("team_d"), { x: 1110, y: 200, width: 240, height: 96 });
  assert.deepEqual(boxes(past.doc).get("team_c"), boxes(parsed(seated)).get("team_c"), "team_c stays");
});

test("a refused batch leaves the document as it was: a push the batch made before the refusal included", () => {
  const { doc } = readTopology(
    topology([
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_c", type: "complicated-subsystem", x: 880, y: 173 },
    ]),
    KIT_WORDS,
  );
  doc.nodes.push(freshTeam("team_d", "stream-aligned", "team_d"));
  doc.interactions.push(freshInteraction("int_cd", "x-as-a-service"));
  const was = boxes(structuredClone(doc));
  // team_d pushes team_c right, then the x-as-a-service between them side by side is refused
  const e = refused(() =>
    placeAll(
      doc,
      [
        { kind: "add", id: "team_d", op: 0 },
        { kind: "connect", id: "int_cd", op: 1, ends: ["team_c", "team_d"] },
      ],
      { fresh: new Set(["team_d", "int_cd"]) },
    ),
  );
  assert.equal(e.code, "not-facing");
  assert.deepEqual(boxes(doc), was, "no element moved: team_c where it was, team_d and int_cd not placed");
});

test("a new team's place by type: enabling left, complicated-subsystem right, platform below, flow on top, a note beside", () => {
  const { format, doc } = pass(
    SAMPLE,
    [
      { team: "team_coach", type: "enabling" },
      { team: "team_search", type: "complicated-subsystem" },
      { team: "team_data", type: "platform" },
      { flow: "flow_second" },
      { annotation: "ann_checkout", on: "team_checkout" },
    ],
    [
      { kind: "add", id: "team_coach", op: 0 },
      { kind: "add", id: "team_search", op: 1 },
      { kind: "add", id: "team_data", op: 2 },
      { kind: "add", id: "flow_second", op: 3 },
      { kind: "add", id: "ann_checkout", op: 4 },
    ],
  );
  assert.deepEqual(format, [
    "placed team_coach left of the stream-aligned teams, further left where it was free",
    "placed team_search right of the stream-aligned teams, further right where it was free",
    "placed team_data below the stream-aligned teams, further down where it was free",
    "placed flow_second above the teams",
    "placed ann_checkout right of team_checkout, further down where it was free",
  ]);
  const at = boxes(doc);
  assert.deepEqual(at.get("team_coach"), { x: -120, y: 150, width: 120, height: 200 });
  assert.deepEqual(at.get("team_search"), { x: 1100, y: 175, width: 170, height: 150 });
  assert.deepEqual(at.get("team_data"), { x: 240, y: 516, width: 380, height: 130 }, "the default size, left-aligned");
  assert.deepEqual(at.get("flow_second"), { x: -120, y: -58, width: 520, height: 64 });
  assert.deepEqual(at.get("ann_checkout"), { x: 840, y: 454, width: 200, height: 64 });
  assert.deepEqual(pairs(doc), pairs(parsed(SAMPLE)), "every pair kept");
  const added = [...teamOverlaps(doc)].filter((p) => !teamOverlaps(parsed(SAMPLE)).has(p));
  assert.deepEqual(added, [], "no overlap added");
});

test("a hint places next to its neighbour, sweeping past what is in the way", () => {
  const { format, doc } = pass(
    SAMPLE,
    [{ team: "team_x", type: "stream-aligned" }],
    [{ kind: "add", id: "team_x", op: 0, hint: { side: "below", anchor: "team_fraud" } }],
  );
  assert.deepEqual(format, ["placed team_x below team_fraud, further along where it was free"]);
  assert.deepEqual(boxes(doc).get("team_x"), { x: 835, y: 468, width: 240, height: 96 });
});

test("along its arrangement a stream-aligned team keeps the arrangement's gap, added by a hint or moved; across it the hint's", () => {
  // three columns 100 apart, wider than the default 80
  const row = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 580, y: 200 },
    { id: "team_c", type: "stream-aligned", x: 920, y: 200 },
  ]);
  const add = (text: string, type: TeamType, side: "rightOf" | "leftOf" | "below" | "above", anchor: string) =>
    pass(text, [{ team: "team_x", type }], [{ kind: "add", id: "team_x", op: 0, hint: { side, anchor } }]);
  const move = (text: string, id: string, side: "rightOf" | "leftOf" | "below" | "above", anchor: string) =>
    pass(text, [], [{ kind: "move", ids: [id], op: 0, hint: { side, anchor } }]);

  // a column added right of the last one goes where the next column goes, 100 right of it
  const hinted = add(row, "stream-aligned", "rightOf", "team_c");
  assert.deepEqual(hinted.format, ["placed team_x right of team_c"]);
  assert.deepEqual(boxes(hinted.doc).get("team_x"), { x: 1260, y: 200, width: 240, height: 96 });
  const next = pass(row, [{ team: "team_x", type: "stream-aligned" }], [{ kind: "add", id: "team_x", op: 0 }]);
  assert.deepEqual(boxes(next.doc).get("team_x"), boxes(hinted.doc).get("team_x"), "where the next column goes");
  assert.deepEqual(move(writeChanged(hinted.doc), "team_x", "rightOf", "team_c").format, [], "and a move leaves it");
  // a column moved to where it stands changes nothing, the middle one too; one moved elsewhere keeps the row's gap
  assert.deepEqual(move(row, "team_b", "rightOf", "team_a").format, [], "the middle column stays");
  assert.deepEqual(move(row, "team_c", "rightOf", "team_b").format, [], "the last column stays");
  const moved = move(row, "team_a", "rightOf", "team_c");
  assert.deepEqual(moved.format, ["moved team_a right of team_c"]);
  assert.deepEqual(boxes(moved.doc).get("team_a"), { x: 1260, y: 200, width: 240, height: 96 });

  // the corridor fixture's two columns stand 140 apart: a column added right of the last one keeps that gap
  const corridor = FIXTURES.find((f) => f.name === "team-topology.corridor.tt")!.text;
  const wide = add(corridor, "stream-aligned", "rightOf", "team-customer-experience");
  assert.deepEqual(boxes(wide.doc).get("team_x"), { x: 1080, y: 110, width: 240, height: 96 }, "140 right of it");

  // lanes 30 apart (ride-hailing.tt): below the first lane, past the lanes and the platform, 30 below each, in line
  const lane = add(RIDE_HAILING, "stream-aligned", "below", "team_onboarding");
  assert.deepEqual(lane.format, ["placed team_x below team_onboarding, further along where it was free"]);
  assert.deepEqual(boxes(lane.doc).get("team_x"), { x: 220, y: 692, width: 240, height: 96 });

  // across the arrangement, and a team of another type along it: the hint's gap, 54 below, 60 beside
  assert.deepEqual(boxes(add(row, "stream-aligned", "below", "team_a").doc).get("team_x"), {
    x: 240,
    y: 350,
    width: 240,
    height: 96,
  });
  assert.deepEqual(boxes(add(row, "enabling", "leftOf", "team_a").doc).get("team_x"), {
    x: 60,
    y: 148,
    width: 120,
    height: 200,
  });
});

test("along its arrangement a stream-aligned team stays in line with it where it then faces its neighbour, as the next lane does", () => {
  const hint = (side: "rightOf" | "below", anchor: string) => ({ side, anchor });
  // ride-hailing.tt: the next lane goes below the platform, at the lanes' x, and a move below the platform leaves it
  const next = pass(
    RIDE_HAILING,
    [{ team: "team_rides", type: "stream-aligned" }],
    [{ kind: "add", id: "team_rides", op: 0 }],
  );
  const lane = { x: 220, y: 692, width: 240, height: 96 };
  assert.deepEqual(boxes(next.doc).get("team_rides"), lane);
  const stays = pass(
    writeChanged(next.doc),
    [],
    [{ kind: "move", ids: ["team_rides"], op: 0, hint: hint("below", "team_platform") }],
  );
  assert.deepEqual(stays.format, [], "a move below the platform leaves the lane where it is");
  // an add below the first lane goes on past the lanes and the platform, in line with the lanes
  const below = pass(
    RIDE_HAILING,
    [{ team: "team_rides", type: "stream-aligned" }],
    [{ kind: "add", id: "team_rides", op: 0, hint: hint("below", "team_onboarding") }],
  );
  assert.deepEqual(below.format, ["placed team_rides below team_onboarding, further along where it was free"]);
  assert.deepEqual(boxes(below.doc).get("team_rides"), lane, "where the next lane goes");

  // columns: right of a taller team at the row's end, in the row; right of a wide platform below the row, centred
  const row = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
    { id: "team_c", type: "complicated-subsystem", x: 880, y: 150 },
    { id: "team_p", type: "platform", x: 240, y: 400, width: 700 },
  ]);
  const beside = (anchor: string) =>
    pass(
      row,
      [{ team: "team_x", type: "stream-aligned" }],
      [{ kind: "add", id: "team_x", op: 0, hint: hint("rightOf", anchor) }],
    );
  const inRow = beside("team_c");
  assert.deepEqual(boxes(inRow.doc).get("team_x"), { x: 1130, y: 200, width: 240, height: 96 }, "80 right, in the row");
  const moved = pass(
    writeChanged(inRow.doc),
    [],
    [{ kind: "move", ids: ["team_x"], op: 0, hint: hint("rightOf", "team_c") }],
  );
  assert.deepEqual(moved.format, [], "and a move right of it leaves it there");
  assert.deepEqual(boxes(beside("team_p").doc).get("team_x"), { x: 1020, y: 417, width: 240, height: 96 }, "centred");
});

test("the first stream-aligned team goes above the platform left-aligned with it, by default, by a hint and by a move", () => {
  const alone = topology([{ id: "team_p", type: "platform", x: 240, y: 400 }]);
  const first = pass(alone, [{ team: "team_a", type: "stream-aligned" }], [{ kind: "add", id: "team_a", op: 0 }]);
  assert.deepEqual(first.format, ["placed team_a as the first stream-aligned team, above team_p"]);
  const above = { x: 240, y: 250, width: 240, height: 96 };
  assert.deepEqual(boxes(first.doc).get("team_a"), above);
  const stays = pass(
    writeChanged(first.doc),
    [],
    [{ kind: "move", ids: ["team_a"], op: 0, hint: { side: "above", anchor: "team_p" } }],
  );
  assert.deepEqual(stays.format, [], "a move above the platform leaves it there");
  const hinted = pass(
    alone,
    [{ team: "team_a", type: "stream-aligned" }],
    [{ kind: "add", id: "team_a", op: 0, hint: { side: "above", anchor: "team_p" } }],
  );
  assert.deepEqual(boxes(hinted.doc).get("team_a"), above, "an add above the platform goes there too");
});

test("a note keeps 40 beside its neighbour, added on its target or by a hint, and moved; 54 below or above it", () => {
  const note = (side?: "rightOf" | "leftOf" | "below" | "above", anchor?: string) =>
    pass(
      SAMPLE,
      [{ annotation: "ann_x", on: "team_fraud" }],
      [{ kind: "add", id: "ann_x", op: 0, ...(side && anchor ? { hint: { side, anchor } } : {}) }],
    );
  // a new note goes 40 right of its target, and a move right of its target leaves it there
  const on = note();
  assert.deepEqual(on.format, ["placed ann_x right of team_fraud"]);
  assert.deepEqual(boxes(on.doc).get("ann_x"), { x: 1080, y: 218, width: 200, height: 64 });
  const stays = pass(
    writeChanged(on.doc),
    [],
    [{ kind: "move", ids: ["ann_x"], op: 0, hint: { side: "rightOf", anchor: "team_fraud" } }],
  );
  assert.deepEqual(stays.format, [], "a move right of its target changes nothing");
  // a hint beside a team keeps the same 40, below or above it the stack's 54
  const left = note("leftOf", "team_test_automation");
  assert.deepEqual(left.format, ["placed ann_x left of team_test_automation"]);
  assert.deepEqual(boxes(left.doc).get("ann_x"), { x: -180, y: 218, width: 200, height: 64 });
  const below = note("below", "team_test_automation");
  assert.deepEqual(below.format, ["placed ann_x below team_test_automation"]);
  assert.deepEqual(boxes(below.doc).get("ann_x"), { x: 20, y: 404, width: 200, height: 64 });
});

// ── moves and connects ──────────────────────────────────────────────────────

test("move: a seated interaction follows when both its teams move, is re-seated when it can be, else pair-broken", () => {
  const two = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_c", type: "stream-aligned", x: 240, y: 600 },
    ],
    [{ id: "int_ab", mode: "collaboration", x: 464, y: 212 }],
  );
  assert.deepEqual(pairs(parsed(two)), new Map([["int_ab", "team_a|team_b"]]));
  const both = pass(
    two,
    [],
    [{ kind: "move", ids: ["team_a", "team_b"], op: 0, hint: { side: "below", anchor: "team_c" } }],
  );
  assert.deepEqual(both.format, [
    "moved team_a below team_c",
    "moved team_b below team_c",
    "moved int_ab with team_a and team_b",
  ]);
  assert.deepEqual(pairs(both.doc), new Map([["int_ab", "team_a|team_b"]]), "the pair moved whole");

  const wide = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_platform", type: "platform", x: 240, y: 350, width: 960, height: 130 },
    ],
    [{ id: "int_pa", mode: "x-as-a-service", x: 316, y: 284 }],
  );
  assert.deepEqual(pairs(parsed(wide)), new Map([["int_pa", "team_a|team_platform"]]));
  const reseated = pass(
    wide,
    [],
    [{ kind: "move", ids: ["team_a"], op: 0, hint: { side: "rightOf", anchor: "team_b" } }],
  );
  assert.deepEqual(reseated.format, ["moved team_a right of team_b", "re-seated int_pa on team_a and team_platform"]);
  // team_a goes 80 right of team_b, as the two columns stood apart
  assert.deepEqual(boxes(reseated.doc).get("team_a"), { x: 880, y: 200, width: 240, height: 96 });
  assert.deepEqual(boxes(reseated.doc).get("int_pa"), { x: 956, y: 284, width: 88, height: 78 });
  assert.deepEqual(pairs(reseated.doc), new Map([["int_pa", "team_a|team_platform"]]));

  const e = refused(() =>
    pass(SAMPLE, [], [{ kind: "move", ids: ["team_fraud"], op: 2, hint: { side: "below", anchor: "team_platform" } }]),
  );
  assert.equal(e.code, "pair-broken");
  assert.equal(e.details.op, 2);
  assert.match(e.message, /^op 2 \(move\): the move would part int_checkout_fraud from team_checkout and team_fraud/);
});

test("the pair invariant: a placement that parts a pair it never touched is pair-broken, put on the op whose element comes between", () => {
  // int_pa lies in the corridor between team_a and the platform far below it
  const corridor = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 600, width: 560 },
      { id: "team_c", type: "stream-aligned", x: 1400, y: 200 },
    ],
    [{ id: "int_pa", mode: "x-as-a-service", x: 316, y: 350 }],
  );
  assert.equal(endsOf(parsed(corridor)).get("int_pa")?.seating, "corridor");
  assert.deepEqual(pairs(parsed(corridor)), new Map([["int_pa", "team_a|team_p"]]));

  // a new team above the platform lands in that corridor: int_pa would connect team_a and team_b
  const added = refused(() =>
    pass(
      corridor,
      [{ team: "team_b", type: "stream-aligned" }],
      [{ kind: "add", id: "team_b", op: 3, hint: { side: "above", anchor: "team_p" } }],
    ),
  );
  assert.equal(added.code, "pair-broken");
  assert.equal(added.details.op, 3, "put on the op that placed team_b");
  assert.equal(
    added.message,
    "op 3 (add): team_b would come between team_a and team_p and part int_pa from them; name another neighbour for team_b",
  );
  assert.deepEqual(added.details.ids, ["int_pa", "team_a", "team_p", "team_b"]);

  // a move into the corridor: the same, put on the move, with the first other side where the batch passes to send
  // instead (the add above has no op to offer: a request of this test carries no skeleton)
  const moved = refused(() =>
    pass(corridor, [], [{ kind: "move", ids: ["team_c"], op: 1, hint: { side: "above", anchor: "team_p" } }]),
  );
  assert.equal(moved.code, "pair-broken");
  assert.equal(moved.details.op, 1);
  assert.equal(
    moved.message,
    "op 1 (move): team_c would come between team_a and team_p and part int_pa from them; send instead " +
      '{"op":"move","ids":["team_c"],"rightOf":"team_p"}',
  );
  assert.deepEqual(moved.details.send, { op: "move", ids: ["team_c"], rightOf: "team_p" });
});

test("connect: pair-exists, direction, an x-as-a-service side by side, and teams with a third between them", () => {
  const exists = refused(() =>
    pass(
      SAMPLE,
      [{ interaction: "int_again", mode: "facilitating" }],
      [{ kind: "connect", id: "int_again", op: 0, ends: ["team_fraud", "team_checkout"] }],
    ),
  );
  assert.equal(exists.code, "pair-exists");
  assert.match(exists.message, /int_checkout_fraud already connects team_checkout and team_fraud/);
  assert.deepEqual(exists.details.send, { op: "set", id: "int_checkout_fraud", set: { mode: "facilitating" } });

  const upside = refused(() =>
    pass(
      SAMPLE,
      [{ interaction: "int_up", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_up", op: 0, ends: ["team_discovery", "team_platform"] }],
    ),
  );
  assert.equal(upside.code, "pair-exists", "Discovery and the platform have an interaction already");

  const platformAbove = topology([
    { id: "team_platform", type: "platform", x: 240, y: 100 },
    { id: "team_a", type: "stream-aligned", x: 240, y: 284 },
  ]);
  const direction = refused(() =>
    pass(
      platformAbove,
      [{ interaction: "int_x", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_x", op: 0, ends: ["team_a", "team_platform"] }],
    ),
  );
  assert.equal(direction.code, "direction");
  assert.match(direction.message, /the platform team_platform sits above team_a/);

  const providerAbove = refused(() =>
    pass(
      platformAbove,
      [{ interaction: "int_x", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_x", op: 0, ends: ["team_platform", "team_a"] }],
    ),
  );
  assert.equal(providerAbove.code, "direction", "a platform above provides upside down");

  const sideBySide = refused(() =>
    pass(
      SAMPLE,
      [{ interaction: "int_s", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_s", op: 0, ends: ["team_fraud", "team_discovery"] }],
    ),
  );
  assert.equal(sideBySide.code, "not-facing", "team_checkout lies between them");

  const between = refused(() =>
    pass(
      SAMPLE,
      [{ interaction: "int_f", mode: "facilitating" }],
      [{ kind: "connect", id: "int_f", op: 0, ends: ["team_test_automation", "team_checkout"] }],
    ),
  );
  assert.equal(between.code, "not-facing");
  assert.match(between.message, /team_test_automation and team_checkout do not face each other/);
});

test("pair-exists offers the set of the mode only where that mode would pass on the pair, the way round it was asked", () => {
  const connectOn = (text: string, mode: InteractionMode, ends: [string, string]): EngineRefusal =>
    refused(() => pass(text, [{ interaction: "int_new", mode }], [{ kind: "connect", id: "int_new", op: 0, ends }]));

  // sample.tt: Checkout and Fraud Detection sit side by side, and an x-as-a-service needs its provider below, either way round
  for (const ends of [
    ["team_fraud", "team_checkout"],
    ["team_checkout", "team_fraud"],
  ] as [string, string][]) {
    const e = connectOn(SAMPLE, "x-as-a-service", ends);
    assert.equal(e.code, "pair-exists");
    assert.equal(e.details.send, undefined, `${ends.join(" to ")}: no set the engine itself would refuse`);
    assert.match(
      e.message,
      /^op 0 \(connect\): int_checkout_fraud already connects team_checkout and team_fraud; it cannot become an x-as-a-service: team_checkout and team_fraud sit side by side/,
    );
    assert.doesNotMatch(e.message, /send instead/);
  }
  // Discovery over the platform, an x-as-a-service from the platform already: the other way round cannot be
  const upside = connectOn(SAMPLE, "x-as-a-service", ["team_discovery", "team_platform"]);
  assert.equal(upside.details.send, undefined);
  assert.match(
    upside.message,
    /it cannot become an x-as-a-service from team_discovery to team_platform: team_discovery sits above team_platform/,
  );
  const same = connectOn(SAMPLE, "x-as-a-service", ["team_platform", "team_discovery"]);
  assert.equal(same.details.send, undefined);
  assert.match(same.message, /; it is an x-as-a-service from team_platform already$/);

  // a collaboration over a stacked pair: the set is offered for the provider below, and what it makes passes
  const stacked = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
    ],
    [{ id: "int_ap", mode: "collaboration", x: 304, y: 287 }],
  );
  assert.deepEqual(pairs(parsed(stacked)), new Map([["int_ap", "team_a|team_p"]]));
  const offered = connectOn(stacked, "x-as-a-service", ["team_p", "team_a"]);
  assert.deepEqual(offered.details.send, { op: "set", id: "int_ap", set: { mode: "x-as-a-service" } });
  const set = parsed(stacked);
  set.interactions[0]!.mode = "x-as-a-service";
  assert.equal(endsOf(set).get("int_ap")?.provider, "team_p", "the set makes team_p the provider, as asked");
  assert.deepEqual(checkModel(serializeDocument(set), { path: "kit/set.tt", notation: "team-topology" }) ?? [], []);
  const reversed = connectOn(stacked, "x-as-a-service", ["team_a", "team_p"]);
  assert.equal(reversed.details.send, undefined, "team_a sits above: the set would make team_p the provider");
  assert.match(reversed.message, /: team_a sits above team_p, and the provider sits below the team it serves/);

  // a platform over a team provides from below or not at all
  const platformOver = topology(
    [
      { id: "team_p", type: "platform", x: 240, y: 100, width: 560 },
      { id: "team_a", type: "stream-aligned", x: 240, y: 284 },
    ],
    [{ id: "int_pa", mode: "collaboration", x: 304, y: 221 }],
  );
  assert.deepEqual(pairs(parsed(platformOver)), new Map([["int_pa", "team_p|team_a"]]));
  for (const ends of [
    ["team_a", "team_p"],
    ["team_p", "team_a"],
  ] as [string, string][]) {
    const e = connectOn(platformOver, "x-as-a-service", ends);
    assert.equal(e.details.send, undefined, `${ends.join(" to ")}: no set under a platform above`);
    assert.match(
      e.message,
      /: the platform team_p sits above team_a, and a platform provides from below the team it serves/,
    );
  }
  // a mode without a direction is offered on any pair that faces
  const facilitating = connectOn(platformOver, "facilitating", ["team_a", "team_p"]);
  assert.deepEqual(facilitating.details.send, { op: "set", id: "int_pa", set: { mode: "facilitating" } });
});

test("connect: an x-as-a-service between teams side by side is not-facing, with a move that would pass", () => {
  const side = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 560, y: 183 },
  ]);
  const e = refused(() =>
    pass(
      side,
      [{ interaction: "int_pa", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_pa", op: 3, ends: ["team_p", "team_a"] }],
    ),
  );
  assert.equal(e.code, "not-facing");
  assert.match(e.message, /an x-as-a-service needs its provider below the team it serves/);
  assert.ok(e.details.send, "a move to send first");
  // the move it offers, then the connect, passes
  const send = e.details.send as { op: string; ids: string[] } & Record<string, string>;
  const side_ = (["below", "above", "leftOf", "rightOf"] as const).find((s) => typeof send[s] === "string")!;
  const ok = pass(
    side,
    [{ interaction: "int_pa", mode: "x-as-a-service" }],
    [
      { kind: "move", ids: send.ids, op: 0, hint: { side: side_, anchor: send[side_]! } },
      { kind: "connect", id: "int_pa", op: 1, ends: ["team_p", "team_a"] },
    ],
  );
  assert.equal(endsOf(ok.doc).get("int_pa")?.provider, "team_p");
});

test("E19 (a): a platform widens only in width, toward a stream-aligned team, either way; a push it needs never parts a pair", () => {
  const left = topology([
    { id: "team_left", type: "stream-aligned", x: 240, y: 202 },
    { id: "team_platform", type: "platform", x: 560, y: 352 },
  ]);
  const { format, doc } = pass(
    left,
    [{ interaction: "int_platform_left", mode: "x-as-a-service" }],
    [{ kind: "connect", id: "int_platform_left", op: 0, ends: ["team_platform", "team_left"] }],
  );
  assert.deepEqual(format, [
    "widened team_platform to reach team_left",
    "seated int_platform_left on team_left and team_platform",
  ]);
  assert.deepEqual(
    boxes(doc).get("team_platform"),
    { x: 240, y: 352, width: 700, height: 130 },
    "only wider, leftwards",
  );
  assert.deepEqual(boxes(doc).get("int_platform_left"), { x: 316, y: 286, width: 88, height: 78 });

  // a complicated-subsystem team below a stream-aligned one provides nothing by widening
  const notPlatform = topology([
    { id: "team_left", type: "stream-aligned", x: 240, y: 202 },
    { id: "team_cs", type: "complicated-subsystem", x: 560, y: 352 },
  ]);
  const cs = refused(() =>
    pass(
      notPlatform,
      [{ interaction: "int_cs", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_cs", op: 0, ends: ["team_cs", "team_left"] }],
    ),
  );
  assert.equal(cs.code, "not-facing", "only a platform widens");

  // the widened platform covers team_c, which a push below it would part from team_b
  const crowded = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 352, width: 240, height: 130 },
      { id: "team_c", type: "complicated-subsystem", x: 700, y: 330, width: 170, height: 150 },
    ],
    [
      { id: "int_pa", mode: "x-as-a-service", x: 316, y: 285 },
      { id: "int_bc", mode: "collaboration", x: 694, y: 277 },
    ],
  );
  assert.deepEqual(
    pairs(parsed(crowded)),
    new Map([
      ["int_bc", "team_b|team_c"],
      ["int_pa", "team_a|team_p"],
    ]),
  );
  const broken = refused(() =>
    pass(
      crowded,
      [{ interaction: "int_pb", mode: "x-as-a-service" }],
      [{ kind: "connect", id: "int_pb", op: 4, ends: ["team_p", "team_b"] }],
    ),
  );
  assert.equal(broken.code, "pair-broken");
  assert.equal(broken.details.op, 4);
  assert.match(broken.message, /widening team_p to reach team_b would part int_bc from team_b and team_c/);
});

// ── the layout modes ────────────────────────────────────────────────────────

/** two stream-aligned teams on top of each other, the platform under both, serving team_b */
const OVERLAPPING = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_b", type: "stream-aligned", x: 400, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350, width: 800, height: 130 },
  ],
  [{ id: "int_pb", mode: "x-as-a-service", x: 564, y: 284 }],
);

test("tidy separates overlapping teams without resizing them and re-seats their interactions", async () => {
  assert.deepEqual(pairs(parsed(OVERLAPPING)), new Map([["int_pb", "team_b|team_p"]]));
  const out = await layout(OVERLAPPING, "tidy");
  assert.deepEqual(out.report.format, [
    "moved team_b right, off its overlap with team_a",
    "re-seated int_pb on team_b and team_p",
  ]);
  const doc = parsed(out.text);
  assert.deepEqual(boxes(doc).get("team_b"), { x: 540, y: 200, width: 240, height: 96 });
  assert.deepEqual(pairs(doc), new Map([["int_pb", "team_b|team_p"]]));
  assert.equal(teamOverlaps(doc).size, 0);
  const again = await layout(out.text, "tidy");
  assert.equal(again.unchanged, true, "a tidy topology stays as it is");
});

test("tidy refuses when separating the teams would part a pair, naming it and the way out", async () => {
  // team_p sits under the part of team_b that team_a does not cover; once team_b moves off team_a, they no longer face
  const stuck = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200, width: 240, height: 96 },
      { id: "team_b", type: "stream-aligned", x: 300, y: 200, width: 400, height: 96 },
      { id: "team_p", type: "platform", x: 480, y: 350, width: 60, height: 90 },
    ],
    [{ id: "int_pb", mode: "x-as-a-service", x: 490, y: 284, width: 40 }],
  );
  assert.deepEqual(pairs(parsed(stuck)), new Map([["int_pb", "team_b|team_p"]]));
  const e = await refusalOf(() => layout(stuck, "tidy"));
  assert.equal(e.code, "team-topology-edit/pair-broken");
  assert.match(e.message, /^tidy: separating the teams would part int_pb from team_b and team_p/);
  assert.match(e.message, /edit_model/, "the host's tool to move a team with first");
});

test("tidy moves a team the smallest way off its overlap that keeps every pair: the platform dragged into the row goes back down", async () => {
  // sample.tt with the platform dragged 60 up, 6 into Discovery and Checkout: sideways it would part both its pairs
  const dragged = parsed(SAMPLE);
  dragged.nodes.find((t) => t.id === "team_platform")!.position.y -= 60;
  const text = serializeDocument(dragged);
  assert.deepEqual(pairs(parsed(text)), pairs(parsed(SAMPLE)), "the interactions still sit on their pairs");
  const out = await layout(text, "tidy");
  assert.deepEqual(out.report.format, ["moved team_platform down, off its overlap with team_discovery"]);
  assert.equal(out.text, SAMPLE, "back where the modeler drew it, 54 below the stream-aligned teams");
});

/** `text` with the team `id` dragged to where `to` puts it */
function withTeamMoved(
  text: string,
  id: string,
  to: (at: { x: number; y: number }) => { x: number; y: number },
): string {
  const doc = parsed(text);
  const team = doc.nodes.find((t) => t.id === id)!;
  team.position = to(team.position);
  return serializeDocument(doc);
}

/** ride-hailing.tt with Pricing dragged 80 left and 51 down, onto Booking and Payments */
const PRICING_DRAGGED = withTeamMoved(RIDE_HAILING, "team_pricing", () => ({ x: 800, y: 300 }));
/** ride-hailing.tt with Booking dragged 35 down onto Payments, every interaction still seated */
const BOOKING_DRAGGED = withTeamMoved(RIDE_HAILING, "team_booking", ({ x, y }) => ({ x, y: y + 35 }));

test("tidy in lanes: a team dragged onto the end of a lane goes back beside it, not down through the lanes", async () => {
  const text = PRICING_DRAGGED;
  assert.deepEqual(pairs(parsed(text)), pairs(parsed(RIDE_HAILING)), "the interactions still sit on their pairs");
  assert.equal(arrangementOf(parsed(text).nodes).orientation, "lanes");
  const out = await layout(text, "tidy");
  assert.deepEqual(out.report.format, [
    "moved team_pricing right, off its overlap with team_booking",
    "re-seated int_booking_pricing on team_booking and team_pricing",
    "moved ann_pricing_handover with int_booking_pricing",
  ]);
  const doc = parsed(out.text);
  assert.deepEqual(
    boxes(doc).get("team_pricing"),
    { x: 880, y: 300, width: 170, height: 150 },
    "60 right of the lanes",
  );
  assert.deepEqual(boxes(doc).get("int_booking_pricing"), { x: 794, y: 300, width: 112, height: 72 });
  assert.deepEqual(boxes(doc).get("ann_pricing_handover"), { x: 880, y: 435, width: 200, height: 64 });
  assert.deepEqual(pairs(doc), pairs(parsed(RIDE_HAILING)), "every pair kept");
  assert.equal(teamOverlaps(doc).size, 0);
  for (const id of ["team_onboarding", "team_booking", "team_payments", "team_platform", "team_security"]) {
    assert.deepEqual(boxes(doc).get(id), boxes(parsed(RIDE_HAILING)).get(id), `${id} stays`);
  }
  assertNamed("tidy in lanes", parsed(text), doc, out.report.format ?? []);

  // Booking dragged 35 down onto Payments, every interaction still seated: Payments, next in reading order, goes
  // down, the smallest way that keeps the platform's pair (sideways it would leave the platform, up past the lanes)
  const laneText = BOOKING_DRAGGED;
  assert.deepEqual(pairs(parsed(laneText)), pairs(parsed(RIDE_HAILING)));
  const down = await layout(laneText, "tidy");
  assert.deepEqual(down.report.format, [
    "moved team_payments down, off its overlap with team_booking",
    "re-seated int_platform_payments on team_payments and team_platform",
  ]);
  const downDoc = parsed(down.text);
  assert.deepEqual(boxes(downDoc).get("team_payments"), { x: 220, y: 437, width: 600, height: 96 }, "30 below Booking");
  assert.deepEqual(pairs(downDoc), pairs(parsed(RIDE_HAILING)), "every pair kept");
  assert.equal(teamOverlaps(downDoc).size, 0);
});

test("an interaction that connects no pair: a change that would connect it says so, and that a person places it", async () => {
  // sample.tt with Checkout dragged 100 left onto Discovery: int_checkout_fraud sits on Fraud Detection alone
  const dragged = parsed(SAMPLE);
  dragged.nodes.find((t) => t.id === "team_checkout")!.position.x -= 100;
  const text = serializeDocument(dragged);
  assert.equal(endsOf(parsed(text)).get("int_checkout_fraud")?.seating, "unresolved");
  const tidied = await refusalOf(() => layout(text, "tidy"));
  assert.equal(tidied.code, "team-topology-edit/pair-broken");
  assert.equal(
    tidied.message,
    "tidy: separating the teams would connect int_checkout_fraud to team_checkout and team_fraud, which it did not " +
      "connect; a person places it in the Team Topology modeler, or remove it with edit_model first, then tidy again",
  );

  // a loose interaction right of team_a: the next column goes past it, and it would lie between the two
  const loose = topology(
    [{ id: "team_a", type: "stream-aligned", x: 240, y: 200 }],
    [{ id: "int_u", mode: "collaboration", x: 600, y: 220 }],
  );
  assert.equal(endsOf(parsed(loose)).get("int_u")?.seating, "unresolved");
  const placed = refused(() =>
    pass(loose, [{ team: "team_b", type: "stream-aligned" }], [{ kind: "add", id: "team_b", op: 0 }]),
  );
  assert.equal(placed.code, "pair-broken");
  assert.equal(placed.details.op, 0);
  assert.equal(
    placed.message,
    "op 0 (add): with team_b where the placement puts it, int_u would connect team_a and team_b, which it did not " +
      "connect; name another neighbour for team_b, or a person places int_u in the Team Topology modeler",
  );

  // an interaction on no pair moves only by hand
  const moved = refused(() =>
    pass(loose, [], [{ kind: "move", ids: ["int_u"], op: 2, hint: { side: "below", anchor: "team_a" } }]),
  );
  assert.equal(moved.code, "pair-broken");
  assert.equal(
    moved.message,
    "op 2 (move): int_u sits on no pair of teams, so the engine does not move it; a person places it in the " +
      "Team Topology modeler, or remove it first",
  );
});

test("redraw: the detected arrangement, ordered so every pair faces; ride-hailing and online-shop come back as they are", async () => {
  for (const [name, text] of [
    ["ride-hailing.tt", RIDE_HAILING],
    ["online-shop.tt", ONLINE_SHOP],
  ] as const) {
    const out = await layout(text, "redraw");
    assert.equal(out.unchanged, true, `${name}: already drawn in its lanes`);
  }
  const out = await layout(SAMPLE, "redraw");
  const doc = parsed(out.text);
  assert.deepEqual(pairs(doc), pairs(parsed(SAMPLE)), "every pair kept");
  const at = boxes(doc);
  assert.deepEqual(at.get("team_fraud"), { x: 860, y: 175, width: 170, height: 150 }, "60 right of the columns");
  assert.deepEqual(at.get("team_discovery"), boxes(parsed(SAMPLE)).get("team_discovery"));
  assert.deepEqual(out.report.format, [
    "redrew team_fraud right of the stream-aligned teams",
    "redrew flow_main above the teams",
    "re-seated int_checkout_fraud on team_checkout and team_fraud",
    "moved ann_fraud_handover with int_checkout_fraud",
  ]);
  assert.deepEqual(at.get("int_checkout_fraud"), { x: 774, y: 214, width: 112, height: 72 }, "on its seat again");
  assert.deepEqual(at.get("ann_fraud_handover"), { x: 825, y: 350, width: 200, height: 64 }, "with what it is on");
  assert.deepEqual(at.get("flow_main"), { x: 60, y: 40, width: 980, height: 56 }, "54 above the teams");
  assertNamed("redraw on sample.tt", parsed(SAMPLE), doc, out.report.format ?? []);
});

/**
 * Lanes at x 220: team_a over the narrower team_b; the platform serves team_a past team_b's end, across a corridor;
 * a note on team_b, where redraw puts team_a
 */
const LANES = ((): string => {
  const doc = parsed(
    topology(
      [
        { id: "team_a", type: "stream-aligned", x: 220, y: 150, width: 600 },
        { id: "team_b", type: "stream-aligned", x: 220, y: 276, width: 300 },
        { id: "team_platform", type: "platform", x: 600, y: 426, width: 220 },
      ],
      [{ id: "int_pa", mode: "x-as-a-service", x: 666, y: 297 }],
    ),
  );
  doc.annotations.push({
    id: "ann_note",
    text: "A note",
    position: { x: 300, y: 300 },
    size: { width: 200, height: 64 },
  });
  return serializeDocument(doc);
})();

test("redraw orders the lanes by partner: the one a platform serves goes last; a note a team would cover is swept off it", async () => {
  const lanes = parsed(LANES);
  const text = LANES;
  assert.equal(arrangementOf(lanes.nodes).orientation, "lanes");
  assert.equal(endsOf(lanes).get("int_pa")?.seating, "corridor");
  assert.deepEqual(pairs(lanes), new Map([["int_pa", "team_a|team_platform"]]));
  const out = await layout(text, "redraw");
  assert.deepEqual(out.report.format, [
    "redrew team_b as lane 1",
    "redrew team_a as lane 2",
    "redrew team_platform below the stream-aligned teams",
    "re-seated int_pa on team_a and team_platform",
    "moved ann_note down, off its overlap with team_a",
  ]);
  const doc = parsed(out.text);
  const at = boxes(doc);
  assert.deepEqual(at.get("team_b"), { x: 220, y: 150, width: 300, height: 96 }, "first: no platform serves it");
  assert.deepEqual(at.get("team_a"), { x: 220, y: 276, width: 600, height: 96 }, "last, over the platform");
  assert.deepEqual(at.get("team_platform"), { x: 220, y: 426, width: 220, height: 130 }, "54 below the lanes");
  assert.equal(endsOf(doc).get("int_pa")?.seating, "seated", "seated on its pair now");
  assert.deepEqual(pairs(doc), pairs(lanes), "every pair kept");
  const note = at.get("ann_note")!;
  assert.ok(
    [...at].every(([id, box]) => id === "ann_note" || apart(note, box)),
    "the note covers nothing after the redraw",
  );
  assertNamed("redraw in lanes", lanes, doc, out.report.format ?? []);
});

test("redraw refuses naming the pairs it cannot seat in the arrangement", async () => {
  const apartPair = topology(
    [
      { id: "team_e", type: "enabling", x: 60, y: 148 },
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_c", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_f", type: "complicated-subsystem", x: 860, y: 173 },
      { id: "team_b", type: "stream-aligned", x: 1200, y: 200 },
    ],
    [
      { id: "int_ea", mode: "facilitating", x: 168, y: 206 },
      { id: "int_ac", mode: "collaboration", x: 464, y: 212 },
      { id: "int_cf", mode: "collaboration", x: 774, y: 212 },
    ],
  );
  assert.deepEqual(
    pairs(parsed(apartPair)),
    new Map([
      ["int_ac", "team_a|team_c"],
      ["int_cf", "team_c|team_f"],
      ["int_ea", "team_e|team_a"],
    ]),
  );
  const e = await refusalOf(() => layout(apartPair, "redraw"));
  assert.equal(e.code, "team-topology-edit/pair-broken");
  assert.match(e.message, /^redraw cannot seat int_ac on team_a and team_c/);
});

test("redraw widens a platform under a column it serves that its own width does not reach: the corridor fixture", async () => {
  const text = FIXTURES.find((f) => f.name === "team-topology.corridor.tt")!.text;
  const before = parsed(text);
  assert.equal(endsOf(before).get("int-payments-cx")?.seating, "corridor", "the platform only touches the column");
  const out = await layout(text, "redraw", "kit/team-topology.corridor.tt", "warn");
  const doc = parsed(out.text);
  const at = boxes(doc);
  assert.deepEqual(
    at.get("team-payments-platform"),
    { x: 320, y: 260, width: 620, height: 130 },
    "54 below the columns, from the first column to the far edge of customer experience",
  );
  assert.deepEqual(at.get("int-payments-cx"), { x: 776, y: 194, width: 88, height: 78 }, "on its seat");
  assert.ok(out.report.format?.includes("widened team-payments-platform to reach team-customer-experience"));
  assert.deepEqual(pairs(doc), pairs(before), "every pair kept");
  for (const [id, e] of endsOf(doc)) assert.equal(e.seating, "seated", `${id} seated`);
  assert.deepEqual(teamOverlaps(doc), new Set(), "no team on another");
  assertNamed("redraw on the corridor fixture", before, doc, out.report.format ?? []);
  assert.equal((await layout(out.text, "redraw")).unchanged, true, "a redraw of the redraw changes nothing");
});

test("redraw widens a platform only under a column it serves as x-as-a-service (E19 (a)): a collaboration or a facilitating one stays refused", async () => {
  // redraw draws the columns 560 apart (the gap of the last two): team_p, 560 wide, then reaches team_a alone
  for (const mode of ["x-as-a-service", "collaboration", "facilitating"] as const) {
    const size = { collaboration: [112, 72], "x-as-a-service": [88, 78], facilitating: [84, 84] }[mode];
    const at = (cx: number) => ({ mode, x: cx - size[0]! / 2, y: 323 - size[1]! / 2 });
    const text = topology(
      [
        { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
        { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
        { id: "team_c", type: "stream-aligned", x: 1360, y: 200 },
        { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
      ],
      [
        { id: "int_pa", ...at(360) },
        { id: "int_pb", ...at(680) },
      ],
    );
    assert.deepEqual(
      pairs(parsed(text)),
      new Map([
        ["int_pa", "team_a|team_p"],
        ["int_pb", "team_b|team_p"],
      ]),
      `${mode}: both seated on the platform`,
    );
    if (mode === "x-as-a-service") {
      const out = await layout(text, "redraw");
      assert.ok(out.report.format?.includes("widened team_p to reach team_b"), "x-as-a-service: widened");
      assert.deepEqual(pairs(parsed(out.text)), pairs(parsed(text)), "x-as-a-service: every pair kept");
      continue;
    }
    const e = await refusalOf(() => layout(text, "redraw"));
    assert.equal(e.code, "team-topology-edit/pair-broken", `${mode}: refused`);
    assert.equal(
      e.message,
      "redraw cannot seat int_pb on team_b and team_p in the columns it draws; tidy keeps the drawing instead",
      `${mode}: refused as before, no platform widened`,
    );
  }
});

test("redraw widens no platform that reaches its column at its width, even where a wider one would seat it (E19 (a))", async () => {
  // redraw draws the columns 20 apart (the gap of the last two) and team_p first in the row: it reaches team_b by
  // 20 there, and the seat on that overlap would touch team_a. E19 (a) widens only a platform that does not reach
  // the team, so redraw refuses as it did before, and a person widens team_p in the modeler
  const text = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_d", type: "stream-aligned", x: 820, y: 200 },
      { id: "team_p", type: "platform", x: 520, y: 350, width: 280 },
    ],
    [{ id: "int_pb", mode: "x-as-a-service", x: 636, y: 284 }],
  );
  assert.deepEqual(pairs(parsed(text)), new Map([["int_pb", "team_b|team_p"]]));
  const e = await refusalOf(() => layout(text, "redraw"));
  assert.equal(e.code, "team-topology-edit/pair-broken");
  assert.equal(
    e.message,
    "redraw cannot seat int_pb on team_b and team_p in the columns it draws; tidy keeps the drawing instead",
  );
});

test("redraw puts a platform that serves columns first in its row, under them, before one that serves none", async () => {
  // team_spare lies left of the columns and serves no team; team_p serves both columns
  const text = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_spare", type: "platform", x: -300, y: 350 },
      { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
    ],
    [
      { id: "int_pa", mode: "x-as-a-service", x: 316, y: 284 },
      { id: "int_pb", mode: "x-as-a-service", x: 636, y: 284 },
    ],
  );
  assert.deepEqual(
    pairs(parsed(text)),
    new Map([
      ["int_pa", "team_a|team_p"],
      ["int_pb", "team_b|team_p"],
    ]),
  );
  const out = await layout(text, "redraw");
  const at = boxes(parsed(out.text));
  assert.deepEqual(at.get("team_p"), { x: 240, y: 350, width: 560, height: 130 }, "where it was, its own size");
  assert.deepEqual(at.get("team_spare"), { x: 880, y: 350, width: 380, height: 130 }, "after it in the row");
  assert.deepEqual(out.report.format, ["redrew team_spare below the stream-aligned teams"]);
  assert.equal((await layout(out.text, "redraw")).unchanged, true, "a redraw of the redraw changes nothing");
});

test("redraw draws a topology whose drawing at every team's size seats every pair once: the row of platforms keeps its order and widths", async () => {
  // team_spare comes first in the row by its place and serves no column; team_p serves team_b. The drawing at
  // every team's size seats int_pb, so redraw keeps it: the widened drawing would put team_p first and widen it
  const text = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_b", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_spare", type: "platform", x: 240, y: 350, width: 240 },
      { id: "team_p", type: "platform", x: 560, y: 350, width: 240 },
    ],
    [{ id: "int_pb", mode: "x-as-a-service", x: 636, y: 285 }],
  );
  assert.deepEqual(pairs(parsed(text)), new Map([["int_pb", "team_b|team_p"]]));
  const out = await layout(text, "redraw");
  assert.deepEqual(out.report.format, ["re-seated int_pb on team_b and team_p"], "only the glyph one off its seat");
  const at = boxes(parsed(out.text));
  assert.deepEqual(at.get("team_spare"), { x: 240, y: 350, width: 240, height: 130 }, "first in the row, as it was");
  assert.deepEqual(at.get("team_p"), { x: 560, y: 350, width: 240, height: 130 }, "second, at its own width");
  assert.deepEqual(at.get("int_pb"), { x: 636, y: 284, width: 88, height: 78 }, "on its seat");
});

test("redraw never narrows a platform: one that reaches its column and cannot seat it keeps its width beside one it widens", async () => {
  // team_t and team_d (200 high) make the row of columns taller than team_a, so team_p, under team_a and wider,
  // lies further below it than an x-as-a-service reaches: int_pa stays in the corridor, as it was. team_q does
  // not reach team_d in the row, so redraw widens it, and team_p keeps its width beside it
  const text = topology(
    [
      { id: "team_t", type: "stream-aligned", x: 240, y: 200, height: 200 },
      { id: "team_a", type: "stream-aligned", x: 860, y: 200 },
      { id: "team_d", type: "stream-aligned", x: 1500, y: 200, height: 200 },
      { id: "team_p", type: "platform", x: 240, y: 454, width: 920 },
      { id: "team_q", type: "platform", x: 1500, y: 454, width: 200 },
    ],
    [
      { id: "int_pa", mode: "x-as-a-service", x: 936, y: 336 },
      { id: "int_qd", mode: "x-as-a-service", x: 1556, y: 388 },
    ],
  );
  const before = parsed(text);
  assert.equal(endsOf(before).get("int_pa")?.seating, "corridor", "int_pa floats between team_a and team_p");
  const out = await layout(text, "redraw");
  assert.deepEqual(out.report.format, [
    "redrew team_a as column 2",
    "redrew team_d as column 3",
    "redrew team_q below the stream-aligned teams",
    "widened team_q to reach team_d",
    "re-seated int_qd on team_d and team_q",
  ]);
  const at = boxes(parsed(out.text));
  assert.deepEqual(at.get("team_p"), { x: 240, y: 454, width: 920, height: 130 }, "team_p at its own width");
  assert.deepEqual(at.get("team_q"), { x: 1240, y: 454, width: 520, height: 130 }, "team_q under team_d");
  assert.deepEqual(pairs(parsed(out.text)), pairs(before), "every pair kept");
});

test("redraw widens no platform for a pair that moves with both its teams: team_p touches team_c2, int_pc2 stays on both", async () => {
  // team_q does not reach team_d in the drawing at every team's size, so redraw draws again; team_p and team_c2
  // stay where they are there, so int_pc2, on both across the edges they touch, keeps its pair as it stands
  const text = topology(
    [
      { id: "team_c1", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_c2", type: "stream-aligned", x: 560, y: 200 },
      { id: "team_d", type: "stream-aligned", x: 880, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 350, width: 320 },
      { id: "team_q", type: "platform", x: 880, y: 350, width: 200 },
    ],
    [
      { id: "int_pc1", mode: "x-as-a-service", x: 316, y: 284 },
      { id: "int_pc2", mode: "x-as-a-service", x: 516, y: 284 },
      { id: "int_qd", mode: "x-as-a-service", x: 936, y: 284 },
    ],
  );
  const before = parsed(text);
  assert.equal(pairs(before).get("int_pc2"), "team_c2|team_p");
  const out = await layout(text, "redraw");
  assert.deepEqual(out.report.format, [
    "redrew team_q below the stream-aligned teams",
    "widened team_q to reach team_d",
    "re-seated int_qd on team_d and team_q",
  ]);
  const at = boxes(parsed(out.text));
  assert.deepEqual(at.get("team_p"), { x: 240, y: 350, width: 320, height: 130 }, "team_p as it was");
  assert.deepEqual(at.get("int_pc2"), { x: 516, y: 284, width: 88, height: 78 }, "int_pc2 as it was");
  assert.deepEqual(pairs(parsed(out.text)), pairs(before), "every pair kept");
});

test("redraw refuses, naming why, a platform whose column lies left of where the row puts it, under another platform", async () => {
  // team_p serves team_a and team_c; team_q serves team_b. Redraw puts team_c (Fraud's partner) last, so
  // team_b comes between team_a and team_c, and team_p, widened under both, lies below team_b as well
  const text = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 202 },
      { id: "team_c", type: "stream-aligned", x: 560, y: 202 },
      { id: "team_f", type: "complicated-subsystem", x: 860, y: 175 },
      { id: "team_b", type: "stream-aligned", x: 1090, y: 202 },
      { id: "team_p", type: "platform", x: 240, y: 352, width: 560, height: 110 },
      { id: "team_q", type: "platform", x: 1090, y: 352, height: 110 },
    ],
    [
      { id: "int_pa", mode: "x-as-a-service", x: 316, y: 286 },
      { id: "int_pc", mode: "x-as-a-service", x: 636, y: 286 },
      { id: "int_cf", mode: "collaboration", x: 774, y: 214 },
      { id: "int_qb", mode: "x-as-a-service", x: 1166, y: 286 },
    ],
  );
  assert.deepEqual(
    pairs(parsed(text)),
    new Map([
      ["int_pa", "team_a|team_p"],
      ["int_pc", "team_c|team_p"],
      ["int_cf", "team_c|team_f"],
      ["int_qb", "team_b|team_q"],
    ]),
  );
  const e = await refusalOf(() => layout(text, "redraw"));
  assert.equal(e.code, "team-topology-edit/pair-broken");
  assert.equal(
    e.message,
    "redraw cannot seat int_qb on team_b and team_q: team_p lies below team_b in the row of platforms, so team_q " +
      "cannot reach it; a person moves the platforms in the Team Topology modeler; tidy keeps the drawing instead",
  );
  assert.deepEqual((e.details as { ids?: string[] }).ids, ["int_qb", "team_b", "team_q", "team_p"]);
  assertClean("the platform refusal", `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}`);
});

/** a platform under a team, the x-as-a-service between them off its seat, 104 right of it and 6 down */
const OFF_SEAT = topology(
  [
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
  ],
  [{ id: "int_pa", mode: "x-as-a-service", x: 420, y: 290 }],
);

test("repair re-seats an interaction off its seat, leaves one it cannot seat with a note, and moves no team", async () => {
  const corridor = topology(
    [
      { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
      { id: "team_p", type: "platform", x: 240, y: 350, width: 560 },
      { id: "team_far", type: "stream-aligned", x: 240, y: 800 },
      { id: "team_q", type: "platform", x: 240, y: 1100, width: 560 },
    ],
    [
      { id: "int_pa", mode: "x-as-a-service", x: 100, y: 285 },
      { id: "int_far", mode: "x-as-a-service", x: 316, y: 950 },
    ],
  );
  // int_pa lies in no gap (left of both teams): unresolved; int_far in a gap wider than it: corridor
  const ends = endsOf(parsed(corridor));
  assert.equal(ends.get("int_pa")?.seating, "unresolved");
  assert.equal(ends.get("int_far")?.seating, "corridor");
  const out = await layout(corridor, "repair");
  assert.equal(out.unchanged, true, "nothing it can seat");
  assert.deepEqual(out.report.notes, [
    "left int_far between team_far and team_q: their gap is wider than it, so it cannot sit on both; " +
      "a person moves them closer in the Team Topology modeler",
  ]);

  assert.deepEqual(pairs(parsed(OFF_SEAT)), new Map([["int_pa", "team_a|team_p"]]));
  const fixed = await layout(OFF_SEAT, "repair");
  assert.deepEqual(fixed.report.format, ["re-seated int_pa on team_a and team_p"]);
  assert.deepEqual(boxes(parsed(fixed.text)).get("int_pa"), { x: 316, y: 284, width: 88, height: 78 });
  assert.deepEqual(parsed(fixed.text).nodes, parsed(OFF_SEAT).nodes, "no team moved");
});

// ── the bounds ──────────────────────────────────────────────────────────────

/** whether every element of `doc` lies inside the engine's bounds, its far edges included */
const inside = (doc: TtDocument): boolean =>
  [...boxes(doc).values()].every(
    (b) => b.x >= -BOUND && b.y >= -BOUND && b.x + b.width <= BOUND && b.y + b.height <= BOUND,
  );

test("bounds: an element past the engine's bounds is no-room for every mode and a placement, answered at once", () => {
  // in a child process the test stops: a team at x 1e19 once held every mode in an endless walk of grid cells
  const url = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
      const { teamTopologyEngine } = await import(${url("../src/team-topology/engine.ts")});
      const { freshTeam, placeAll } = await import(${url("../src/team-topology/place.ts")});
      const { readTopology } = await import(${url("../src/team-topology/read.ts")});
      const codes = {};
      const code = async (fn) => { try { await fn(); return "answered"; } catch (e) { return e.code ?? String(e); } };
      for (const x of [1e19, 2e6, -1.5e6]) {
        const text = JSON.stringify({ version: 3, title: "Far", nodes: [
          { id: "team_a", type: "stream-aligned", label: "A", position: { x, y: 0 }, size: { width: 240, height: 96 } },
          { id: "team_p", type: "platform", label: "P", position: { x, y: 150 }, size: { width: 380, height: 130 } },
        ], interactions: [
          { id: "int_pa", mode: "x-as-a-service", position: { x: x + 76, y: 84 }, size: { width: 88, height: 78 } },
        ], flows: [], annotations: [] });
        const words = { outline: "o", edit: "e", operations: "d", layout: "l", validate: "v" };
        const ctx = { path: "kit/far.tt", words };
        for (const mode of ["tidy", "redraw", "repair"]) codes[x + " " + mode] = await code(() => teamTopologyEngine.layout(text, mode, ctx));
        codes[x + " empty batch"] = await code(() => teamTopologyEngine.apply(text, [], ctx));
        codes[x + " placement"] = await code(() => {
          const { doc } = readTopology(text, ctx.words);
          doc.nodes.push(freshTeam("team_new", "stream-aligned", "New"));
          placeAll(doc, [{ kind: "add", id: "team_new", op: 0 }], { fresh: new Set(["team_new"]) });
        });
      }
      process.stderr.write(JSON.stringify(codes));
      `,
    ],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(child.signal, null, "the child answered within 20 s");
  assert.equal(child.status, 0, `the child ran to its end: ${child.stderr}`);
  const codes = JSON.parse(child.stderr.trimEnd().split("\n").at(-1)!) as Record<string, string>;
  for (const [what, code] of Object.entries(codes)) assert.equal(code, "no-room", `${what}: refused no-room`);
  assert.equal(Object.keys(codes).length, 15);

  const far = topology([
    { id: "team_a", type: "stream-aligned", x: 240, y: 200 },
    { id: "team_far", type: "complicated-subsystem", x: 240, y: 2_000_000 },
  ]);
  const e = refused(() => readTopology(far, KIT_WORDS));
  assert.equal(e.code, "no-room");
  assert.equal(e.category, "model");
  assert.match(e.message, /^team_far lies outside the area the engine works in/);
  assertClean("no-room on read", e.message);
});

test("bounds: no placement, tidy or redraw puts an element past the engine's bounds, whatever lint says", async () => {
  const edge = BOUND - 300;
  // the next column would end past the bound: no room, never a team past it
  const row = topology([
    { id: "team_a", type: "stream-aligned", x: edge - 320, y: 200 },
    { id: "team_b", type: "stream-aligned", x: edge, y: 200 },
  ]);
  const column = refused(() =>
    pass(row, [{ team: "team_c", type: "stream-aligned" }], [{ kind: "add", id: "team_c", op: 0 }]),
  );
  assert.equal(column.code, "no-room");
  assert.match(column.message, /^op 0 \(add\): no room for team_c as the next column/);
  const hint = refused(() =>
    pass(
      row,
      [{ team: "team_c", type: "complicated-subsystem" }],
      [{ kind: "add", id: "team_c", op: 0, hint: { side: "rightOf", anchor: "team_b" } }],
    ),
  );
  assert.equal(hint.code, "no-room", "a hint past the bound");

  // tidy and redraw at the bound: refused no-room, or every element inside it
  const crowded = topology([
    { id: "team_a", type: "stream-aligned", x: edge - 200, y: BOUND - 96 },
    { id: "team_b", type: "stream-aligned", x: edge - 100, y: BOUND - 96 },
    { id: "team_c", type: "stream-aligned", x: edge, y: BOUND - 96 },
  ]);
  for (const mode of ["tidy", "redraw"] as const) {
    for (const lint of ["block", "warn"] as const) {
      try {
        const out = await layout(crowded, mode, "kit/edge.tt", lint);
        assert.ok(inside(parsed(out.text)), `${mode}, lint ${lint}: every element inside the bounds`);
      } catch (e) {
        assert.ok(e instanceof AppError, `${mode}, lint ${lint}: refused`);
        assert.equal(e.code, "team-topology-edit/no-room", `${mode}, lint ${lint}: no room inside the bounds`);
      }
    }
  }
  const redrawn = await refusalOf(() => layout(crowded, "redraw"));
  assert.equal(
    redrawn.code,
    "team-topology-edit/no-room",
    "three columns from the first one's place end past the bound",
  );
});

// ── reading and writing ─────────────────────────────────────────────────────

test("read: an unreadable file is parse without its text; a version 1 file that would drop interactions is would-drop", async () => {
  const canary = `Q${randomBytes(12).toString("hex")}`;
  const broken = `{"version": 3, "title": "${canary}", "nodes": [ ${canary} ]}`;
  const e = await refusalOf(() => layout(broken, "tidy"));
  assert.equal(e.code, "team-topology-edit/parse");
  assertClean("parse", `${e.message}\n${JSON.stringify(e.details ?? {})}`, [canary]);

  const badColour = topology([{ id: "team_a", type: "stream-aligned", x: 0, y: 0 }]).replace(
    '"label": "team_a",',
    `"label": "team_a", "fill": "${canary}",`,
  );
  const colour = await refusalOf(() => layout(badColour, "repair"));
  assert.equal(colour.code, "team-topology-edit/parse", "a fill the schema model refuses");
  assertClean("parse", colour.message, [canary]);

  const v1 = JSON.stringify({
    version: 1,
    title: "Old",
    nodes: [
      { id: "team_a", type: "stream-aligned", label: "A", position: { x: 0, y: 0 }, size: { width: 240, height: 96 } },
    ],
    interactions: [{ id: "int_old", mode: "collaboration", source: "team_a", target: "team_a" }],
    flows: [],
  });
  const drop = await refusalOf(() => layout(v1, "tidy"));
  assert.equal(drop.code, "team-topology-edit/would-drop");
  assert.match(drop.message, /version 1 Team Topology with 1 interaction drawn as a line/);
});

test("write: a version 2 file becomes version 3 with a note; the engine reads back what it writes", async () => {
  const v2 = read(`${WEB}online-shop.v2.tt`);
  const out = await layout(v2, "repair");
  assert.equal(out.unchanged, false);
  assert.equal(JSON.parse(out.text).version, 3);
  assert.ok(
    out.report.notes.includes(
      "the file was a Team Topology of version 2; this write makes it version 3, as the modeler does",
    ),
    "the version note",
  );
  const doc = parsed(SAMPLE);
  doc.nodes[0]!.size = { width: 0, height: 96 };
  const e = refused(() => writeChanged(doc));
  assert.equal(e.code, "unexpected-change");
  assert.equal(e.category, "internal");
  assert.equal(
    writeChanged(parsed(SAMPLE)),
    SAMPLE,
    "a topology the canvas reads is written as the serializer writes it",
  );
});

test("the engine's operations: an empty batch normalizes, an operation applies, one it does not know is usage", async () => {
  const empty = await gate(SAMPLE, { kind: "apply", ops: [] });
  assert.equal(empty.unchanged, true);
  const titled = await gate(SAMPLE, { kind: "apply", ops: [{ op: "title", name: "x" }] });
  assert.deepEqual(titled.report.changed, ['title "x"']);
  const e = await refusalOf(() => gate(SAMPLE, { kind: "apply", ops: [{ op: "rename", id: "team_fraud" }] }));
  assert.equal(e.code, "team-topology-edit/usage");
  assert.deepEqual(teamTopologyEngine.layoutModes, ["tidy", "redraw", "repair"]);
});

// ── the hard rule ───────────────────────────────────────────────────────────

test("no line or refusal carries a coordinate, a canary, or more of an id than the outline shows", async () => {
  const k = Array.from({ length: 6 }, () => `Q${randomBytes(12).toString("hex")}`);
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
  for (const mode of MODES) {
    let shown: string;
    try {
      const out = await layout(text, mode, "kit/canary.tt", "warn");
      shown = JSON.stringify(out.report);
      if (mode === "tidy") {
        assert.ok(
          out.report.notes.some((n) => /^the write drops 1 field inside a position/.test(n)),
          "the dropped field is a note with a count",
        );
      }
    } catch (e) {
      shown = e instanceof AppError ? `${e.code}\n${e.message}\n${JSON.stringify(e.details ?? {})}` : String(e);
    }
    assertClean(mode, shown, k);
  }
  const e = refused(() =>
    pass(
      text,
      [{ interaction: "int_new", mode: "facilitating" }],
      [{ kind: "connect", id: "int_new", op: 0, ends: [longA, longP] }],
    ),
  );
  assertClean("a refusal", `${e.message}\n${JSON.stringify(e.details)}`, k);
});

test("the hard rule on every line the placement writes: pushes, widening, pair-exists, direction, no-room, the version note", async () => {
  const k = Array.from({ length: 8 }, () => `Q${randomBytes(12).toString("hex")}`);
  const long = (prefix: string, fill: string, i: number): string => `${prefix}${fill.repeat(150)}${k[i]}`;
  const [a, b, c, n, p, i, j] = [
    long("team_", "a", 0),
    long("team_", "b", 1),
    long("team_", "c", 2),
    long("team_", "n", 3),
    long("team_", "p", 4),
    long("int_", "i", 5),
    long("int_", "j", 6),
  ] as [string, string, string, string, string, string, string];
  const shown = (out: { format: string[] }): string => out.format.join("\n");
  const refusal = (e: EngineRefusal): string => `${e.message}\n${JSON.stringify(e.details)}`;

  // a push: the new column moves the complicated-subsystem team beyond it
  const row = topology([
    { id: a, type: "stream-aligned", x: 240, y: 200 },
    { id: b, type: "stream-aligned", x: 560, y: 200 },
    { id: c, type: "complicated-subsystem", x: 880, y: 173 },
  ]);
  const pushed = pass(row, [{ team: n, type: "stream-aligned" }], [{ kind: "add", id: n, op: 0 }]);
  assert.equal(pushed.format.length, 2, "placed, and pushed");
  assert.match(pushed.format[1]!, /^pushed team_c+… right of team_n+…$/);
  assertClean("a push", shown(pushed), k);

  // E19 (a): the platform widens toward the team it serves
  const narrow = topology([
    { id: a, type: "stream-aligned", x: 240, y: 202 },
    { id: p, type: "platform", x: 560, y: 352 },
  ]);
  const widened = pass(
    narrow,
    [{ interaction: j, mode: "x-as-a-service" }],
    [{ kind: "connect", id: j, op: 0, ends: [p, a] }],
  );
  assert.match(widened.format[0]!, /^widened team_p+… to reach team_a+…$/);
  assertClean("a widening", shown(widened), k);

  // pair-exists with another mode: the set names an id the outline cuts, so it is not offered
  const stacked = topology(
    [
      { id: a, type: "stream-aligned", x: 240, y: 200 },
      { id: p, type: "platform", x: 240, y: 350, width: 560 },
    ],
    [{ id: i, mode: "x-as-a-service", x: 316, y: 284 }],
  );
  const exists = refused(() =>
    pass(
      stacked,
      [{ interaction: "int_new", mode: "collaboration" }],
      [{ kind: "connect", id: "int_new", op: 0, ends: [a, p] }],
    ),
  );
  assert.equal(exists.code, "pair-exists");
  assert.equal(exists.details.send, undefined, "no skeleton with a cut id");
  assertClean("pair-exists", refusal(exists), k);

  // direction: the provider above the team it would serve
  const upside = topology([
    { id: b, type: "stream-aligned", x: 240, y: 100 },
    { id: c, type: "complicated-subsystem", x: 240, y: 250 },
  ]);
  const direction = refused(() =>
    pass(upside, [{ interaction: j, mode: "x-as-a-service" }], [{ kind: "connect", id: j, op: 0, ends: [b, c] }]),
  );
  assert.equal(direction.code, "direction");
  assertClean("direction", refusal(direction), k);

  // no-room: a neighbour at the bound
  const edge = topology([{ id: a, type: "stream-aligned", x: BOUND - 300, y: 200 }]);
  const noRoom = refused(() =>
    pass(edge, [{ team: n, type: "enabling" }], [{ kind: "add", id: n, op: 0, hint: { side: "rightOf", anchor: a } }]),
  );
  assert.equal(noRoom.code, "no-room");
  assertClean("no-room", refusal(noRoom), k);

  // the version note: a version the modeler does not write is not named
  const odd = JSON.stringify({
    ...JSON.parse(topology([{ id: "team_x", type: "stream-aligned", x: 240, y: 200 }])),
    version: k[7],
  });
  const noted = await layout(odd, "repair");
  assert.deepEqual(noted.report.notes, [
    "the file was a Team Topology without a version the modeler writes; this write makes it version 3, as the modeler does",
  ]);
  assertClean("the version note", JSON.stringify(noted.report), k);
});

// ── K13 ─────────────────────────────────────────────────────────────────────

/** the blocks in a row of the large topology: more columns than rows, so it reads as columns, as a new file does */
const LARGE_PER_ROW = 400;

/** that a large text lies near the cap: within 10 % of it, never past it */
function nearTheCap(what: string, text: string): void {
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${what}: the text lies near the cap`);
}

/** `build(n)` for the largest n (blocks, or words of a description) that keeps the text under 95 % of the cap */
function filled(build: (n: number) => string): string {
  const unit = Buffer.byteLength(build(2), "utf8") - Buffer.byteLength(build(1), "utf8");
  return build(1 + Math.floor((KIT_MAX_DOC_BYTES * 0.95 - Buffer.byteLength(build(1), "utf8")) / unit));
}

const largeDoc = (): TtDocument & { nodes: unknown[]; interactions: unknown[]; annotations: unknown[] } => ({
  version: 3,
  title: "Large",
  nodes: [],
  interactions: [],
  flows: [],
  annotations: [],
});

/**
 * A topology near KIT_MAX_DOC_BYTES in columns: rows of LARGE_PER_ROW blocks,
 * each two stream-aligned columns over a platform, an enabling team left and a
 * complicated-subsystem team right, four seated interactions and a note right
 * of the platform. The last block of the first row has room on its right, where
 * a new column goes. `drift`: `overlap` drags every complicated-subsystem team
 * 10 onto the column beside it (a tidy separates all of them), `offSeat` moves
 * every x-as-a-service under a second column 4 off its seat (a repair re-seats
 * all of them).
 */
function large(drift: { overlap?: boolean; offSeat?: boolean } = {}): string {
  const block = (doc: ReturnType<typeof largeDoc>, r: number, c: number): void => {
    const ox = c * 1600;
    const oy = r * 700;
    const id = (s: string) => `${s}_${r}_${c}`;
    const at = (x: number, y: number, width: number, height: number) => ({
      position: { x: ox + x, y: oy + y },
      size: { width, height },
    });
    const stream = (s: string, label: string, x: number) => ({
      id: id(s),
      type: "stream-aligned",
      label: `${label} ${r} ${c}`,
      ...at(x, 202, 240, 96),
      description: `Owns ${label.toLowerCase()} end to end.`,
    });
    doc.nodes.push(
      stream("team_d", "Discovery", 240),
      stream("team_c", "Checkout", 560),
      {
        id: id("team_f"),
        type: "complicated-subsystem",
        label: `Fraud ${r} ${c}`,
        ...at(drift.overlap ? 790 : 860, 175, 170, 150),
      },
      { id: id("team_p"), type: "platform", label: `Platform ${r} ${c}`, ...at(240, 352, 560, 110) },
      { id: id("team_t"), type: "enabling", label: `Testing ${r} ${c}`, ...at(60, 150, 120, 200) },
    );
    doc.interactions.push(
      { id: id("int_cf"), mode: "collaboration", ...at(774, 214, 112, 72) },
      { id: id("int_pc"), mode: "x-as-a-service", ...at(drift.offSeat ? 640 : 636, 286, 88, 78) },
      { id: id("int_pd"), mode: "x-as-a-service", ...at(316, 286, 88, 78) },
      { id: id("int_td"), mode: "facilitating", ...at(168, 208, 84, 84) },
    );
    doc.annotations.push({
      id: id("ann"),
      text: "Collaboration until the rules are stable",
      ...at(830, 350, 200, 64),
      attachedTo: id("int_cf"),
    });
  };
  return filled((n) => {
    const doc = largeDoc();
    for (let i = 0; i < n; i++) block(doc, Math.floor(i / LARGE_PER_ROW), i % LARGE_PER_ROW);
    return serializeDocument(doc);
  });
}

/**
 * A topology near KIT_MAX_DOC_BYTES that redraw draws whole inside the bounds:
 * one row of blocks, each two stream-aligned columns over their platform with
 * an x-as-a-service to each and a note; the descriptions bring it near the cap.
 */
function drawable(): string {
  const BLOCKS = 1_000;
  return filled((words) => {
    const doc = largeDoc();
    const description = "Owns its stream of change end to end. ".repeat(words);
    for (let c = 0; c < BLOCKS; c++) {
      const at = (x: number, y: number, width: number, height: number) => ({
        position: { x: c * 960 + x, y },
        size: { width, height },
      });
      doc.nodes.push(
        { id: `team_d_${c}`, type: "stream-aligned", label: `Discovery ${c}`, ...at(240, 202, 240, 96), description },
        { id: `team_c_${c}`, type: "stream-aligned", label: `Checkout ${c}`, ...at(560, 202, 240, 96), description },
        { id: `team_p_${c}`, type: "platform", label: `Platform ${c}`, ...at(240, 352, 560, 110), description },
      );
      doc.interactions.push(
        { id: `int_pc_${c}`, mode: "x-as-a-service", ...at(636, 286, 88, 78) },
        { id: `int_pd_${c}`, mode: "x-as-a-service", ...at(316, 286, 88, 78) },
      );
      doc.annotations.push({
        id: `ann_${c}`,
        text: "Self-service until the API is stable",
        ...at(830, 350, 200, 64),
        attachedTo: `int_pc_${c}`,
      });
    }
    return serializeDocument(doc);
  });
}

/** the blocks of the topology spread() builds: its columns, at the gap redraw reads, stay inside the bounds */
const SPREAD_BLOCKS = 900;

/**
 * A topology near KIT_MAX_DOC_BYTES whose platforms redraw widens: one row of
 * blocks, each three columns 20 apart over a platform that reaches all three at
 * its own width, an x-as-a-service to each and a note below the platform; one
 * more column 80 right of the last block. Redraw draws every column at the gap
 * of the last two (80), so each platform reaches two of its columns at its own
 * width: the first drawing parts a pair in every block, the second widens every
 * platform under its third column. The descriptions bring it near the cap.
 */
function spread(): string {
  return filled((words) => {
    const doc = largeDoc();
    const description = "Owns its stream of change end to end. ".repeat(words);
    for (let c = 0; c < SPREAD_BLOCKS; c++) {
      const at = (x: number, y: number, width: number, height: number) => ({
        position: { x: c * 780 + x, y },
        size: { width, height },
      });
      const column = (k: number) => ({
        id: `team_c${k}_${c}`,
        type: "stream-aligned",
        label: `Column ${k} ${c}`,
        ...at(240 + (k - 1) * 260, 202, 240, 96),
        description,
      });
      doc.nodes.push(column(1), column(2), column(3), {
        id: `team_p_${c}`,
        type: "platform",
        label: `Platform ${c}`,
        ...at(240, 352, 600, 110),
        description,
      });
      doc.interactions.push(
        { id: `int_p1_${c}`, mode: "x-as-a-service", ...at(316, 286, 88, 78) },
        { id: `int_p2_${c}`, mode: "x-as-a-service", ...at(576, 286, 88, 78) },
        { id: `int_p3_${c}`, mode: "x-as-a-service", ...at(756, 286, 88, 78) },
      );
      doc.annotations.push({
        id: `ann_${c}`,
        text: "Self-service until the API is stable",
        ...at(240, 502, 200, 64),
        attachedTo: `team_p_${c}`,
      });
    }
    doc.nodes.push({
      id: "team_last",
      type: "stream-aligned",
      label: "Last",
      position: { x: (SPREAD_BLOCKS - 1) * 780 + 1080, y: 202 },
      size: { width: 240, height: 96 },
      description,
    });
    return serializeDocument(doc);
  });
}

/** an engine that applies a placement batch as the operations will: `fresh` added at their default size, then the pass */
function placing(fresh: readonly Fresh[], requests: readonly PlaceRequest[]): ModelEngine {
  return {
    ...teamTopologyEngine,
    apply: async (text: string, _ops: readonly unknown[], ctx: EngineContext): Promise<EngineOutput> => {
      const { doc } = readTopology(text, ctx.words);
      const ids: string[] = [];
      for (const f of fresh) {
        if ("team" in f) doc.nodes.push(freshTeam(f.team, f.type, f.label ?? f.team));
        else if ("interaction" in f) doc.interactions.push(freshInteraction(f.interaction, f.mode));
        else assert.fail("K13 places teams and interactions");
        ids.push("team" in f ? f.team : f.interaction);
      }
      const format = placeAll(doc, requests, { fresh: new Set(ids) });
      return {
        text: writeChanged(doc),
        unchanged: false,
        report: { created: ids, changed: [], removed: [], notes: [], format },
        ids: { created: ids, changed: [], removed: [] },
      };
    },
  };
}

/** one line of the format for each of the `blocks` blocks of a large topology, with that block's ids */
function everyBlock(format: readonly string[] | undefined, blocks: number, line: (block: string) => string): void {
  assert.equal(format?.length, blocks, "a line for every block");
  const seen = new Set<string>();
  for (const l of format ?? []) {
    const block = /_(\d+_\d+)\b/.exec(l)?.[1];
    assert.ok(block !== undefined && !seen.has(block), "each line names a block of its own");
    seen.add(block);
    assert.equal(l, line(block), "the block's line");
  }
}

/**
 * K13's bound (docs/local-designiq-phase-2.md G9), with the kit's factor for
 * windows-latest (kitBoundOn). A Team Topology attempt does more on a text of
 * that size than a Context Map's: the schema model's parse, and the ends of
 * the interactions read by the engine, the validator and the safety net. This
 * PR's first CI run measured its slowest attempt (the new column with E19) at
 * 1,196 ms on ubuntu-latest and 1,079 ms on windows-latest, the Context Map's
 * at 1,048 and 985 ms; with the whole suite running on a loaded machine it
 * took up to 1,610 ms, where 2 s would leave no room. The bound is about twice
 * that time.
 */
const K13_BOUND_MS = 3_000;

test("K13 timings: a placement, a refusal that tries every hint, and the layouts on topologies near 8 MB, each gated", async (t) => {
  const text = large();
  const overlapping = large({ overlap: true });
  const offSeat = large({ offSeat: true });
  const whole = drawable();
  for (const [what, x] of [
    ["large", text],
    ["overlapping", overlapping],
    ["off seat", offSeat],
    ["drawable", whole],
  ] as const)
    nearTheCap(what, x);
  const blocks = parsed(text).nodes.length / 5;
  const last = `${LARGE_PER_ROW - 1}`;
  // each attempt runs inline, on this thread, on a text it reads anew (kitTimed)
  const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    const bound = kitBoundOn(K13_BOUND_MS);
    const timing = await kitTimed(bound, run);
    t.diagnostic(`K13 ${process.platform}: ${what}: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
    return timing.out;
  };
  const gated = (on: string, task: GateTask, engine: ModelEngine = teamTopologyEngine) =>
    gatedApply(on, {
      notation: "team-topology",
      engine,
      runner: new InlineRunner({ "team-topology": engine }),
      task,
      path: "kit/large.tt",
      lint: "warn",
      words: KIT_WORDS,
    });

  // the next column of the first row, and an x-as-a-service to it from the platform below, which widens (E19 (a))
  const column = placing(
    [
      { team: "team_new", type: "stream-aligned" },
      { interaction: "int_new", mode: "x-as-a-service" },
    ],
    [
      { kind: "add", id: "team_new", op: 0 },
      { kind: "connect", id: "int_new", op: 1, ends: [`team_p_0_${last}`, "team_new"] },
    ],
  );
  const placed = await timed("a new column and an x-as-a-service to it (placement, E19, a push)", () =>
    gated(text, { kind: "apply", ops: [] }, column),
  );
  assert.equal(placed.unchanged, false, "the placement changed the text");
  assert.deepEqual(placed.report.format, [
    `placed team_new as the next column, right of team_f_0_${last}, the first slot that parts no seated pair`,
    `widened team_p_0_${last} to reach team_new`,
    `pushed ann_0_${last} below team_p_0_${last}`,
    `seated int_new on team_new and team_p_0_${last}`,
  ]);

  // a connect the rules refuse: each hint tried in a fork of the pass; the eighth, the last, passes and is offered
  const far = placing(
    [
      { team: "team_new", type: "stream-aligned" },
      { interaction: "int_new", mode: "collaboration" },
    ],
    [
      { kind: "add", id: "team_new", op: 0 },
      { kind: "connect", id: "int_new", op: 1, ends: ["team_new", "team_d_0_0"] },
    ],
  );
  const refusal = await timed("a not-facing refusal whose hint is the last of eight tried", () =>
    refusalOf(() => gated(text, { kind: "apply", ops: [] }, far)),
  );
  assert.equal(refusal.code, "team-topology-edit/not-facing");
  assert.deepEqual(refusal.details?.send, { op: "move", ids: ["team_new"], above: "team_d_0_0" });

  const tidied = await timed("tidy, separating every block's overlap", () =>
    gated(overlapping, { kind: "layout", mode: "tidy" }),
  );
  assert.equal(tidied.unchanged, false, "tidy changed the text");
  everyBlock(tidied.report.format, blocks, (b) => `moved team_f_${b} right, off its overlap with team_c_${b}`);

  const repaired = await timed("repair, re-seating every block's x-as-a-service", () =>
    gated(offSeat, { kind: "layout", mode: "repair" }),
  );
  assert.equal(repaired.unchanged, false, "repair changed the text");
  everyBlock(repaired.report.format, blocks, (b) => `re-seated int_pc_${b} on team_c_${b} and team_p_${b}`);

  const redrawn = await timed("redraw, a topology it draws whole", () =>
    gated(whole, { kind: "layout", mode: "redraw" }),
  );
  assert.equal(redrawn.unchanged, false, "redraw changed the text");

  // the first drawing parts a pair in every block; the second widens every block's platform under its third column
  const spreadText = spread();
  nearTheCap("spread", spreadText);
  assert.ok(
    [...endsOf(parsed(spreadText)).values()].every((e) => e.seating === "seated"),
    "spread: every interaction is seated before the redraw",
  );
  const widened = await timed("redraw, widening every block's platform (drawn twice)", () =>
    gated(spreadText, { kind: "layout", mode: "redraw" }),
  );
  assert.deepEqual(
    (widened.report.format ?? []).filter((line) => line.startsWith("widened ")),
    Array.from({ length: SPREAD_BLOCKS }, (_, c) => `widened team_p_${c} to reach team_c3_${c}`),
    "a line for every block's platform",
  );
  assert.ok(
    [...endsOf(parsed(widened.text)).values()].every((e) => e.seating === "seated"),
    "spread: every interaction is seated after the redraw",
  );

  // the large topology's columns would reach past the bounds: redraw says so before it draws
  const noRoom = await timed("redraw, a topology whose columns pass the bounds (no-room)", () =>
    refusalOf(() => gated(text, { kind: "layout", mode: "redraw" })),
  );
  assert.equal(noRoom.code, "team-topology-edit/no-room");
});

// ── the browser round trip's inputs ─────────────────────────────────────────

const ENGINE_OUT = new URL("fixtures/engine-out/team-topology/", import.meta.url);

/** a fixture's text by name */
const fixture = (name: string): string => FIXTURES.find((f) => f.name === name)!.text;

/** sample.tt with every interaction moved off its seat, each still between its pair of teams */
const SAMPLE_OFF_SEAT = ((): string => {
  const doc = parsed(SAMPLE);
  const by: Record<string, { x: number; y: number }> = {
    int_platform_discovery: { x: 40, y: 0 },
    int_platform_checkout: { x: -50, y: 0 },
    int_checkout_fraud: { x: 0, y: 12 },
    int_testing_discovery: { x: 0, y: 30 },
  };
  for (const i of doc.interactions) {
    const d = by[i.id]!;
    i.position = { x: i.position.x + d.x, y: i.position.y + d.y };
  }
  return serializeDocument(doc);
})();

/**
 * The layouts whose output apps/web's browser test imports into the renderer:
 * each mode on topologies it changes. Tidy on teams on top of each other, in
 * columns and in lanes; redraw on sample.tt's columns (Fraud Detection and the
 * flow drawn anew), on the corridor fixture (a platform widened) and on lanes
 * it orders by partner; repair on interactions off their seats. Each mode also
 * on online-shop.loose.tt, whose coordinates go past the format's two decimals.
 */
const LAYOUTS: readonly { name: string; mode: ModelLayoutMode; text: string }[] = [
  { name: "overlapping", mode: "tidy", text: OVERLAPPING },
  { name: "ride-hailing-pricing", mode: "tidy", text: PRICING_DRAGGED },
  { name: "ride-hailing-booking", mode: "tidy", text: BOOKING_DRAGGED },
  { name: "online-shop-loose", mode: "tidy", text: fixture("online-shop.loose.tt") },
  { name: "sample", mode: "redraw", text: SAMPLE },
  { name: "corridor", mode: "redraw", text: fixture("team-topology.corridor.tt") },
  { name: "lanes", mode: "redraw", text: LANES },
  { name: "online-shop-loose", mode: "redraw", text: fixture("online-shop.loose.tt") },
  { name: "off-seat", mode: "repair", text: OFF_SEAT },
  { name: "sample-off-seat", mode: "repair", text: SAMPLE_OFF_SEAT },
  { name: "online-shop-loose", mode: "repair", text: fixture("online-shop.loose.tt") },
];

/** the files of engine-out this test writes; engine-kit-team-topology.test.ts writes the examples' */
const LAYOUT_FILE = /^(tidy|redraw|repair)-.+\.tt$/;

test("the engine's output of every layout mode is in engine-out, current", async () => {
  assert.deepEqual(
    [...new Set(LAYOUTS.map((l) => l.mode))].sort(),
    [...teamTopologyEngine.layoutModes].sort(),
    "every layout mode of the engine",
  );
  assert.deepEqual(pairs(parsed(SAMPLE_OFF_SEAT)), pairs(parsed(SAMPLE)), "off their seats, on their pairs");
  // a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
  const dir = fileURLToPath(ENGINE_OUT);
  const expected = new Map<string, string>();
  for (const l of LAYOUTS) {
    const out = await layout(l.text, l.mode);
    assert.equal(out.unchanged, false, `${l.mode} ${l.name}: it changes the topology`);
    assert.ok((out.report.format ?? []).length > 0, `${l.mode} ${l.name}: it moves, re-seats or rounds something`);
    expected.set(`${l.mode}-${l.name}.tt`, out.text);
  }
  if (process.env.DESIGNIQ_ENGINE_OUT === "write") {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (LAYOUT_FILE.test(name)) rmSync(join(dir, name));
    for (const [name, text] of expected) writeFileSync(join(dir, name), text);
  }
  assert.deepEqual(
    readdirSync(dir)
      .filter((name) => LAYOUT_FILE.test(name))
      .sort(),
    [...expected.keys()].sort(),
    "one file per layout, no other",
  );
  for (const [name, text] of expected) {
    assert.equal(readFileSync(join(dir, name), "utf8"), text, `${name} is current (DESIGNIQ_ENGINE_OUT=write)`);
  }
});
