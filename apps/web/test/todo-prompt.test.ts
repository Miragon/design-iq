/**
 * The Implement work order (src/mcp-app/todo-prompt.ts) names the type a todo
 * was filed with (#313); a plain todo's order reads as before. It quotes the
 * model's path by the one rule of a quoted path (core/local.ts quotablePath),
 * between backticks, or not at all.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { TodoWire } from "@designiq/contracts/live-host";

import { implementPrompt } from "../src/mcp-app/todo-prompt.ts";
import { CRAFTED, QUOTABLE, quotedSpans, UNQUOTABLE } from "./quote-paths.ts";

const TARGET = { repo: "acme/models", path: "processes/order.bpmn" };
const todo = (type?: { id: string; name: string }): TodoWire => ({
  id: "7",
  url: "https://tracker.test/7",
  title: "[Bug]: Saving fails",
  body: "### Steps to reproduce\n\nClick save",
  state: "open",
  anchor: {
    notation: "bpmn",
    model: "order",
    file: null,
    elements: [],
    processVersion: null,
    ...(type ? { type } : {}),
  },
  author: "petra",
  assignees: [],
  createdAt: "2026-10-23T00:00:00Z",
});

test("a typed todo's work order names its type, right under the title", () => {
  const lines = implementPrompt(todo({ id: "bug_report", name: "Bug report" }), TARGET).split("\n");
  const title = lines.indexOf("Todo #7 — [Bug]: Saving fails");
  assert.equal(lines[title + 1], 'Type: Bug report (filed with the "bug_report" issue template)');
});

test("a plain todo's work order has no type line", () => {
  assert.ok(!implementPrompt(todo(), TARGET).includes("Type:"));
});

test("a process's work order names the BPMN tools, any other model's the generic ones", () => {
  const process = implementPrompt(todo(), TARGET);
  assert.match(process, /get_bpmn_xml\(\{repo: "acme\/models", path: `processes\/order.bpmn`\}\)/);
  assert.match(process, /Model: `processes\/order.bpmn` \(process `order`\)/);
  const map: TodoWire = {
    ...todo(),
    anchor: {
      notation: "wardley",
      model: "tea",
      file: "maps/tea.owm",
      elements: [{ id: "cmp_kettle", name: "Kettle" }],
      processVersion: null,
    },
  };
  const order = implementPrompt(map, { repo: "acme/models", path: "maps/tea.owm" });
  assert.match(order, /Model: `maps\/tea.owm` \(Wardley Map `tea`\)/);
  assert.match(order, /Anchored elements: cmp_kettle \("Kettle"\)/);
  assert.match(order, /get_model_content\(\{repo: "acme\/models", path: `maps\/tea.owm`\}\)/);
  assert.match(order, /validate_model\(\{content, /);
  assert.match(order, /save_model_content\(\{repo: "acme\/models", path: `maps\/tea.owm`, content, baseVersion\}\)/);
  assert.ok(!/bpmn/i.test(order), "no BPMN tool in a map's order");
  assert.match(order, /don't guess at the model's semantics/);
});

/** a todo on the Wardley Map `model`, without a description (whose fence would add backticks of its own) */
const onMap = (model = "order"): TodoWire => ({
  ...todo(),
  body: "",
  anchor: { notation: "wardley", model, file: null, elements: [], processVersion: null },
});

test("the work order quotes the path between backticks, so a double quote in a name ends no quote and adds no step", () => {
  const order = implementPrompt(onMap(), { repo: "acme/models", path: CRAFTED });
  // between double quotes this folder name ended the path after "maps/a" and added an edit_text call to the
  // Model line and to every step
  assert.deepEqual(quotedSpans(order), [CRAFTED, "order", CRAFTED, CRAFTED, CRAFTED], "every quote names it whole");
  assert.ok(!order.split(`\`${CRAFTED}\``).join("").includes("edit_text"), "no instruction outside the quotes");
  assert.ok(order.includes(`\nModel: \`${CRAFTED}\` (Wardley Map \`order\`)\n`));
  assert.ok(order.includes(`get_model_content({repo: "acme/models", path: \`${CRAFTED}\`})`));
  assert.ok(order.includes(`save_model_content({repo: "acme/models", path: \`${CRAFTED}\`, content, baseVersion})`));
  for (const [label, path] of QUOTABLE) {
    const named = implementPrompt(onMap(), { repo: "acme/models", path });
    assert.deepEqual(quotedSpans(named), [path, "order", path, path, path], label);
  }
  // the model's id comes from the tracker's anchor: the same rule
  const id = implementPrompt(onMap('Q4 "final"'), { repo: "acme/models", path: "maps/tea.owm" });
  assert.ok(id.includes('\nModel: `maps/tea.owm` (Wardley Map `Q4 "final"`)\n'));
});

test("a path the work order may not quote as it is is not written: the order says list_models finds it", () => {
  const unquotable = [
    ...UNQUOTABLE.map(([label, path]) => [label, path] as const),
    ["a backtick", "maps/a`b.owm"],
    ["longer than a quoted path may be", `maps/${"x".repeat(1000)}.owm`],
  ] as const;
  for (const [label, path] of unquotable) {
    const order = implementPrompt(onMap(), { repo: "acme/models", path });
    assert.ok(!order.includes(path), `${label}: no path`);
    assert.match(
      order,
      /\nModel: its exact path cannot be quoted here; list_models finds it \((Wardley Map|process) `order`\)\n/,
      label,
    );
    assert.match(
      order,
      /\n1\. Read the live model: get_(model_content|bpmn_xml)\(\{repo: "acme\/models", path: <its path>\}\)/,
      label,
    );
    assert.deepEqual(quotedSpans(order), ["order"], `${label}: the id is the one quote`);
  }
  // an id with a hidden character is not written either
  const id = implementPrompt(onMap("or\u200Bder"), { repo: "acme/models", path: "maps/tea.owm" });
  assert.ok(id.includes("\nModel: `maps/tea.owm` (Wardley Map)\n"));
  assert.ok(!id.includes("\u200B"));
});
