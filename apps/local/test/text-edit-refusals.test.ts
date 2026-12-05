/**
 * The text lane's refusals (docs/local-designiq-design.md#text-lane), one by
 * one: what applyTextEdit refuses, with which code, count and ids. A refusal
 * never changes the text: the host saves only an ok result.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { applyTextEdit, type TextEditRefusalCode, type TextEditResult } from "../src/domain/text-edit/index.ts";

type Refusal = Extract<TextEditResult, { ok: false }>;

function refused(result: TextEditResult, code: TextEditRefusalCode): Refusal {
  assert.equal(result.ok, false, `expected ${code}, the edit passed`);
  const refusal = result as Refusal;
  assert.equal(refusal.code, code, refusal.message);
  return refusal;
}

const STORM = [
  "title Order to Cash", // 1
  "event Order Placed [10, 20]", // 2
  "command Ship Order [30, 20]", // 3
  "Order Placed -> Ship Order", // 4
  "",
].join("\n");

const MAP = [
  "title Tea Shop", // 1
  "anchor Business [0.95, 0.63]", // 2
  "component Cup of Tea [0.79, 0.61]", // 3
  "component Tea [0.63, 0.81]", // 4
  "Business -> Cup of Tea", // 5
  "Cup of Tea -> Tea", // 6
  "",
].join("\n");

const DOC = [
  "# Guide", // 1 s1
  "", // 2
  "Intro text.", // 3
  "", // 4
  "## Setup", // 5 s2
  "", // 6
  "Install it.", // 7
  "", // 8
  "```sh", // 9
  "pnpm i", // 10
  "```", // 11
  "", // 12
  "## Use", // 13 s3
  "", // 14
  "Run it.", // 15
  "",
].join("\n");

const storm = (find: string, replace: string, text = STORM): TextEditResult =>
  applyTextEdit({ notation: "event-storming", path: "models/o2c.storm", text, find, replace });
const map = (find: string, replace: string, text = MAP): TextEditResult =>
  applyTextEdit({ notation: "wardley", path: "models/tea.owm", text, find, replace });
const doc = (find: string, replace: string, text = DOC): TextEditResult =>
  applyTextEdit({ notation: "markdown", path: "docs/guide.md", text, find, replace });

test("not-text-lane: every notation but Wardley, Event Storming and Markdown", () => {
  for (const notation of ["bpmn", "dmn", "team-topology", "context-map", "value-chain", "board", "no-such"]) {
    const refusal = refused(
      applyTextEdit({ notation, path: "models/x", text: "x", find: "x", replace: "y" }),
      "text-edit/not-text-lane",
    );
    assert.match(refusal.message, /^edit_text refused for models\/x: /);
  }
});

test("invalid: an empty find, or one equal to replace", () => {
  refused(storm("", "event X [0, 0]"), "text-edit/invalid");
  refused(map("Tea", "Tea"), "text-edit/invalid");
  refused(doc("", ""), "text-edit/invalid");
});

test("no-match: count 0 and the whole file as the scope, never a nearest match", () => {
  const refusal = refused(storm("event Order Plcaed", "event Order Taken"), "text-edit/no-match");
  assert.equal(refusal.count, 0);
  assert.equal(refusal.ids, undefined);
  assert.match(refusal.message, /the whole file was searched/);
  assert.match(refused(doc("Instal it.", "x"), "text-edit/no-match").message, /view "section"/);
  assert.match(refused(map("Leaves", "x"), "text-edit/no-match").message, /view "element"/);
});

test("ambiguous: the count and the elements (or lines) or sections the occurrences lie in", () => {
  const inStorm = refused(storm("Order", "Deal"), "text-edit/ambiguous");
  assert.equal(inStorm.count, 5);
  // the title and the arrow hold no element: their lines stand in
  assert.deepEqual(inStorm.ids, ["line 1", "event_order_placed", "cmd_ship_order", "line 4"]);

  const inMap = refused(map("Tea [", "Leaves ["), "text-edit/ambiguous");
  assert.equal(inMap.count, 2);
  assert.deepEqual(inMap.ids, ["cmp_cup_of_tea", "cmp_tea"]);

  // overlapping occurrences count: "aa" lies twice in "aaa"
  assert.equal(refused(doc("aa", "b", "# A\n\naaa\n"), "text-edit/ambiguous").count, 2);

  const inDoc = refused(doc("it.", "it now."), "text-edit/ambiguous");
  assert.equal(inDoc.count, 2);
  assert.deepEqual(inDoc.ids, ["s2", "s3"]);

  // a repeated name: each occurrence's own id (the second one is allocated "_2")
  const twice = "event Paid [0, 0]\nevent Paid [10, 0]\n";
  assert.deepEqual(refused(storm("Paid", "Settled", twice), "text-edit/ambiguous").ids, ["event_paid", "event_paid_2"]);
});

test("ambiguous: a very frequent find is counted up to a cap and its lines summarised", () => {
  const many = Array.from({ length: 30 }, (_, i) => `event E${i} [${i}, 0]`).join("\n");
  const refusal = refused(storm("event E", "event F", many), "text-edit/ambiguous");
  assert.equal(refusal.count, 30);
  assert.equal(refusal.ids?.length, 21);
  assert.equal(refusal.ids?.[20], "+10 more line(s)");
  const huge = "x".repeat(5000);
  const capped = refused(doc("x", "y", `# A\n\n${huge}\n`), "text-edit/ambiguous");
  assert.equal(capped.count, 1000);
  assert.match(capped.message, /1000 or more times/);
});

test("loss: a rename that leaves an arrow on an untouched line pointing at the old name", () => {
  const inStorm = refused(storm("event Order Placed", "event Order Taken"), "text-edit/loss");
  assert.deepEqual(inStorm.ids, ["Order Placed -> Ship Order", "event-storming/parse line 4"]);
  assert.match(inStorm.message, /no longer on the board/);

  const inMap = refused(map("component Tea [", "component Leaves ["), "text-edit/loss");
  assert.deepEqual(inMap.ids, ["Cup of Tea -> Tea", "wardley/parse line 6"]);
  assert.match(inMap.message, /no longer on the map/);
});

test("loss: a rename that moves an untouched arrow or link to another element of the same name", () => {
  // Event Storming binds "-> Order" to the first sticky named Order: after the rename, the read model
  const board =
    "command Place Order [100, 100]\naggregate Order [200, 100]\nreadmodel Order [300, 300]\nPlace Order -> Order\n";
  const inStorm = refused(storm("aggregate Order [", "aggregate Cart [", board), "text-edit/loss");
  assert.deepEqual(inStorm.ids, ["Place Order -> Order (aggregate)"]);
  assert.match(
    inStorm.message,
    /arrows that lines outside the edit define would belong to another element of the same name/,
  );

  // a Wardley pipeline shares its component's name: the link would end at the pipeline
  const tea =
    "component Cup of Tea [0.8, 0.5]\ncomponent Kettle [0.4, 0.3]\npipeline Kettle [0.2, 0.8]\nCup of Tea->Kettle\n";
  const inMap = refused(map("component Kettle [", "component Boiler [", tea), "text-edit/loss");
  assert.deepEqual(inMap.ids, ["Cup of Tea -> Kettle (component)", "pipeline Kettle"]);
  assert.match(inMap.message, /links or pipelines that lines outside the edit define would belong to another element/);

  // and without a link, the pipeline alone loses its component
  const lone = refused(
    map("component Kettle [", "component Boiler [", tea.replace("Cup of Tea->Kettle\n", "")),
    "text-edit/loss",
  );
  assert.deepEqual(lone.ids, ["pipeline Kettle"]);

  // renamed together, or the arrow changed in the same edit, nothing moves
  assert.equal(
    map(
      "component Kettle [0.4, 0.3]\npipeline Kettle",
      "component Boiler [0.4, 0.3]\npipeline Boiler",
      tea.replace("Cup of Tea->Kettle\n", ""),
    ).ok,
    true,
  );
  const both = storm(
    "aggregate Order [200, 100]\nreadmodel Order [300, 300]\nPlace Order -> Order",
    "aggregate Cart [200, 100]\nreadmodel Order [300, 300]\nPlace Order -> Cart",
    board,
  );
  assert.equal(both.ok, true);
});

test("loss: a pin on an untouched line whose host the edit renamed", () => {
  const pinned = `${STORM}actor Clerk [0, 40] (on Order Placed)\n`;
  const refusal = refused(storm("event Order Placed [", "event Order Taken [", pinned), "text-edit/loss");
  assert.ok(refusal.ids?.includes("event-storming/parse line 4"));
  assert.ok(refusal.ids?.includes("event-storming/parse line 5"));
});

test("loss: a name that becomes a duplicate (Wardley renames it 'X 2', Event Storming binds arrows to the first)", () => {
  const inMap = refused(map("Cup of Tea -> Tea\n", "Cup of Tea -> Tea\ncomponent Tea [0.5, 0.5]\n"), "text-edit/loss");
  assert.deepEqual(inMap.ids, ["Tea 2"]);
  assert.match(inMap.message, /twice, and the reader would rename one of them/);

  const inStorm = refused(
    storm("Order Placed -> Ship Order\n", "Order Placed -> Ship Order\ncommand Ship Order [60, 20]\n"),
    "text-edit/loss",
  );
  assert.deepEqual(inStorm.ids, ["Ship Order"]);
  assert.match(inStorm.message, /twice, and arrows bind to the first one/);

  // a board that already had the duplicate keeps it: only a new one refuses
  const already = `${STORM}command Ship Order [60, 20]\n`;
  assert.equal(storm("[10, 20]", "[12, 22]", already).ok, true);
});

test("a repeated sticky that names its own id after the first one is no loss: arrows by name stay with the first", () => {
  const board = readFileSync(
    join(import.meta.dirname, "../../../process-documentation/processes/order-to-cash.storm"),
    "utf8",
  );
  const shipped = board.split("\n").find((l) => l.startsWith("event Order Shipped"))!;
  const added = storm(shipped, `${shipped}\naggregate Order [1500, 290] (id agg_order_3)`, board);
  assert.equal(added.ok, true, added.ok ? "" : added.message);
  const linked = storm(
    shipped,
    `${shipped}\naggregate Order [1500, 290] (id agg_order_3)\nOrder Shipped -> #agg_order_3`,
    board,
  );
  assert.equal(linked.ok, true, linked.ok ? "" : linked.message);

  // without an id of its own, or before the first one (arrows by name would bind to it), it still refuses
  refused(storm(shipped, `${shipped}\naggregate Order [1500, 290]`, board), "text-edit/loss");
  const first = board.split("\n").find((l) => l.startsWith("aggregate Order"))!;
  const ahead = `command Take Order [1, 1]\nTake Order -> Order\n${board}`;
  refused(storm(first, `aggregate Order [10, 290] (id agg_order_0)\n${first}`, ahead), "text-edit/loss");
});

test("loss: an unclosed comment that swallows what untouched lines define", () => {
  const refusal = refused(
    storm("event Order Placed [10, 20]\n", "event Order Placed [10, 20]\n/* later\n"),
    "text-edit/loss",
  );
  assert.deepEqual(refusal.ids, ["Ship Order"]);
  assert.match(refusal.message, /unclosed comment/);
});

test("parse: an edit that adds a parse diagnostic in its own lines; the ones the file had stay warnings", () => {
  const inStorm = refused(storm("command Ship Order [30, 20]", "command Ship Order [30, 20"), "text-edit/parse");
  assert.match(inStorm.message, /event-storming\/parse line 3: a line the reader cannot read/);
  assert.equal(inStorm.ids, undefined);

  const inMap = refused(map("Cup of Tea -> Tea", "Cup of Tea -> Tea\nTea -> Water"), "text-edit/parse");
  assert.match(inMap.message, /wardley\/parse line 7: a name that is not there/);

  // a file with a problem of its own: an edit elsewhere passes and reports it,
  // on its line after the edit (two lines were added above it)
  const broken = `${STORM}Ship Order -> Nowhere\n`;
  const result = storm(
    "event Order Placed [10, 20]\n",
    "event Order Placed [10, 20]\nevent Order Paid [10, 60]\nOrder Placed -> Order Paid\n",
    broken,
  );
  assert.equal(result.ok, true, result.ok ? "" : result.message);
  assert.deepEqual(result.ok && result.report.warnings, ["event-storming/parse line 7"]);
});

test("spans-sections: a Markdown find across a heading", () => {
  const refusal = refused(doc("Install it.\n\n```sh\npnpm i\n```\n\n## Use", "Done."), "text-edit/spans-sections");
  assert.match(refusal.message, /spans sections s2 to s3/);
  // starting with the line break before a heading reaches back into the section before
  refused(doc("\n## Use", "\n## Usage"), "text-edit/spans-sections");
});

test("heading-tree: a re-levelled or added heading that moves sections outside the edit", () => {
  // "# Setup" would make "## Use" its child instead of "# Guide"'s
  assert.match(refused(doc("## Setup", "# Setup"), "text-edit/heading-tree").message, /outside it/);
  refused(doc("Install it.", "Install it.\n\n# Appendix"), "text-edit/heading-tree");
  // a sub-heading of its own leaves the tree outside alone
  assert.equal(doc("Install it.", "Install it.\n\n### On Linux\n\nUse apt.").ok, true);
});

test("html-block: an edit that leaves a comment or a raw tag open over the lines after it", () => {
  const notes = "# Title\n\n## A\n\nAlpha para.\n\n## B\n\nBeta para.\n";
  const draft = (find: string, replace: string): TextEditResult =>
    applyTextEdit({ notation: "markdown", path: "docs/notes.md", text: notes, find, replace });
  assert.match(refused(draft("Alpha para.", "<!-- draft\nAlpha para."), "text-edit/html-block").message, /raw HTML/);
  refused(draft("Alpha para.", "<pre>\nAlpha para."), "text-edit/html-block");
  // closed inside the replacement, or a raw tag the next blank line ends, nothing moves
  assert.equal(draft("Alpha para.", "<!-- draft -->\nAlpha para.").ok, true);
  assert.equal(draft("Alpha para.", "<div>\nAlpha para.").ok, true);
  // ending a comment the file had moves the lines after it out of raw HTML
  const hidden = "# Title\n\n<!-- old\n\n## Hidden\n\n-->\n";
  const reveal = applyTextEdit({
    notation: "markdown",
    path: "docs/h.md",
    text: hidden,
    find: "<!-- old",
    replace: "<!-- old -->",
  });
  refused(reveal, "text-edit/html-block");
});

test("fence: an edit that opens a fence or breaks one", () => {
  assert.match(refused(doc("Run it.", "Run it.\n\n```js"), "text-edit/fence").message, /nothing closes/);
  assert.match(refused(doc("pnpm i\n```", "pnpm i"), "text-edit/fence").message, /code fence/);
  // a closing run dropped: the untouched lines below would move into the code block
  const fenced = "# A\n\n```sh\nnpm i\n```\n\ntext\n\n```\ncode\n```\n";
  refused(doc("npm i\n```", "npm i", fenced), "text-edit/fence");
  // the same where the document ended in an open fence: no fence more is open, one is broken
  const open = "# A\n\n```sh\nnpm i\n```\n\ntext\n\n```\nunclosed code\n";
  assert.match(refused(doc("npm i\n```", "npm i", open), "text-edit/fence").message, /breaks a code fence/);
  // inside a fence the code may change, and a whole new fence may be added
  assert.equal(doc("pnpm i", "pnpm install").ok, true);
  assert.equal(doc("Run it.", "Run it:\n\n```sh\npnpm start\n```").ok, true);
});
