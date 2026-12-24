/**
 * Where the Context Map engine puts a context (src/context-map/slots.ts and
 * lines.ts, docs/local-designiq-phase-2.md 3.5 and 4.1), judged by the drawing a
 * person sees (engine-context-map-drawing.ts): the gap to a neighbour holds the
 * letters and role chips of every relationship the rules allow; a new context
 * takes a slot no relationship's line runs through and from which its own lines
 * run clear, next to a neighbour, around a hub and in the grid, on a named side
 * only while the slot still faces the neighbour; where there is none, a free slot
 * next to it, at the gap of 50 where 160 has no room, never a refusal; a move to a
 * named side goes there whatever lines run there, and sent again changes nothing,
 * of several contexts too. A property check holds the same over generated maps,
 * against slots this file works out itself.
 *
 * Like the engine's other engine-level tests it imports nothing of designIQ. The
 * placed maps are goldens too (engine-context-map.test.ts, place-*.cm.json).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { BoundedContext, CmDocument, Relationship } from "@miragon/context-maps-schema-model";
import type { Rect, Side } from "@miragon/modeler-operations";
import { isEngineRefusal } from "@miragon/modeler-operations";
import { kitBoundOn, kitTimed, kitTook, type Ops } from "@miragon/modeler-operations/conformance";

import { DrawnMap } from "./engine-context-map-drawing.ts";
import {
  CONFERENCE,
  CONTEXT_MAP,
  ctx,
  HUB_OPS,
  IDENTITY_OPS,
  map,
  parsed,
  TEMPLATE,
} from "./engine-context-map-fixtures.ts";
import { input } from "./engine-context-map-inputs.ts";

const SIDES: readonly Side[] = ["rightOf", "below", "leftOf", "above"];
const WORDS: Readonly<Record<Side, string>> = {
  rightOf: "right of",
  leftOf: "left of",
  below: "below",
  above: "above",
};
const ALONG = ", further along where it was free";

interface Placed {
  readonly doc: CmDocument;
  readonly drawn: DrawnMap;
  readonly format: readonly string[];
}

async function placed(text: string, ops: Ops): Promise<Placed> {
  const out = await CONTEXT_MAP.apply(text, ops);
  const doc = parsed(out.text);
  return { doc, drawn: new DrawnMap(doc), format: out.report.format ?? [] };
}

const at = (doc: CmDocument, id: string): [number, number] => {
  const { x, y } = doc.contexts.find((c) => c.id === id)!.position;
  return [x, y];
};

const related = (from: string, to: string, extra: Partial<Relationship> = {}): Partial<Relationship> => ({
  id: `rel_${from.slice(4)}_${to.slice(4)}`,
  from,
  to,
  pattern: "upstream-downstream",
  ...extra,
});

/** an add named X, hinted or not, and a relationship that makes it a downstream of `upstream` */
const downstream = (upstream: string, hint: Record<string, string> = {}): Ops => [
  { op: "add", kind: "generic", name: "X", as: "$x", ...hint },
  {
    op: "connect",
    pattern: "upstream-downstream",
    upstream,
    downstream: "$x",
    set: { upstreamRoles: ["OHS", "PL"], downstreamRoles: ["ACL"] },
  },
];

test("N1: Payments goes right of Submission Handling, off the line between two others and with room for its marks", async () => {
  const { doc, drawn, format } = await placed(CONFERENCE, [
    { op: "add", kind: "generic", name: "Payments", as: "$pay" },
    {
      op: "connect",
      pattern: "customer-supplier",
      upstream: "ctx_submission",
      downstream: "$pay",
      set: { downstreamRoles: ["ACL"] },
    },
  ]);
  assert.deepEqual(format, [`placed ctx_payments right of ctx_submission${ALONG}`]);
  assert.deepEqual(drawn.problems("ctx_payments"), [], "nothing overlaps, no line under a box, every mark shows");
  const [payments, submission] = [drawn.box("ctx_payments"), drawn.box("ctx_submission")];
  assert.ok(payments.x >= submission.x + submission.width + 160, "right of it, the gap between them");
  assert.ok(payments.y - submission.y <= payments.x - submission.x, "and no further below than right of it");
  // the supplier's end is Submission Handling's: the renderer writes its S there, the customer's C at Payments
  const rel = doc.relationships.find((r) => r.id === "rel_submission_payments")!;
  assert.deepEqual([rel.from, rel.to], ["ctx_submission", "ctx_payments"]);
  // where the rule before put it, the line from Session Evaluation to Schedule Management ran under it
  const position = { x: 890, y: 300 };
  const before = { ...doc, contexts: doc.contexts.map((c) => (c.id === "ctx_payments" ? { ...c, position } : c)) };
  const problems = new DrawnMap(before).problems("ctx_payments");
  assert.ok(problems.includes("rel_evaluation_schedule runs under ctx_payments"), "the line under it");
  assert.ok(problems.includes("ctx_submission covers rel_submission_payments's downstream roles"), "the hidden chip");
});

