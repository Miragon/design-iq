/**
 * The Mermaid text conventions (../mermaid.ts): the code mermaid 12.2's
 * parser reads after its preprocess, the way back from a line of that code to
 * the source line (parse errors count code lines), and the header that names
 * the diagram type. The validator's check of a ```mermaid fence and the web
 * renderer's error notice both stand on these.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  frontMatterLength,
  MERMAID_DIAGRAM_TYPES,
  mermaidCode,
  mermaidFrontMatterLines,
  mermaidHeader,
  mermaidHeaderPattern,
  mermaidHeaderWord,
  mermaidSourceHazard,
  mermaidSourceLine,
  requoteTags,
  stripCommentLines,
} from "../mermaid.ts";

const FRONT_MATTER = '---\ntitle: "Order Flow"\nconfig:\n  look: classic\n---\n';
/** a titled flowchart, its title in the front matter */
const FLOW = '---\ntitle: "Flow"\n---\nflowchart LR\n  start([Start]) --> work[Do the work]\n  work --> done([Done])\n';

test("mermaidCode: front matter, directives and comment lines go, like in mermaid's preprocess", () => {
  assert.equal(mermaidCode(`${FRONT_MATTER}flowchart LR\n  A --> B\n`), "flowchart LR\n  A --> B\n");
  // a directive (even over several lines) and the comment lines
  const source =
    '%%{init: {\n  "theme": "forest"\n}}%%\n%% the order flow\nflowchart LR\n  %% the happy path\n  A --> B\n';
  assert.equal(mermaidCode(source), "flowchart LR\n  A --> B\n");
  // CRLF reads as LF, and the leading blank lines go
  assert.equal(mermaidCode("\r\n\r\n  graph TD\r\n  A-->B"), "graph TD\n  A-->B");
  // a bare "%%" is no comment line to the preprocess (mermaid's detector skips it)
  assert.equal(mermaidCode("%%\ngraph TD"), "%%\ngraph TD");
});

test("mermaidSourceLine: a line of the parsed code back in the source", () => {
  // after a front matter: line 3 of the code (work --> done) is line 6 of the text
  assert.equal(mermaidSourceLine(FLOW, 1), 4);
  assert.equal(mermaidSourceLine(FLOW, 3), 6);
  // comment lines anywhere shift the count, and repeated lines stay in order
  const source = "%% header\nflowchart LR\n  A --> B\n  %% one\n  %% two\n  A --> B\n  B -->\n";
  assert.equal(mermaidSourceLine(source, 1), 2);
  assert.equal(mermaidSourceLine(source, 2), 3);
  assert.equal(mermaidSourceLine(source, 3), 6, "the second 'A --> B', not the first");
  assert.equal(mermaidSourceLine(source, 4), 7);
  // a YAML line equal to a diagram line is never taken for it
  const shadowed = "---\ntitle: x\n---\npie\n  title x\n";
  assert.equal(mermaidSourceLine(shadowed, 1), 4);
  // tag attributes are rewritten by the preprocess, the line still maps
  assert.equal(mermaidSourceLine('graph TD\n%% c\n  A["<b class="x">A</b>"] --> B\n', 2), 3);
  // past the end (mermaid reports EOF errors a line or two late): the last line
  assert.equal(mermaidSourceLine("graph TD\n  A -->", 9), 2);
  assert.equal(mermaidSourceLine("", 1), 1);
});

