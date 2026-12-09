/**
 * Each view of the outline and each refusal (docs/local-designiq-design.md#get_outline),
 * per notation, on the repository's fixtures and on small models written here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { NOTATIONS } from "@designiq/notations";

import { withArticle } from "../src/domain/article.ts";
import { cut, CUT_NOTE, ELEMENT_TEXT_CAP, utf8Bytes } from "../src/domain/outline/budget.ts";
import { type Item, itemLine, type Link, linkLine } from "../src/domain/outline/graph.ts";
import { fitBudget, outline } from "../src/domain/outline/index.ts";
import { jsonErrorOffset } from "../src/domain/outline/json-error.ts";
import {
  ITEM_TEXT_CAP,
  OUTLINE_BUDGET,
  type OutlineResult,
  type OutlineView,
  SECTION_PAGE,
} from "../src/domain/outline/types.ts";
import { canary, canaryFragments } from "./fixtures.ts";

const REPO = join(import.meta.dirname, "..", "..", "..");
const fixture = (path: string): string => readFileSync(join(REPO, path), "utf8");

const TEA = fixture("packages/notations/test/fixtures/tea.owm");
const STORM = fixture("packages/notations/test/fixtures/order-checkout.storm");
const TT = fixture("packages/notations/test/fixtures/sample.tt");
const CM = fixture("packages/notations/test/fixtures/conference.cm.json");
const VC = fixture("packages/notations/test/fixtures/porter.vc.json");
const DMN = fixture("process-documentation/processes/credit-limit-check.dmn");
const BPMN = fixture("process-documentation/processes/order-to-cash.bpmn");

const BOARD = [
  { format: "structured-model", meta: { title: "Discovery board", version: 1 }, version: 1 },
  { id: "e_1", kind: "edge", label: "feeds", source: "n_model", target: "n_note" },
  { id: "g_1", kind: "node", text: "Discovery", type: "group", x: 0, y: 0, width: 800, height: 600, z: "a" },
  {
    id: "n_model",
    kind: "node",
    type: "model",
    file: "processes/order-to-cash.bpmn",
    parent: "g_1",
    x: 10,
    y: 20,
    width: 300,
    height: 200,
    z: "b",
  },
  {
    id: "n_note",
    kind: "node",
    type: "text",
    text: "Ask finance about the limit",
    x: 400,
    y: 20,
    width: 200,
    height: 100,
    z: "c",
  },
  {
    id: "n_img",
    kind: "node",
    type: "image",
    file: "assets/whiteboard.png",
    parent: "g_1",
    x: 400,
    y: 300,
    width: 200,
    height: 100,
    z: "d",
  },
]
  .map((line) => JSON.stringify(line))
  .join("\n");

const LONG_PARAGRAPH = Array.from(
  { length: 400 },
  (_, i) => `Line ${i}: the usage notes go on, with ümlauts and €uro signs.`,
).join("\n");
const GUIDE = `Preface before any heading.

# Guide
Intro.

## Install
Run it.

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

## Use
${LONG_PARAGRAPH}
`;

interface Model {
  readonly notation: string;
  readonly path: string;
  readonly text: string;
}

const MODELS: Readonly<Record<string, Model>> = {
  wardley: { notation: "wardley", path: "maps/tea.owm", text: TEA },
  storm: { notation: "event-storming", path: "boards/order-checkout.storm", text: STORM },
  tt: { notation: "team-topology", path: "teams/sample.tt", text: TT },
  cm: { notation: "context-map", path: "maps/conference.cm.json", text: CM },
  vc: { notation: "value-chain", path: "chains/porter.vc.json", text: VC },
  dmn: { notation: "dmn", path: "processes/credit-limit-check.dmn", text: DMN },
  board: { notation: "board", path: "boards/discovery.board", text: BOARD },
  markdown: { notation: "markdown", path: "docs/guide.md", text: GUIDE },
};

function run(model: Model, view: OutlineView, budget?: number): OutlineResult {
  return outline({
    notation: model.notation,
    path: model.path,
    text: model.text,
    view,
    ...(budget === undefined ? {} : { budget }),
  });
}

/** the outline's text, failing with the fixture and view when it is refused */
function ok(
  key: string,
  view: OutlineView,
  budget?: number,
): { text: string; lines: string[]; result: OutlineResult & { ok: true } } {
  const result = run(MODELS[key]!, view, budget);
  assert.ok(result.ok, `${key} get_outline ${view.kind}: refused`);
  return { text: result.text, lines: result.text.split("\n"), result };
}

/** the overview of a model written in the test, failing when it is refused */
function ok_(model: Model): { text: string; lines: string[] } {
  const result = run(model, { kind: "overview" });
  assert.ok(result.ok, `${model.path} get_outline overview: refused`);
  return { text: result.text, lines: result.text.split("\n") };
}

/** the refusal, failing with the fixture and view when it is not refused with `code` */
function refused(key: string, view: OutlineView, code: string): string {
  const result = run(MODELS[key]!, view);
  assert.ok(!result.ok && result.code === code, `${key} get_outline ${view.kind}: not refused as ${code}`);
  return result.message;
}

const has = (lines: readonly string[], line: string, where: string): void =>
  assert.ok(lines.includes(line), `${where}: a line is missing`);

// ── header, counts, budget ──────────────────────────────────────────────────

test("the first line is '<path> · <notation label> · <counts>'", () => {
  assert.equal(
    ok("wardley", { kind: "overview" }).lines[0],
    "maps/tea.owm · Wardley Map · 7 components, 2 anchors, 1 pipeline, 8 links",
  );
  assert.equal(
    ok("dmn", { kind: "overview" }).lines[0],
    "processes/credit-limit-check.dmn · DMN · 1 decision, 3 input data, 5 rules",
  );
  assert.equal(
    ok("tt", { kind: "overview" }).lines[0],
    "teams/sample.tt · Team Topology · 5 teams, 4 interactions, 1 flow, 1 annotation",
  );
  assert.equal(
    ok("cm", { kind: "overview" }).lines[0],
    "maps/conference.cm.json · Context Map · 6 contexts, 6 relationships",
  );
  assert.equal(
    ok("vc", { kind: "overview" }).lines[0],
    "chains/porter.vc.json · Value Chain · 8 elements, 7 steps, 1 org unit, 7 connections",
  );
  assert.match(
    ok("storm", { kind: "overview" }).lines[0]!,
    /^boards\/order-checkout\.storm · Event Storming · 2 events, 2 commands, /,
  );
  assert.match(
    ok("board", { kind: "overview" }).lines[0]!,
    /^boards\/discovery\.board · Board · 1 model, 1 note, 1 image, 1 group, 1 arrow$/,
  );
  assert.match(
    ok("markdown", { kind: "overview" }).lines[0]!,
    /^docs\/guide\.md · Markdown · 4 sections, 1 fence, \d+ lines$/,
  );
  const { result } = ok("wardley", { kind: "overview" });
  assert.equal(result.counts["components"], 7);
  assert.equal(result.truncated, false);
});