/** the roles of a relationship the schema model's rules let through (CF and OHS not in customer-supplier, ACL or CF) */
const ROLES: readonly Partial<Relationship>[] = [
  ...[undefined, ["OHS"], ["PL"], ["OHS", "PL"]].flatMap((up) =>
    [undefined, ["ACL"], ["CF"]].map((down) => ({ pattern: "upstream-downstream", up, down })),
  ),
  ...[undefined, ["PL"]].flatMap((up) =>
    [undefined, ["ACL"]].map((down) => ({ pattern: "customer-supplier", up, down })),
  ),
  ...["partnership", "shared-kernel", "separate-ways"].map((pattern) => ({ pattern, up: undefined, down: undefined })),
].map(
  ({ pattern, up, down }) =>
    ({
      pattern,
      ...(up ? { upstreamRoles: up } : {}),
      ...(down ? { downstreamRoles: down } : {}),
    }) as Partial<Relationship>,
);

test("the gap: next to a neighbour every letter and role chip the rules allow shows, on each side", async () => {
  for (const { pattern, upstreamRoles, downstreamRoles } of ROLES) {
    const symmetric = ["partnership", "shared-kernel", "separate-ways"].includes(pattern!);
    for (const side of SIDES) {
      const { drawn, format } = await placed(map([ctx("ctx_a", "A", 0, 0)]), [
        { op: "add", kind: "core", name: "X", [side]: "ctx_a", as: "$x" },
        {
          op: "connect",
          pattern,
          ...(symmetric ? { between: ["ctx_a", "$x"] } : { upstream: "ctx_a", downstream: "$x" }),
          set: { ...(upstreamRoles ? { upstreamRoles } : {}), ...(downstreamRoles ? { downstreamRoles } : {}) },
        },
      ]);
      const what = `${pattern} ${upstreamRoles?.join("+") ?? "-"} ${downstreamRoles?.join("+") ?? "-"} ${side}`;
      assert.deepEqual(format, [`placed ctx_x ${WORDS[side]} ctx_a`], what);
      assert.deepEqual(drawn.problems("ctx_x"), [], what);
    }
  }
  // the widest pair needs the gap: at 120, what redraw keeps between two layers, a chip covers another
  const narrow = map(
    [ctx("ctx_a", "A", 0, 0), ctx("ctx_x", "X", 320, 0)],
    [related("ctx_a", "ctx_x", { upstreamRoles: ["OHS", "PL"], downstreamRoles: ["ACL"] })],
  );
  assert.deepEqual(new DrawnMap(parsed(narrow)).problems("ctx_x"), [
    "rel_a_x's downstream roles covers its upstream roles",
  ]);
});

/** ctx_a, and right of it a line from ctx_up to ctx_down that crosses the slot next to it */
const CROSSED = map(
  [ctx("ctx_a", "A", 0, 0), ctx("ctx_up", "Up", 400, -400), ctx("ctx_down", "Down", 400, 300)],
  [related("ctx_up", "ctx_down")],
);
/** the same with ctx_down close enough for a slot past it that still faces ctx_a */
const CROSSED_SHORT = map(
  [ctx("ctx_a", "A", 0, 0), ctx("ctx_up", "Up", 400, -400), ctx("ctx_down", "Down", 400, 130)],
  [related("ctx_up", "ctx_down")],
);
const LOOSE: Ops = [{ op: "add", kind: "core", name: "X", rightOf: "ctx_a" }];

test("a named side: a sweep goes on past a line for a clean slot, as long as that still faces the neighbour", async () => {
  // free next to ctx_a, but on the line from ctx_up to ctx_down: the first clean slot is below ctx_down
  for (const ops of [downstream("ctx_a", { rightOf: "ctx_a" }), LOOSE]) {
    const right = await placed(CROSSED_SHORT, ops);
    assert.deepEqual([right.format, at(right.doc, "ctx_x")], [[`placed ctx_x right of ctx_a${ALONG}`], [360, 270]]);
    assert.deepEqual(right.drawn.problems("ctx_x"), []);
  }
  // the clean slot below ctx_down lies further down than right of ctx_a: next to it, on the line
  for (const ops of [downstream("ctx_a", { rightOf: "ctx_a" }), LOOSE]) {
    const right = await placed(CROSSED, ops);
    assert.deepEqual([right.format, at(right.doc, "ctx_x")], [["placed ctx_x right of ctx_a"], [360, 0]]);
  }
  // nothing in the way: the slot next to ctx_a as it is
  const left = await placed(CROSSED, downstream("ctx_a", { leftOf: "ctx_a" }));
  assert.deepEqual([left.format, at(left.doc, "ctx_x")], [["placed ctx_x left of ctx_a"], [-360, 0]]);
});