test("eventmodeling and agentflow keep their comment lines: mermaid 12 parses them with the code", () => {
  const COMMENTS = "%% one\n%% two\n%% three\n";
  // the line numbers mermaid 12.2 reports for the bad line of each (mermaid-engine.test.ts)
  const EVENTS = "eventmodeling\n\ntf 01 ui CartUI\ntf 02 cmd AddItem\ntf 03 evt ItemAdded\ntf 01 ??? !!!\n";
  const AGENTS = 'agentflow TB\n  brief["Brief"]@{ shape: input }\n\n  brief --> --> ]]\n';
  // agentflow-beta, the keyword of the beta, is its alias since mermaid 12.4
  const AGENTS_BETA = AGENTS.replace("agentflow", "agentflow-beta");
  for (const [diagram, codeLine] of [
    [EVENTS, 6],
    [AGENTS, 4],
    [AGENTS_BETA, 4],
  ] as const) {
    assert.equal(mermaidCode(COMMENTS + diagram), COMMENTS + diagram);
    assert.equal(mermaidSourceLine(diagram, codeLine), codeLine);
    assert.equal(mermaidSourceLine(COMMENTS + diagram, codeLine + 3), codeLine + 3);
    // the front matter goes: mermaid counts from the line after it
    assert.equal(mermaidSourceLine(FRONT_MATTER + COMMENTS + diagram, codeLine + 3), codeLine + 8);
    // a directive spanning three lines takes two of them
    const directive = '%%{init: {\n  "wrap": true\n}}%%\n';
    assert.equal(mermaidSourceLine(directive + COMMENTS + diagram, codeLine + 4), codeLine + 6);
    // leading blank lines stay too, and a line a directive emptied is no blank line further down
    assert.equal(mermaidSourceLine(`\n\n%% a\n\n${diagram}`, codeLine + 4), codeLine + 4);
    assert.equal(mermaidSourceLine(`%%{init: {}}%%\n${diagram}`, codeLine + 1), codeLine + 1);
  }
  assert.deepEqual(mermaidHeader(FRONT_MATTER + COMMENTS + EVENTS), {
    line: 9,
    text: "eventmodeling",
    diagramType: "eventmodeling",
  });
  // a longer word or another suffix is no agentflow header: mermaid's detector
  // (src/diagrams/agentflow/afDetector.ts) refuses it, and the comment lines go
  for (const header of ["agentflows TB", "agentflow_beta TB", "agentflow-alpha TB", "agentflow-beta-x TB"]) {
    assert.equal(mermaidCode(`${COMMENTS}${header}\n  a --> b\n`), `${header}\n  a --> b\n`, header);
  }
  // every other type still parses without them
  const flow = `${COMMENTS}flowchart LR\n  %% the happy path\n  A --> B\n  B -->\n`;
  assert.equal(mermaidCode(flow), "flowchart LR\n  A --> B\n  B -->\n");
  assert.equal(mermaidSourceLine(flow, 3), 7);
  // past mermaid's maxTextSize the comment lines go after all
  const long = `%% ${"x".repeat(50_000)}\n${EVENTS}`;
  assert.equal(mermaidCode(long), EVENTS);
  assert.equal(mermaidSourceLine(long, 6), 7);
});

test("mermaidFrontMatterLines: the lines before the code, as mermaid counts them", () => {
  assert.equal(mermaidFrontMatterLines(FRONT_MATTER), 5);
  assert.equal(mermaidFrontMatterLines(`${FRONT_MATTER}\n\nflowchart LR\n`), 7, "the blank lines after it too");
  assert.equal(mermaidFrontMatterLines("flowchart LR\n---\n"), 0);
});

test("mermaidHeader: the first meaningful line names the diagram type", () => {
  assert.deepEqual(mermaidHeader(FLOW), {
    line: 4,
    text: "flowchart LR",
    diagramType: "flowchart",
  });
  assert.deepEqual(mermaidHeader("%% notes\n\n%%\nsequenceDiagram\n  A->>B: hi"), {
    line: 4,
    text: "sequenceDiagram",
    diagramType: "sequenceDiagram",
  });
  // the longer spelling wins where one type is a prefix of another
  assert.equal(mermaidHeader("stateDiagram-v2\n  [*] --> A")?.diagramType, "stateDiagram-v2");
  assert.equal(mermaidHeader("flowchart-elk TD\n  A --> B")?.diagramType, "flowchart-elk");
  assert.equal(mermaidHeader("gitGraph TB:\n  commit")?.diagramType, "gitGraph");
  assert.equal(mermaidHeader("graph TD;\n  A-->B;")?.diagramType, "graph");
  assert.equal(mermaidHeader('pie title Pets\n  "Dogs" : 3')?.diagramType, "pie");
  // a type is a whole word: no typo, no glued direction, no external plugin
  for (const text of ["flowchrt LR", "graphTD", "Flowchart LR", "zenuml", "architecture", "A --> B"]) {
    const header = mermaidHeader(`${text}\n  x`);
    assert.equal(header?.diagramType, undefined, text);
    assert.equal(header?.line, 1, text);
  }
  // nothing to name a type: empty, blank, only front matter and comments
  for (const source of ["", "\n  \n", `${FRONT_MATTER}%% later\n`, "%%{init: {}}%%\n"]) {
    assert.equal(mermaidHeader(source), undefined, JSON.stringify(source));
  }
});