test("a smaller budget cuts the outline and its last line says what more there is", () => {
  const { text, lines, result } = ok("cm", { kind: "overview" }, 600);
  assert.ok(utf8Bytes(text) <= 600);
  assert.equal(result.truncated, true);
  assert.match(lines.at(-1)!, /^\+\d+ more .*\(use view /);
  assert.equal(ok("cm", { kind: "overview" }).result.truncated, false, "the default budget holds it whole");
});

test("fitBudget passes the BPMN engine's outline through: unchanged when it fits, cut with a last line when not", () => {
  assert.deepEqual(fitBudget("p.bpmn · BPMN 2.0 · 1 step", ["startEvent s"]), {
    text: "p.bpmn · BPMN 2.0 · 1 step\nstartEvent s",
    truncated: false,
  });
  const many = Array.from({ length: 2000 }, (_, i) => `task Task_${i} "Step ${i}"`);
  const fitted = fitBudget("p.bpmn · BPMN 2.0 · 2000 steps", many);
  assert.ok(utf8Bytes(fitted.text) <= OUTLINE_BUDGET && fitted.truncated);
  assert.match(fitted.text.split("\n").at(-1)!, /^\+\d+ more lines \(use view /);
});

// ── Wardley ─────────────────────────────────────────────────────────────────

test("wardley overview: evo and vis spelled out, never the DSL's brackets", () => {
  const { text, lines } = ok("wardley", { kind: "overview" });
  assert.ok(
    lines.some((l) => l.trim() === 'component cmp_kettle "Kettle" evo 0.35 vis 0.43 (custom-built) · evolves to 0.62'),
    "wardley overview: kettle",
  );
  assert.ok(
    lines.some((l) => l.trim() === 'pipeline pipeline_kettle "Kettle" evo 0.30 to 0.65 vis 0.43'),
    "wardley overview: pipeline",
  );
  assert.ok(
    lines.some((l) => l.trim() === "cmp_kettle -> cmp_power"),
    "wardley overview: a link",
  );
  assert.ok(!text.includes("["), "wardley overview: no brackets");
});

test("wardley element: the item, its links and its own DSL lines with their line numbers", () => {
  const { lines } = ok("wardley", { kind: "element", id: "cmp_kettle" });
  has(lines, 'component cmp_kettle "Kettle" evo 0.35 vis 0.43 (custom-built) · evolves to 0.62', "wardley element");
  has(lines, "  cmp_hot_water -> cmp_kettle", "wardley element");
  has(lines, "DSL lines (exact text for edit_text):", "wardley element");
  has(lines, "  L8: component Kettle [0.43, 0.35]", "wardley element");
  has(lines, "  L12: evolve Kettle 0.62", "wardley element");
  // a unique name resolves like its id
  assert.equal(
    ok("wardley", { kind: "element", id: "Power" }).lines[1],
    'component cmp_power "Power" evo 0.71 vis 0.10 (commodity) · outsource',
  );
});

test("wardley element: another component's evolve line is not one of its own, though its name begins with it", () => {
  const map: Model = {
    notation: "wardley",
    path: "processes/cups.owm",
    text: "component Tea [0.5, 0.5]\ncomponent Tea Cup [0.6, 0.4]\nevolve Tea Cup 0.8\nevolve Tea->Leaf Tea 0.7\n",
  };
  const lines = (id: string): string[] => {
    const result = run(map, { kind: "element", id });
    assert.ok(result.ok, `wardley element ${id}: answered`);
    return result.text.split("\n").filter((l) => /^ {2}L\d+: /.test(l));
  };
  assert.deepEqual(lines("cmp_tea"), ["  L1: component Tea [0.5, 0.5]", "  L4: evolve Tea->Leaf Tea 0.7"]);
  assert.deepEqual(lines("cmp_tea_cup"), ["  L2: component Tea Cup [0.6, 0.4]", "  L3: evolve Tea Cup 0.8"]);
});

test("wardley: an evolve that renames (`A->B`) is no link: the element evolves under the name the map gives it", () => {
  // the canvas draws the evolved component (still cmp_tea) at its target, labelled with the new name
  for (const evolve of ["evolve Tea->Leaf Tea 0.7", "evolve Tea -> Leaf Tea 0.7 (build)"]) {
    const map: Model = {
      notation: "wardley",
      path: "maps/cups.owm",
      text: `component Tea [0.5, 0.5]\ncomponent Cup [0.6, 0.4]\nTea -> Cup\n${evolve}\n`,
    };
    const expected = 'component cmp_tea "Tea" evo 0.50 vis 0.50 (product) · evolves to 0.70 as "Leaf Tea"';
    has(ok_(map).lines, `  ${expected}`, `wardley overview: ${evolve}`);
    const element = run(map, { kind: "element", id: "cmp_tea" });
    assert.ok(element.ok, `wardley element: ${evolve}`);
    assert.equal(element.text.split("\n")[1], expected, `wardley element: ${evolve}`);
    assert.ok(element.text.includes(`  L4: ${evolve}`), `wardley element: its evolve line, ${evolve}`);
  }
  // as the parser reads it: a link when both sides of the arrow are declared names
  const link: Model = {
    notation: "wardley",
    path: "maps/odd.owm",
    text: "component evolve Tea [0.5, 0.5]\ncomponent Leaf Tea 0.7 [0.6, 0.4]\ncomponent Tea [0.2, 0.2]\nevolve Tea->Leaf Tea 0.7\n",
  };
  const { text, lines } = ok_(link);
  has(lines, "  cmp_evolve_tea -> cmp_leaf_tea_0_7", "wardley overview: a link that begins with evolve");
  assert.ok(!text.includes("evolves to"), "wardley overview: that link evolves nothing");
});

test("wardley: a repeated evolve replaces the one before, as the parser reads it", () => {
  const map = (evolves: string): Model => ({
    notation: "wardley",
    path: "maps/cups.owm",
    text: `component Tea [0.5, 0.5]\n${evolves}`,
  });
  const line = (model: Model): string | undefined =>
    ok_(model)
      .lines.find((l) => l.includes("cmp_tea"))
      ?.trim();
  assert.equal(
    line(map("evolve Tea 0.6\nevolve Tea->Leaf Tea 0.7\n")),
    'component cmp_tea "Tea" evo 0.50 vis 0.50 (product) · evolves to 0.70 as "Leaf Tea"',
    "the later evolve, with its new name",
  );
  assert.equal(
    line(map("evolve Tea->Leaf Tea 0.7\nevolve Tea 0.6\n")),
    'component cmp_tea "Tea" evo 0.50 vis 0.50 (product) · evolves to 0.60',
    "the later evolve, without the name the earlier gave",
  );
});

test("wardley around, scope and find", () => {
  const around = ok("wardley", { kind: "around", id: "cmp_tea" });
  has(around.lines, "around cmp_tea, depth 1: 1 neighbour, 1 link", "wardley around");
  has(around.lines, "  cmp_cup_of_tea -> cmp_tea", "wardley around");
  const deep = ok("wardley", { kind: "around", id: "cmp_tea", depth: 9 });
  assert.match(deep.lines[1]!, /^around cmp_tea, depth 3: /, "wardley around: depth is at most 3");
  assert.match(
    ok("wardley", { kind: "around", id: "cmp_tea", depth: 0 }).lines[1]!,
    /depth 1:/,
    "wardley around: depth is at least 1",
  );
  has(ok("wardley", { kind: "scope", id: "pipeline_kettle" }).lines, "holds nothing", "wardley scope");
  const find = ok("wardley", { kind: "find", text: "KETT" });
  assert.equal(find.result.counts["matches"], 2);
  has(find.lines, '  pipeline pipeline_kettle "Kettle" evo 0.30 to 0.65 vis 0.43', "wardley find");
  assert.equal(ok("wardley", { kind: "find", text: "anchor" }).result.counts["matches"], 2, "wardley find: by type");
});

// ── Event Storming ──────────────────────────────────────────────────────────

test("event storming: element with its DSL line, around by hops, the timeline without positions", () => {
  const element = ok("storm", { kind: "element", id: "agg_order_2" });
  has(element.lines, 'aggregate agg_order_2 "Order"', "storm element");
  has(element.lines, "  cmd_ship_order -> agg_order_2", "storm element");
  has(element.lines, "DSL line (exact text for edit_text):", "storm element");
  has(element.lines, "  L9: aggregate Order [1160, 290] (id agg_order_2)", "storm element");
  const around = ok("storm", { kind: "around", id: "cmd_place_order", depth: 2 });
  has(around.lines, "1 hop (3):", "storm around");
  has(around.lines, "2 hops (1):", "storm around");
  has(around.lines, '  event event_order_placed "Order Placed"', "storm around");
  const overview = ok("storm", { kind: "overview" });
  assert.ok(!overview.text.includes("["), "storm overview: no positions");
  assert.equal(ok("storm", { kind: "find", text: "order" }).result.counts["matches"], 8);
});

// ── the graph notations ─────────────────────────────────────────────────────

test("team topology: teams by type with their text, interactions with their mode and ends, annotations on what they note", () => {
  const { lines, text } = ok("tt", { kind: "overview" });
  has(lines, "teams (5):", "tt overview");
  has(
    lines,
    '  interaction int_checkout_fraud "fraud rules" collaboration between team_checkout and team_fraud',
    "tt overview",
  );
  has(
    lines,
    "  interaction int_platform_checkout x-as-a-service: team_platform provides to team_checkout",
    "tt overview",
  );
  has(
    lines,
    "  interaction int_testing_discovery facilitating between team_test_automation and team_discovery",
    "tt overview",
  );
  assert.ok(!text.includes("names no ends"), "tt overview: the old note is gone");
  assert.ok(
    lines.some((l) => l.startsWith("  annotation ann_fraud_handover on int_checkout_fraud · ")),
    "tt overview: annotation",
  );
  const find = ok("tt", { kind: "find", text: "platform" });
  assert.ok(
    find.lines.some((l) => l.includes("team_platform")),
    "tt find",
  );
});

test("team topology: a team's element view names its neighbours in words, around walks its interactions", () => {
  const checkout = ok("tt", { kind: "element", id: "team_checkout" });
  has(checkout.lines, "neighbours (2):", "tt element");
  has(checkout.lines, "  collaboration with team_fraud (int_checkout_fraud)", "tt element");
  has(checkout.lines, "  uses x-as-a-service from team_platform (int_platform_checkout)", "tt element");
  const platform = ok("tt", { kind: "element", id: "Cloud Platform" });
  has(platform.lines, "  provides x-as-a-service to team_checkout (int_platform_checkout)", "tt element");
  has(platform.lines, "  provides x-as-a-service to team_discovery (int_platform_discovery)", "tt element");
  const around = ok("tt", { kind: "around", id: "team_checkout" });
  has(around.lines, "1 hop (2):", "tt around");
  assert.ok(
    around.text.includes("int_checkout_fraud") && around.text.includes("int_platform_checkout"),
    "tt around: its interactions",
  );
  const deeper = ok("tt", { kind: "around", id: "team_checkout", depth: 2 });
  assert.ok(
    deeper.lines.some((l) => l.startsWith("  complicated-subsystem team_fraud ")) &&
      deeper.lines.some((l) => l.startsWith("  platform team_platform ")),
    "tt around: the teams beyond them",
  );
});

test("team topology: an interaction in a gap names the two teams, one on no two teams says so", () => {
  const corridor: Model = {
    notation: "team-topology",
    path: "teams/corridor.tt",
    text: fixture("packages/notations/test/fixtures/team-topology.corridor.tt"),
  };
  has(
    ok_(corridor).lines,
    '  interaction int-pe-om "modeling conventions" facilitating between team-process-excellence and team-order-management',
    "tt corridor",
  );
  const loose: Model = {
    notation: "team-topology",
    path: "teams/loose.tt",
    text: JSON.stringify({
      version: 3,
      title: "Loose",
      nodes: [{ id: "a", type: "platform", label: "A", position: { x: 0, y: 0 }, size: { width: 100, height: 50 } }],
      interactions: [{ id: "i", mode: "collaboration", position: { x: 90, y: 0 }, size: { width: 20, height: 20 } }],
    }),
  };
  has(ok_(loose).lines, "  interaction i collaboration, not seated on two teams", "tt loose");
});

test("context map: relationships as 'id: from -> to (label) pattern · roles'", () => {
  const { lines } = ok("cm", { kind: "overview" });
  has(
    lines,
    '  rel_submission_evaluation: ctx_submission -> ctx_evaluation (submissions API) upstream-downstream · upstream OHS · downstream ACL · via "RESTful HTTP"',
    "cm overview",
  );
  const around = ok("cm", { kind: "around", id: "ctx_schedule" });
  for (const id of ["ctx_evaluation", "ctx_notification", "ctx_submission"])
    assert.ok(around.text.includes(id), "cm around: a neighbour");
  const element = ok("cm", { kind: "element", id: "rel_auth_cfp" });
  assert.ok(element.text.includes("ctx_auth -> ctx_cfp (identity)"), "cm element: a relationship");
});

test("a detail of short parts is shown whole in every view, also when it is longer than ITEM_TEXT_CAP", () => {
  // a realistic relationship: its pattern, four roles and a technology make a detail of about 140 characters
  const cm: Model = {
    notation: "context-map",
    path: "maps/orders.cm.json",
    text: JSON.stringify({
      version: 1,
      title: "Orders",
      contexts: [
        { id: "billing", label: "Billing", position: { x: 0, y: 0 }, size: { width: 9, height: 9 } },
        { id: "orders", label: "Orders", position: { x: 20, y: 0 }, size: { width: 9, height: 9 } },
      ],
      relationships: [
        {
          id: "rel_orders_billing",
          from: "orders",
          to: "billing",
          pattern: "customer-supplier",
          upstreamRoles: ["OHS", "PL"],
          downstreamRoles: ["ACL", "CF"],
          implementationTechnology: "REST over HTTPS with OAuth2 client credentials and JSON",
        },
      ],
    }),
  };
  const relationship =
    'rel_orders_billing: orders -> billing customer-supplier · upstream OHS, PL · downstream ACL, CF · via "REST over HTTPS with OAuth2 client credentials and JSON"';
  // an interaction between two teams whose ids are long but well within the cap
  const [onboarding, payments] = [
    "team-customer-onboarding-and-identity-verification",
    "team-payments-settlement-and-reconciliation-europe",
  ];
  const team = (id: string, type: string, y: number): object => ({
    id,
    type,
    label: id,
    position: { x: 0, y },
    size: { width: 100, height: 50 },
  });
  const tt: Model = {
    notation: "team-topology",
    path: "teams/payments.tt",
    text: JSON.stringify({
      version: 3,
      title: "Payments",
      nodes: [team(onboarding, "stream-aligned", 0), team(payments, "platform", 100)],
      interactions: [
        { id: "int_pay", mode: "collaboration", position: { x: 40, y: 40 }, size: { width: 20, height: 70 } },
      ],
      flows: [],
      annotations: [],
    }),
  };
  const interaction = `interaction int_pay collaboration between ${onboarding} and ${payments}`;
  for (const [model, id, line] of [
    [cm, "rel_orders_billing", relationship],
    [tt, "int_pay", interaction],
  ] as const) {
    for (const view of [{ kind: "overview" }, { kind: "element", id }] satisfies OutlineView[]) {
      const result = run(model, view);
      assert.ok(result.ok, `${model.path} ${view.kind}: answered`);
      has(
        result.text.split("\n").map((l) => l.trim()),
        line,
        `${model.path} ${view.kind}`,
      );
      assert.ok(!result.text.includes("…"), `${model.path} ${view.kind}: nothing cut`);
    }
  }
});

test("a detail's free-text parts are cut where they enter it: a pattern, a connection's type, a list of roles", () => {
  const long = `customer-supplier ${"y".repeat(200)}`;
  const cm: Model = {
    notation: "context-map",
    path: "maps/roles.cm.json",
    text: JSON.stringify({
      version: 1,
      contexts: [
        { id: "a", label: "A", position: { x: 0, y: 0 }, size: { width: 9, height: 9 } },
        { id: "b", label: "B", position: { x: 20, y: 0 }, size: { width: 9, height: 9 } },
      ],
      relationships: [
        {
          id: "rel_ab",
          from: "a",
          to: "b",
          pattern: long,
          upstreamRoles: Array.from({ length: 12 }, (_, i) => `R${i + 1}`),
          implementationTechnology: "gRPC",
        },
      ],
    }),
  };
  const roles = Array.from({ length: 8 }, (_, i) => `R${i + 1}`).join(", ");
  has(ok_(cm).lines, `  rel_ab: a -> b ${cut(long)} · upstream ${roles} +4 more · via "gRPC"`, "cm: pattern and roles");
  const vc: Model = {
    notation: "value-chain",
    path: "chains/kinds.vc.json",
    text: JSON.stringify({
      schemaVersion: 1,
      meta: { name: "Kinds" },
      elements: [
        { id: "s1", elementType: "step", name: "One", bounds: { x: 0, y: 0, width: 9, height: 9 } },
        { id: "s2", elementType: "step", name: "Two", bounds: { x: 20, y: 0, width: 9, height: 9 } },
      ],
      connections: [{ id: "c1", connectionType: long, source: "s1", target: "s2" }],
    }),
  };
  has(ok_(vc).lines, `  c1: s1 -> s2 ${cut(long)}`, "vc: a connection's type");
});

test("value chain: an element of a type an object's prototype names is listed among the other elements", () => {
  const vc: Model = {
    notation: "value-chain",
    path: "chains/proto.vc.json",
    text: JSON.stringify({
      schemaVersion: 1,
      meta: { name: "Proto" },
      elements: [
        { id: "a", elementType: "step", name: "Order", bounds: { x: 0, y: 0, width: 9, height: 9 } },
        { id: "b", elementType: "constructor", name: "B", bounds: { x: 20, y: 0, width: 9, height: 9 } },
        { id: "c", elementType: "toString", name: "C", bounds: { x: 40, y: 0, width: 9, height: 9 } },
        { id: "d", elementType: "__proto__", name: "D", bounds: { x: 60, y: 0, width: 9, height: 9 } },
      ],
      connections: [],
    }),
  };
  const { lines } = ok_(vc);
  has(lines, "other elements (3):", "vc proto: the block");
  for (const line of ['  constructor b "B"', '  toString c "C"', '  __proto__ d "D"']) has(lines, line, "vc proto");
});

test("value chain: steps, org units and connections; scope lists what a hierarchy holds", () => {
  const { lines } = ok("vc", { kind: "overview" });
  has(lines, "  hier-1: step-operations -> step-assembly hierarchy", "vc overview");
  const scope = ok("vc", { kind: "scope", id: "step-operations" });
  assert.ok(scope.text.includes("step-assembly") && scope.text.includes("step-testing"), "vc scope");
  assert.ok(!scope.text.includes("step-inbound"), "vc scope: a sequence neighbour is not held");
});

test("board: groups, models by file, notes by text, images and arrows; scope lists a group", () => {
  const { lines, text } = ok("board", { kind: "overview" });
  assert.ok(
    lines.some((l) => l.includes("n_model") && l.includes('"processes/order-to-cash.bpmn"')),
    "board overview: model by file",
  );
  assert.ok(
    lines.some((l) => l.includes("note n_note") && l.includes("Ask finance about the limit")),
    "board overview: note text",
  );
  assert.ok(
    lines.some((l) => l.trim() === "e_1: n_model -> n_note (feeds)"),
    "board overview: arrow",
  );
  assert.ok(!/\b(width|height|800|600|400|300|200)\b/.test(text), "board overview: no geometry");
  const scope = ok("board", { kind: "scope", id: "g_1" });
  assert.ok(
    scope.text.includes("n_model") && scope.text.includes("n_img") && !scope.text.includes("n_note"),
    "board scope",
  );
  assert.equal(ok("board", { kind: "find", text: "feeds" }).result.counts["matches"], 1);
});

test("the cut note promises what view element shows further, so it holds after a cut id, name or type too", () => {
  const note = "… marks a cut text; view element shows free text and a link's label up to 1000 characters.";
  assert.equal(CUT_NOTE, note, "the graph outlines' cut note");
  const long = (c: string): string => c.repeat(300);
  const model: Model = {
    notation: "board",
    path: "boards/long.board",
    text: [
      { format: "structured-model", meta: { title: "Long", version: 1 }, version: 1 },
      { id: "n_note", kind: "node", type: "text", text: long("t"), x: 0, y: 0, width: 9, height: 9, z: "a" },
      { id: "n_odd", kind: "node", type: long("y"), x: 20, y: 0, width: 9, height: 9, z: "b" },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  };
  const overview = ok_(model);
  assert.equal(overview.lines.at(-1), note, "board overview: ends in the cut note");
  // the free text: cut in the overview, whole in view element
  assert.ok(overview.text.includes(`${"t".repeat(119)}…`) && !overview.text.includes("t".repeat(120)));
  const text = run(model, { kind: "element", id: "n_note" });
  assert.ok(text.ok && text.text.includes(`text: ${long("t")}`), "board element: the free text whole");
  // the type: cut in every view, view element included, which the note does not promise to show
  const type = run(model, { kind: "element", id: "n_odd" });
  assert.ok(type.ok && type.text.includes(`${"y".repeat(119)}…`) && !type.text.includes("y".repeat(120)));
  assert.ok(type.ok && type.text.split("\n").at(-1) === note, "board element: the same note, true there too");
});

test("a link without an id, which no view opens, gets a cut note that does not promise its label", () => {
  const note =
    "… marks a cut text; view element shows free text up to 1000 characters, no view more of a link's label.";
  const label = "l".repeat(300);
  for (const model of [
    {
      notation: "wardley",
      path: "maps/long.owm",
      text: `title Long\ncomponent Tea [0.5, 0.5]\ncomponent Cup [0.4, 0.4]\nTea->Cup; ${label}\n`,
    },
    {
      notation: "event-storming",
      path: "boards/long.storm",
      text: `event Order placed [0, 0]\nevent Order paid [100, 0]\nOrder placed -> Order paid; ${label}\n`,
    },
  ] satisfies Model[]) {
    const overview = ok_(model);
    assert.ok(overview.text.includes(`${"l".repeat(119)}…`), `${model.notation} overview: the label, cut`);
    assert.equal(overview.lines.at(-1), note, `${model.notation} overview: no promise for the label`);
  }
  const element = run(
    {
      notation: "wardley",
      path: "maps/long.owm",
      text: `component Tea [0.5, 0.5]\ncomponent Cup [0.4, 0.4]\nTea->Cup; ${label}\n`,
    },
    { kind: "element", id: "cmp_tea" },
  );
  assert.ok(element.ok && !element.text.includes("l".repeat(120)), "wardley element: the label stays cut");
  assert.ok(element.ok && element.text.split("\n").at(-1) === note, "wardley element: the same note");
});

test("board: a file its strict reader refuses still outlines, with the line it fails on", () => {
  const model: Model = { ...MODELS["board"]!, text: `${BOARD}\nnot a line of JSON` };
  const result = run(model, { kind: "overview" });
  assert.ok(result.ok, "board strict: outlines");
  assert.ok(result.ok && /^! board\/parse line \d+: /m.test(result.text), "board strict: names the line");
});

test("itemLine and linkLine cut every part at ITEM_TEXT_CAP, the free text at the cap given, the detail not", () => {
  // a canary past the cut of each part: the free text's after ELEMENT_TEXT_CAP, the element view's cap
  const k: Record<string, string> = {};
  const long = (part: string, free = false): string => {
    k[part] = canary();
    return `${part} ${"x".repeat(free ? ELEMENT_TEXT_CAP : ITEM_TEXT_CAP)}${k[part]}`;
  };
  // a detail is its producer's, of parts each cut there (a pattern, roles, a technology): passed whole, never cut
  // as a whole, so a long one of short parts keeps its last facts
  const detail = `pattern · ${Array.from({ length: 30 }, (_, i) => `fact ${i}`).join(" · ")}`;
  const item: Item = {
    id: long("id"),
    type: long("type"),
    name: long("name"),
    detail,
    text: long("text", true),
    on: long("on"),
    in: long("in"),
  };
  const link: Link = {
    id: long("link id"),
    from: long("from"),
    to: long("to"),
    label: long("label", true),
    detail,
    text: long("link text", true),
  };
  const part = (text: string | undefined): string => cut(text!, ITEM_TEXT_CAP);
  for (const cap of [ITEM_TEXT_CAP, ELEMENT_TEXT_CAP]) {
    const head = `${part(item.type)} ${part(item.id)} "${part(item.name)}" ${detail} on ${part(item.on)} in ${part(item.in)}`;
    // compared without a diff, which would print the canaries
    assert.ok(itemLine(item, cap, false) === head, `itemLine at ${cap}, without the text`);
    assert.ok(itemLine(item, cap) === `${head} · ${cut(item.text!, cap)}`, `itemLine at ${cap}`);
    assert.ok(
      linkLine(link, cap) ===
        `${part(link.id)}: ${part(link.from)} -> ${part(link.to)} (${cut(link.label!, cap)}) ${detail} · ${cut(link.text!, cap)}`,
      `linkLine at ${cap}`,
    );
    for (const line of [itemLine(item, cap), linkLine(link, cap)]) {
      for (const [name, c] of Object.entries(k)) {
        assert.ok(!canaryFragments(c).some((f) => line.includes(f)), `the ${name}'s text past its cut, at ${cap}`);
      }
    }
  }
});

// ── DMN ─────────────────────────────────────────────────────────────────────

test("dmn overview: the compact grid with hit policy, columns, rules and the requirements", () => {
  const { lines } = ok("dmn", { kind: "overview" });
  has(lines, 'decision credit-limit-check "Credit limit check" -> creditDecision: string', "dmn overview");
  has(lines, "  requires InputData_segment, InputData_order_value, InputData_overdue", "dmn overview");
  has(lines, "  table FIRST · 3 inputs · 1 output · rules 1-5", "dmn overview");
  has(
    lines,
    '  in Input_segment "Customer segment" customerSegment: string · values "blocked", "key-account", "standard"',
    "dmn overview",
  );
  has(
    lines,
    "  # id | Customer segment | Order value (EUR) | Overdue invoices => Credit decision · annotation",
    "dmn overview",
  );
  assert.ok(
    lines.some((l) => l.startsWith('  3 Rule_key_account | "key-account" | <= 50000 | - => "approve" · ')),
    "dmn overview: a row",
  );
});

test("dmn rules: a range of rows, and a cut that names where to go on", () => {
  const range = ok("dmn", { kind: "rules", from: 2, to: 3 });
  has(range.lines, "rules 2-3 of 5", "dmn rules");
  assert.ok(
    range.text.includes("Rule_too_many_overdue") && range.text.includes("Rule_key_account"),
    "dmn rules: the range",
  );
  assert.ok(
    !range.text.includes("Rule_blocked_customer") && !range.text.includes("Rule_manual_review"),
    "dmn rules: nothing outside",
  );
  assert.match(refused("dmn", { kind: "rules", from: 99 }, "outline/unknown"), /it has 5 \(1-5\)/);
  const cut = ok("dmn", { kind: "rules" }, 500);
  assert.equal(cut.result.truncated, true);
  const shown = cut.lines
    .map((l) => /^ {2}(\d+) Rule_/.exec(l)?.[1])
    .filter((n) => n !== undefined)
    .map(Number);
  assert.ok(shown.length > 0, "dmn rules: some rows fit");
  assert.match(
    cut.lines.at(-1)!,
    new RegExp(`^\\+${5 - shown.length} more rules \\(use view rules from ${shown.at(-1)! + 1}\\)$`),
  );
});

test("dmn element, around, scope and find", () => {
  const rule = ok("dmn", { kind: "element", id: "Rule_key_account" });
  has(
    rule.lines,
    'rule 3 Rule_key_account of decision credit-limit-check "Credit limit check" (FIRST)',
    "dmn element rule",
  );
  has(rule.lines, '  then Credit decision: "approve"', "dmn element rule");
  has(
    ok("dmn", { kind: "element", id: "Input_segment" }).lines,
    'of decision credit-limit-check "Credit limit check" -> creditDecision: string',
    "dmn element column",
  );
  const around = ok("dmn", { kind: "around", id: "credit-limit-check" });
  has(around.lines, "requirements (3):", "dmn around");
  has(around.lines, "  InputData_overdue -> credit-limit-check", "dmn around");
  const scope = ok("dmn", { kind: "scope", id: "credit-limit-check" });
  assert.equal(scope.lines.filter((l) => /^ {2}\d+ Rule_/.test(l)).length, 5, "dmn scope: the whole table");
  const find = ok("dmn", { kind: "find", text: "SEGMENT" });
  assert.ok(find.text.includes("InputData_segment") && find.text.includes("Input_segment"), "dmn find");
});

test("dmn element on a column whose id begins another column's id shows its own column", () => {
  // Input_order follows Input_order_value: a match by the id's prefix found the longer one first
  const prefixed: Model = {
    notation: "dmn",
    path: "processes/prefixed.dmn",
    text: DMN.replace('id="Input_overdue"', 'id="Input_order"'),
  };
  const shorter = run(prefixed, { kind: "element", id: "Input_order" });
  assert.ok(shorter.ok, "dmn element Input_order: answered");
  assert.equal(shorter.text.split("\n")[1], 'in Input_order "Overdue invoices" overdueInvoices: number');
  const longer = run(prefixed, { kind: "element", id: "Input_order_value" });
  assert.ok(
    longer.ok && longer.text.split("\n")[1]!.startsWith("in Input_order_value "),
    "dmn element Input_order_value",
  );
});

test("dmn element: a rule's cell of 300 characters shows whole, where the overview cuts it at 120", () => {
  const long = `"${"k".repeat(298)}"`;
  assert.equal(long.length, 300);
  const model: Model = {
    notation: "dmn",
    path: "processes/long-cell.dmn",
    text: DMN.replace('<text>"key-account"</text>', `<text>${long}</text>`),
  };
  const element = run(model, { kind: "element", id: "Rule_key_account" });
  assert.ok(element.ok, "dmn element Rule_key_account: answered");
  has(element.text.split("\n"), `  when Customer segment: ${long}`, "dmn element: the whole cell");
  const overview = run(model, { kind: "overview" });
  assert.ok(overview.ok && !overview.text.includes(long), "dmn overview: the cell is cut");
  assert.ok(
    overview.ok && overview.text.split("\n").some((l) => l.startsWith(`  3 Rule_key_account | ${long.slice(0, 119)}…`)),
    "dmn overview: cut at 120",
  );
});

/** the lines of `view` on the example decision whose key-account cell is a string literal of `length` characters */
function longCell(length: number, view: OutlineView = { kind: "element", id: "Rule_key_account" }): string[] {
  const cell = `"${"k".repeat(length - 2)}"`;
  assert.equal(cell.length, length);
  const result = run(
    {
      notation: "dmn",
      path: "processes/long-cell.dmn",
      text: DMN.replace('<text>"key-account"</text>', `<text>${cell}</text>`),
    },
    view,
  );
  assert.ok(result.ok, `dmn ${view.kind}, a cell of ${length}: answered`);
  return result.text.split("\n");
}

test("dmn element: a rule's cell of 1000 characters shows whole, one of 1001 is cut to 999 and the cut mark", () => {
  const whole = `"${"k".repeat(998)}"`;
  has(longCell(1000), `  when Customer segment: ${whole}`, "dmn element: a cell of 1000 characters, whole");
  has(longCell(1001), `  when Customer segment: "${"k".repeat(998)}…`, "dmn element: a cell of 1001 characters, cut");
});

test("dmn element: a rule's cut note names the element view's 1000 characters and sends to no other view", () => {
  const element = longCell(1001);
  assert.equal(
    element.at(-1),
    "… marks text cut: a cell or the text at 1000 characters, an id, a name or a label sooner.",
    "dmn element: the rule's cut note",
  );
  assert.ok(!element.some((line) => line.includes("view element")), "dmn element: no pointer to the view it is");
  // the overview cuts the same cell at 120 and points to view element on the rule, which shows more
  const note = "… marks a cut text; view element on a rule shows its cells and text up to 1000 characters.";
  assert.equal(longCell(1001, { kind: "overview" }).at(-1), note, "dmn overview: the cut note");
  // a decision's element view cuts a long name as every view does: its note promises nothing more of it
  const longName: Model = {
    notation: "dmn",
    path: "processes/long-name.dmn",
    text: DMN.replace(
      'id="credit-limit-check" name="Credit limit check"',
      `id="credit-limit-check" name="${"n".repeat(300)}"`,
    ),
  };
  const named = run(longName, { kind: "overview" });
  assert.ok(named.ok && named.text.includes(`${"n".repeat(119)}…`), "dmn overview: the name, cut");
  const decision = run(longName, { kind: "element", id: "credit-limit-check" });
  assert.ok(decision.ok && !decision.text.includes("n".repeat(120)), "dmn element: the name, cut there too");
  assert.equal(decision.ok && decision.text.split("\n").at(-1), note, "dmn element: the note, true there too");
  assert.ok(!longCell(1000).some((line) => line.startsWith("… marks")), "dmn element: nothing cut, no note");
});

/** a decision with what is no table: a knowledge source, a business knowledge model, their requirements, part of it drawn */
const DRD = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" id="Definitions_credit" name="Credit" namespace="http://example.com/credit">
  <inputData id="InputData_amount" name="Amount">
    <variable id="Variable_amount" name="amount" typeRef="number" />
  </inputData>
  <inputData id="InputData_region" name="Region">
    <variable id="Variable_region" name="region" />
  </inputData>
  <knowledgeSource id="Source_policy" name="Credit policy">
    <authorityRequirement id="AuthorityRequirement_region_policy"><requiredInput href="#InputData_region" /></authorityRequirement>
  </knowledgeSource>
  <businessKnowledgeModel id="Bkm_score" name="Risk score">
    <variable id="Variable_score" name="riskScore" />
    <authorityRequirement id="AuthorityRequirement_policy_score"><requiredAuthority href="#Source_policy" /></authorityRequirement>
  </businessKnowledgeModel>
  <decision id="limit" name="Credit limit">
    <variable id="Variable_limit" name="limit" typeRef="number" />
    <informationRequirement id="InformationRequirement_amount"><requiredInput href="#InputData_amount" /></informationRequirement>
    <knowledgeRequirement id="KnowledgeRequirement_score"><requiredKnowledge href="#Bkm_score" /></knowledgeRequirement>
    <authorityRequirement id="AuthorityRequirement_policy_limit"><requiredAuthority href="#Source_policy" /></authorityRequirement>
    <decisionTable id="DecisionTable_limit" hitPolicy="FIRST">
      <input id="Input_amount" label="Amount">
        <inputExpression id="InputExpression_amount" typeRef="number"><text>amount</text></inputExpression>
      </input>
      <output id="Output_limit" name="limit" typeRef="number" />
      <rule id="Rule_small">
        <inputEntry id="UnaryTests_small"><text>&lt; 1000</text></inputEntry>
        <outputEntry id="LiteralExpression_small"><text>1000</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
  <dmndi:DMNDI>
    <dmndi:DMNDiagram id="DMNDiagram_credit">
      <dmndi:DMNShape id="DMNShape_limit" dmnElementRef="limit"><dc:Bounds height="80" width="180" x="160" y="100" /></dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_amount" dmnElementRef="InputData_amount"><dc:Bounds height="45" width="125" x="100" y="300" /></dmndi:DMNShape>
      <dmndi:DMNShape id="DMNShape_policy" dmnElementRef="Source_policy"><dc:Bounds height="63" width="100" x="400" y="100" /></dmndi:DMNShape>
      <dmndi:DMNEdge id="DMNEdge_amount" dmnElementRef="InformationRequirement_amount"><di:waypoint x="160" y="300" /><di:waypoint x="250" y="180" /></dmndi:DMNEdge>
      <dmndi:DMNEdge id="DMNEdge_policy_limit" dmnElementRef="AuthorityRequirement_policy_limit"><di:waypoint x="400" y="130" /><di:waypoint x="340" y="140" /></dmndi:DMNEdge>
    </dmndi:DMNDiagram>
  </dmndi:DMNDI>
</definitions>`;

const drd: Model = { notation: "dmn", path: "processes/credit.dmn", text: DRD };

test("dmn: knowledge sources and business knowledge models, read with their requirements", () => {
  const overview = run(drd, { kind: "overview" });
  assert.ok(overview.ok, "dmn drd overview: answered");
  const lines = overview.text.split("\n");
  assert.equal(
    lines[0],
    "processes/credit.dmn · DMN · 1 decision, 2 input data, 1 knowledge source, 1 business knowledge model, 1 rule",
  );
  assert.deepEqual(overview.counts, {
    decisions: 1,
    inputData: 2,
    knowledgeSources: 1,
    businessKnowledgeModels: 1,
    rules: 1,
  });
  has(lines, "knowledge sources (1):", "dmn drd overview");
  has(
    lines,
    '  knowledgeSource Source_policy "Credit policy" · authority InputData_region · authority for limit, Bkm_score · requirements not drawn: InputData_region',
    "dmn drd overview: the knowledge source",
  );
  has(lines, "business knowledge models (1):", "dmn drd overview");
  has(
    lines,
    '  businessKnowledgeModel Bkm_score "Risk score" · invoked by limit · authority Source_policy · not drawn · requirements not drawn: Source_policy',
    "dmn drd overview: the BKM",
  );
  has(lines, "  invokes Bkm_score", "dmn drd overview: the decision's knowledge requirement");
  has(lines, "  authority Source_policy", "dmn drd overview: the decision's authority requirement");
  has(lines, "  requirements not drawn: Bkm_score", "dmn drd overview: the decision's undrawn requirement");
  has(
    lines,
    '  inputData InputData_region "Region" region: Any · authority for Source_policy · not drawn',
    "dmn drd overview: an input data that informs a knowledge source",
  );

  const element = run(drd, { kind: "element", id: "Source_policy" });
  assert.ok(element.ok && element.text.split("\n")[1]!.startsWith("knowledgeSource Source_policy "), "element");
  const byName = run(drd, { kind: "element", id: "Risk score" });
  assert.ok(byName.ok && byName.text.split("\n")[1]!.startsWith("businessKnowledgeModel Bkm_score "), "by name");
  const around = run(drd, { kind: "around", id: "Source_policy" });
  assert.ok(around.ok, "dmn drd around: answered");
  const aroundLines = around.text.split("\n");
  has(aroundLines, "around Source_policy, depth 1: 3 neighbours", "dmn drd around");
  has(aroundLines, "  InputData_region -> Source_policy (authority) · not drawn", "dmn drd around");
  has(aroundLines, "  Source_policy -> limit (authority)", "dmn drd around");
  const find = run(drd, { kind: "find", text: "knowledge" });
  assert.ok(
    find.ok &&
      find.text.includes("knowledgeSource Source_policy") &&
      find.text.includes("businessKnowledgeModel Bkm_score"),
    "dmn drd find: by type",
  );
  const scope = run(drd, { kind: "scope", id: "Bkm_score" });
  assert.ok(scope.ok && scope.text.includes("holds nothing"), "dmn drd scope");
});

test("dmn: without a diagram one line says so, and no element is flagged on its own", () => {
  const bare: Model = { ...drd, text: DRD.replace(/\s*<dmndi:DMNDI>[\s\S]*<\/dmndi:DMNDI>/, "") };
  const overview = run(bare, { kind: "overview" });
  assert.ok(overview.ok, "dmn bare overview: answered");
  assert.ok(overview.text.includes("no diagram: nothing in this file is drawn"), "dmn bare: the diagram line");
  assert.ok(!overview.text.includes("not drawn"), "dmn bare: no flag per element");
  // the example draws everything: no flag at all
  assert.ok(!ok("dmn", { kind: "overview" }).text.includes("drawn"), "dmn example: nothing flagged");
});

// ── Markdown ────────────────────────────────────────────────────────────────

test("markdown overview: the section tree with ids, headings, line ranges and fences", () => {
  const { lines } = ok("markdown", { kind: "overview" });
  has(lines, "sections (4):", "markdown overview");
  has(lines, "  s0 (before the first heading) · lines 1-2", "markdown overview");
  assert.ok(
    lines.some((l) => /^ {2}s1 # Guide · lines 3-\d+$/.test(l)),
    "markdown overview: s1",
  );
  assert.ok(
    lines.some((l) => /^ {4}s2 ## Install · lines 6-\d+ · 1 fence mermaid$/.test(l)),
    "markdown overview: s2 nested",
  );
  assert.ok(!lines.some((l) => l.includes("flowchart")), "markdown overview: no file text");
});

test("markdown section: the section's text as written, paged within SECTION_PAGE", () => {
  const install = ok("markdown", { kind: "section", id: "Install" });
  assert.match(install.lines[1]!, /^s2 ## Install · lines 6-\d+ · page 1 of 1$/);
  assert.equal(
    install.lines.slice(2).join("\n"),
    "## Install\nRun it.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
    "markdown section: text as written",
  );
  assert.equal(install.result.counts["pages"], 1);

  const first = ok("markdown", { kind: "section", id: "s3" });
  const pages = first.result.counts["pages"]!;
  assert.ok(pages >= 3, "markdown section: a long section has pages");
  assert.match(
    first.lines[1]!,
    new RegExp(`^s3 ## Use · lines \\d+-\\d+ · page 1 of ${pages} \\(next: view section s3 page 2\\)$`),
  );
  let joined = "";
  for (let page = 1; page <= pages; page++) {
    const { text, result } = ok("markdown", { kind: "section", id: "s3", page });
    assert.ok(utf8Bytes(text) <= SECTION_PAGE, `markdown section page ${page}: within SECTION_PAGE`);
    assert.equal(result.truncated, false);
    joined += text.slice(text.indexOf("\n", text.indexOf("\n") + 1) + 1);
  }
  assert.ok(
    GUIDE.endsWith(`${joined}\n`) && joined.startsWith("## Use\nLine 0:"),
    "markdown section: the pages put together are the section",
  );
  assert.match(
    refused("markdown", { kind: "section", id: "s3", page: pages + 1 }, "outline/unknown"),
    new RegExp(`it has ${pages}\\.$`),
  );
});