test("a named side with a context close by: the slot between the two, at the modeler's gap, never one behind it", async () => {
  // Schedule Management stands 270 below Session Evaluation: no room there at the gap of 160
  for (const connect of [downstream("ctx_evaluation").slice(1), []]) {
    const { drawn, format } = await placed(CONFERENCE, [
      { op: "add", kind: "generic", name: "X", as: "$x", below: "ctx_evaluation" },
      ...connect,
    ]);
    assert.deepEqual(format, ["placed ctx_x below ctx_evaluation"]);
    const [x, evaluation, schedule] = ["ctx_x", "ctx_evaluation", "ctx_schedule"].map((id) => drawn.box(id));
    assert.equal(x!.y, evaluation!.y + evaluation!.height + 50);
    assert.ok(x!.y + x!.height < schedule!.y, "above Schedule Management");
  }
  // one that lies in the gap itself: the slot at 160 is free, but behind it, and a sweep past it goes on as it did
  const between = map([ctx("ctx_a", "A", 0, 0), ctx("ctx_b", "B", 0, 120)]);
  const past = await placed(between, [{ op: "add", kind: "core", name: "X", below: "ctx_a" }]);
  assert.deepEqual([past.format, at(past.doc, "ctx_x")], [[`placed ctx_x below ctx_a${ALONG}`], [0, 250]]);
});

test("without a hint a new context goes right of its upstream while it faces it, else around it, a hub's downstreams too", async () => {
  const right = await placed(map([ctx("ctx_a", "A", 0, 0)]), downstream("ctx_a"));
  assert.deepEqual([right.format, at(right.doc, "ctx_x")], [["placed ctx_x right of ctx_a"], [360, 0]]);
  // the first clean slot right of ctx_a lies far below ctx_down: no longer right of it, so below it
  const around = await placed(CROSSED, downstream("ctx_a"));
  assert.deepEqual([around.format, at(around.doc, "ctx_x")], [["placed ctx_x below ctx_a"], [0, 270]]);
  assert.deepEqual(around.drawn.problems("ctx_x"), []);

  const hub = await placed(TEMPLATE, HUB_OPS);
  assert.deepEqual(hub.format, [
    "placed ctx_hub in the next free cell of the map's grid",
    "placed ctx_client_1 right of ctx_hub",
    `placed ctx_client_2 right of ctx_hub${ALONG}`,
    `placed ctx_client_3 right of ctx_hub${ALONG}`,
    "placed ctx_client_4 below ctx_hub",
    "placed ctx_client_5 left of ctx_hub",
    "placed ctx_client_6 above ctx_hub",
    `placed ctx_client_7 left of ctx_hub${ALONG}`,
  ]);
  for (const c of hub.doc.contexts) assert.deepEqual(hub.drawn.problems(c.id), [], c.id);
  // more downstreams than fit around it: further down for a clean slot, not onto each other's lines
  const more = await placed(TEMPLATE, HUB_OPS.concat([8, 9, 10].flatMap((i) => downstreamOf("$hub", i))));
  for (const c of more.doc.contexts) assert.deepEqual(more.drawn.problems(c.id), [], c.id);
});

test("of two sides the one both of a context's lines run clear from, though the line to the neighbour does from each", async () => {
  // from right of ctx_a, past ctx_f, the line to ctx_b would run under ctx_f and ctx_d
  const text = map(
    [
      ctx("ctx_a", "A", 400, 820),
      ctx("ctx_b", "B", 760, 300),
      ctx("ctx_d", "D", 760, 560),
      ctx("ctx_f", "F", 760, 820),
    ],
    [related("ctx_a", "ctx_b"), related("ctx_d", "ctx_f"), related("ctx_f", "ctx_a")],
  );
  const toB = { op: "connect", pattern: "upstream-downstream", upstream: "$x", downstream: "ctx_b" };
  const both = await placed(text, [...downstream("ctx_a"), toB]);
  assert.deepEqual(both.drawn.problems("ctx_x"), []);
  assert.deepEqual(both.format, ["placed ctx_x left of ctx_a"]);
  // where no slot is clean for both, one clean for the line to the neighbour
  const one = await placed(text, [...downstream("ctx_a", { rightOf: "ctx_a" }), toB]);
  assert.deepEqual(one.format, [`placed ctx_x right of ctx_a${ALONG}`]);
  assert.ok(one.drawn.clean("ctx_x", one.drawn.box("ctx_x"), ["ctx_a"]));
  assert.ok(!one.drawn.clean("ctx_x", one.drawn.box("ctx_x"), ["ctx_a", "ctx_b"]));
});