test("mermaidHeader: another casing names the type only where mermaid draws it, as listed (#283)", () => {
  for (const [text, diagramType] of [
    // the detector and the grammar ignore case
    ["Ishikawa", "ishikawa"],
    ["ISHIKAWA-BETA", "ishikawa-beta"],
    ["iShIkAwA-Beta", "ishikawa-beta"],
    // the detector matches a shorter spelling as written, the grammar ignores case
    ["requirementdiagram", "requirementDiagram"],
    ["stateDiagram-V2", "stateDiagram-v2"],
    ["xychart-BETA", "xychart-beta"],
    ["sankey-Beta", "sankey-beta"],
  ] as const) {
    assert.deepEqual(mermaidHeader(`${text}\n  x`), { line: 1, text, diagramType }, text);
  }
  // the detector reads it, the grammar refuses it; or the detector does not read it at all
  for (const text of [
    "Wardley-beta",
    "RAILROAD-BETA",
    "railroad-EBNF-beta",
    "classDiagram-V2",
    "flowchart-ELK",
    "block-BETA",
    "Requirementdiagram",
    "STATEDIAGRAM-V2",
    "xyChart-beta",
    "SEQUENCEDIAGRAM",
  ]) {
    assert.equal(mermaidHeader(`${text}\n  x`)?.diagramType, undefined, text);
  }
});

test("mermaidHeader: a keyword names its type only before what its detector reads after it", () => {
  // most detectors match the keyword alone: the end, a space, ":" or ";" may follow
  for (const [text, diagramType] of [
    ["flowchart: LR", "flowchart"],
    ["graph;", "graph"],
    ["cynefin-beta: x", "cynefin-beta"],
    ["agentflow; TB", "agentflow"],
    ["agentflow-beta;TB", "agentflow-beta"],
    ["usecase-beta\tx", "usecase-beta"],
  ] as const) {
    assert.equal(mermaidHeader(`${text}\n  x`)?.diagramType, diagramType, text);
  }
  // agentflow's detector (12.4) takes no ":", usecase-beta's neither ":" nor
  // ";", cynefin-beta's no ";": mermaid detects no type, and a message quotes
  // the character with the keyword
  for (const [text, word] of [
    ["agentflow: TB", "agentflow:"],
    ["agentflow-beta:TB", "agentflow-beta:"],
    ["usecase-beta: x", "usecase-beta:"],
    ["usecase-beta;", "usecase-beta;"],
    ["cynefin-beta;", "cynefin-beta;"],
  ] as const) {
    const header = mermaidHeader(`${text}\n  x`);
    assert.deepEqual(header, { line: 1, text, diagramType: undefined }, text);
    assert.equal(mermaidHeaderWord(text), word, text);
  }
  // the source editor's pattern: the keyword alone, where mermaidHeader reads one
  const pattern = new RegExp(`^(?:${MERMAID_DIAGRAM_TYPES.map(mermaidHeaderPattern).join("|")})`);
  assert.equal(pattern.exec("agentflow-beta; TB")?.[0], "agentflow-beta");
  assert.equal(pattern.exec("agentflow-beta: TB"), null);
});

test("mermaidHeaderWord: the word of a header that names no type, as a message quotes it", () => {
  for (const [text, word] of [
    ["flowchrt LR", "flowchrt"],
    ["flowchrt:LR", "flowchrt"],
    ["flowchrt;", "flowchrt"],
    ["zenuml", "zenuml"],
    // a casing mermaid does not draw is no keyword: the word ends before the ":"
    ["Flowchart: LR", "Flowchart"],
    ["Agentflow: TB", "Agentflow"],
    ["", ""],
  ] as const) {
    assert.equal(mermaidHeaderWord(text), word, text);
  }
});

test("MERMAID_DIAGRAM_TYPES: unique header keywords, the common ones present", () => {
  assert.equal(new Set(MERMAID_DIAGRAM_TYPES).size, MERMAID_DIAGRAM_TYPES.length);
  // in any casing: a header in another casing names the one it spells
  assert.equal(new Set(MERMAID_DIAGRAM_TYPES.map((t) => t.toLowerCase())).size, MERMAID_DIAGRAM_TYPES.length);
  for (const t of ["flowchart", "graph", "sequenceDiagram", "classDiagram", "erDiagram", "gantt", "mindmap"]) {
    assert.ok(MERMAID_DIAGRAM_TYPES.includes(t), t);
  }
  for (const t of MERMAID_DIAGRAM_TYPES) assert.match(t, /^[A-Za-z][\w-]*$/, t);
  for (const t of MERMAID_DIAGRAM_TYPES) assert.equal(mermaidHeader(`${t}\n`)?.diagramType, t, t);
});