test("markdown section keeps a CRLF document's line breaks, so a page part is an exact find", () => {
  const crlf: Model = { notation: "markdown", path: "docs/crlf.md", text: "# A\r\nfirst\r\n\r\n## B\r\nsecond\r\n" };
  const result = run(crlf, { kind: "section", id: "s2" });
  assert.ok(
    result.ok &&
      result.text.endsWith("\n## B\r\nsecond") &&
      crlf.text.includes(result.text.split("\n").slice(2).join("\n")),
  );
});

test("markdown element, scope, around and find", () => {
  const element = ok("markdown", { kind: "element", id: "s2" });
  has(element.lines, "in s1 # Guide", "markdown element");
  has(element.lines, "view section s2 shows its text (1 page)", "markdown element");
  assert.ok(
    element.lines.some((l) => /^fence lines \d+-\d+ mermaid$/.test(l)),
    "markdown element: fence",
  );
  const scope = ok("markdown", { kind: "scope", id: "s1" });
  has(scope.lines, "holds (2):", "markdown scope");
  const around = ok("markdown", { kind: "around", id: "s2" });
  assert.ok(around.text.includes("s1 #") && around.text.includes("s3 ##"), "markdown around");
  const find = ok("markdown", { kind: "find", text: "inst" });
  assert.equal(find.result.counts["matches"], 1);
});