test("the grid: the first cell off every line, from which the context's own lines run clear, unless that is far", async () => {
  // the first cell, 60 80, is free, but the line from ctx_l to ctx_r runs through it
  const [l, r] = [ctx("ctx_l", "L", -400, 80), ctx("ctx_r", "R", 400, 80)];
  const crossed = await placed(map([l, r], [related("ctx_l", "ctx_r")]), [{ op: "add", kind: "core", name: "X" }]);
  assert.deepEqual(crossed.format, ["placed ctx_x in the next free cell of the map's grid"]);
  assert.deepEqual(at(crossed.doc, "ctx_x"), [700, 80], "past the cell ctx_r takes, in the same row");
  assert.deepEqual(crossed.drawn.problems("ctx_x"), []);
  const unrelated = await placed(map([l, r]), [{ op: "add", kind: "core", name: "X" }]);
  assert.deepEqual(at(unrelated.doc, "ctx_x"), [60, 80], "without the relationship the first cell");

  // an upstream of a context already on the map: from the first cell its line would run under two others
  const identity = await placed(CONFERENCE, IDENTITY_OPS);
  assert.deepEqual(identity.format, ["placed ctx_identity in the next free cell of the map's grid"]);
  assert.deepEqual(identity.drawn.problems("ctx_identity"), []);
  assert.notDeepEqual(at(identity.doc, "ctx_identity"), [60, 80]);

  // the cell next to its downstream leaves no room for the chips of both ends: the next one, as far as it is clean
  const upstream = await placed(map([ctx("ctx_a", "A", 60, 80)]), [
    { op: "add", kind: "generic", name: "X", as: "$x" },
    {
      op: "connect",
      pattern: "upstream-downstream",
      upstream: "$x",
      downstream: "ctx_a",
      set: { upstreamRoles: ["OHS", "PL"], downstreamRoles: ["ACL"] },
    },
  ]);
  assert.deepEqual(upstream.drawn.problems("ctx_x"), []);
  assert.deepEqual(at(upstream.doc, "ctx_x"), [700, 80]);

  // a line down each column of the grid, past every cell looked at: the first free cell, as before
  const columns = [160, 480, 800].flatMap((x, i) => [
    ctx(`ctx_top_${i}`, `Top ${i}`, x - 100, -400),
    ctx(`ctx_end_${i}`, `End ${i}`, x - 100, 5000),
  ]);
  const lines = [0, 1, 2].map((i) => related(`ctx_top_${i}`, `ctx_end_${i}`));
  const far = await placed(map(columns, lines), [{ op: "add", kind: "core", name: "X" }]);
  assert.deepEqual(at(far.doc, "ctx_x"), [60, 80]);
});

test("a batch: a context keeps clear of the lines the ones before it brought, and of the boxes its own lines pass", async () => {
  const connect = (upstream: string, down: string): Ops[number] => ({
    op: "connect",
    pattern: "upstream-downstream",
    upstream,
    downstream: down,
  });
  const x = { op: "add", kind: "core", name: "X", as: "$x" } as const;
  const [a, b] = [ctx("ctx_a", "A", 60, 80), ctx("ctx_b", "B", 380, 80)];
  const c = (width: number, height: number): Partial<BoundedContext> =>
    ctx("ctx_c", "C", 700, 80, { size: { width, height } });
  for (const [what, base, ops, said] of [
    [
      "Y's lines, drawn when Y got its place: X, placed after it, does not go below it, on the one to B",
      map([
        ctx("ctx_a", "A", 810, 170),
        ctx("ctx_b", "B", 590, 920),
        ctx("ctx_c", "C", 680, 490, { size: { width: 448, height: 361 } }),
      ]),
      [
        x,
        { op: "add", kind: "core", name: "Y", as: "$y", near: "ctx_a" },
        { op: "connect", pattern: "partnership", between: ["$y", "ctx_a"] },
        connect("$y", "ctx_b"),
        connect("$y", "$x"),
      ],
      "placed ctx_x left of ctx_y",
    ],
    [
      "Y's line to X, which stands above A: it does not run under A, though A is not beside Y's slots",
      map([a, b, c(487, 256)]),
      [{ ...x, above: "ctx_a" }, { op: "add", kind: "core", name: "Y", as: "$y" }, connect("$y", "$x")],
      undefined,
    ],
    [
      "X's line from B, its upstream: from left of A it does not run under A",
      map([a, b]),
      [{ ...x, leftOf: "ctx_a" }, connect("ctx_b", "$x")],
      `placed ctx_x left of ctx_a${ALONG}`,
    ],
    [
      "C, whose move fell away with its neighbour: it stays in X's way, and so does its line to A",
      map([a, b, c(614, 512)], [related("ctx_c", "ctx_a")]),
      [x, { op: "move", ids: ["ctx_c"], rightOf: "ctx_b" }, { op: "remove", ids: ["ctx_b"] }],
      undefined,
    ],
  ] as [string, string, Ops, string | undefined][]) {
    const { doc, drawn, format } = await placed(base, ops);
    for (const { id } of doc.contexts) assert.deepEqual(drawn.problems(id), [], `${what}: ${id}`);
    if (said !== undefined) assert.ok(format.includes(said), `${what}: ${format.join("; ")}`);
  }
});

test("near: the first side clean as it is, then the first a sweep makes clean, then the first free one as before", async () => {
  const near = { near: "ctx_a" };
  // right lies on a line: below, though right is free
  const below = await placed(CROSSED, downstream("ctx_a", near));
  assert.deepEqual(below.format, ["placed ctx_x near ctx_a, below it"]);
  assert.deepEqual(below.drawn.problems("ctx_x"), []);
  // every side is taken or on a line: a sweep right finds a clean slot before one below, left or above does
  const ring = [
    ctx("ctx_a", "A", 0, 0),
    ctx("ctx_r", "R", 360, 0),
    ctx("ctx_d", "D", 0, 270),
    ctx("ctx_l", "L", -360, 0),
    ctx("ctx_u", "U", 0, -270),
  ];
  const swept = await placed(map(ring), downstream("ctx_a", near));
  assert.deepEqual(swept.format, [`placed ctx_x near ctx_a, right of it${ALONG}`]);
  assert.deepEqual(swept.drawn.problems("ctx_x"), []);
  // no side has a clean slot, a tall net of lines around ctx_a: the first side free as it is, right
  const caught = await placed(CAUGHT, downstream("ctx_a", near));
  assert.deepEqual([caught.format, at(caught.doc, "ctx_x")], [["placed ctx_x near ctx_a, right of it"], [360, 0]]);
});