test("frontMatterLength: the match of mermaid's own front matter pattern, in linear time (review H3)", () => {
  const MERMAID_PATTERN = /^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s;
  const pieces = ["-", "-", "\n", "\n", " ", "\t", " ", "a", "---", "\n---", " ---\n", "\n  ---\n"];
  let seed = 11;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let i = 0; i < 50_000; i++) {
    let text = "";
    for (let n = next(16); n > 0; n--) text += pieces[next(pieces.length)];
    assert.equal(frontMatterLength(text), MERMAID_PATTERN.exec(text)?.[0].length ?? 0, JSON.stringify(text));
  }
  // what held a host for seconds: an opening `---` and no closing one
  for (const text of ["---" + "\n".repeat(200_000) + "x", "---\n" + "a\n".repeat(100_000)]) {
    const started = performance.now();
    assert.equal(frontMatterLength(text), 0);
    assert.ok(performance.now() - started < 200, "linear");
  }
  assert.equal(frontMatterLength("---\ntitle: Order\n---\nflowchart LR\n"), "---\ntitle: Order\n---\n".length);
});

test("stripCommentLines: what mermaid's comment pattern removes, in linear time (review H3)", () => {
  const COMMENT_LINE = /^\s*%%(?!{)[^\n]+\n?/gm;
  const pieces = ["%%", "%", "{", "\n", "\n", " ", "\t", " ", "\r", "a", "%% c\n", "  %%x", "\n\n"];
  let seed = 5;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let i = 0; i < 50_000; i++) {
    let text = "";
    for (let n = next(16); n > 0; n--) text += pieces[next(pieces.length)];
    assert.equal(stripCommentLines(text), text.replace(COMMENT_LINE, ""), JSON.stringify(text));
  }
  const started = performance.now();
  stripCommentLines("\n".repeat(200_000));
  stripCommentLines(" \n".repeat(200_000));
  assert.ok(performance.now() - started < 200, "linear");
});

test("mermaidSourceHazard: an unclosed front matter and a long run of blank lines are not handed to mermaid (review H3)", () => {
  assert.equal(mermaidSourceHazard(FLOW), undefined);
  assert.equal(mermaidSourceHazard("flowchart LR\n" + "\n".repeat(999) + "a --> b\n"), undefined);
  assert.deepEqual(mermaidSourceHazard("---\ntitle: x\nflowchart LR\n" + "\n".repeat(50_000)), {
    line: 1,
    message: "The front matter has no closing `---` line.",
  });
  assert.deepEqual(mermaidSourceHazard("flowchart LR\n  a --> b\n" + " \n".repeat(1001) + "b --> c\n"), {
    line: 3,
    message: "Too many blank lines in a row. Remove them.",
  });
  // the other line terminators count too, and a long run of few breaks
  assert.ok(mermaidSourceHazard("flowchart LR\n" + "\u2028".repeat(1001)));
  assert.ok(mermaidSourceHazard("flowchart LR\n" + ("\n" + " ".repeat(400)).repeat(100)), "few breaks, a long run");
  assert.equal(mermaidSourceHazard("flowchart LR\n" + "\n".repeat(20) + "  a --> b\n"), undefined);
  // past mermaid's own size limit, and many unclosed tags or directives
  assert.ok(mermaidSourceHazard("flowchart LR\n" + "a".repeat(50_001)));
  assert.ok(mermaidSourceHazard("flowchart LR\n  a[" + "<a".repeat(101) + "]"));
  assert.equal(mermaidSourceHazard("flowchart LR\n  a[" + "<b>x</b>".repeat(500) + "]"), undefined);
  assert.ok(mermaidSourceHazard("%%{".repeat(101) + "\nflowchart LR"));
});

test("requoteTags: mermaid's tag pattern replace, in linear time (review of H3)", () => {
  const TAG = /<(\w+)([^>]*)>/g;
  const reference = (text: string): string =>
    text.replace(TAG, (_tag, name: string, attrs: string) => `<${name}${attrs.replace(/="([^"]*)"/g, "='$1'")}>`);
  const pieces = ["<", ">", "a", "b_1", " ", '="', '"', "=", "<a", 'x="y"', "\n", "é", "<1"];
  let seed = 13;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let i = 0; i < 50_000; i++) {
    let text = "";
    for (let n = next(14); n > 0; n--) text += pieces[next(pieces.length)];
    assert.equal(requoteTags(text), reference(text), JSON.stringify(text));
  }
  const started = performance.now();
  requoteTags("<a".repeat(200_000));
  assert.ok(performance.now() - started < 200, "linear");
});

test("mermaidSourceLine: many lines a directive rewrote stay linear (review of H3)", () => {
  const source = "%%{!} %%{a}%%\n".repeat(40_000) + "flowchart LR\n  a --> b\n";
  const started = performance.now();
  mermaidHeader(source);
  assert.ok(performance.now() - started < 1000, `${Math.round(performance.now() - started)} ms`);
});
