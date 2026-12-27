/**
 * The Board's reading on its own (ADR 0011, S1): BoardSource, BoardOverview, BoardOutline and
 * BoardFindings called directly, as @miragon/board-operations will call them, with a rule for a
 * model's file of the test's own (FILES). Their output is held to goldens, which designIQ's dispatch
 * gives too (board-golden.test.ts); each refusal of the strict reader and the boards shown on a board
 * to exact objects. The test imports the reading set and node:* only (rule
 * reading-level-tests-import-nothing-of-designiq) and reads the files reading-board-inputs.ts
 * declares, so the suite copies the two with the reading. DESIGNIQ_READING_OUT=write rewrites the
 * goldens.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { BoardOverview } from "../reading/board/derive.ts";
import { BoardSource } from "../reading/board/extract.ts";
import { BOARD_FINDING_CODES, type BoardFinding, BoardFindings } from "../reading/board/findings.ts";
import { BoardOutline } from "../reading/board/outline.ts";
import { CASES, FILES, GOLDEN_DIR, GOLDENS } from "./reading-board-inputs.ts";

const WRITE = process.env.DESIGNIQ_READING_OUT === "write";

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

test("the Board's reading, called directly, is its goldens (DESIGNIQ_READING_OUT=write rewrites them)", () => {
  const outputs = new Map<string, string>();
  for (const [name, raw] of Object.entries(CASES)) {
    const graph = new BoardSource(raw, FILES).graph();
    outputs.set(`${name}.graph.json`, json(graph));
    outputs.set(`${name}.view.json`, json(new BoardOverview(graph).derived()));
    outputs.set(`${name}.outline.json`, json(new BoardOutline(graph).model()));
    outputs.set(`${name}.findings.json`, json(new BoardFindings(raw, FILES).all()));
  }
  assert.deepEqual([...outputs.keys()].sort(), [...GOLDENS].sort(), "an output per declared golden");
  if (WRITE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const [name, text] of outputs) writeFileSync(join(GOLDEN_DIR, name), text);
  }
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), [...GOLDENS].sort(), "the declared goldens, no other");
  for (const [name, text] of outputs) {
    assert.equal(readFileSync(join(GOLDEN_DIR, name), "utf8"), text, `${name} is current (DESIGNIQ_READING_OUT=write)`);
  }
});

const HEADER = `{"format":"structured-model","meta":{"title":"Workshop","version":1},"version":1}`;
const NOTE = `{"id":"n_note","kind":"node","text":"Ask finance","type":"text"}`;

test("a text the strict reader refuses is one ERROR document-unreadable, in the reader's words, which name the line", () => {
  const refused: ReadonlyArray<readonly [lines: readonly string[], reason: string]> = [
    [[HEADER, NOTE.slice(0, 30)], "line 2 is no JSON"],
    [[HEADER, "", "[1]"], "line 3 is no JSON object"],
    [[HEADER, NOTE, NOTE], "line 3 repeats the element id n_note"],
    [[HEADER, NOTE, HEADER], "line 3 is a second header"],
    [[HEADER, `{"kind":"node"}`], "line 2 is neither the header nor an element with an id"],
    [
      [HEADER.replace(`"format"`, `"lanes":[],"format"`)],
      "line 1 has header keys the board would not write back: lanes",
    ],
    [[HEADER.replace(/1\}$/, "2}")], "line 1 has the format version 2, this board reads 1"],
    [[NOTE], "the text has no header line: not a board file"],
  ];
  for (const [lines, reason] of refused) {
    const expected: BoardFinding[] = [{ severity: "ERROR", code: "document-unreadable", message: reason, path: [] }];
    assert.deepEqual(new BoardFindings(lines.join("\n"), FILES).all(), expected, reason);
  }
  assert.deepEqual(new BoardFindings(`${HEADER}\n${NOTE}\n`, FILES).all(), []);
  // an empty file is a new board
  assert.deepEqual(new BoardFindings("", FILES).all(), []);
});

test("a model node that shows a board is a WARN with its node, by id; on a refused text the refusal stands alone", () => {
  const shows = (id: string, type: string, file: string): string => JSON.stringify({ id, kind: "node", type, file });
  const lines = [
    HEADER,
    shows("n_retro", "model", "processes/retro.board"),
    shows("n_order", "model", "processes/order-to-cash.bpmn"),
    shows("n_agenda", "model", "agenda.board"),
    // an image is a file, whatever its name
    shows("n_image", "image", "agenda.board"),
  ];
  const nested = (nodeId: string, file: string): BoardFinding => ({
    severity: "WARN",
    code: "nested-board-not-allowed",
    message: `board node ${nodeId} shows the board '${file}', and a board cannot be shown on a board`,
    nodeId,
  });
  assert.deepEqual(new BoardFindings(lines.join("\n"), FILES).all(), [
    nested("n_agenda", "agenda.board"),
    nested("n_retro", "processes/retro.board"),
  ]);
  assert.deepEqual(
    new BoardFindings([...lines, "{"].join("\n"), FILES).all().map((finding) => finding.code),
    ["document-unreadable"],
  );
});

test("which file is a model is the host's to say: without its rule a model node keeps its path alone", () => {
  const asked: string[] = [];
  const graph = new BoardSource(CASES.overview!, {
    modelAt: (path) => {
      asked.push(path);
      return undefined;
    },
  }).graph();
  const models = graph.nodes.filter((n) => n.type === "model");
  assert.deepEqual(
    models.map((n) => [n.extra?.file, n.extra?.notation, n.extra?.model]),
    asked.map((path) => [path, undefined, undefined]),
    "each model node's file asked for once, no other file",
  );
  assert.equal(asked.length, 4);
});

test("the finding codes follow the suite's grammar <subject>-<problem>", () => {
  assert.deepEqual(BOARD_FINDING_CODES, ["document-unreadable", "nested-board-not-allowed"]);
  for (const code of BOARD_FINDING_CODES) assert.match(code, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