/** ctx_a inside a net of long lines: every slot next to it, however far swept, lies on one of them */
const CAUGHT = map(
  [
    ctx("ctx_a", "A", 0, 0),
    ...[-260, 100, 460].flatMap((x, i) => [
      ctx(`ctx_top_${i}`, `Top ${i}`, x - 100, -4000),
      ctx(`ctx_end_${i}`, `End ${i}`, x - 100, 4000),
    ]),
  ],
  [0, 1, 2].map((i) => related(`ctx_top_${i}`, `ctx_end_${i}`)),
);

test("where no slot is clean a new context takes the free one it took before, on every hint and without one", async () => {
  for (const side of SIDES) {
    const { format, doc } = await placed(CAUGHT, downstream("ctx_a", { [side]: "ctx_a" }));
    assert.deepEqual(format, [`placed ctx_x ${WORDS[side]} ctx_a`], side);
    const spot = { rightOf: [360, 0], below: [0, 270], leftOf: [-360, 0], above: [0, -270] }[side];
    assert.deepEqual(at(doc, "ctx_x"), spot, side);
  }
  const { format } = await placed(CAUGHT, downstream("ctx_a"));
  assert.deepEqual(format, ["placed ctx_x right of ctx_a"]);
});

test("a move to a named side goes there, whatever line runs there; near takes a clean side, else a free one", async () => {
  const text = (base: string): string => {
    const doc = parsed(base);
    return map([...doc.contexts, ctx("ctx_x", "X", 3000, 3000)], [...doc.relationships, related("ctx_a", "ctx_x")]);
  };
  const right = await placed(text(CROSSED), [{ op: "move", ids: ["ctx_x"], rightOf: "ctx_a" }]);
  assert.deepEqual([right.format, at(right.doc, "ctx_x")], [["moved ctx_x right of ctx_a"], [360, 0]]);
  const near = await placed(text(CROSSED), [{ op: "move", ids: ["ctx_x"], near: "ctx_a" }]);
  assert.deepEqual([near.format, at(near.doc, "ctx_x")], [["moved ctx_x near ctx_a, below it"], [0, 270]]);
  const caught = await placed(text(CAUGHT), [{ op: "move", ids: ["ctx_x"], near: "ctx_a" }]);
  assert.deepEqual([caught.format, at(caught.doc, "ctx_x")], [["moved ctx_x near ctx_a, right of it"], [360, 0]]);
});

test("the wider gap refuses nothing: where 160 has no room a move, an add, a batch and tidy go by the gap of 50", async () => {
  // every context of the conference map to every side of every other one, Schedule Management's 270 below included
  const ids = parsed(CONFERENCE).contexts.map((c) => c.id);
  for (const id of ids) {
    for (const [anchor, hint] of ids.flatMap((a) => [...SIDES, "near"].map((h) => [a, h] as const))) {
      if (anchor === id) continue;
      const { format } = await placed(CONFERENCE, [{ op: "move", ids: [id], [hint]: anchor }]);
      assert.equal(format.length, 1, `${id} ${hint} ${anchor}`);
    }
  }
  const below = await placed(CONFERENCE, [{ op: "move", ids: ["ctx_auth"], below: "ctx_evaluation" }]);
  assert.deepEqual(below.format, ["moved ctx_auth below ctx_evaluation"]);
  assert.equal(at(below.doc, "ctx_auth")[1], at(below.doc, "ctx_evaluation")[1] + 110 + 50);

  // at the map's bounds the gap of 50 still fits
  const edge = map([ctx("ctx_a", "A", 999_500, 0), ctx("ctx_b", "B", 0, 0)]);
  const added = await placed(edge, LOOSE);
  assert.deepEqual([added.format, at(added.doc, "ctx_x")], [["placed ctx_x right of ctx_a"], [999_750, 0]]);
  const moved = await placed(edge, [{ op: "move", ids: ["ctx_b"], rightOf: "ctx_a" }]);
  assert.deepEqual(at(moved.doc, "ctx_b"), [999_750, 0]);
  const over = map([ctx("ctx_a", "A", 999_500, 0), ctx("ctx_b", "B", 999_510, 0)], [related("ctx_a", "ctx_b")]);
  assert.deepEqual(at(parsed((await CONTEXT_MAP.layout(over, "tidy")).text), "ctx_b"), [999_750, 0]);

  // ctx_z takes both slots next to where the wider gap puts ctx_b, though ctx_b itself has room there: 50 for both
  const row = map(
    [
      [0, 40],
      [900, 900],
      [1200, 1200],
      [0, 500],
    ].map(([x, y], i) => ctx(`ctx_${"abcz"[i]}`, "abcz"[i]!, x!, y!)),
  );
  const lined = await placed(row, [{ op: "move", ids: ["ctx_b", "ctx_c"], below: "ctx_a" }]);
  assert.deepEqual(lined.format, ["moved ctx_b below ctx_a", "moved ctx_c below ctx_b"]);
  assert.deepEqual(
    [at(lined.doc, "ctx_b"), at(lined.doc, "ctx_c")],
    [
      [0, 200],
      [0, 360],
    ],
  );
});

