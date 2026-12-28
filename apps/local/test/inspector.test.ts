/**
 * designIQ local as a client designIQ did not write sees it: the MCP Inspector's CLI
 * (test/inspector.ts), which starts the server from source in the mcpb kind for every question
 * and answers with the result as it crossed the wire and an exit code of its own. The other suites
 * drive the server through test/mcp-session.ts, designIQ's own reading of the protocol; here a
 * client that knows nothing of designIQ has to
 *
 * - finish the handshake and list the tools, each input a JSON Schema that compiles and that no
 *   shipping client is known to refuse (the Inspector's --strict);
 * - find the modeler behind each tool that opens one and behind the app-only ones, which its host
 *   keeps from the model, and behind no other: the resource read, its MIME type, and no CSP,
 *   permission or origin asked of the host;
 * - read, try (dryRun) and change a Context Map, and get a refusal as isError with the words that
 *   say what to do instead;
 * - make a board from nothing, with two models in a group, an arrow and a note, find it valid and
 *   read it back;
 * - add a step and its org unit to a value chain, find it valid and in order (repair changes
 *   nothing), and have a crowded one tidied;
 * - add a team that uses the platform to a team topology, find it valid and in order, and be told
 *   why two teams cannot be connected and what a person has to do first, which then works;
 * - connect two teams inside a platform drawn around them, and be told why tidy leaves such a
 *   drawing to a person.
 *
 * The change to the map is that of check N1 of docs/local-designiq-phase-2.md, the board is that of
 * check N2, the change to the value chain that of check N3, the one to the team topology that of
 * check N4. Check N7 is held here on all four: no answer carries a coordinate, a size, a waypoint or
 * a piece of the file's JSON. The map, a second board, a second value chain and two more team
 * topologies, there before, are drawn with numbers that occur nowhere else (the topologies with
 * coordinates that do), so one that reaches an answer is seen whatever is written around it. The
 * numbers of N2's own board and of N3's and N4's are small, a 0 among them, which "0 errors" says
 * too: they are checked from 10 on.
 *
 * A run costs a process of the Inspector and one of the server, about 1.5 s: all but those that
 * need a change before them start before the first test, a few at once, and the tests read their
 * answers. Not in test:portable: on Windows it would add forty starts of a client on the SDK
 * transport test/mcp-session.ts already runs there, and no line of the server that behaves another
 * way.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import type { JsonSchemaType, Tool } from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";

import { SERVER_NAME, SERVER_TITLE } from "../src/domain/names.ts";
import { type Cli, type CliAnswer, endsInOrder, inspectorCli, sourceServer } from "./inspector.ts";
import { APP_ONLY, exampleWithFixtures, FILE_SYNTAX, OPEN_TOOLS, widgetFixture } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

// a run that is ended (Ctrl+C, a timeout) leaves no process and no folder behind
endsInOrder(1);

const MAP = "processes/conference.cm.json";
/** N2's board, which the server makes */
const BOARD = "processes/ueberblick.board";
/** a board that is there before */
const OVERVIEW = "processes/overview.board";
/** N3's value chain */
const CHAIN = "processes/porter.vc.json";
/** the same one drawn elsewhere, larger, and with Outbound Logistics pushed onto Operations */
const CROWDED = "processes/crowded.vc.json";
/** N4's team topology */
const TEAMS = "processes/sample.tt";
/** the same one drawn elsewhere; not larger, as the glyph of a new interaction has one size and has to span the gap */
const SHIFTED = "processes/shifted.tt";
/** N4's, after a person made the room its refusal asks for */
const ROOM = "processes/room.tt";
/** the one drawn elsewhere, its platform taller and drawn around two teams of its own, Runtime and Delivery */
const GROUPED = "processes/grouped.tt";
const [PROCESS, DECISION] = ["processes/order-to-cash.bpmn", "processes/credit-limit-check.dmn"];

interface Point {
  x: number;
  y: number;
}
interface Rect extends Point {
  width: number;
  height: number;
}
interface Box {
  position: Point;
  size: { width: number; height: number };
}
interface ContextMap {
  contexts: (Box & { id: string; label: string })[];
  relationships: { id: string; from: string; to: string }[];
}
type Side = "top" | "right" | "bottom" | "left";
interface BoardNode extends Rect {
  kind: "node";
  id: string;
  type: string;
  file?: string;
  text?: string;
  color?: string;
  /** the group it lies in, whose corner its x and y count from */
  parent?: string;
}
interface BoardArrow {
  kind: "edge";
  id: string;
  label?: string;
  source: string;
  target: string;
  sourceHandle: Side;
  targetHandle: Side;
}
type BoardElement = BoardNode | BoardArrow;
interface ChainElement {
  id: string;
  elementType: "step" | "orgUnit";
  name: string;
  bounds: Rect;
}
interface ChainConnection {
  id: string;
  connectionType: "sequence" | "hierarchy" | "assignment";
  source: string;
  target: string;
  waypoints: Point[];
}
interface ValueChain {
  elements: ChainElement[];
  connections: ChainConnection[];
}

type Placed = Box & { id: string };
type Team = Placed & { type: string; label: string };
interface TeamTopology {
  nodes: Team[];
  interactions: (Placed & { mode: string })[];
  flows: Placed[];
  annotations: (Placed & { attachedTo?: string })[];
}

const read = (content: string, path: string): string => readFileSync(join(content, path), "utf8");
const mapOf = (content: string): string => read(content, MAP);
/** a board's file: an object a line, the header first */
const linesOf = (file: string): unknown[] =>
  file
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as unknown);
const elementsOf = (file: string): BoardElement[] => linesOf(file).slice(1) as BoardElement[];

const topologyOf = (content: string, path: string): TeamTopology => JSON.parse(read(content, path)) as TeamTopology;

/** a point of a drawing that is three times as large and off its origin */
const farOff = ({ x, y }: Point): Point => ({ x: 3 * x + 1007, y: 3 * y + 2003 });

/**
 * a content folder whose Context Map, whose board, whose second value chain and whose second and third team topology
 * have coordinates that occur nowhere else, the first three sizes too: the map's are 3 xxx, 7 xxx, 2x7 and 1x3, the
 * topologies' 3 xxx and 7 xxx, the other two are drawn farOff, none of their numbers below 96
 */
