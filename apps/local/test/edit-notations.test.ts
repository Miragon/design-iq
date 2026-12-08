/**
 * Which notations Claude edits, said the same way everywhere
 * (docs/local-designiq-phase-2.md, "Shared lists come from the registry", G1):
 * `edit_model` changes BPMN and every notation @designiq/model-engines/engines
 * registers an engine for (EDIT_NOTATIONS), `edit_text` the text lane. The server
 * instructions, the three op tool descriptions, the Claude Desktop extension's
 * long description and what to use instead are generated from those lists; the
 * skill's table and the guard's deny hints (through `--tables`) are held to them
 * here, the guard's embedded list in guard-drift.test.ts. Each generated text is
 * checked on today's list and on a longer one, so the generation is tested
 * before the first engine lands. G1's grep (PR 12) holds designIQ local's code,
 * its skill and its users' page to words that call no engine future work.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { editNotationsOf, layoutModesOf } from "@designiq/model-engines";
import { EDIT_NOTATIONS, ENGINES } from "@designiq/model-engines/engines";
import { byId, NOTATIONS } from "@designiq/notations";
import { templateFor } from "@designiq/notations/templates";

import { LONG_DESCRIPTION, longDescriptionFor } from "../scripts/manifest-text.ts";
import { describeOperations } from "../src/application/edit-model.ts";
import { insteadOf, joinWords, modelerTool, modelsWord, modelWord } from "../src/domain/edit-lanes.ts";
import { TEXT_LANE } from "../src/domain/text-edit/types.ts";
import { editToolDescriptions } from "../src/mcp/edit-tools.ts";
import { INSTRUCTIONS, instructionsFor } from "../src/mcp/instructions.ts";
import { GUARD, GUARD_NODE } from "./guard-harness.ts";

const SKILL = readFileSync(new URL("../plugin/skills/designiq-local/SKILL.md", import.meta.url), "utf8");

/** a longer list than today's: every check holds for the generation, not only for BPMN */
const LONGER = ["bpmn", "context-map", "board", "value-chain", "team-topology", "dmn"] as const;

/** the guard's deny hint per notation (`--tables`) */
const tables = JSON.parse(execFileSync(GUARD_NODE, [GUARD, "--tables"], { encoding: "utf8" })) as {
  hints: Record<string, string>;
};

/** the notations of `edit` with a layout mode in today's registry: layout_model's list */
const laidOut = (edit: readonly string[]): string[] => edit.filter((n) => layoutModesOf(ENGINES, n).length > 0);

/** the "To change a model" paragraph of a set of instructions */
const changeParagraph = (instructions: string): string =>
  instructions.split("\n\n").find((p) => p.startsWith("To change a model")) ?? "";

/** the text between `from` and the next `to` in `text` */
function between(text: string, from: string, to: string, where: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end >= 0, `${where}: the list of notations is where it was`);
  return text.slice(start + from.length, end);
}

/** a list in words as its items: "a, b and c" or "a, b or c" */
const items = (list: string): string[] => list.split(/, | and | or /);

/**
 * Where each op tool description names the notations edit_model changes: only
 * that list, so the text lane's "Event Storming boards" never stands in for "boards"
 */
const OP_LISTS = {
  edit_model: ["in this version ", " (call describe_operations"],
  describe_operations: ["for a notation (", "):"],
  layout_model: ["a model's diagram (", ", in the modes"],
} as const;

/** the skill's "Change" table: notation id to its "You change it with" cell */
function skillTable(): Map<string, string> {
  const rows = SKILL.split("\n").filter((l) => /^\| [A-Z]/.test(l) && !l.startsWith("| Notation"));
  const out = new Map<string, string>();
  for (const row of rows) {
    const [label, changeWith] = row
      .split("|")
      .slice(1, 3)
      .map((c) => c.trim());
    const notation = NOTATIONS.find((n) => n.label === label || n.label.startsWith(`${label} `));
    if (notation !== undefined && changeWith !== undefined) out.set(notation.id, changeWith);
  }
  return out;
}

test("the registry: BPMN and every registered engine, each a registered notation with a template", () => {
  assert.deepEqual(EDIT_NOTATIONS, editNotationsOf(ENGINES), "EDIT_NOTATIONS is the registry's");
  assert.equal(EDIT_NOTATIONS[0], "bpmn", "BPMN first");
  for (const notation of Object.keys(ENGINES)) {
    assert.ok(byId(notation), `${notation}: a registered notation`);
    assert.equal(ENGINES[notation]!.notation, notation, `${notation}: the engine's own notation`);
    assert.ok(templateFor(notation, "x", "X") !== undefined, `${notation}: create_model has a template`);
    assert.match(insteadOf(notation), /^edit_model changes it/, `${notation}: insteadOf sends it to edit_model`);
  }
});

