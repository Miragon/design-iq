/**
 * designIQ local's open gate (src/mcp-app/core/open-gate.ts, docs/local-designiq-design.md
 * "Widget changes" 10): a modeler waits for its open result before it loads, since the
 * result names the modeler id that decides which model shows. A result with an id opens
 * at once; an input alone waits RESULT_GRACE_MS for it; a result without an id waits for
 * the input. Driven on a clock the test moves (fakes.ts manualTimers), never t.mock.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ModelInput } from "../src/mcp-app/core/lifecycle.ts";
import {
  openGate,
  type Opening,
  type OpenResult,
  openResultOf,
  RESULT_GRACE_MS,
} from "../src/mcp-app/core/open-gate.ts";
import { manualTimers } from "./fakes.ts";

const ID = "mdl-7KQ2ZX4WPA";
const A: ModelInput = { path: "maps/tea.owm" };

function gate() {
  const timers = manualTimers();
  const opens: Opening[] = [];
  const joins: ModelInput[] = [];
  const lates: OpenResult[] = [];
  let release: () => void = () => {};
  let hold = false;
  const settled: string[] = [];
  const g = openGate({
    graceMs: RESULT_GRACE_MS,
    timers,
    onOpen: (o) => {
      opens.push(o);
      return hold ? new Promise<void>((r) => (release = r)) : undefined;
    },
    onJoin: (i) => void joins.push(i),
    onLate: (r) => void lates.push(r),
  });
  g.onSettled(() => void settled.push("settled"));
  return {
    g,
    timers,
    opens,
    joins,
    lates,
    settled,
    holdOpen: () => void (hold = true),
    release: () => release(),
  };
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

test("a result with an id opens at once and a following input joins it", async () => {
  const w = gate();
  assert.equal(w.g.holds(), false, "nothing to hold yet");
  w.holdOpen();
  w.g.result({ modeler: ID, repo: "models@1a2b3c4d" });
  assert.deepEqual(w.opens, [{ result: { modeler: ID, repo: "models@1a2b3c4d" } }], "no grace for a result with an id");
  assert.equal(w.g.holds(), true, "the open holds the no-input card while it runs");
  w.g.input(A);
  assert.deepEqual(w.joins, [A], "the input joins the open that had none");
  w.g.input({ path: "maps/coffee.owm" });
  assert.deepEqual(w.joins, [A], "once");
  w.release();
  await flush();
  assert.equal(w.g.holds(), false);
  assert.deepEqual(w.settled, ["settled"]);
  w.g.result({ modeler: ID });
  assert.deepEqual(w.lates, [], "the open had its result: a second one is no late result");
  assert.equal(w.timers.pending(), 0, "no timer left behind");
});

test("an input waits up to 5 s, then opens alone; a later result reaches onLate once", async () => {
  const w = gate();
  w.g.input(A);
  assert.equal(w.g.holds(), true, "the input is held for the result");
  w.timers.advance(RESULT_GRACE_MS - 1);
  assert.deepEqual(w.opens, [], "still waiting for the result");
  w.timers.advance(1);
  assert.deepEqual(w.opens, [{ input: A }], "the grace is over: the input opens alone");
  await flush();
  assert.equal(w.g.holds(), false);
  const late = { modeler: ID, repo: "models@1a2b3c4d" };
  w.g.result(late);
  w.g.result({ modeler: "mdl-AAAAAAAAAA" });
  assert.deepEqual(w.lates, [late], "at most once");
  w.g.input(A);
  assert.deepEqual(w.joins, [], "the open had its input: a re-delivered one is ignored");
  assert.equal(w.opens.length, 1);
});

test("a re-delivered input is ignored; a refused result opens nothing; an id-less result before the input opens with the input", async () => {
  // re-delivered before the result: the first input stays, and the result opens it at once
  const first = gate();
  first.g.input(A);
  first.g.input({ path: "maps/coffee.owm" });
  first.g.result({ modeler: ID });
  assert.deepEqual(first.opens, [{ input: A, result: { modeler: ID } }]);
  assert.equal(first.timers.pending(), 0, "the grace timer is cleared once the result came");

  // refused: nothing opens, not even when the grace runs out, and nothing is held
  const refused = gate();
  refused.g.input(A);
  refused.g.refused();
  assert.equal(refused.g.holds(), false, "a refused open holds nothing");
  refused.timers.advance(RESULT_GRACE_MS);
  refused.g.result({ modeler: ID });
  refused.g.input(A);
  assert.deepEqual(refused.opens, []);
  assert.deepEqual(refused.lates, []);
  assert.deepEqual(refused.joins, []);
  await flush();
  assert.deepEqual(refused.settled, ["settled"], "the wire hears that the gate holds nothing any more");

  // a result without an id (or with ids that disagree) waits for the input, and holds nothing alone
  for (const result of [{ repo: "models@1a2b3c4d" }, { conflict: true as const }, {}]) {
    const w = gate();
    w.g.result(result);
    assert.equal(w.g.holds(), false, "nothing to load yet: the no-input card may show");
    assert.deepEqual(w.opens, []);
    w.g.input(A);
    assert.deepEqual(w.opens, [{ input: A, result }], "opens with the input at once");
    assert.equal(w.timers.pending(), 0, "no grace: the result is in");
  }
});

test("what the gate hears of a delivered result: the modeler id wherever the host left it, the root id of its _meta", () => {
  const text = `Opened maps/tea.owm (Wardley Map, 12 lines).\nModeler id: ${ID}. The user can open other models in this modeler.`;
  assert.deepEqual(openResultOf({ content: [{ type: "text", text }] }), { modeler: ID });
  assert.deepEqual(openResultOf({ content: [{ type: "text", text }], _meta: { "designiq/repo": "models@1a2b3c4d" } }), {
    modeler: ID,
    repo: "models@1a2b3c4d",
  });
  assert.deepEqual(
    openResultOf({ structuredContent: { modelerId: ID }, _meta: { "designiq/modeler": "mdl-AAAAAAAAAA" } }),
    {
      conflict: true,
    },
  );
  assert.deepEqual(openResultOf({ _meta: { "designiq/repo": "models@1a2b3c4d" } }), { repo: "models@1a2b3c4d" });
  assert.deepEqual(openResultOf({ isError: true, content: [{ type: "text", text }] }), {});
  assert.deepEqual(openResultOf(undefined), {});
});

test("what the gate hears of the folder a delivered result names: structuredContent.root, else the text's last Folder line", () => {
  const text = (folder: string) =>
    `Opened maps/tea.owm (Wardley Map, 12 lines).\n${folder}\nModeler id: ${ID}. The user can open other models in this modeler.`;
  const block = (t: string) => [{ type: "text", text: t }];
  assert.deepEqual(openResultOf({ content: block(text("Folder: /work/models")) }), {
    modeler: ID,
    folder: "/work/models",
  });
  assert.deepEqual(
    openResultOf({
      content: block(
        text("Folder: /work/models (the only recent designIQ folder, as none was named; pass `root` for another)"),
      ),
    }).folder,
    "/work/models",
    "rule e's note is no part of the root",
  );
  assert.equal(
    openResultOf({ content: block(text("Folder: /work/models")), structuredContent: { root: "/work/other" } }).folder,
    "/work/other",
    "structuredContent.root wins",
  );
  assert.equal(
    openResultOf({ content: block(text("Folder: /work/models")), structuredContent: { root: "" } }).folder,
    "/work/models",
    "an empty structuredContent.root: the text's",
  );
  assert.equal(
    openResultOf({ content: [...block("Opened maps/tea.owm."), ...block("Folder: /work/models")] }).folder,
    "/work/models",
    "the text of every block",
  );
  assert.equal(openResultOf({ content: block(text("Folder: maps")) }).folder, undefined, "a relative path: none");
  assert.equal(openResultOf({ content: block(`Modeler id: ${ID}. Note.`) }).folder, undefined, "no Folder line");
  assert.deepEqual(
    openResultOf({ isError: true, content: block(text("Folder: /work/models")), structuredContent: { root: "/x" } }),
    {},
    "a refused open names none",
  );
});