function folder(): string {
  const content = exampleWithFixtures();
  const map = JSON.parse(mapOf(content)) as ContextMap;
  map.contexts.forEach((c, i) => {
    c.position = { x: c.position.x + 3007, y: c.position.y + 7003 };
    c.size = { width: 207 + 10 * i, height: 113 + 10 * i };
  });
  writeFileSync(join(content, MAP), JSON.stringify(map, null, 2));
  const board = read(content, OVERVIEW);
  const drawn = elementsOf(board).map((e) => {
    if (e.kind !== "node") return e;
    const corner = e.parent === undefined ? farOff(e) : { x: 3 * e.x, y: 3 * e.y };
    return { ...e, ...corner, width: 3 * e.width, height: 3 * e.height };
  });
  const lines = [linesOf(board)[0], ...drawn].map((line) => `${JSON.stringify(line)}\n`);
  writeFileSync(join(content, OVERVIEW), lines.join(""));
  const chain = JSON.parse(read(content, CHAIN)) as ValueChain;
  for (const { id, bounds } of chain.elements) {
    Object.assign(bounds, farOff(bounds), { width: 3 * bounds.width, height: 3 * bounds.height });
    if (id === "step-outbound") bounds.x -= 303;
  }
  for (const c of chain.connections) c.waypoints = c.waypoints.map(farOff);
  writeFileSync(join(content, CROWDED), `${JSON.stringify(chain, null, 2)}\n`);
  const teams = topologyOf(content, TEAMS);
  for (const e of [...teams.nodes, ...teams.interactions, ...teams.flows, ...teams.annotations])
    e.position = { x: e.position.x + 3007, y: e.position.y + 7003 };
  writeFileSync(join(content, SHIFTED), `${JSON.stringify(teams, null, 2)}\n`);
  const platform = teams.nodes.find((t) => t.id === "team_platform")!;
  const { x, y } = platform.position;
  platform.size.height = 263;
  const inside = { type: "platform", size: { width: 217, height: 94 } };
  teams.nodes.push(
    { ...inside, id: "team_runtime", label: "Runtime", position: { x: x + 33, y: y + 143 } },
    { ...inside, id: "team_delivery", label: "Delivery", position: { x: x + 312, y: y + 143 } },
  );
  teams.nodes.sort((a, b) => (a.id < b.id ? -1 : 1));
  writeFileSync(join(content, GROUPED), `${JSON.stringify(teams, null, 2)}\n`);
  return content;
}

// ── the runs ────────────────────────────────────────────────────────────────

/** at most this many runs at once: the test runner has files of its own beside this one */
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
/** `cli`, waiting for its turn */
const inTurn =
  (cli: Cli): Cli =>
  async (...args) => {
    if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await cli(...args);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };

const clientOf = (content: string): Cli => {
  const dir = tempDir("designiq-inspector-");
  return inTurn(inspectorCli(sourceServer(content, dir, widgetFixture()), dir));
};
const tool = (cli: Cli, name: string, args: Record<string, unknown>): Promise<CliAnswer> =>
  cli("--method", "tools/call", "--tool-name", name, "--tool-args-json", JSON.stringify(args), "--format", "json");

/** N1's change: Payments, downstream of Submission Handling, behind an ACL */
const PAYMENTS = [
  { op: "add", kind: "generic", name: "Payments", as: "$payments" },
  {
    op: "connect",
    pattern: "customer-supplier",
    upstream: "ctx_submission",
    downstream: "$payments",
    set: { downstreamRoles: ["ACL"] },
  },
];
/** N1's refusal: CfP Management and Submission Handling have a relationship already */
const SECOND = [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }];

const NOTE = "Limit mit der Buchhaltung klären";
/** N2's change to its empty board: a group with a process and a decision, an arrow between them, a yellow note below */
const ORDER = [
  { op: "add", kind: "group", name: "Auftrag", as: "$order" },
  { op: "add", kind: "model", file: PROCESS, in: "$order", as: "$process" },
  { op: "add", kind: "model", file: DECISION, in: "$order", as: "$decision" },
  { op: "connect", source: "$process", target: "$decision", label: "entscheidet" },
  { op: "add", kind: "note", text: NOTE, below: "$order", set: { color: "amber" } },
];
/** N2's refusal */
const ITSELF = [{ op: "add", kind: "model", file: BOARD }];
/** a third model in the other board's group, which grows over the note and the image beside it */
const THIRD = [{ op: "add", kind: "model", file: "processes/tea.owm", in: "n_group_order" }];
/** right of the storm lies the invoice process */
const TAKEN = [{ op: "move", ids: ["n_note_ask_finance_about_the"], rightOf: "n_order_to_cash_event_storming" }];