// ── refusals ────────────────────────────────────────────────────────────────

test("BPMN and an unknown notation are refused as outline/not-supported", () => {
  const bpmn = outline({
    notation: "bpmn",
    path: "processes/order-to-cash.bpmn",
    text: BPMN,
    view: { kind: "overview" },
  });
  assert.ok(!bpmn.ok && bpmn.code === "outline/not-supported", "bpmn: not supported here");
  assert.ok(!bpmn.ok && !bpmn.message.includes("<"), "bpmn: no file text");
  const unknown = outline({ notation: "visio", path: "x.vsdx", text: "", view: { kind: "overview" } });
  assert.ok(!unknown.ok && unknown.code === "outline/not-supported", "visio: not supported");
});

test("a view that does not apply to the notation is refused as outline/view-not-supported", () => {
  for (const key of ["wardley", "storm", "tt", "cm", "vc", "board", "markdown"])
    refused(key, { kind: "rules" }, "outline/view-not-supported");
  for (const key of ["wardley", "storm", "tt", "cm", "vc", "board", "dmn"])
    refused(key, { kind: "section", id: "s0" }, "outline/view-not-supported");
});

test('a refusal names the notation with "a" or "an" as it is spoken: an Event Storming, a Wardley Map', () => {
  const section = { kind: "section", id: "s0" } as const;
  assert.match(refused("storm", section, "outline/view-not-supported"), /is an Event Storming\.$/);
  assert.match(refused("storm", { kind: "rules" }, "outline/view-not-supported"), /is an Event Storming\.$/);
  assert.match(refused("wardley", section, "outline/view-not-supported"), /is a Wardley Map\.$/);
  for (const key of ["wardley", "storm", "tt", "cm", "vc", "board"]) {
    for (const view of [section, { kind: "rules" } as const]) {
      assert.doesNotMatch(refused(key, view, "outline/view-not-supported"), /\ba [AEIOU]/, `${key} ${view.kind}`);
    }
  }
  // every label and noun of the registry: a new notation fails here until its article is checked
  const spoken: Record<string, string> = {
    "BPMN 2.0": "a",
    process: "a",
    DMN: "a",
    decision: "a",
    "Wardley Map": "a",
    "Team Topology": "a",
    "Event Storming": "an",
    "Event Storming board": "an",
    "Context Map": "a",
    "Value Chain": "a",
    Markdown: "a",
    document: "a",
    Board: "a",
    board: "a",
  };
  for (const n of NOTATIONS) {
    for (const phrase of [n.label, n.noun.singular]) {
      assert.equal(withArticle(phrase), `${spoken[phrase] ?? "(not listed)"} ${phrase}`, `${n.id}: ${phrase}`);
    }
  }
});

