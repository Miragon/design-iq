/**
 * The leak check the stdio tests share (mcp-session.ts leaks): it finds file
 * syntax where the model reads it, in a result's decoded text blocks, not only in
 * the JSON on the wire, where a quote inside a text block is escaped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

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