/** N3's change: Returns after Service, done by Kundendienst */
const RETURNS = [
  { op: "add", kind: "step", name: "Returns", after: "step-service", as: "$returns" },
  { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
];
/** a step inside the other value chain, which pushes Service on */
const QUALITY = [{ op: "add", kind: "step", name: "Quality", after: "step-marketing" }];
/** Operations has two sub-steps */
const PARENT = [{ op: "remove", ids: ["step-operations"] }];

/** N4's change: Payments, a stream-aligned team that uses the platform as a service */
const USES = [
  { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
  { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
];
/** what the engine drew for it, wherever the topology lies */
const USES_DRAWN = [
  "placed team_payments as the next column, right of team_fraud, the first slot that parts no seated pair",
  "widened team_platform to reach team_payments",
  "pushed ann_fraud_handover below team_platform",
  "seated int_platform_payments on team_payments and team_platform",
];
/** N4's refusal: Product Discovery stands between Test Automation and Checkout */
const COACHES = [{ op: "connect", mode: "facilitating", between: ["team_test_automation", "team_checkout"] }];
/** Checkout works with Fraud Detection */
const PARTS = [{ op: "move", ids: ["team_fraud"], leftOf: "team_test_automation" }];
/** the two teams inside the platform work together */
const TOGETHER = [{ op: "connect", mode: "collaboration", between: ["team_runtime", "team_delivery"] }];

/** read and refused, never changed */
const kept = folder();
/** changed by the real edits */
const changed = folder();
const original = mapOf(kept);
const overview = read(kept, OVERVIEW);
const [porter, crowded] = [read(kept, CHAIN), read(kept, CROWDED)];
const [shop, shifted, grouped] = [read(kept, TEAMS), read(kept, SHIFTED), read(kept, GROUPED)];
const [onKept, onChanged] = [clientOf(kept), clientOf(changed)];

const runs = {
  initialize: onKept("--method", "initialize", "--format", "json"),
  tools: onKept("--method", "tools/list", "--advertise-apps", "--strict", "--format", "json"),
  apps: onKept("--method", "tools/list", "--advertise-apps", "--app-info"),
  overview: tool(onKept, "get_outline", { path: MAP }),
  element: tool(onKept, "get_outline", { path: MAP, view: { kind: "element", id: "ctx_submission" } }),
  dryRun: tool(onKept, "edit_model", { path: MAP, ops: PAYMENTS, dryRun: true }),
  textLane: tool(onKept, "edit_text", { path: MAP, find: "User Access", replace: "Access" }),
  second: tool(onKept, "edit_model", { path: MAP, ops: SECOND }),
  edit: tool(onChanged, "edit_model", { path: MAP, ops: PAYMENTS }),
  create: tool(onChanged, "create_model", { path: BOARD, title: "Überblick" }),
  third: tool(onChanged, "edit_model", { path: OVERVIEW, ops: THIRD }),
  taken: tool(onKept, "edit_model", { path: OVERVIEW, ops: TAKEN }),
  returns: tool(onChanged, "edit_model", { path: CHAIN, ops: RETURNS }),
  operations: tool(onKept, "get_outline", { path: CROWDED, view: { kind: "element", id: "step-operations" } }),
  quality: tool(onKept, "edit_model", { path: CROWDED, ops: QUALITY, dryRun: true }),
  parent: tool(onKept, "edit_model", { path: CROWDED, ops: PARENT }),
  tidy: tool(onChanged, "layout_model", { path: CROWDED, mode: "tidy" }),
  uses: tool(onChanged, "edit_model", { path: TEAMS, ops: USES }),
  fraud: tool(onKept, "get_outline", { path: SHIFTED, view: { kind: "element", id: "team_fraud" } }),
  shiftedUses: tool(onKept, "edit_model", { path: SHIFTED, ops: USES, dryRun: true }),
  parts: tool(onKept, "edit_model", { path: SHIFTED, ops: PARTS }),
  together: tool(onChanged, "edit_model", { path: GROUPED, ops: TOGETHER }),
};
const payments = runs.edit.then(() =>
  tool(onChanged, "get_outline", { path: MAP, view: { kind: "element", id: "ctx_payments" } }),
);
const order = runs.create.then(() => tool(onChanged, "edit_model", { path: BOARD, ops: ORDER }));
/** N2's board as the edit left it, read before anything is asked of it; empty if there is none, which a test tells */
const made = order.then(() => (existsSync(join(changed, BOARD)) ? read(changed, BOARD) : ""));
const onMade = {
  outline: made.then(() => tool(onChanged, "get_outline", { path: BOARD })),
  validate: made.then(() => tool(onChanged, "validate", { path: BOARD })),
  itself: made.then(() => tool(onChanged, "edit_model", { path: BOARD, ops: ITSELF })),
};
const group = runs.third.then(() =>
  tool(onChanged, "get_outline", { path: OVERVIEW, view: { kind: "element", id: "n_group_order" } }),
);
/** N3's value chain as the edit left it */
const extended = runs.returns.then(() => read(changed, CHAIN));
const onExtended = {
  outline: extended.then(() => tool(onChanged, "get_outline", { path: CHAIN })),
  validate: extended.then(() => tool(onChanged, "validate", { path: CHAIN })),
  repair: extended.then(() => tool(onChanged, "layout_model", { path: CHAIN, mode: "repair" })),
};

/** N4's team topology as the edit left it */
const served = runs.uses.then(() => read(changed, TEAMS));
const onServed = {
  outline: served.then(() => tool(onChanged, "get_outline", { path: TEAMS })),
  validate: served.then(() => tool(onChanged, "validate", { path: TEAMS })),
  repair: served.then(() => tool(onChanged, "layout_model", { path: TEAMS, mode: "repair" })),
  coaches: served.then(() => tool(onChanged, "edit_model", { path: TEAMS, ops: COACHES })),
};
/**
 * the room a person makes for it: Test Automation above both columns, its glyph on the gap to Discovery again and the
 * flow further up, off Test Automation
 */
const roomMade = served.then((file) => {
  const teams = JSON.parse(file) as TeamTopology;
  const put = (id: string, { x, y, width, height }: Rect): void => {
    const e = [...teams.nodes, ...teams.interactions, ...teams.flows].find((e) => e.id === id)!;
    Object.assign(e, { position: { x, y }, size: { width, height } });
  };
  put("flow_main", { x: 60, y: -80, width: 980, height: 56 });
  put("team_test_automation", { x: 240, y: 22, width: 560, height: 120 });
  put("int_testing_discovery", { x: 318, y: 130, width: 84, height: 84 });
  writeFileSync(join(changed, ROOM), `${JSON.stringify(teams, null, 2)}\n`);
  return teams;
});
const coached = roomMade.then(() => tool(onChanged, "edit_model", { path: ROOM, ops: COACHES }));
const redrawn = runs.uses.then(() => tool(onChanged, "layout_model", { path: SHIFTED, mode: "redraw" }));

/** the platform with teams inside, as the edit left it */
const joined = runs.together.then(() => read(changed, GROUPED));
const onJoined = {
  outline: joined.then(() => tool(onChanged, "get_outline", { path: GROUPED })),
  validate: joined.then(() => tool(onChanged, "validate", { path: GROUPED })),
  tidy: joined.then(() => tool(onChanged, "layout_model", { path: GROUPED, mode: "tidy" })),
};

// ── what an answer says ─────────────────────────────────────────────────────

interface ToolResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
}

/** the JSON a run printed, once it ended with `status` */
function answered<T>(run: CliAnswer, status = 0): T {
  assert.equal(run.status, status, `the Inspector's exit code, after:\n${run.stderr.slice(-2000)}`);
  return JSON.parse(run.stdout) as T;
}
const resultOf = (run: CliAnswer, status = 0): ToolResult => answered<{ result: ToolResult }>(run, status).result;
const textOf = (result: ToolResult): string => result.content.map((c) => c.text ?? "").join("\n");
/** all a refusal says, but for the line that names the folder */
const refusalOf = (result: ToolResult): string => textOf(result).replace(/\nFolder: .+$/, "");
/** what an edit says it did, and what it has to say besides */
const reportOf = ({ structuredContent }: ToolResult): unknown => {
  const { created, changed, renamed, removed, warnings, notes, drawing } = structuredContent ?? {};
  return { created, changed, renamed, removed, warnings, notes, drawing };
};
const NOTHING_ELSE = { changed: [], renamed: [], removed: [], warnings: [], notes: [] };

/** without white space and escapes: JSON inside a text block, compact or indented, reads as in the file */
const squeezed = (text: string): string => text.replace(/[\s\\]+/g, "");

/** every object in `value`, at any depth */
function* objectsIn(value: unknown): Generator<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) return;
  if (!Array.isArray(value)) yield value as Record<string, unknown>;
  for (const inner of Object.values(value)) yield* objectsIn(inner);
}

/** a number of the drawing in a text: by itself, or as the size 800x540 or 800px */
const said = (n: number): RegExp => new RegExp(`(?<![\\w.])(?:\\d+x)?${n}(?:x\\d+|px)?(?!\\w)`);

/**
 * what `result` carries of `models`, the JSON of the files it is about, that no answer may: a number of the drawing
 * (from 10 on: below, it is a count or an op's number in any answer), file syntax, two fields that follow each other
 * in the file (one alone may be an operation the answer proposes: {"op":"set","id":"…"})
 */