test("insteadOf: an engine notation is edit_model's, with where a person edits it", () => {
  const modeler = (n: string): string | undefined => MCP_APP_WIDGETS.find((w) => w.notation === n)?.tool;
  // BPMN keeps the sentence it has always had
  assert.match(insteadOf("bpmn", LONGER), /^edit_model changes a BPMN 2\.0 process \(describe_operations/);
  for (const notation of LONGER.filter((n) => n !== "bpmn")) {
    const sentence = insteadOf(notation, LONGER);
    assert.match(sentence, /^edit_model changes it \(describe_operations lists its operations\), and a person/);
    const tool = modeler(notation);
    if (tool) assert.ok(sentence.endsWith(`a person edits it in its modeler (${tool}).`), `${notation}: its modeler`);
  }
  assert.ok(insteadOf("board", LONGER).endsWith("a person edits it in a text editor."), "a board: a text editor");
  // today's list, whichever engines it holds: edit_model's exactly for its notations
  for (const notation of NOTATIONS.map((n) => n.id)) {
    assert.equal(
      insteadOf(notation).startsWith("edit_model"),
      EDIT_NOTATIONS.includes(notation),
      `${notation}: insteadOf names edit_model exactly when the registry has its engine`,
    );
  }
  assert.match(insteadOf("wardley", LONGER), /^edit_text changes it/, "the text lane stays edit_text's");
});

test("the skill's table says edit_model for exactly the notations edit_model changes", () => {
  const table = skillTable();
  assert.deepEqual([...table.keys()].sort(), NOTATIONS.map((n) => n.id).sort(), "a row per notation");
  const withEditModel = [...table].filter(([, cell]) => cell.includes("`edit_model`")).map(([n]) => n);
  assert.deepEqual(withEditModel.sort(), [...EDIT_NOTATIONS].sort());
  for (const n of TEXT_LANE) assert.ok(table.get(n)?.includes("`edit_text`"), `${n}: edit_text`);
});

test("G1: the instructions, the three descriptions, the skill, the guard and the long description name every engine notation as one Claude edits", () => {
  for (const notations of [EDIT_NOTATIONS, LONGER]) {
    const list = `${notations.length} notations`;
    const paragraph = changeParagraph(notations === EDIT_NOTATIONS ? INSTRUCTIONS : instructionsFor(notations));
    const opClause = between(paragraph, "To change a model, by notation: ", " with `edit_model`", "instructions");
    assert.deepEqual(items(opClause), notations.map(modelWord), `instructions, ${list}: edit_model's notations`);
    const descriptions = editToolDescriptions(notations, laidOut(notations));
    for (const [tool, [from, to]] of Object.entries(OP_LISTS)) {
      const named = between(descriptions[tool as keyof typeof OP_LISTS], from, to, tool);
      // layout_model: only the notations it lays out (every engine notation has a layout mode since PR 11)
      const expected = tool === "layout_model" ? laidOut(notations) : notations;
      assert.deepEqual(items(named), expected.map(modelsWord), `${tool}, ${list}: edit_model's notations`);
    }
    const long = notations === EDIT_NOTATIONS ? LONG_DESCRIPTION : longDescriptionFor(notations);
    assert.deepEqual(
      items(between(long, "and edits ", ". ", "the long description")),
      [...notations, ...TEXT_LANE].map(modelsWord),
      `the long description, ${list}: the models Claude edits`,
    );
  }
  assert.equal(INSTRUCTIONS, instructionsFor(EDIT_NOTATIONS), "INSTRUCTIONS are today's list's");
  assert.equal(LONG_DESCRIPTION, longDescriptionFor(EDIT_NOTATIONS), "LONG_DESCRIPTION is today's list's");
  const table = skillTable();
  for (const notation of EDIT_NOTATIONS) {
    assert.ok(table.get(notation)?.includes("`edit_model`"), `the skill: ${notation} changes with edit_model`);
    assert.ok(tables.hints[notation]?.includes("change it with edit_model"), `the guard: ${notation} to edit_model`);
  }
});

/** the repository's root, which the G1 grep names its places from */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/**
 * G1's grep: designIQ local's code, its skill and its users' page. The design doc
 * and ADR 0010 keep "phase 2" as the phase's name, and other docs use the words for
 * phases of their own, so the grep looks nowhere else.
 */
const G1_PLACES = ["apps/local/src", "apps/local/plugin/skills", "docs/designiq-local.md"];
/** words that call an engine future work now that every notation has its edit tool */
const FUTURE_WORDS = [/\bphase\s+2\b/i, /\bno\s+edit\s+tool\s+yet\b/i];

/** every file below `path` (a file itself when it is one) */
function filesBelow(path: string): string[] {
  const full = join(REPO, path);
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

test('G1: designIQ local\'s code, its skill and its users\' page say neither "phase 2" nor "no edit tool yet"', () => {
  const files = G1_PLACES.flatMap(filesBelow);
  assert.ok(files.length > 50, `the grep reads designIQ local's sources (${files.length} files)`);
  const hits = files.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return FUTURE_WORDS.filter((words) => words.test(text)).map((words) => `${relative(REPO, file)}: ${words.source}`);
  });
  assert.deepEqual(hits, [], "no text says an engine is still to come");
});