test("a context that stands where its hint puts it stays, on a line or not, and nothing else ever moves", async () => {
  for (const [base, hint] of [
    [CROSSED, "rightOf"],
    [CROSSED, "near"],
    [CAUGHT, "near"],
    [CAUGHT, "above"],
  ] as const) {
    const moved = await CONTEXT_MAP.apply(
      (await CONTEXT_MAP.apply(base, downstream("ctx_a", { below: "ctx_a" }))).text,
      [{ op: "move", ids: ["ctx_x"], [hint]: "ctx_a" }],
    );
    const again = await CONTEXT_MAP.apply(moved.text, [{ op: "move", ids: ["ctx_x"], [hint]: "ctx_a" }]);
    assert.deepEqual([again.unchanged, again.report.format], [true, undefined], hint);
    const still = (doc: CmDocument): BoundedContext[] => doc.contexts.filter((c) => c.id !== "ctx_x");
    assert.deepEqual(still(parsed(moved.text)), still(parsed(base)), `${hint}: every other context where it was`);
  }
});

test("a move of two or three contexts sent again changes nothing: none was placed by where a later one still stood", async () => {
  let asked = 0;
  const again = async (text: string, move: Ops[number]): Promise<void> => {
    const first = await CONTEXT_MAP.apply(text, [move]).catch((e: unknown) => {
      assert.ok(isEngineRefusal(e) && e.code === "no-room", String(e));
    });
    if (!first) return;
    asked++;
    const second = await CONTEXT_MAP.apply(first.text, [move]);
    assert.deepEqual([second.unchanged, second.report.format], [true, undefined], JSON.stringify(move));
  };
  // ctx_b and ctx_c are both related to ctx_d: by the other's line where it was, each went to another side every time
  const four = [ctx("ctx_a", "A", 300, 800), ctx("ctx_b", "B", 900, 100), ctx("ctx_c", "C", 300, 600)];
  await again(map([...four, ctx("ctx_d", "D", 800, 500)], [related("ctx_b", "ctx_d"), related("ctx_c", "ctx_d")]), {
    op: "move",
    ids: ["ctx_b", "ctx_c"],
    near: "ctx_a",
  });
  await again(CONFERENCE, { op: "move", ids: ["ctx_schedule", "ctx_submission"], near: "ctx_auth" });
  // every two and every three contexts of the conference map in every order, near every other and lined up below it
  const ids = parsed(CONFERENCE).contexts.map((c) => c.id);
  const lists = ids.flatMap((a) =>
    ids.flatMap((b) => (b === a ? [] : [[a, b], ...ids.filter((c) => c !== a && c !== b).map((c) => [a, b, c])])),
  );
  for (const list of lists) {
    for (const anchor of ids.filter((id) => !list.includes(id))) {
      for (const hint of ["near", "below"]) await again(CONFERENCE, { op: "move", ids: list, [hint]: anchor });
    }
  }
  // a line-up below one of the map's contexts has no room where another one lies in its way; near one there always is
  assert.ok(asked > 800, `${asked} moves sent again`);
});

test("tidy: 160 off a context it is related to, 50 off any other, in a pile too, and a second one changes nothing", async () => {
  const pile = map(
    ["a", "b", "c", "d"].map((id) => ctx(`ctx_${id}`, id.toUpperCase(), 40, 40)),
    [related("ctx_a", "ctx_b"), related("ctx_a", "ctx_c"), related("ctx_c", "ctx_d")],
  );
  const tidied = await CONTEXT_MAP.layout(pile, "tidy");
  const doc = parsed(tidied.text);
  // ctx_c comes to stand next to ctx_b, which it is not related to
  assert.deepEqual(
    doc.contexts.map((c) => c.position.x),
    [40, 400, 650, 1010],
  );
  assert.equal((await CONTEXT_MAP.layout(tidied.text, "tidy")).unchanged, true);
});

// ── generated maps ──────────────────────────────────────────────────────────

/** a stream of numbers from 0 to 1, the same for one seed (mulberry32) */
function* numbers(seed: number): Generator<number, never> {
  let state = seed;
  for (;;) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    yield ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }
}