function leaksOf(result: ToolResult, models: readonly unknown[]): string[] {
  const wire = JSON.stringify(result);
  const texts = [wire, textOf(result)];
  // each by itself: on the wire a line break in a text block is an escape, a backslash and an n
  const flat = texts.map(squeezed).join("\n");
  const found = new Set<string>();
  const drawing = ["x", "y", "z", "width", "height", "size", "sourceHandle", "targetHandle"];
  const keys = [...drawing, "elementType", "connectionType", "schemaVersion"].map((key) => `"${key}"`);
  const lists = ["contexts", "elements", "connections", "nodes", "interactions", "flows", "annotations"].map(
    (key) => `"${key}":[`,
  );
  for (const needle of [...FILE_SYNTAX, ...keys, ...lists, '"structured-model"']) {
    const holds = (t: string): boolean => (typeof needle === "string" ? t.includes(needle) : needle.test(t));
    if ([...texts, flat].some(holds)) found.add(`file syntax ${String(needle)}`);
  }
  for (const object of objectsIn(models)) {
    for (const name of ["x", "y", "width", "height"]) {
      const n = object[name];
      if (typeof n === "number" && Math.abs(n) >= 10 && texts.some((t) => said(n).test(t))) found.add(`${name} ${n}`);
    }
    const fields = Object.entries(object).map(([key, value]) =>
      typeof value === "object" ? undefined : squeezed(`${JSON.stringify(key)}:${JSON.stringify(value)}`),
    );
    for (const [i, field] of fields.entries()) {
      const next = fields[i + 1];
      if (field !== undefined && next !== undefined && flat.includes(`${field},${next}`))
        found.add(`the file's ${field},${next}`);
    }
  }
  return [...found];
}

/** whether two boxes share no ground */
const apart = (a: Rect, b: Rect): boolean =>
  a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;

/** whether `other` lies wholly past `side` of `box` */
const past = (box: Rect, side: Side, other: Rect): boolean =>
  ({
    top: other.y + other.height <= box.y,
    right: other.x >= box.x + box.width,
    bottom: other.y >= box.y + box.height,
    left: other.x + other.width <= box.x,
  })[side];

/** the size of a point as a box */
const DOT = { width: 0, height: 0 };
const rectOf = ({ position, size }: Box): Rect => ({ ...position, ...size });
/** the teams an interaction lies on, which is all a team topology says of the two it connects */
const under = ({ nodes }: TeamTopology, interaction: Box): string[] =>
  nodes.filter((t) => !apart(rectOf(t), rectOf(interaction))).map((t) => t.id);
const middleOf = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** how far `p` lies from the line between `a` and `b` */
function offLine(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - along * dx, p.y - a.y - along * dy);
}

/** how far `p` lies from the outline the modeler draws `element` with: a step's chevron, an org unit's ellipse */
function offOutline(p: Point, { elementType, bounds }: ChainElement): number {
  const { x, y, width, height } = bounds;
  const middle = middleOf(bounds);
  if (elementType === "orgUnit") {
    const [rx, ry] = [width / 2, height / 2];
    return Math.abs(Math.hypot((p.x - middle.x) / rx, (p.y - middle.y) / ry) - 1) * Math.min(rx, ry);
  }
  const notch = Math.min(height / 2, 0.4 * width);
  const [tip, bottom] = [x + width, y + height];
  const corners = [
    { x, y },
    { x: tip - notch, y },
    { x: tip, y: middle.y },
    { x: tip - notch, y: bottom },
    { x, y: bottom },
    { x: x + notch, y: middle.y },
  ];
  return Math.min(...corners.map((corner, i) => offLine(p, corner, corners[(i + 1) % corners.length]!)));
}

/** what `run`, a validate of one model, says when there is nothing to say */
function assertValid(run: CliAnswer): void {
  const validated = resultOf(run);
  assert.match(textOf(validated), /^Validated 1 model in .+: 0 errors, 0 warnings\.$/m);
  const { checked, errors, warnings, diagnostics } = validated.structuredContent ?? {};
  assert.deepEqual({ checked, errors, warnings, diagnostics }, { checked: 1, errors: 0, warnings: 0, diagnostics: [] });
}

// ── the tests ───────────────────────────────────────────────────────────────

test("the handshake: a server that names itself and its tools, and tells the model how to use them", async () => {
  const { result } = answered<{
    result: {
      serverInfo: { name: string; title?: string };
      protocolVersion: string;
      capabilities: Record<string, unknown>;
      instructions?: string;
    };
  }>(await runs.initialize);
  assert.equal(result.serverInfo.name, SERVER_NAME);
  assert.equal(result.serverInfo.title, SERVER_TITLE);
  assert.match(result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(result.capabilities.tools, "tools");
  assert.ok(result.capabilities.resources, "the modeler's resource");
  assert.match(result.instructions ?? "", /Model files never pass through this conversation whole/);
});

test("tools/list: every input schema compiles, names only properties it has and passes the Inspector's --strict", async () => {
  const { result, schemaFindings = [] } = answered<{
    result: {
      tools: Tool[];
    };
    schemaFindings?: { toolName: string; findings: { severity: string; path: string }[] }[];
  }>(await runs.tools);
  const names = result.tools.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "each name once");
  for (const name of [...OPEN_TOOLS, ...APP_ONLY, "get_outline", "edit_model", "edit_text", "validate"])
    assert.ok(names.includes(name), `lists ${name}`);
  const ajv = new AjvJsonSchemaValidator();
  for (const t of result.tools) {
    assert.ok((t.description ?? "").length > 0, `${t.name}: a description`);
    assert.equal(t.inputSchema.type, "object", t.name);
    // the Claude API refuses a tool with one of these at the top, which --strict does not know
    for (const union of ["anyOf", "oneOf", "allOf"]) assert.ok(!(union in t.inputSchema), `${t.name}: a top ${union}`);
    for (const schema of [t.inputSchema, t.outputSchema])
      if (schema !== undefined)
        assert.doesNotThrow(() => ajv.getValidator(schema as JsonSchemaType), `${t.name}: a schema that compiles`);
    for (const key of t.inputSchema.required ?? [])
      assert.ok(key in (t.inputSchema.properties ?? {}), `${t.name}: requires ${key}, which it does not describe`);
  }
  // the exit code (0, not 6) says the same; a warning is a construct some clients handle unevenly, and stays one
  const refused = schemaFindings.flatMap((s) => s.findings.filter((f) => f.severity === "error").map((f) => [s, f]));
  assert.deepEqual(refused, [], "no construct a shipping client refuses");
});

