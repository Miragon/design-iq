/**
 * The leak check the stdio tests share (mcp-session.ts leaks): it finds file
 * syntax where the model reads it, in a result's decoded text blocks, not only in
 * the JSON on the wire, where a quote inside a text block is escaped, and a
 * canary also in part (canaryFragments); and its counterpart for the pure leak
 * checks (fixtures.ts holdsCanary).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { canary, CANARY_FRAGMENT, canaryFragments, fragmentsOf, holdsCanary } from "./fixtures.ts";
import { FILE_SYNTAX, leaks, type Recorded } from "./mcp-session.ts";

/** a tool result whose one text block is `text`, recorded as Session.call records it */
const result = (where: string, text: string, visible = true): Recorded => ({
  where,
  text: JSON.stringify({ content: [{ type: "text", text }] }),
  decoded: text,
  visible,
});

test("leaks finds a quoted needle inside a text block, whose quotes the JSON escapes", () => {
  const recorded = [
    result("waypoints", 'edge {"waypoints": [1, 2]}'),
    result("node", '{"kind":"node","id":"n1"}'),
    result("position", 'a "position" key'),
    result("clean", 'task Task_1 "Check order" -> EndEvent_1 (Flow_2)'),
    result("app only", '{"bounds": {}}', false),
  ];
  for (const r of recorded) {
    assert.ok(!r.text.includes('"waypoints"') && !r.text.includes('{"kind":"node"'), "the JSON escapes the quotes");
  }
  const needles = FILE_SYNTAX.filter((n) => typeof n === "string");
  assert.deepEqual(leaks(recorded, needles), ["waypoints", "node", "position"]);
  assert.deepEqual(leaks(recorded, needles, true), ["waypoints", "node", "position", "app only"]);
});

test("leaks finds a part of a canary: a cut copy, a slice, a canary split by a line break or an escape", () => {
  const c = canary();
  const random = c.slice(3);
  assert.equal(random.length, 18, "fixture: a canary's random part");
  const recorded = [
    result("whole", `task ${c}`),
    result("cut copy", `title "${c.slice(0, 16)}…"`),
    result("slice", `x ${random.slice(4, 14)} y`),
    result("upper case", `note ${random.slice(2, 14).toUpperCase()}`),
    result("line break", `${c.slice(0, 12)}\n${c.slice(12)}`),
    result("escape", `${c.slice(0, 12)}\\n${c.slice(12)}`),
    result("nine characters", `x ${random.slice(0, 9)} y`),
    result("another canary", `task ${canary()}`),
    // a record with no decoded text (a stderr line, raw JSON): only its own text is searched, in any case
    { where: "raw upper case", text: `note ${random.slice(2, 14).toUpperCase()}`, visible: true },
    result("app only", `${c.slice(0, 16)}…`, false),
  ];
  const found = ["whole", "cut copy", "slice", "upper case", "line break", "escape", "raw upper case"];
  assert.deepEqual(leaks(recorded, [c]), found);
  assert.deepEqual(leaks(recorded, [c], true), [...found, "app only"]);
  // what it looks for: every run of 10 characters of the random part
  const fragments = canaryFragments(c);
  assert.equal(fragments.length, 9);
  assert.ok(fragments.every((f) => f.length === CANARY_FRAGMENT && random.includes(f)));
  assert.deepEqual(canaryFragments("DIQ0123"), [], "a random part shorter than a fragment has none");
});

test("holdsCanary finds a part of a canary in a text: a cut copy, a slice, upper case, split by a line break", () => {
  const c = canary();
  const random = c.slice(3);
  for (const [where, text] of [
    ["whole", `task ${c}`],
    ["cut copy", `title "${c.slice(0, 16)}…"`],
    ["slice", `x ${random.slice(4, 14)} y`],
    ["upper case", `note ${random.slice(2, 14).toUpperCase()}`],
    ["line break", `${c.slice(0, 12)}\n${c.slice(12)}`],
    ["escape", JSON.stringify(`${c.slice(0, 12)}\n${c.slice(12)}`)],
  ] as const) {
    assert.equal(holdsCanary(text, c), true, where);
  }
  assert.equal(holdsCanary(`x ${random.slice(0, 9)} y`, c), false, "nine characters");
  assert.equal(holdsCanary(`task ${canary()}`, c), false, "another canary");
  // a canary of letters (the text lane's) names its own random part
  const letters = "Zqabcdefghijklmn";
  assert.equal(holdsCanary("refused. Zqabcdefghijk…", letters, fragmentsOf(letters.slice(2))), true, "letters");
  assert.equal(holdsCanary("refused. Zqabcdefghi…", letters, fragmentsOf(letters.slice(2))), false, "nine letters");
});