/** a map of 4 to 12 contexts, none closer than 20 to another, and as many relationships as a drawn map has, or more */
function generated(seed: number): string {
  const stream = numbers(seed);
  const upTo = (n: number): number => Math.floor(stream.next().value * n);
  const contexts: ReturnType<typeof ctx>[] = [];
  const n = 4 + upTo(9);
  for (let tries = 0; contexts.length < n && tries < 500; tries++) {
    const c = ctx(`ctx_${contexts.length}`, `C${contexts.length}`, upTo(140) * 10, upTo(110) * 10);
    const gone = contexts.some(
      ({ position: p }) => Math.abs(p.x - c.position.x) < 220 && Math.abs(p.y - c.position.y) < 130,
    );
    if (!gone) contexts.push(c);
  }
  const pairs = contexts.flatMap((a, i) => contexts.slice(i + 1).map((b) => [a.id, b.id] as const));
  const share = 0.1 + stream.next().value * 0.3;
  return map(
    contexts,
    pairs
      .filter(() => stream.next().value < share)
      .map(([a, b]) => related(a, b, { upstreamRoles: ["OHS"], downstreamRoles: ["ACL"] })),
  );
}

/** the slots a sweep tries on a side of `anchor`, `gap` away, for a context of the default size, in order */
function slotsOf(anchor: Rect, side: Side, gap = 160): Rect[] {
  const [width, height] = [200, 110];
  const [across, down] = [width + gap, height + gap];
  const x = { rightOf: anchor.x + across, leftOf: anchor.x - across, below: anchor.x, above: anchor.x }[side];
  const y = { rightOf: anchor.y, leftOf: anchor.y, below: anchor.y + down, above: anchor.y - down }[side];
  const step = side === "above" ? -30 : 30;
  return Array.from({ length: 50 }, (_, i) => ({ x, y: y + i * step, width, height }));
}

/** how far down (or up) from its first slot one still faces a neighbour of the default size: as far as that is from it */
const FACING: Readonly<Record<Side, number>> = { rightOf: 360, leftOf: 360, below: 270, above: 270 };

test("generated maps: clean wherever a slot that faces the neighbour is, never far from it, the same each time", async () => {
  let [cleanOnes, swept, beside, further] = [0, 0, 0, 0];
  for (let seed = 1; seed <= 100; seed++) {
    const text = generated(seed);
    const before = new DrawnMap(parsed(text));
    const ids = parsed(text).contexts.map((c) => c.id);
    const anchor = ids[seed % ids.length]!;
    const free = (slot: Rect): boolean => ids.every((id) => !before.overlap(slot, before.box(id), 20));
    /** the first slot of a side that faces the neighbour and is free, and clean with a pixel to spare for the walk's points */
    const cleanOn = (side: Side): Rect | undefined =>
      slotsOf(before.box(anchor), side)
        .slice(0, FACING[side] / 30 + 1)
        .find((s) => free(s) && before.clean("ctx_x", s, [anchor], 1));
    for (const hint of [...SIDES, "near", undefined] as const) {
      const what = `map ${seed}, ${hint ?? "no hint"} of ${anchor}`;
      const ops = downstream(anchor, hint === undefined ? {} : { [hint]: anchor });
      const { doc, drawn, format } = await placed(text, ops);
      const slot = drawn.box("ctx_x");
      assert.ok(free(slot), `${what}: free of every other context`);
      assert.deepEqual(
        doc.contexts.filter((c) => c.id !== "ctx_x").sort(byId),
        [...parsed(text).contexts].sort(byId),
        what,
      );
      assert.deepEqual(at((await placed(text, ops)).doc, "ctx_x"), at(doc, "ctx_x"), `${what}: the same again`);
      const sides = hint === undefined || hint === "near" ? SIDES : [hint];
      if (sides.some((s) => cleanOn(s) !== undefined)) {
        cleanOnes++;
        assert.ok(before.clean("ctx_x", slot, [anchor], -1), `${what}: clean, as a slot it could take is`);
        assert.deepEqual(drawn.problems("ctx_x"), [], `${what}: nothing a person would see wrong`);
        // a side whose first slot is clean is taken as it is: no sweep goes on without a reason
        const asItIs = sides.filter((s) => {
          const first = slotsOf(before.box(anchor), s)[0]!;
          return free(first) && before.clean("ctx_x", first, [anchor], 1);
        });
        if (hint !== undefined && asItIs.length > 0) assert.doesNotMatch(format[0]!, /further along/, what);
        if (format[0]!.endsWith(ALONG)) swept++;
      }
      if (hint === undefined || hint === "near") continue;
      // a named side: no further than the slots that face the neighbour, unless those next to it are taken: then the
      // first free slot of a sweep at the gap of 50, as the rule that looks at the contexts alone has it
      const [first, close] = [slotsOf(before.box(anchor), hint)[0]!, slotsOf(before.box(anchor), hint, 50)];
      if (Math.abs(slot.y - first.y) <= FACING[hint] && Math.abs(slot.x - first.x) <= 110) beside++;
      else {
        further++;
        assert.ok(!free(close[0]!), `${what}: past a free slot next to it`);
        assert.deepEqual(slot, close.find(free), `${what}: the first free one from there`);
      }
    }
  }
  // the maps ask all of it: clean slots taken, some of them swept to, next to the neighbour and past what is there
  const asked = `${cleanOnes} clean, ${swept} swept, ${beside} facing the neighbour, ${further} further`;
  assert.ok(cleanOnes > 400 && swept > 40 && beside > 300 && further > 10, asked);
});