test("the MCP App: the tools that open a modeler and the modeler's own name one readable resource, no other tool does", async () => {
  const run = await runs.apps;
  assert.equal(run.status, 0, run.stderr.slice(-2000));
  const apps = run.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown> & { toolName: string; hasApp: boolean });
  const withApp = apps.filter((a) => a.hasApp);
  assert.deepEqual(withApp.map((a) => a.toolName).sort(), [...OPEN_TOOLS, ...APP_ONLY].sort());
  assert.ok(apps.length > withApp.length, "the other tools were asked too");
  const uris = new Set(withApp.map((a) => a.resourceUri));
  assert.equal(uris.size, 1, "one widget");
  assert.match(String([...uris][0]), new RegExp(`^ui://${SERVER_NAME}/${LOCAL_WIDGET.name}-[0-9a-f]{8}\\.html$`));
  for (const { toolName, ...app } of withApp) {
    // the resource was read (its MIME type is the read content's, a failed read says resourceError). Nothing else
    // is there: no CSP, so the host sets the restrictive default of the MCP Apps spec, no permission, no domain
    assert.deepEqual(
      app,
      {
        hasApp: true,
        resourceUri: [...uris][0],
        resourceMimeType: RESOURCE_MIME_TYPE,
        // the spec's word for "keep this tool from the model"; an open tool leaves it out, so model and app call it
        ...((APP_ONLY as readonly string[]).includes(toolName) ? { visibility: ["app"] } : {}),
      },
      toolName,
    );
  }
});

test("a Context Map read: its contexts and relationships in words", async () => {
  const [overview, element] = [resultOf(await runs.overview), resultOf(await runs.element)];
  assert.match(textOf(overview), /6 contexts, 6 relationships/);
  const { contexts, relationships } = JSON.parse(original) as ContextMap;
  for (const c of contexts) assert.ok(textOf(overview).includes(`${c.id} ${JSON.stringify(c.label)}`), c.id);
  for (const r of relationships) assert.ok(textOf(overview).includes(`${r.id}: ${r.from} -> ${r.to}`), r.id);
  assert.match(textOf(element), /ctx_submission "Submission Handling"/);
});

test("a dry run says what the change would do and writes nothing", async () => {
  const result = resultOf(await runs.dryRun);
  assert.equal(result.structuredContent?.dryRun, true);
  assert.equal(result.structuredContent?.written, false);
  assert.equal(result.structuredContent?.wouldSave, true);
  // which side is the placement rules' (packages/model-engines); here it counts that the answer names one
  assert.match(textOf(result), /placed ctx_payments (?:right of|left of|above|below) ctx_submission/);
});

test("an edit lands in the file: Payments on free ground, the warning on its ACL, nothing else moved", async () => {
  const result = resultOf(await runs.edit);
  assert.equal(result.structuredContent?.written, true);
  assert.match(textOf(result), /protect-or-cooperate: rel_submission_payments/);
  const [before, after] = [JSON.parse(original) as ContextMap, JSON.parse(mapOf(changed)) as ContextMap];
  const added = after.contexts.find((c) => c.id === "ctx_payments");
  assert.ok(added, "Payments is in the file");
  const boxOf = (c: Box): Rect => ({ ...c.position, ...c.size });
  for (const c of before.contexts) assert.ok(apart(boxOf(added), boxOf(c)), `Payments overlaps ${c.id}`);
  assert.deepEqual(
    after.contexts.filter((c) => c.id !== added.id),
    before.contexts,
  );
  assert.deepEqual(
    after.relationships.filter((r) => r.id !== "rel_submission_payments"),
    before.relationships,
  );
});