test("an unknown id is refused with the closest ids only; an ambiguous name with the ids it names", () => {
  for (const key of Object.keys(MODELS)) {
    for (const kind of ["element", "around", "scope"] as const) {
      const message = refused(key, { kind, id: "zz-nothing-like-it" }, "outline/unknown");
      assert.ok(message.includes("Use view find"), `${key} ${kind}: points to find`);
    }
  }
  const unknown = refused("wardley", { kind: "element", id: "Ketle" }, "outline/unknown");
  assert.ok(
    unknown.includes("cmp_kettle") && !unknown.includes("evo") && !unknown.includes('"Kettle"'),
    "wardley unknown: ids only",
  );
  const ambiguous = refused("wardley", { kind: "element", id: "Kettle" }, "outline/ambiguous");
  assert.equal(ambiguous, '"Kettle" names 2 elements in maps/tea.owm: cmp_kettle, pipeline_kettle. Pass one id.');
  assert.match(
    refused("storm", { kind: "element", id: "order" }, "outline/ambiguous"),
    /: agg_order, agg_order_2\. Pass one id\.$/,
  );
});

test("a file that does not read is refused as outline/unreadable with a rule id and a line", () => {
  const cases: Array<[string, Model]> = [
    ["json", { notation: "context-map", path: "maps/a.cm.json", text: '{\n  "contexts": [\n    { "id": }\n  ]\n}\n' }],
    ["xml", { notation: "dmn", path: "processes/a.dmn", text: "<definitions>\n  <decision id='d'>\n</definitions>\n" }],
    ["root", { notation: "dmn", path: "processes/b.dmn", text: "<other/>" }],
    ["shape", { notation: "value-chain", path: "chains/a.vc.json", text: "[1, 2]" }],
  ];
  for (const [name, model] of cases) {
    const result = run(model, { kind: "overview" });
    assert.ok(!result.ok && result.code === "outline/unreadable", `${name}: unreadable`);
    assert.ok(!result.ok && result.message.startsWith(`${model.path} does not read as a `), `${name}: names the path`);
    assert.ok(
      !result.ok && /: [a-z-]+\/[\w-]+ line \d+\. Run validate for the findings\.$/.test(result.message),
      `${name}: rule and line`,
    );
  }
  const json = run(cases[0]![1], { kind: "overview" });
  assert.ok(!json.ok && json.message.includes(": json/parse line 3."), "json: the line the error is on");
});