const byId = (a: BoundedContext, b: BoundedContext): number => (a.id < b.id ? -1 : 1);

/** 50 ops each: contexts near `anchor`, in the grid and as downstreams of `upstream`'s */
const batches = (anchor: (i: number) => string, upstream: (i: number) => string): readonly [string, Ops][] => [
  ["near", Array.from({ length: 50 }, (_, i) => ({ op: "add", kind: "core", name: `X${i}`, near: anchor(i) }))],
  ["the grid", Array.from({ length: 50 }, (_, i) => ({ op: "add", kind: "core", name: `X${i}` }))],
  ["an upstream", Array.from({ length: 25 }, (_, i) => downstreamOf(upstream(i), i)).flat()],
];

test("a batch of 50 ops on a map of a thousand contexts and a thousand long lines: well under a second", async (t) => {
  const stream = numbers(7);
  const id = (i: number): string => `ctx_${String(i).padStart(4, "0")}`;
  const contexts = Array.from({ length: 1000 }, (_, i) => ctx(id(i), id(i), (i % 32) * 620, Math.floor(i / 32) * 420));
  const pairs = new Set<string>();
  while (pairs.size < 1000) {
    const [a, b] = [0, 1].map(() => Math.floor(stream.next().value * 1000)).sort((x, y) => x - y) as [number, number];
    if (a !== b) pairs.add(`${a} ${b}`);
  }
  const text = map(
    contexts,
    [...pairs].map((p) => {
      const [a, b] = p.split(" ").map(Number) as [number, number];
      return related(id(a), id(b));
    }),
  );
  const bound = kitBoundOn(1_000);
  for (const [what, ops] of batches(
    (i) => id(i * 19),
    (i) => id(i * 37),
  )) {
    const timing = await kitTimed(bound, () => CONTEXT_MAP.apply(text, ops));
    t.diagnostic(`${process.platform}: 50 ops placed by ${what}: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

/**
 * K13's bound (docs/local-designiq-phase-2.md, G9) on the worst drawing for a slot: 40,000 lines, 5.2 MB, from a row
 * far up on the right to a column far down on the left. The box around each holds every slot next to ctx_a and the
 * grid, though none runs near one, and behind them in the file stand three long lines that every slot next to ctx_a
 * lies on, so that a sweep finds no clean one. A sweep that tested every line for every slot would take many times
 * the bound.
 */
test("K13: a batch of 50 ops among 40,000 lines that pass every slot by", async (t) => {
  const id = (i: number): string => `ctx_${String(i).padStart(5, "0")}`;
  const side = 200;
  const contexts = [
    ctx("ctx_a", "A", 0, 0),
    ...Array.from({ length: side }, (_, i) => ctx(id(i), id(i), 9000 + i * 220, -4000)),
    ...Array.from({ length: side }, (_, i) => ctx(id(side + i), id(side + i), -4000, 9000 + i * 130)),
    ...[-260, 100, 460].flatMap((x, i) => [
      ctx(`ctx_top_${i}`, `Top ${i}`, x - 100, -9000),
      ctx(`ctx_end_${i}`, `End ${i}`, x - 100, 12_000),
    ]),
  ];
  const lines = Array.from({ length: side * side }, (_, i) =>
    related(id(Math.floor(i / side)), id(side + (i % side)), { id: `r${i}` }),
  );
  const text = map(contexts, [...lines, ...[0, 1, 2].map((i) => related(`ctx_top_${i}`, `ctx_end_${i}`))]);
  const bound = kitBoundOn(2_000);
  for (const [what, ops] of batches(
    () => "ctx_a",
    () => "ctx_a",
  )) {
    // near ctx_a there is room for 40 contexts, so that batch ends in a refusal: the pass at 160 and the one at 50
    const timing = await kitTimed<unknown>(bound, () =>
      what === "near" ? CONTEXT_MAP.refusal(text, ops) : CONTEXT_MAP.apply(text, ops),
    );
    t.diagnostic(`K13 ${process.platform}: 50 ops placed by ${what}, ${text.length} bytes: ${kitTook(timing)}`);
    assert.ok(timing.ms < bound, `${what}: ${kitTook(timing)}, the bound is ${bound} ms`);
  }
});

const downstreamOf = (upstream: string, i: number): Ops => [
  { op: "add", kind: "core", name: `X${i}`, as: `$x${i}` },
  { op: "connect", pattern: "upstream-downstream", upstream, downstream: `$x${i}` },
];

test("the maps the modeler drew: a new downstream of any context, hinted or not, has nothing in its way", async () => {
  for (const name of ["conference.cm.json", "conference-planner.cm", "order-fulfilment.cm"] as const) {
    const text = input(name);
    for (const c of parsed(text).contexts) {
      for (const hint of [{}, { near: c.id }] as Record<string, string>[]) {
        const { drawn } = await placed(text, downstream(c.id, hint));
        assert.deepEqual(drawn.problems("ctx_x"), [], `${name}, ${c.id}, ${JSON.stringify(hint)}`);
      }
    }
  }
});
