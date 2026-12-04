/**
 * The text lane's success report (docs/local-designiq-design.md#text-lane):
 * the derived changes of an edit (elements added, removed and renamed, edges
 * added and removed, a Markdown edit's section and headings, the parse
 * warnings the file still has), never the lines before and after, and never
 * more than 4 KB of JSON (#ci-tests).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ANSWER_LIMIT,
  applyTextEdit,
  type TextEditReport,
  type TextEditResult,
} from "../src/domain/text-edit/index.ts";

const STORM = [
  "title Order to Cash",
  "event Order Placed [10, 20]",
  "command Ship Order [30, 20]",
  "Order Placed -> Ship Order",
  "",
].join("\n");

const MAP = [
  "title Tea Shop",
  "anchor Business [0.95, 0.63]",
  "component Cup of Tea [0.79, 0.61]",
  "component Tea [0.63, 0.81]",
  "Business -> Cup of Tea",
  "Cup of Tea -> Tea",
  "",
].join("\n");

const DOC = ["# Guide", "", "Intro text.", "", "## Setup", "", "Install it.", "", "## Use", "", "Run it.", ""].join(
  "\n",
);

function passed(result: TextEditResult): { text: string; report: TextEditReport } {
  assert.equal(result.ok, true, result.ok ? "" : `${result.code}: ${result.message}`);
  return result as { text: string; report: TextEditReport };
}

const storm = (find: string, replace: string, text = STORM) =>
  passed(applyTextEdit({ notation: "event-storming", path: "models/o2c.storm", text, find, replace }));
const map = (find: string, replace: string, text = MAP) =>
  passed(applyTextEdit({ notation: "wardley", path: "models/tea.owm", text, find, replace }));
const doc = (find: string, replace: string, text = DOC) =>
  passed(applyTextEdit({ notation: "markdown", path: "docs/guide.md", text, find, replace }));

const EMPTY = { added: [], removed: [], renamed: [], edgesAdded: [], edgesRemoved: [], warnings: [] };

test("a rename with its arrows updated in the same edit passes and reports the rename and the edges", () => {
  const inStorm = storm(
    "event Order Placed [10, 20]\ncommand Ship Order [30, 20]\nOrder Placed ->",
    "event Order Taken [10, 20]\ncommand Ship Order [30, 20]\nOrder Taken ->",
  );
  assert.equal(inStorm.text, STORM.replaceAll("Order Placed", "Order Taken"));
  assert.deepEqual(inStorm.report, {
    ...EMPTY,
    renamed: [{ from: "Order Placed", to: "Order Taken" }],
    edgesAdded: ["Order Taken -> Ship Order"],
    edgesRemoved: ["Order Placed -> Ship Order"],
  });

  const inMap = map(
    "component Tea [0.63, 0.81]\nBusiness -> Cup of Tea\nCup of Tea -> Tea",
    "component Leaves [0.63, 0.81]\nBusiness -> Cup of Tea\nCup of Tea -> Leaves",
  );
  assert.deepEqual(inMap.report, {
    ...EMPTY,
    renamed: [{ from: "Tea", to: "Leaves" }],
    edgesAdded: ["Cup of Tea -> Leaves"],
    edgesRemoved: ["Cup of Tea -> Tea"],
  });
});

test("an Event Storming sticky with an explicit id keeps it through a rename, also moved", () => {
  const text = "event Paid [0, 0] (id pay)\ncommand Bill [10, 0]\n#pay -> Bill\n";
  assert.deepEqual(storm("event Paid [0, 0]", "event Settled [5, 5]", text).report, {
    ...EMPTY,
    renamed: [{ from: "Paid", to: "Settled" }],
    edgesAdded: ["Settled -> Bill"],
    edgesRemoved: ["Paid -> Bill"],
  });
});

test("added and removed elements and edges", () => {
  assert.deepEqual(
    storm(
      "Order Placed -> Ship Order\n",
      "Order Placed -> Ship Order\nevent Order Shipped [50, 20]\nShip Order -> Order Shipped\n",
    ).report,
    { ...EMPTY, added: ["Order Shipped"], edgesAdded: ["Ship Order -> Order Shipped"] },
  );
  assert.deepEqual(storm("Order Placed -> Ship Order\n", "").report, {
    ...EMPTY,
    edgesRemoved: ["Order Placed -> Ship Order"],
  });
  // a sticky and its arrow removed together
  assert.deepEqual(storm("command Ship Order [30, 20]\nOrder Placed -> Ship Order\n", "").report, {
    ...EMPTY,
    removed: ["Ship Order"],
    edgesRemoved: ["Order Placed -> Ship Order"],
  });
  assert.deepEqual(map("Cup of Tea -> Tea\n", "Cup of Tea -> Tea\ncomponent Water [0.4, 0.9]\nTea -> Water\n").report, {
    ...EMPTY,
    added: ["Water"],
    edgesAdded: ["Tea -> Water"],
  });
  // a Wardley flow is another edge than the dependency between the same two
  assert.deepEqual(map("Cup of Tea -> Tea", "Cup of Tea +> Tea").report, {
    ...EMPTY,
    edgesAdded: ["Cup of Tea -> Tea (flow)"],
    edgesRemoved: ["Cup of Tea -> Tea"],
  });
  // an arrow's label is part of it
  assert.deepEqual(storm("Order Placed -> Ship Order", "Order Placed -> Ship Order; when paid").report, {
    ...EMPTY,
    edgesAdded: ["Order Placed -> Ship Order: when paid"],
    edgesRemoved: ["Order Placed -> Ship Order"],
  });
});

test("a move, a comment or a title changes no element: the report is empty", () => {
  assert.deepEqual(storm("[10, 20]", "[15, 25]").report, EMPTY);
  assert.deepEqual(map("[0.63, 0.81]", "[0.5, 0.7]").report, EMPTY);
  assert.deepEqual(storm("title Order to Cash\n", "title Order to Cash\n// reviewed\n").report, EMPTY);
  assert.deepEqual(map("title Tea Shop", "title Tea House").report, EMPTY);
});

test("Markdown: the section the edit lies in, and the headings it renamed or added", () => {
  assert.deepEqual(doc("Install it.", "Install it now.").report, { ...EMPTY, section: "s2" });
  assert.deepEqual(doc("Intro text.", "Intro.").report, { ...EMPTY, section: "s1" });
  assert.deepEqual(doc("## Setup", "## Installation").report, {
    ...EMPTY,
    section: "s2",
    renamed: [{ from: "Setup", to: "Installation" }],
  });
  assert.deepEqual(doc("Install it.", "Install it.\n\n### On Linux\n\nUse apt.").report, {
    ...EMPTY,
    section: "s2",
    added: ["On Linux"],
  });
  // a heading the edit re-levels (the last one: no section moves) is reported with its "#" runs
  assert.deepEqual(doc("## Use\n", "# Use\n").report, {
    ...EMPTY,
    section: "s3",
    renamed: [{ from: "## Use", to: "# Use" }],
  });
  assert.deepEqual(doc("## Use\n", "### Use\n\n## Usage\n").report, {
    ...EMPTY,
    section: "s3",
    added: ["### Use", "Usage"],
    removed: ["## Use"],
  });
  // the text before the first heading is "s0", and the sections keep their ids after it
  assert.equal(doc("Preface.", "Foreword.", `Preface.\n\n${DOC}`).report.section, "s0");
  assert.equal(doc("Run it.", "Run it!", `Preface.\n\n${DOC}`).report.section, "s3");
});

test("the report stays within 4 KB: long lists end in '+N more', long names are cut", () => {
  const many = Array.from({ length: 200 }, (_, i) => `event Event number ${i} with a longish name [${i}, 0]`);
  const { report } = storm("title Order to Cash\n", `title Order to Cash\n${many.join("\n")}\n`);
  assert.ok(new TextEncoder().encode(JSON.stringify(report)).length <= ANSWER_LIMIT);
  assert.equal(ANSWER_LIMIT, 4096);
  const last = report.added[report.added.length - 1]!;
  assert.match(last, /^\+\d+ more$/);
  assert.equal(report.added.length - 1 + Number(/\d+/.exec(last)![0]), 200);
  assert.equal(report.added[0], "Event number 0 with a longish name");

  const long = "N".repeat(500);
  const cut = storm("title Order to Cash\n", `title Order to Cash\nevent ${long} [0, 90]\n`).report.added[0]!;
  assert.equal(cut.length, 120);
  assert.ok(cut.endsWith("…"));

  // renames overflow the same way
  const before = Array.from({ length: 120 }, (_, i) => `event Old name of a sticky ${i} [${i}, 0]`).join("\n");
  const after = before.replaceAll("Old name", "New name");
  const renamed = storm(before, after, `${before}\n`).report;
  assert.ok(new TextEncoder().encode(JSON.stringify(renamed)).length <= ANSWER_LIMIT);
  assert.match(renamed.renamed[renamed.renamed.length - 1]!.from, /^\+\d+ more$/);
});

test("a refusal stays within 4 KB too, a very long path included", () => {
  const names = Array.from({ length: 300 }, (_, i) => `Sticky with a fairly long name number ${i}`);
  const stickies = names.map((name, i) => `event ${name} [${i}, 0]`).join("\n");
  const arrows = names.map((name, i) => `${name} -> ${names[(i + 1) % names.length]}`).join("\n");
  const path = `models/${"deep/".repeat(200)}o2c.storm`;
  // every sticky renamed, every arrow left behind: 300 lost edges and 300 dangling lines
  const result = applyTextEdit({
    notation: "event-storming",
    path,
    text: `${stickies}\n${arrows}\n`,
    find: stickies,
    replace: stickies.replaceAll("Sticky", "Note"),
  });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.code, "text-edit/loss");
  assert.ok(new TextEncoder().encode(JSON.stringify(result)).length <= ANSWER_LIMIT);
  assert.match((!result.ok && result.ids?.at(-1)) || "", /^\+\d+ more$/);
  assert.ok(!result.ok && !result.message.includes(path), "the whole path is cut in the message");
});