test("the JSON error locator agrees with JSON.parse on what is JSON and on where it stops", () => {
  const seeds = [CM, VC, TT, '{"a":[1,-2.5e3,true,false,null,"\\u00e9\\n"],"b":{}}', "[]", '"x"', "0"];
  const junk = ["", "}", "]", ",", ":", '"', "\\", "x", "01", "1.", "-", "tru", "\u0001", "\n", "{", "["];
  let state = 7;
  const random = (n: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % n;
  };
  for (let round = 0; round < 3000; round++) {
    const seed = seeds[random(seeds.length)]!;
    const at = random(seed.length + 1);
    const text = seed.slice(0, at) + junk[random(junk.length)]! + seed.slice(at + random(4));
    let parses = true;
    let position: number | undefined;
    try {
      JSON.parse(text);
    } catch (error) {
      parses = false;
      const found = /\bposition (\d+)\b/.exec(error instanceof Error ? error.message : "");
      position = found ? Number(found[1]) : undefined;
    }
    const offset = jsonErrorOffset(text);
    assert.equal(offset === -1, parses, `round ${round}: JSON or not`);
    if (position !== undefined) assert.equal(offset, position, `round ${round}: where it stops`);
  }
  assert.equal(jsonErrorOffset("[".repeat(200_000)), 200_000, "deep nesting does not exhaust the stack");
});
