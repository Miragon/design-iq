/**
 * The pieces behind the edit tools that the stdio tests cannot reach: edit_text's
 * loop when the file changes between its read and its save (applied again, or a
 * conflict when the version is pinned), the engine's words in local words without
 * quoted source (domain/engine-words.ts), and the report fitting (domain/answer.ts).
 * Canaries are random and never printed.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { editText } from "../src/application/text-edit.ts";
import { capText, fitLists, jsonBytes, LINE_CAP } from "../src/domain/answer.ts";
import { engineOutlineLines, engineText, engineWordsOf, localWords } from "../src/domain/engine-words.ts";
import type { ContentStore } from "../src/ports/content-store.ts";
import { canary, contextFor, makeRepo } from "./fixtures.ts";

const MAP = "processes/tea.owm";
const TEA = "title Tea\ncomponent Tea [0.63, 0.81]\ncomponent Water [0.38, 0.82]\nTea -> Water\n";

/** a store whose first `saves` saves are preceded by another writer's change to the file */
function racing(root: string, store: ContentStore, saves: number): ContentStore {
  let left = saves;
  return new Proxy(store, {
    get(target, key, receiver) {
      if (key !== "save") return Reflect.get(target, key, receiver) as unknown;
      return async (...args: Parameters<ContentStore["save"]>) => {
        if (left-- > 0) {
          const file = join(root, args[1]);
          writeFileSync(file, `${readFileSync(file, "utf8")}component Milk [0.6, 0.5]\n`);
        }
        return target.save(...args);
      };
    },
  });
}

test("edit_text: a change on disk between the read and the save gets the edit applied again to the new text", async () => {
  const root = makeRepo({ [MAP]: TEA });
  const base = contextFor(root);
  const ctx = { ...base, store: racing(root, base.store, 1) };
  const out = await editText(ctx, {
    path: MAP,
    find: "component Water [0.38, 0.82]",
    replace: "component Water [0.4, 0.82]",
  });
  assert.equal(out.ok, true, "applied");
  assert.equal(out.ok && out.attempts, 2, "on the second attempt");
  const disk = readFileSync(join(root, MAP), "utf8");
  assert.match(disk, /component Water \[0\.4, 0\.82\]/, "the edit is on disk");
  assert.match(disk, /component Milk/, "and the other writer's change too");
});

test("edit_text: with a pinned version, or a file that keeps changing, it is a conflict and nothing is written", async () => {
  const root = makeRepo({ [MAP]: TEA });
  const base = contextFor(root);
  const read = await base.store.read(base.repo, MAP);
  const pinned = { ...base, store: racing(root, base.store, 1) };
  const out = await editText(pinned, {
    path: MAP,
    find: "title Tea",
    replace: "title Tea Shop",
    baseVersion: read.baseVersion,
  });
  assert.equal(!out.ok && "conflict" in out && out.conflict, true, "pinned: a conflict");
  assert.ok(!readFileSync(join(root, MAP), "utf8").includes("Tea Shop"), "pinned: nothing written");

  const busy = { ...base, store: racing(root, base.store, 10) };
  const kept = await editText(busy, { path: MAP, find: "title Tea", replace: "title Tea Shop" });
  assert.equal(!kept.ok && "conflict" in kept && kept.attempts, 3, "kept changing: three attempts, then a conflict");
  assert.ok(!readFileSync(join(root, MAP), "utf8").includes("Tea Shop"), "kept changing: nothing written");
});

test("engine words: the Live Host's tool names become designIQ local's", () => {
  assert.equal(
    localWords("Run get_process_outline (or its `find`), then edit_process; layout_process redraws; validate_bpmn"),
    "Run get_outline (or its `find`), then edit_model; layout_model redraws; validate",
  );
  assert.equal(localWords("the ops in edit_process's description"), "the operations describe_operations lists");
  assert.equal(localWords("its XML needs a fix first (save_bpmn_xml)"), "its XML needs a fix first (open_modeler)");
  assert.equal(
    localWords("the ops in edit_process's description lists every operation with its fields."),
    "describe_operations lists every operation with its fields.",
  );
  assert.equal(
    localWords("Run the kinds in edit_process's description for the full list."),
    "Run describe_operations for the full list.",
  );
});