test("accept is said one way, in the instructions, the skill and the operations: only after a dry run and the user's yes, never an expected value", () => {
  const rule = "only after a dry run and the user's yes";
  const decisions = changeParagraph(INSTRUCTIONS);
  assert.ok(decisions.includes(`send the accept op ${rule}`), "the instructions");
  assert.ok(decisions.includes("Never write a case's expected value yourself."), "the instructions: no expected value");
  assert.ok(SKILL.includes(`send\n  the \`accept\` op ${rule}`), "the skill");
  assert.ok(SKILL.includes("Never write a case's expected\n  value yourself."), "the skill: no expected value");
  const operations = describeOperations("dmn", ENGINES).text;
  assert.ok(operations.includes(rule), "describe_operations' accept op");
});

test("the extension's long description names every notation's models, and the ones no modeler opens", () => {
  const first = LONG_DESCRIPTION.split("\n\n")[0]!;
  assert.deepEqual(
    items(between(first, "the models on your computer: ", ". ", "the long description")),
    NOTATIONS.map((n) => modelsWord(n.id)),
    "every registered notation's models, boards included",
  );
  const unopened = NOTATIONS.map((n) => n.id).filter((id) => modelerTool(id) === undefined);
  assert.ok(unopened.includes("board") && unopened.includes("markdown"), "neither a board nor Markdown has a modeler");
  assert.ok(
    first.includes(`Every model but ${joinWords(unopened.map(modelsWord))} opens in a designIQ modeler`),
    "the models no modeler opens, from the widget registry",
  );
});

test("layout_model's description names only the notations it lays out: DMN, since its requirements diagram's modes, among them", () => {
  assert.ok(EDIT_NOTATIONS.includes("dmn"), "edit_model changes DMN");
  assert.deepEqual(
    layoutModesOf(ENGINES, "dmn"),
    ["tidy", "redraw", "repair"],
    "DMN lays out its requirements diagram",
  );
  const { layout_model, edit_model } = editToolDescriptions(EDIT_NOTATIONS, laidOut(EDIT_NOTATIONS));
  assert.ok(layout_model.includes(modelsWord("dmn")), "layout_model names DMN decisions");
  assert.ok(edit_model.includes(modelsWord("dmn")), "edit_model does");
  const registered = editToolDescriptions(EDIT_NOTATIONS);
  assert.ok(registered.layout_model.includes(modelsWord("dmn")), "by default too: the registry's modes decide");
  // a notation without a layout mode stays out: the registry's modes decide, not the list of edit notations
  const without = editToolDescriptions(
    EDIT_NOTATIONS,
    laidOut(EDIT_NOTATIONS).filter((n) => n !== "dmn"),
  );
  assert.ok(!without.layout_model.includes(modelsWord("dmn")), "a notation without modes is not named");
});

test("layout_model's description promises of repair what every engine's repair does, a board's turned arrows included", () => {
  for (const notations of [EDIT_NOTATIONS, LONGER]) {
    const { layout_model } = editToolDescriptions(notations);
    assert.match(layout_model, /'repair' moves no node that has a place/, `${notations.length} notations`);
    assert.match(layout_model, /'repair' [^.]*\bturns\b[^.]*\./, `${notations.length} notations: it turns links`);
  }
});

test("edit_model's description asks for describe_operations once per notation before its first edit", () => {
  for (const notations of [EDIT_NOTATIONS, LONGER]) {
    assert.match(
      editToolDescriptions(notations).edit_model,
      /call describe_operations once per notation before its first edit/,
      `${notations.length} notations`,
    );
  }
});

test("the three edit tool descriptions together stay at or under 1,600 characters", () => {
  for (const notations of [EDIT_NOTATIONS, LONGER]) {
    const total = Object.values(editToolDescriptions(notations)).reduce((n, d) => n + d.length, 0);
    assert.ok(total <= 1600, `${notations.length} notations: ${total} characters`);
  }
});