test("a refusal is an error the model can act on: isError, a code, what to do instead, and the file as it was", async () => {
  const textLane = resultOf(await runs.textLane, 5);
  assert.equal(textLane.isError, true);
  assert.equal(textLane.structuredContent?.code, "text-edit/not-text-lane");
  assert.match(textOf(textLane), /not Context Map models: edit_model changes it \(describe_operations lists/);
  const second = resultOf(await runs.second, 5);
  assert.equal(second.isError, true);
  assert.equal(second.structuredContent?.code, "context-map-edit/rule");
  assert.ok(
    textOf(second).includes(
      'ctx_cfp and ctx_submission already have rel_cfp_submission; send instead {"op":"set","id":"rel_cfp_submission"',
    ),
    textOf(second),
  );
  await runs.dryRun;
  assert.equal(mapOf(kept), original, "neither a refusal nor the dry run wrote to the file");
});

test("N2: a board made from nothing: two models in a group, an arrow between them, a yellow note below", async () => {
  const created = resultOf(await runs.create);
  assert.equal(created.structuredContent?.notation, "board");
  assert.equal(resultOf(await order).structuredContent?.written, true);
  const elements = elementsOf(await made);
  assert.equal(elements.length, 5, "the group, its two models, the arrow, the note, and nothing else");
  const nodeWith = (key: "file" | "text", value: string): BoardNode => {
    const node = elements.find((e): e is BoardNode => e.kind === "node" && e[key] === value);
    assert.ok(node, `a node with the ${key} ${value}`);
    return node;
  };
  const [frame, note] = [nodeWith("text", "Auftrag"), nodeWith("text", NOTE)];
  const [process, decision] = [nodeWith("file", PROCESS), nodeWith("file", DECISION)];
  const arrow = elements.find((e) => e.kind === "edge");
  assert.ok(arrow, "the arrow");

  assert.deepEqual([frame.type, note.type, process.type, decision.type], ["group", "text", "model", "model"]);
  assert.equal(note.color, "amber");
  assert.deepEqual([arrow.source, arrow.target, arrow.label], [process.id, decision.id, "entscheidet"]);
  assert.deepEqual([process.parent, decision.parent], [frame.id, frame.id], "both models are the group's");
  assert.deepEqual([frame.parent, note.parent], [undefined, undefined], "the group and the note are the board's");
  for (const m of [process, decision])
    assert.ok(
      m.x >= 0 && m.y >= 0 && m.x + m.width <= frame.width && m.y + m.height <= frame.height,
      `${m.id} lies inside the group`,
    );
  assert.ok(apart(process, decision), "the models share no ground");
  assert.ok(past(frame, "bottom", note), "the note lies below the group");
  assert.ok(past(process, arrow.sourceHandle, decision), `the arrow leaves on the ${arrow.sourceHandle}`);
  assert.ok(past(decision, arrow.targetHandle, process), `the arrow arrives on the ${arrow.targetHandle}`);

  assertValid(await onMade.validate);

  const outline = textOf(resultOf(await onMade.outline))
    .split("\n")
    .map((line) => line.trim());
  for (const line of [
    `group ${frame.id} "Auftrag"`,
    `model ${process.id} "${PROCESS}" bpmn order-to-cash in ${frame.id}`,
    `model ${decision.id} "${DECISION}" dmn credit-limit-check in ${frame.id}`,
    `note ${note.id} · ${NOTE}`,
    `${arrow.id}: ${process.id} -> ${decision.id} (entscheidet)`,
  ])
    assert.ok(outline.includes(line), `the outline's ${line} in:\n${outline.join("\n")}`);
});

test("N2: a board on itself is refused, in words, and the file is as it was", async () => {
  const itself = resultOf(await onMade.itself, 5);
  assert.equal(itself.isError, true);
  assert.equal(itself.structuredContent?.code, "board-edit/nested-board");
  assert.ok(textOf(itself).includes(`"${BOARD}" is a board, and a board cannot be shown on a board`), textOf(itself));
  assert.equal(read(changed, BOARD), await made);
});

test("N3: a step after Service and its org unit: in their places, joined at their outlines, the rest as it was", async () => {
  assert.equal(resultOf(await runs.returns).structuredContent?.written, true);
  const [before, after] = [JSON.parse(porter) as ValueChain, JSON.parse(await extended) as ValueChain];
  const named = (name: string): ChainElement =>
    after.elements.find((e) => e.name === name) ?? assert.fail(`${name} is in the file`);
  const [service, returns, unit] = [named("Service"), named("Returns"), named("Kundendienst")];
  assert.deepEqual([returns.elementType, unit.elementType], ["step", "orgUnit"]);
  assert.ok(past(service.bounds, "right", returns.bounds), "Returns lies right of Service");
  assert.equal(middleOf(returns.bounds).y, middleOf(service.bounds).y, "on its centre line");
  assert.ok(past(returns.bounds, "bottom", unit.bounds), "Kundendienst lies below Returns");
  for (const [i, a] of after.elements.entries())
    for (const b of after.elements.slice(i + 1)) assert.ok(apart(a.bounds, b.bounds), `${a.id} overlaps ${b.id}`);

  const added = after.connections.filter((c) => !before.connections.some(({ id }) => id === c.id));
  assert.deepEqual(added.map((c) => [c.connectionType, c.source, c.target]).sort(), [
    ["assignment", returns.id, unit.id],
    ["sequence", service.id, returns.id],
  ]);
  const byId = new Map(after.elements.map((e) => [e.id, e]));
  // the connections the file had before too: they hold this test's outlines to what the modeler drew
  for (const { id, source, target, waypoints } of after.connections)
    for (const [end, at] of [
      [source, waypoints[0]!],
      [target, waypoints.at(-1)!],
    ] as const) {
      const off = offOutline(at, byId.get(end)!);
      // the file keeps three decimals
      assert.ok(off < 0.01, `${id} ends ${off} off the outline of ${end}`);
    }
  for (const { id, connectionType, source, waypoints } of added)
    assert.ok(
      past(byId.get(source)!.bounds, connectionType === "sequence" ? "right" : "bottom", { ...waypoints[0]!, ...DOT }),
      `${id} leaves ${source} where its target lies`,
    );

  const others = {
    ...after,
    elements: after.elements.filter((e) => e !== returns && e !== unit),
    connections: after.connections.filter((c) => !added.includes(c)),
  };
  assert.deepEqual(others, before, "every other element and connection as it was");
});

test("N3: the value chain is valid, repair finds nothing to do, and the outline names what is new", async () => {
  assertValid(await onExtended.validate);
  const repaired = resultOf(await onExtended.repair).structuredContent;
  assert.deepEqual([repaired?.unchanged, repaired?.written], [true, false]);
  const outline = textOf(resultOf(await onExtended.outline));
  for (const line of ['step step-returns "Returns"', 'orgUnit org-kundendienst "Kundendienst"'])
    assert.ok(outline.includes(line), `the outline's ${line} in:\n${outline}`);
  assert.equal(read(changed, CHAIN), await extended, "the file as the edit left it, byte for byte");
});

test("N3: a step with sub-steps is not removed without them: a refusal in words, and the file is as it was", async () => {
  const parent = resultOf(await runs.parent, 5);
  assert.equal(parent.isError, true);
  assert.equal(parent.structuredContent?.code, "value-chain-edit/has-sub-steps");
  const words = "step-operations has sub-steps (step-assembly, step-testing); remove them with it; send instead ";
  assert.ok(textOf(parent).includes(words), textOf(parent));
  assert.equal(resultOf(await runs.quality).structuredContent?.written, false);
  assert.equal(read(kept, CROWDED), crowded, "neither the refusal nor the dry run wrote to the file");
});

test("N4: a team that uses the platform: in the row, the platform under it, the triangle between them, the rest as it was", async () => {
  const uses = resultOf(await runs.uses);
  assert.equal(uses.structuredContent?.written, true);
  assert.deepEqual(reportOf(uses), {
    ...NOTHING_ELSE,
    created: [
      'stream-aligned team team_payments "Payments"',
      "x-as-a-service interaction int_platform_payments: team_platform provides to team_payments",
    ],
    drawing: USES_DRAWN,
  });
  const [before, after] = [JSON.parse(shop) as TeamTopology, JSON.parse(await served) as TeamTopology];
  const team = (id: string): Team => after.nodes.find((t) => t.id === id) ?? assert.fail(`${id} is in the file`);
  const [payments, fraud, platform] = [team("team_payments"), team("team_fraud"), team("team_platform")];
  assert.ok(past(rectOf(fraud), "right", rectOf(payments)), "Payments lies right of Fraud Detection");
  assert.equal(payments.position.y, team("team_checkout").position.y, "in the row of the stream-aligned teams");

  const wasWide = before.nodes.find((t) => t.id === "team_platform")!;
  assert.ok(past(rectOf(payments), "bottom", rectOf(platform)), "the platform lies below Payments");
  assert.deepEqual(
    [platform.position, platform.size.height, platform.position.x + platform.size.width],
    [wasWide.position, wasWide.size.height, payments.position.x + payments.size.width],
    "the platform grew to the right only, up to the end of Payments",
  );
  const [note, wasNote] = [after, before].map((t) => t.annotations.find((a) => a.id === "ann_fraud_handover")!);
  assert.ok(past(rectOf(platform), "bottom", rectOf(note!)), "the note on the fraud handover lies below the platform");

  const added = after.interactions.filter((i) => !before.interactions.some(({ id }) => id === i.id));
  assert.deepEqual(
    added.map((i) => [i.mode, under(after, i)]),
    [["x-as-a-service", ["team_payments", "team_platform"]]],
    "one new interaction, on Payments and the platform and on no other team",
  );
  // the renderer draws the triangle with its tip up, whatever the file says: the consumer has to be the upper one
  const gap = [payments.position.y + payments.size.height, platform.position.y] as const;
  assert.deepEqual(
    middleOf(rectOf(added[0]!)),
    { x: middleOf(rectOf(payments)).x, y: (gap[0] + gap[1]) / 2 },
    "under the middle of Payments, in the middle of the gap",
  );
  // and to the unit: a drawing a little off keeps all of the above. What is new, with every field it has in the file
  assert.deepEqual(
    [payments, added[0]],
    [
      {
        id: "team_payments",
        type: "stream-aligned",
        label: "Payments",
        position: { x: 1120, y: 202 },
        size: { width: 240, height: 96 },
      },
      {
        id: "int_platform_payments",
        mode: "x-as-a-service",
        position: { x: 1196, y: 286 },
        size: { width: 88, height: 78 },
      },
    ],
  );
  assert.deepEqual([platform, note!].map(rectOf), [
    { x: 240, y: 352, width: 1120, height: 110 },
    { x: 830, y: 502, width: 200, height: 64 },
  ]);
  for (const i of before.interactions) assert.deepEqual(under(after, i), under(before, i), `${i.id} on its two teams`);
  for (const [i, a] of [...after.nodes, ...after.flows, ...after.annotations].entries())
    for (const b of [...after.nodes, ...after.flows, ...after.annotations].slice(i + 1))
      assert.ok(apart(rectOf(a), rectOf(b)), `${a.id} overlaps ${b.id}`);

  const others = {
    ...after,
    nodes: after.nodes.filter((t) => t !== payments).map((t) => (t === platform ? { ...t, size: wasWide.size } : t)),
    interactions: after.interactions.filter((i) => !added.includes(i)),
    annotations: after.annotations.map((a) => (a === note ? { ...a, position: wasNote!.position } : a)),
  };
  assert.deepEqual(others, before, "every other team, interaction, flow and note as it was");
});

test("N4: the team topology is valid, repair finds nothing to do, and the outline names who provides to whom", async () => {
  assertValid(await onServed.validate);
  const repaired = resultOf(await onServed.repair).structuredContent;
  assert.deepEqual([repaired?.unchanged, repaired?.written], [true, false]);
  const outline = textOf(resultOf(await onServed.outline));
  assert.ok(outline.includes('\n  stream-aligned team_payments "Payments"\n'), outline);
  const interactions = [
    "interactions (5):",
    '  interaction int_checkout_fraud "fraud rules" collaboration between team_checkout and team_fraud',
    "  interaction int_platform_checkout x-as-a-service: team_platform provides to team_checkout",
    "  interaction int_platform_discovery x-as-a-service: team_platform provides to team_discovery",
    "  interaction int_platform_payments x-as-a-service: team_platform provides to team_payments",
    "  interaction int_testing_discovery facilitating between team_test_automation and team_discovery",
    "flows (1):",
  ];
  assert.ok(outline.includes(interactions.join("\n")), outline);
});

test("N4: teams with another between them are not connected: why, what a person does first, and that it then works", async () => {
  const coaches = resultOf(await onServed.coaches, 5);
  assert.equal(coaches.isError, true);
  assert.equal(coaches.structuredContent?.code, "team-topology-edit/not-facing");
  // no operation to send instead: no move of one of them next to the other would pass
  const words =
    "op 0 (connect): team_test_automation and team_checkout do not face each other: team_discovery lies between them; " +
    "a person resizes or moves one of them in the Team Topology modeler";
  assert.equal(refusalOf(coaches), words);
  await onServed.repair;
  assert.equal(read(changed, TEAMS), await served, "the file as N4's edit left it, byte for byte");

  const taken = resultOf(await coached);
  assert.equal(taken.structuredContent?.written, true, "with the room made, the same operation is taken");
  assert.deepEqual(reportOf(taken), {
    ...NOTHING_ELSE,
    created: ["facilitating interaction int_test_automation_checkout: between team_test_automation and team_checkout"],
    drawing: ["seated int_test_automation_checkout on team_test_automation and team_checkout"],
  });
  const [before, after] = [await roomMade, topologyOf(changed, ROOM)];
  const facilitated = after.interactions.filter((i) => i.mode === "facilitating").map((i) => under(after, i).sort());
  assert.deepEqual(facilitated.sort(), [
    ["team_checkout", "team_test_automation"],
    ["team_discovery", "team_test_automation"],
  ]);
  const [added, others] = [true, false].map((is) =>
    after.interactions.filter((i) => (i.id === "int_test_automation_checkout") === is),
  );
  assert.deepEqual(added, [
    {
      id: "int_test_automation_checkout",
      mode: "facilitating",
      position: { x: 638, y: 130 },
      size: { width: 84, height: 84 },
    },
  ]);
  assert.deepEqual({ ...after, interactions: others }, before, "every team and every other interaction as it was");
});

test("a team drawn around others: two teams inside it are connected, the rest as it was, and tidy says why it leaves the drawing alone", async () => {
  const together = resultOf(await runs.together);
  assert.equal(together.structuredContent?.written, true);
  assert.deepEqual(reportOf(together), {
    ...NOTHING_ELSE,
    created: ["collaboration interaction int_runtime_delivery: between team_runtime and team_delivery"],
    // the test writes the two inner teams with their fields in another order than the format's
    notes: ["the file was not in the Team Topology format's canonical form; this write normalizes it"],
    drawing: ["seated int_runtime_delivery on team_runtime and team_delivery"],
  });
  const [before, after] = [JSON.parse(grouped) as TeamTopology, JSON.parse(await joined) as TeamTopology];
  const added = after.interactions.filter((i) => !before.interactions.some(({ id }) => id === i.id));
  assert.deepEqual(
    added.map((i) => [i.mode, under(after, i)]),
    [["collaboration", ["team_delivery", "team_platform", "team_runtime"]]],
    "one new interaction, on the two teams and the platform around them",
  );
  const [runtime, delivery] = ["team_runtime", "team_delivery"].map((id) => after.nodes.find((t) => t.id === id)!);
  const gap = [runtime!.position.x + runtime!.size.width, delivery!.position.x] as const;
  assert.deepEqual(
    middleOf(rectOf(added[0]!)),
    { x: (gap[0] + gap[1]) / 2, y: middleOf(rectOf(runtime!)).y },
    "in the middle between the two",
  );
  assert.deepEqual(added, [
    {
      id: "int_runtime_delivery",
      mode: "collaboration",
      position: { x: 3472, y: 7509 },
      size: { width: 112, height: 72 },
    },
  ]);
  const others = { ...after, interactions: after.interactions.filter((i) => !added.includes(i)) };
  assert.deepEqual(others, before, "every team and every other interaction as it was");

  // three teams lie under it: the validator and the outline have to leave out the one around the other two
  assertValid(await onJoined.validate);
  const outline = textOf(resultOf(await onJoined.outline));
  const interactions = [
    "interactions (5):",
    '  interaction int_checkout_fraud "fraud rules" collaboration between team_checkout and team_fraud',
    "  interaction int_platform_checkout x-as-a-service: team_platform provides to team_checkout",
    "  interaction int_platform_discovery x-as-a-service: team_platform provides to team_discovery",
    "  interaction int_runtime_delivery collaboration between team_runtime and team_delivery",
    "  interaction int_testing_discovery facilitating between team_test_automation and team_discovery",
    "flows (1):",
  ];
  assert.ok(outline.includes(interactions.join("\n")), outline);

  const tidy = resultOf(await onJoined.tidy, 5);
  assert.equal(tidy.isError, true);
  assert.equal(tidy.structuredContent?.code, "team-topology-edit/grouping");
  const words =
    "tidy: team_platform is drawn around team_delivery and team_runtime, and laying the teams out would take them out " +
    "of it; a person arranges the drawing in the Team Topology modeler, or, where they lie there by mistake, move them " +
    "out with edit_model first, then tidy again";
  assert.equal(refusalOf(tidy), words);
  assert.equal(read(changed, GROUPED), await joined, "the file as the edit left it, byte for byte");
});

test("N7: no answer on a Context Map carries a coordinate, a size, a waypoint or the file's JSON", async () => {
  const answers = {
    overview: resultOf(await runs.overview),
    element: resultOf(await runs.element),
    dryRun: resultOf(await runs.dryRun),
    edit: resultOf(await runs.edit),
    payments: resultOf(await payments),
    textLane: resultOf(await runs.textLane, 5),
    second: resultOf(await runs.second, 5),
  };
  assert.match(textOf(answers.payments), /ctx_payments "Payments"/, "the question of N7, on the context just added");
  const maps = [original, mapOf(changed)].map((file) => JSON.parse(file) as unknown);
  for (const [name, result] of Object.entries(answers)) assert.deepEqual(leaksOf(result, maps), [], name);
});

test("N7: no answer on a board carries a coordinate, a size or the file's JSON", async () => {
  const answers = {
    create: resultOf(await runs.create),
    order: resultOf(await order),
    outline: resultOf(await onMade.outline),
    validate: resultOf(await onMade.validate),
    itself: resultOf(await onMade.itself, 5),
    third: resultOf(await runs.third),
    group: resultOf(await group),
    taken: resultOf(await runs.taken, 5),
  };
  const boards = [await made, overview, read(changed, OVERVIEW)].map(linesOf);
  for (const [name, result] of Object.entries(answers)) assert.deepEqual(leaksOf(result, boards), [], name);
  // and some of them speak of places: what grew, what made room for it, what lies in the way
  const { third, taken } = answers;
  assert.match(textOf(third), /grew n_group_order to hold n_tea_wardley/);
  assert.match(textOf(third), /moved n_note_ask_finance_about_the right to make room for n_group_order/);
  assert.match(textOf(answers.group), /group n_group_order "Order"/);
  assert.equal(taken.structuredContent?.code, "board-edit/no-room");
  assert.match(textOf(taken), /n_invoice_handling_bpmn lies right of n_order_to_cash_event_storming/);
  assert.equal(read(kept, OVERVIEW), overview, "the refusal wrote nothing");
});

test("N7: no answer on a value chain carries a coordinate, a size, a waypoint or the file's JSON", async () => {
  const answers = {
    returns: resultOf(await runs.returns),
    outline: resultOf(await onExtended.outline),
    validate: resultOf(await onExtended.validate),
    repair: resultOf(await onExtended.repair),
    operations: resultOf(await runs.operations),
    quality: resultOf(await runs.quality),
    parent: resultOf(await runs.parent, 5),
    tidy: resultOf(await runs.tidy),
  };
  const chains = [porter, await extended, crowded, read(changed, CROWDED)].map((file) => JSON.parse(file) as unknown);
  for (const [name, result] of Object.entries(answers)) assert.deepEqual(leaksOf(result, chains), [], name);
  // and some of them speak of places: what a new step pushed, what lay on what, which routes went with it
  const { operations, quality, tidy } = answers;
  assert.match(textOf(operations), /step-operations "Operations"\nholds \(2\):/);
  // the dry run's drawing is in no file, so leaksOf knows none of its numbers: its lines are held whole
  const drawing = [
    "placed step-quality after step-marketing",
    "moved step-service right to make room for step-quality",
  ];
  assert.deepEqual(quality.structuredContent?.drawing, drawing);
  const block = ["drawing:", ...drawing.map((line) => `- ${line}`), "save gate: "].join("\n");
  assert.ok(textOf(quality).includes(block), textOf(quality));
  assert.match(textOf(tidy), /moved step-outbound down, off its overlap with step-operations/);
  assert.match(textOf(tidy), /re-routed seq-2: step-outbound moved/);
});

test("N7: no answer on a team topology carries a coordinate, a size or the file's JSON", async () => {
  const answers = {
    uses: resultOf(await runs.uses),
    outline: resultOf(await onServed.outline),
    validate: resultOf(await onServed.validate),
    repair: resultOf(await onServed.repair),
    coaches: resultOf(await onServed.coaches, 5),
    coached: resultOf(await coached),
    fraud: resultOf(await runs.fraud),
    shiftedUses: resultOf(await runs.shiftedUses),
    parts: resultOf(await runs.parts, 5),
    redrawn: resultOf(await redrawn),
    together: resultOf(await runs.together),
    joinedOutline: resultOf(await onJoined.outline),
    joinedValidate: resultOf(await onJoined.validate),
    tidy: resultOf(await onJoined.tidy, 5),
  };
  const topologies = [shop, await served, read(changed, ROOM), shifted, read(changed, SHIFTED), await joined];
  const files = topologies.map((file) => JSON.parse(file) as unknown);
  for (const [name, result] of Object.entries(answers)) assert.deepEqual(leaksOf(result, files), [], name);
  // and some of them speak of places: what grew, what made room for it, what would come apart
  const { fraud, shiftedUses, parts, redrawn: laid } = answers;
  assert.ok(
    textOf(fraud).endsWith("\nneighbours (1):\n  collaboration with team_checkout (int_checkout_fraud)"),
    textOf(fraud),
  );
  // the dry run's drawing is in no file, so leaksOf knows none of its numbers: its lines are held whole
  assert.deepEqual(shiftedUses.structuredContent?.drawing, USES_DRAWN);
  const block = ["drawing:", ...USES_DRAWN.map((line) => `- ${line}`), "save gate: "].join("\n");
  assert.ok(textOf(shiftedUses).includes(block), textOf(shiftedUses));
  assert.equal(parts.structuredContent?.code, "team-topology-edit/pair-broken");
  const apartIfMoved =
    "op 0 (move): the move would part int_checkout_fraud from team_checkout and team_fraud; move team_checkout and " +
    "team_fraud together, or remove int_checkout_fraud first";
  assert.equal(refusalOf(parts), apartIfMoved);
  assert.deepEqual(laid.structuredContent?.drawing, [
    "redrew team_fraud right of the stream-aligned teams",
    "redrew flow_main above the teams",
    "re-seated int_checkout_fraud on team_checkout and team_fraud",
    "moved ann_fraud_handover with int_checkout_fraud",
  ]);
  assert.equal(read(kept, SHIFTED), shifted, "neither the refusal nor the dry run wrote to the file");
});