test("engine words: a parser's message, an import warning and a platform finding keep no word of the file", () => {
  const secret = canary();
  const parse = engineText(`E_PARSE: Cannot parse BPMN XML: unparsable content ${secret} hello detected\nhint: x`);
  assert.ok(!parse.includes(secret), "E_PARSE: no quote");
  assert.match(parse, /^E_PARSE: cannot read the file as BPMN XML \(validate names the line\)$/m);

  const lossy = engineText(
    `E_IMPORT_LOSSY: The XML contains content bpmn-moddle cannot represent; writing it back would lose data\n` +
      `- unparsable content <bpmn:${secret}> detected\n- unknown type <bpmn:${secret}>\nhint: save_bpmn_xml`,
  );
  assert.ok(!lossy.includes(secret) && !lossy.includes("<bpmn:"), "E_IMPORT_LOSSY: no quote");
  assert.match(lossy, /drop 2 parts/, "E_IMPORT_LOSSY: counted");

  const lines = engineOutlineLines(
    `import: unparsable content <bpmn:${secret}> detected\nimport: unknown type <x:${secret}>\nprocess p "P"`,
  );
  assert.equal(lines.length, 2, "outline: the import lines become one");
  assert.ok(!lines.join("\n").includes(secret), "outline: no quote");
  assert.deepEqual(
    engineOutlineLines("state: 0 errors, 4 warnings (validate lists them and runs the project's lint)"),
    ["engine checks: 0 errors, 4 warnings (edit_model names those a change adds)"],
    "outline: the engine's state line names its own checks",
  );

  const ids = new Set(["Task_1"]);
  const validation = engineText(
    `E_VALIDATION in ops[0]: the change adds errors\n- [design-iq] bpmn/flow: Task_1 is a dead end (no outgoing flow) ${secret}`,
    ids,
  );
  assert.ok(!validation.includes(secret), "E_VALIDATION: the finding's message is replaced");
  assert.match(validation, /- \[design-iq\] bpmn\/flow: an element has no outgoing flow \(Task_1\)/);

  const listed = engineText(`- [bpmn/di] shape for ${secret} has no dc:Bounds\n- [W_C7_BAD_VALUE] camunda value`, ids);
  assert.ok(!listed.includes(secret), "a listed platform finding: replaced");
  assert.match(listed, /- \[W_C7_BAD_VALUE\] camunda value/, "the engine's own finding stays");
  assert.equal(engineText("E_NOT_FOUND in ops[0] (Task_x): No element"), "E_NOT_FOUND in ops[0] (Task_x): No element");
});

test("engine words: a registered engine's own words pass unchanged, the findings the gate lists get their fixed message", () => {
  const secret = canary();
  const own =
    'op 0 (connect): unknown type of relationship; send instead {"op":"connect","pattern":"partnership"}\n' +
    'title "duplicate ID review: unknown attribute"';
  assert.equal(engineWordsOf("context-map")(own), own, "the engine's own phrases are its own");
  assert.notEqual(engineWordsOf("bpmn")(own), own, "BPMN's text still loses an importer's phrases");
  const gate = engineWordsOf("context-map")(
    `the change would add 1 error the save gate refuses (lint 'block'):\n- [refs/dangling] ${secret} names nothing`,
  );
  assert.ok(!gate.includes(secret), "a listed platform finding: replaced");
  assert.match(gate, /^- \[refs\/dangling\] /m, "a listed platform finding: its rule stays");
});

test("engine words: a registered engine's line keeps the model's own words, a value or an id that reads as a Live Host tool or as the gate's prefix included", () => {
  // the engine is handed designIQ local's tool words, so its lines need no second translation: an overlap's example of
  // "edit_process" was shown as "edit_model", an input neither rule matches
  const words = engineWordsOf("dmn");
  for (const line of [
    'rule Rule_write of decision route and the earlier Rule_edit both match one input (Input_action "edit_process"), so it breaks UNIQUE (rules-overlap)',
    "rule edit_process of decision d is a duplicate of the earlier get_process_outline (duplicate-rule)",
    'rule R1 of decision d and the earlier R0 both match one input (Input_0 "[design-iq] bpmn/flow: x"), so it breaks UNIQUE (rules-overlap)',
    'rule R1 of decision d and the earlier R0 both match one input (Input_0 "- [refs/dangling] x"), so it breaks UNIQUE (rules-overlap)',
  ]) {
    assert.equal(words(line), line);
  }
  // the gate's own lines still get their rule's fixed message
  const secret = canary();
  const gate = words(`[design-iq] refs/dangling: ${secret} names nothing\n- [refs/dangling] ${secret} names nothing`);
  assert.ok(!gate.includes(secret), gate);
  assert.match(gate, /^\[design-iq\] refs\/dangling: /);
  assert.match(gate, /^- \[refs\/dangling\] /m);
});

test("fitLists: every listed string cut to a line, the report's JSON within the limit, a cut list ending in +N more", () => {
  const long = "x".repeat(LINE_CAP * 2);
  assert.equal(Array.from(capText(long)).length, LINE_CAP, "a long line is cut");
  const report = {
    ok: true,
    path: "processes/p.bpmn",
    created: Array.from({ length: 300 }, (_, i) => `userTask Task_${i} "Step ${i}"`),
    drawing: [long, `redraw #0: moved ${Array.from({ length: 500 }, (_, i) => `Task_${i}`).join(", ")}`],
    save: { warnings: Array.from({ length: 50 }, (_, i) => `bpmn/flow line ${i}: an element has no outgoing flow`) },
  };
  const fitted = fitLists(report, 4096);
  assert.ok(jsonBytes(fitted) <= 4096, "within 4 KB");
  assert.match(fitted.created.at(-1) ?? "", /^\+\d+ more$/, "created ends in +N more");
  assert.equal(fitted.path, report.path, "scalars stay");
  assert.ok(
    fitted.drawing.every((l) => Array.from(l).length <= LINE_CAP || /^\+\d+ more$/.test(l)),
    "lines cut",
  );
  assert.deepEqual(fitLists({ a: ["b"] }), { a: ["b"] }, "a small report is unchanged");
});
