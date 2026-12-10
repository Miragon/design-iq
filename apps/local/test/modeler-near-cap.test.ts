/**
 * A modeler near the size cap (MAX_DOC_BYTES, 8,000,000 bytes) in designIQ local,
 * started as Claude Desktop starts it (--kind mcpb, a modeler shown) and driven
 * over stdio with the MCP SDK's client, whose stdio reader takes at most
 * STDIO_DEFAULT_MAX_BUFFER_SIZE (10 MiB) in one message and closes the connection
 * past it; the server's own reader has a limit too, for the save's request.
 *
 * A board, a value chain and a decision table near the cap load through
 * get_model_content as the widget loads them (readInParts of @designiq/mcp-kit,
 * the reader bridge.ts uses), each answer well inside the client's limit
 * (CONTENT_PART_MAX_BYTES), and save back through save_model_content; so does a
 * value chain whose names quote, whose save request is larger than 10 MiB. No
 * modeler of designIQ local opens a board yet, but its JSON lines, dense in
 * quotes, go through the same app-only tools as every notation's. A save over a
 * stale version near the cap answers the conflict without the file's text, which
 * the widget then reads in parts. A read whose answer would still not fit (a
 * decision's test suite near the cap) is refused in words; a write whose answer
 * would not fit (a save with more findings than one message holds, a test suite
 * whose run lists every rule of a table with long rule ids) is written and
 * answered with the first entries of its lists and the count of the rest, and
 * the next save goes from the version it answered. The connection stays open
 * throughout.
 *
 * The measured sizes are printed as diagnostics: the file, what get_model_content
 * answered before it answered in parts (the text twice, as `content` and as its
 * `xml` alias, JSON in a text block), each part, the save's request and the
 * conflict. A failing assertion names the case and the sizes, never a file's text.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { readInParts, type TextPart } from "@designiq/mcp-kit";
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { docCodecForPath } from "@designiq/notations/codecs";
import { checkModel } from "@miragon/design-iq-validator";
import { STDIO_DEFAULT_MAX_BUFFER_SIZE } from "@modelcontextprotocol/client";

import { KIT_BOUND_MS, KIT_MAX_DOC_BYTES, kitBoundOn } from "../../../packages/model-engines/test/engine-kit.ts";
import {
  APP_ANSWER_MAX_BYTES,
  CONTENT_PART_MAX_BYTES,
  PART_FRAME_BYTES,
  requestMaxBytes,
  twiceEscapedBytes,
} from "../src/domain/content-parts.ts";
import { exampleCopy, type Recorded, Session, type ToolAnswer } from "./mcp-session.ts";
import {
  largeBoard,
  largeChain,
  largeDecision,
  longIdDecision,
  manyFindingsProcess,
  overlappingLongIdDecision,
  quotingName,
} from "./near-cap.ts";

const BOARD = "processes/large.board";
const QUOTING = "processes/quoting.vc.json";
const CHAIN = "processes/large.vc.json";
const DECISION = "processes/large.dmn";
const TESTED = "processes/credit-limit-check.dmn";
const TESTS = "processes/credit-limit-check.tests.yaml";
const MANY = "processes/many.bpmn";
const IDS = "processes/ids.dmn";
const IDS_TESTS = "processes/ids.tests.yaml";
/** G9 on this runner: the longest the server may stand still while it takes a save */
const BOUND_MS = kitBoundOn(KIT_BOUND_MS);

/** what get_model_content answers: one part of the text */
interface Part extends TextPart {
  repo: string;
  path: string;
}

/** a model near the cap: the case's name, its path, the widget's notation, and the change a person makes to it */
interface NearCap {
  readonly what: string;
  readonly path: string;
  readonly notation: string;
  readonly text: () => string;
  readonly edit: (text: string) => string;
}

/** a board with one note more, as the board's modeler writes it */
function withNote(text: string): string {
  const codec = docCodecForPath(BOARD);
  assert.ok(codec, "a board has its codec");
  const doc = codec.decode(text);
  doc.elements["n_saved"] = { kind: "node", type: "text", text: "Saved", x: 0, y: 0, width: 280, height: 160, z: "b" };
  return codec.encode(doc);
}

/** a value chain with another title */
const renamed = (text: string): string => text.replace('"name": "Large"', '"name": "Large, saved"');

const MODELS: readonly NearCap[] = [
  { what: "the board", path: BOARD, notation: "board", text: () => largeBoard(), edit: withNote },
  {
    what: "the value chain",
    path: CHAIN,
    notation: "value-chain",
    text: () => largeChain(),
    edit: renamed,
  },
  {
    what: "the decision table",
    path: DECISION,
    notation: "dmn",
    text: () => largeDecision(),
    edit: (text) => text.replace('<decision id="large" name="Large">', '<decision id="large" name="Large, saved">'),
  },
  {
    what: "the value chain whose names quote",
    path: QUOTING,
    notation: "value-chain",
    text: () => largeChain(0.99, quotingName),
    edit: renamed,
  },
];

/** every result as it crosses the wire, for the session's sweeps; emptied after each call, the texts are large */
const recorded: Recorded[] = [];
let desk: Session;
let content: string;

before(async () => {
  content = exampleCopy("near-cap");
  for (const m of MODELS) {
    const text = m.text();
    const bytes = Buffer.byteLength(text);
    assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, `${m.path} lies near the cap`);
    writeFileSync(join(content, m.path), text);
  }
  desk = await Session.open("near cap", recorded, { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: content } });
});

after(async () => {
  await desk?.close().catch(() => undefined);
});

const disk = (path: string): string => readFileSync(join(content, path), "utf8");
const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(2)} MB`;

/** one app-only call, its answer's bytes on the wire (the result's JSON), the session's record emptied */
async function call(name: string, args: Record<string, unknown>): Promise<{ answer: ToolAnswer; bytes: number }> {
  const answer = await desk.call(name, args);
  recorded.length = 0;
  return { answer, bytes: Buffer.byteLength(answer.raw) };
}

/** the server still answers: the connection did not close */
async function stillOpen(what: string): Promise<void> {
  await assert.doesNotReject(desk.client.ping(), `${what}: the connection is still open`);
}

/** what the widget does to load a model: get_model_content in parts, the later parts in the first part's folder */
async function load(path: string, notation: string): Promise<{ loaded: Omit<Part, "next">; answers: number[] }> {
  const answers: number[] = [];
  const loaded = await readInParts<Part>(async (from, first) => {
    const args = first === undefined ? { path, notation } : { repo: first.repo, path, notation, from };
    const { answer, bytes } = await call("get_model_content", args);
    answers.push(bytes);
    if (answer.isError) throw new Error(`get_model_content of ${path} failed: ${answer.text.slice(0, 200)}`);
    return JSON.parse(answer.text) as Part;
  });
  return { loaded, answers };
}

/** what get_model_content answered before it answered in parts: the text twice, JSON in the one text block */
function wholeAnswerBytes(repo: string, path: string, text: string): number {
  const payload = { repo, path, content: text, xml: text, baseVersion: baseVersionOf(text) };
  return Buffer.byteLength(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(payload) }] }));
}

/** the bytes of a tools/call request as the client writes it to the server's stdin */
function requestBytes(name: string, args: Record<string, unknown>): number {
  return Buffer.byteLength(
    `${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/call", params: { name, arguments: args } })}\n`,
  );
}

/** the client pings while `run` runs: the longest round trip is the longest the server stood still */
async function pinging<T>(run: () => Promise<T>): Promise<{ value: T; longest: number; pings: number }> {
  let done = false;
  let longest = 0;
  let pings = 0;
  const running = run().finally(() => {
    done = true;
  });
  while (!done) {
    const sent = performance.now();
    await desk.client.ping();
    longest = Math.max(longest, performance.now() - sent);
    pings++;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return { value: await running, longest, pings };
}

for (const m of MODELS) {
  test(`a modeler loads ${m.what} near the cap through get_model_content, each answer well inside the client's limit, and saves it back`, async (t) => {
    const text = disk(m.path);
    const started = performance.now();
    const { loaded, answers } = await load(m.path, m.notation);
    const loadMs = performance.now() - started;
    t.diagnostic(
      `${m.what}: ${mb(Buffer.byteLength(text))} on disk; get_model_content answered ` +
        `${mb(wholeAnswerBytes(loaded.repo, m.path, text))} in one message before (the client takes ` +
        `${mb(STDIO_DEFAULT_MAX_BUFFER_SIZE)}), now ${answers.length} parts of ${answers.map(mb).join(", ")} ` +
        `(each at most ${mb(CONTENT_PART_MAX_BYTES)}) in ${Math.round(loadMs)} ms`,
    );
    await stillOpen(`${m.what}: the load`);
    assert.ok(loaded.content === text, `${m.what}: the modeler holds the file's text, whole`);
    assert.equal(loaded.baseVersion, baseVersionOf(text), `${m.what}: the version of the file`);
    for (const [i, bytes] of answers.entries()) {
      assert.ok(bytes <= CONTENT_PART_MAX_BYTES, `${m.what}: part ${i + 1} took ${bytes} bytes`);
    }

    const next = m.edit(loaded.content);
    assert.notEqual(next, loaded.content, `${m.what}: the edit changes the text`);
    const args = { repo: loaded.repo, path: m.path, content: next, baseVersion: loaded.baseVersion, lint: "warn" };
    const request = requestBytes("save_model_content", args);
    const { value: saved, longest, pings } = await pinging(() => call("save_model_content", args));
    t.diagnostic(
      `${m.what}: the save's request ${mb(request)}, its answer ${saved.bytes} bytes; the longest ping ` +
        `${Math.round(longest)} ms of ${pings} (the bound: ${BOUND_MS} ms)`,
    );
    await stillOpen(`${m.what}: the save`);
    assert.equal(saved.answer.isError, false, `${m.what}: the save answered without an error`);
    const out = JSON.parse(saved.answer.text) as { ok: boolean; baseVersion?: string };
    assert.equal(out.ok, true, `${m.what}: saved`);
    assert.ok(disk(m.path) === next, `${m.what}: the file holds the modeler's text`);
    assert.equal(out.baseVersion, baseVersionOf(next), `${m.what}: the version of what was written`);
    assert.ok(longest < BOUND_MS, `${m.what}: the server stood still ${Math.round(longest)} ms while it took the save`);
  });
}

test("the value chain whose names quote: its save request is larger than the SDK's stdio limit, so the server takes more", () => {
  const text = disk(QUOTING);
  const request = requestBytes("save_model_content", {
    repo: "content@00000000",
    path: QUOTING,
    content: text,
    baseVersion: baseVersionOf(text),
    lint: "warn",
  });
  assert.ok(
    request > STDIO_DEFAULT_MAX_BUFFER_SIZE,
    `precondition: the request takes ${request} bytes, more than ${STDIO_DEFAULT_MAX_BUFFER_SIZE}`,
  );
});

test("a save over a stale version near the cap: the conflict without the file's text, which the modeler reads in parts", async (t) => {
  const { loaded } = await load(BOARD, "board");
  // someone else saved the board in the meantime
  const theirs = withNote(loaded.content).replace('"text":"Saved"', '"text":"Theirs"');
  writeFileSync(join(content, BOARD), theirs);
  const mine = loaded.content.replace("of the large board.", "of the large board, mine.");
  const stale = await call("save_model_content", {
    repo: loaded.repo,
    path: BOARD,
    content: mine,
    baseVersion: loaded.baseVersion,
    lint: "warn",
  });
  t.diagnostic(
    `the board's conflict: ${stale.bytes} bytes; with the text it would have taken ` +
      `${mb(Buffer.byteLength(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ currentContent: theirs }) }] })))}`,
  );
  await stillOpen("the conflict");
  assert.equal(stale.answer.isError, false, "the conflict is an answer, not an error");
  assert.ok(stale.bytes <= CONTENT_PART_MAX_BYTES, `the conflict took ${stale.bytes} bytes`);
  const conflict = JSON.parse(stale.answer.text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(conflict).sort(), ["baseVersion", "conflict", "message", "ok", "path"], "the keys");
  assert.match(String(conflict.message), /get_model_content/, "the message names the read that gets the text");
  assert.ok(!String(conflict.message).includes("currentContent"), "and no field the answer leaves out");
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.path, BOARD);
  assert.equal(conflict.baseVersion, baseVersionOf(theirs), "the version on disk");
  assert.ok(disk(BOARD) === theirs, "a stale save leaves the file alone");
  // "Load their version": the modeler reads the text in parts
  const { loaded: reread, answers } = await load(BOARD, "board");
  assert.ok(reread.content === theirs, "their version, whole");
  assert.equal(reread.baseVersion, conflict.baseVersion, "of the conflict's version");
  assert.ok(answers.length > 1, "read in parts");
});

test("an answer that would still not fit is refused in words: a decision's test suite near the cap", async (t) => {
  // cases with long names: the suite answers its YAML and its parsed cases
  const name = (i: number): string => `Case ${i} ${"of the large suite ".repeat(100)}`.trim();
  const cases: string[] = [];
  for (let i = 0; Buffer.byteLength(cases.join("")) < 6_000_000; i++) {
    cases.push(
      `  - name: ${name(i)}\n    given: { customerSegment: standard, orderValue: ${i}, overdueInvoices: 0 }\n`,
    );
  }
  const yaml = `decision: credit-limit-check\ncases:\n${cases.join("")}`;
  writeFileSync(join(content, TESTS), yaml);
  const { loaded } = await load(TESTED, "dmn");
  const read = await call("get_decision_tests", { repo: loaded.repo, path: TESTED });
  t.diagnostic(
    `the test suite: ${mb(Buffer.byteLength(yaml))} of YAML; get_decision_tests answered ${read.bytes} bytes`,
  );
  await stillOpen("get_decision_tests");
  assert.equal(read.answer.isError, true, "refused");
  assert.ok(read.bytes <= APP_ANSWER_MAX_BYTES);
  assert.match(read.answer.text, /too large/, "says why");
  assert.ok(!read.answer.text.includes("of the large suite"), "no word of the file");

  const stale = await call("save_decision_tests", {
    repo: loaded.repo,
    path: TESTED,
    cases: [{ name: "One", given: { customerSegment: "standard", orderValue: 1, overdueInvoices: 0 } }],
    baseVersion: "stale",
  });
  t.diagnostic(`the test suite's conflict: ${stale.bytes} bytes`);
  await stillOpen("save_decision_tests");
  assert.equal(stale.answer.isError, false, "the conflict is an answer");
  assert.ok(stale.bytes <= CONTENT_PART_MAX_BYTES, `the conflict took ${stale.bytes} bytes`);
  const conflict = JSON.parse(stale.answer.text) as Record<string, unknown>;
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.baseVersion, baseVersionOf(yaml), "the version on disk");
  assert.equal(conflict.currentContent, undefined, "without the YAML, which the widget never reads");
  assert.equal(conflict.currentYaml, undefined);
  assert.ok(disk(TESTS) === yaml, "the suite on disk stays");
});

/** what the store's gate finds on `text`: the validator's ERROR and WARN messages, as a save reports them */
function findingsOf(path: string, text: string): { errors: string[]; warnings: string[] } {
  const findings = checkModel(text, { path }) ?? [];
  return {
    errors: findings.filter((f) => f.severity === "ERROR").map((f) => f.message),
    warnings: findings.filter((f) => f.severity === "WARN").map((f) => f.message),
  };
}

/** `kept` is the start of `all` */
const startsWith = (kept: readonly unknown[], all: readonly unknown[]): boolean =>
  kept.every((item, i) => JSON.stringify(item) === JSON.stringify(all[i]));

test("a save whose findings would not fit one message: written, answered ok within the budget with the findings it leaves out counted, and saved again from the version it answered", async (t) => {
  writeFileSync(join(content, MANY), manyFindingsProcess());
  const { loaded } = await load(MANY, "bpmn");
  const next = loaded.content.replace('name="Many"', 'name="Many, saved"');
  assert.notEqual(next, loaded.content);
  const expected = findingsOf(MANY, next);
  const whole = Buffer.byteLength(
    JSON.stringify({
      content: [
        {
          type: "text",
          text: JSON.stringify({ ok: true, path: MANY, baseVersion: baseVersionOf(next), ...expected }),
        },
      ],
    }),
  );
  assert.ok(whole > APP_ANSWER_MAX_BYTES, `precondition: every finding listed takes ${whole} bytes`);
  const args = { repo: loaded.repo, path: MANY, content: next, baseVersion: loaded.baseVersion, lint: "warn" };
  const { value: saved, longest } = await pinging(() => call("save_model_content", args));
  t.diagnostic(
    `the process with many findings: ${mb(Buffer.byteLength(next))} on disk, ${expected.errors.length} errors and ` +
      `${expected.warnings.length} warnings; the save's answer with every finding listed would take ${mb(whole)}, ` +
      `it took ${saved.bytes} bytes; the longest ping ${Math.round(longest)} ms`,
  );
  await stillOpen("the save with many findings");
  assert.equal(saved.answer.isError, false, `answered as a save, not an error: ${saved.answer.text.slice(0, 200)}`);
  assert.ok(saved.bytes <= APP_ANSWER_MAX_BYTES, `the answer took ${saved.bytes} bytes`);
  assert.ok(disk(MANY) === next, "the file holds the modeler's text");
  const out = JSON.parse(saved.answer.text) as {
    ok: boolean;
    baseVersion: string;
    warnings: string[];
    errors?: string[];
    omitted?: { errors: number; warnings: number };
  };
  assert.equal(out.ok, true, "reported as saved");
  assert.equal(out.baseVersion, baseVersionOf(next), "the version of what was written");
  assert.ok(out.omitted, "the findings it leaves out are counted");
  assert.equal(
    (out.errors ?? []).length + out.omitted.errors,
    expected.errors.length,
    "every error, listed or counted",
  );
  assert.equal(
    out.warnings.length + out.omitted.warnings,
    expected.warnings.length,
    "every warning, listed or counted",
  );
  assert.ok(out.omitted.errors + out.omitted.warnings > 0, "some are left out");
  assert.ok((out.errors ?? []).length + out.warnings.length > 0, "the first ones are listed");
  assert.ok(startsWith(out.errors ?? [], expected.errors), "the errors listed are the first ones");
  assert.ok(startsWith(out.warnings, expected.warnings), "the warnings listed are the first ones");

  // the modeler's next autosave, from the version the save answered
  const again = next.replace('name="Many, saved"', 'name="Many, saved again"');
  const second = await call("save_model_content", { ...args, content: again, baseVersion: out.baseVersion });
  await stillOpen("the second save");
  assert.equal(second.answer.isError, false);
  assert.equal((JSON.parse(second.answer.text) as { ok: boolean }).ok, true, "the next save lands, no conflict");
  assert.ok(disk(MANY) === again);
});

test("a test suite saved beside a decision whose run would not fit one message: written, answered ok within the budget with the outcome's lists cut and counted, and saved again", async (t) => {
  writeFileSync(join(content, IDS), longIdDecision());
  const { loaded } = await load(IDS, "dmn");
  const cases = [{ name: "One", given: { code: "v1" } }];
  const { value: saved, longest } = await pinging(() =>
    call("save_decision_tests", { repo: loaded.repo, path: IDS, cases, record: true }),
  );
  t.diagnostic(
    `the decision with long rule ids: ${mb(Buffer.byteLength(disk(IDS)))} on disk; save_decision_tests answered ` +
      `${saved.bytes} bytes; the longest ping ${Math.round(longest)} ms`,
  );
  await stillOpen("save_decision_tests");
  assert.equal(saved.answer.isError, false, `answered as a save, not an error: ${saved.answer.text.slice(0, 200)}`);
  assert.ok(saved.bytes <= APP_ANSWER_MAX_BYTES, `the answer took ${saved.bytes} bytes`);
  const out = JSON.parse(saved.answer.text) as {
    ok: boolean;
    path: string;
    baseVersion: string;
    outcome: { passed: number; cases: unknown[]; coverage: unknown[]; uncoveredRules: string[] };
    omitted?: { cases: number; coverage: number; uncoveredRules: number };
  };
  assert.equal(out.ok, true, "reported as saved");
  assert.equal(out.path, IDS_TESTS);
  const yaml = disk(IDS_TESTS);
  assert.match(yaml, /name: One/, "the suite is written");
  assert.equal(out.baseVersion, baseVersionOf(yaml), "the version of what was written");
  assert.equal(out.outcome.passed, 1, "the counts stay");
  assert.ok(out.omitted, "the lists it leaves out are counted");
  const rules = disk(IDS).split("<rule ").length - 1;
  assert.equal(out.outcome.coverage.length + out.omitted.coverage, rules, "every rule, listed or counted");
  assert.ok(out.omitted.coverage + out.omitted.uncoveredRules > 0, "some are left out");
  assert.equal(out.outcome.uncoveredRules.length + out.omitted.uncoveredRules, rules - 1, "one rule decided");
  assert.equal(out.outcome.cases.length + out.omitted.cases, 1);

  const more = [...cases, { name: "Two", given: { code: "v2" } }];
  const second = await call("save_decision_tests", {
    repo: loaded.repo,
    path: IDS,
    cases: more,
    baseVersion: out.baseVersion,
    record: true,
  });
  await stillOpen("the second save_decision_tests");
  assert.equal(second.answer.isError, false, `answered: ${second.answer.text.slice(0, 200)}`);
  assert.ok(second.bytes <= APP_ANSWER_MAX_BYTES);
  assert.equal((JSON.parse(second.answer.text) as { ok: boolean }).ok, true, "the next save lands, no conflict");
  assert.match(disk(IDS_TESTS), /name: Two/);
});

test("the decision modeler's checks on a table whose answers would not fit one message: analyze_decision and run_decision_tests refused in words, the connection open", async (t) => {
  writeFileSync(join(content, IDS), longIdDecision());
  const { loaded } = await load(IDS, "dmn");
  for (const tool of ["analyze_decision", "run_decision_tests"]) {
    // as the Checks card calls them: the root id the read answered and the path
    const { answer, bytes } = await call(tool, { repo: loaded.repo, path: IDS });
    t.diagnostic(`${tool} on the table with long rule ids: ${bytes} bytes, ${answer.text.slice(0, 160)}`);
    await stillOpen(tool);
    assert.equal(answer.isError, true, `${tool}: refused`);
    assert.ok(bytes < 4096, `${tool}: the refusal took ${bytes} bytes`);
    assert.match(answer.text, /too large for one message of this connection/, `${tool}: says why`);
    assert.equal(answer.structured?.code, "answer/too-large", `${tool}: the code as data`);
    assert.ok(!answer.text.includes("xxxxxxxxxx"), `${tool}: no rule id`);
  }
});

test("the decision modeler's checks on a small table whose overlaps name a long id: analyze_decision answers in one message", async (t) => {
  // the overlap check let its findings write 4,000,000 characters of JSON, which this answer holds twice, once escaped
  // again, in UTF-8: a file of 26 KB whose first rule's id is 16,000 backslashes was refused at 11.64 MB (main answers)
  const path = "processes/overlaps.dmn";
  for (const [what, id] of [
    ["16,000 backslashes", "\\".repeat(16_000)],
    ["16,000 CJK characters", "\u4e00".repeat(16_000)],
  ] as const) {
    writeFileSync(join(content, path), overlappingLongIdDecision(id));
    const { loaded } = await load(path, "dmn");
    const { answer, bytes } = await call("analyze_decision", { repo: loaded.repo, path });
    t.diagnostic(`analyze_decision on a table whose first rule's id is ${what}: ${bytes} bytes`);
    await stillOpen("analyze_decision");
    assert.equal(answer.isError, false, `${what}: answered, ${answer.text.slice(0, 200)}`);
    assert.ok(bytes <= APP_ANSWER_MAX_BYTES / 2, `${what}: ${bytes} bytes`);
    const { findings } = JSON.parse(answer.text) as { findings: Array<{ code: string }> };
    assert.ok(
      findings.some((f) => f.code === "rules-overlap"),
      `${what}: overlaps named`,
    );
  }
});

test("a file above the size cap: its modeler is refused at open, and get_model_content refuses it in words instead of loading it in parts", async (t) => {
  const path = "processes/above.owm";
  const line = "component Thing [0.50, 0.50]\n";
  const text = `title Above\n${line.repeat(Math.ceil((KIT_MAX_DOC_BYTES + 1_000) / line.length))}`;
  writeFileSync(join(content, path), text);
  const tool = MCP_APP_WIDGETS.find((w) => w.notation === "wardley")?.tool;
  assert.ok(tool, "the Wardley modeler's open tool");

  const open = await call(tool, { path });
  t.diagnostic(`a Wardley map of ${mb(Buffer.byteLength(text))}: ${tool} answered ${open.answer.text.slice(0, 200)}`);
  await stillOpen(tool);
  assert.equal(open.answer.isError, true, "the open is refused");
  assert.match(open.answer.text, /larger than 8 MB/, "says why");
  assert.equal(open.answer.structured?.code, "content/too-large");

  const read = await call("get_model_content", { path, notation: "wardley" });
  t.diagnostic(`get_model_content answered ${read.bytes} bytes: ${read.answer.text.slice(0, 200)}`);
  await stillOpen("get_model_content");
  assert.equal(read.answer.isError, true, "the widget's read is refused, not answered in parts");
  assert.ok(read.bytes < 4096, `the refusal took ${read.bytes} bytes`);
  assert.match(read.answer.text, /larger than 8 MB/, "in words the widget shows");
  assert.ok(!read.answer.text.includes("component Thing"), "no word of the file");
});

test("G9 while the server reads a request as large as its reader takes: every ping answered within the bound", async (t) => {
  const path = "processes/big.owm";
  writeFileSync(join(content, path), "title Big\n");
  const { loaded } = await load(path, "wardley");
  // control characters take six bytes each in the request's JSON, the most any byte of a text takes
  const text = `title Big\n${"\u0001".repeat(KIT_MAX_DOC_BYTES - 10)}`;
  const args = { repo: loaded.repo, path, content: text, baseVersion: loaded.baseVersion, lint: "warn" };
  const request = requestBytes("save_model_content", args);
  const most = requestMaxBytes(KIT_MAX_DOC_BYTES);
  assert.ok(request > 0.95 * most && request <= most, `precondition: the request takes ${request} of ${most} bytes`);
  // a key the server refuses right after the read: what is timed is the read
  const started = performance.now();
  const { value, longest, pings } = await pinging(() =>
    desk.call("save_model_content", args, { key: "f".repeat(64) }).finally(() => {
      recorded.length = 0;
    }),
  );
  t.diagnostic(
    `a request of ${mb(request)} (the reader takes ${mb(most)}): answered in ${Math.round(performance.now() - started)} ` +
      `ms; the longest ping ${Math.round(longest)} ms of ${pings} (the bound: ${BOUND_MS} ms)`,
  );
  await stillOpen("the large request");
  assert.equal(value.isError, true);
  assert.match(value.text, /widget key does not match/, "read whole, then refused for its key");
  assert.ok(longest < BOUND_MS, `the server stood still ${Math.round(longest)} ms while it read the request`);
});

test("G9 while the decision modeler's Checks card checks the decision table near the cap: analyze_decision and run_decision_tests read it off the server's thread, every ping within the bound", async (t) => {
  const { loaded } = await load(DECISION, "dmn");
  const text = disk(DECISION);
  for (const tool of ["analyze_decision", "run_decision_tests"]) {
    // as the card calls them: the root id the read answered and the path
    const started = performance.now();
    const { value, longest, pings } = await pinging(() => call(tool, { repo: loaded.repo, path: DECISION }));
    t.diagnostic(
      `${tool} on the decision table near the cap (${mb(Buffer.byteLength(text))}): ${value.bytes} bytes in ` +
        `${Math.round(performance.now() - started)} ms; the longest ping ${Math.round(longest)} ms of ${pings} ` +
        `(the bound: ${BOUND_MS} ms)`,
    );
    await stillOpen(tool);
    assert.equal(value.answer.isError, false, `${tool}: ${value.answer.text.slice(0, 200)}`);
    const out = JSON.parse(value.answer.text) as { baseVersion?: string };
    if (tool === "analyze_decision") assert.equal(out.baseVersion, baseVersionOf(text), "the version analysed");
    assert.ok(longest < BOUND_MS, `${tool}: the server stood still ${Math.round(longest)} ms`);
  }
});

test("a test suite's conflict carries its YAML only while both copies (currentContent and currentYaml) fit one part", async (t) => {
  // a suite whose YAML fits one part of get_model_content once, but not twice
  const lines: string[] = [];
  let yaml = "";
  while (twiceEscapedBytes(yaml) < 3_000_000) {
    for (let i = lines.length, end = i + 1_000; i < end; i++)
      lines.push(
        `  - name: Case ${i} of the middle suite\n    given: { customerSegment: standard, orderValue: ${i}, overdueInvoices: 0 }\n`,
      );
    yaml = `decision: credit-limit-check\ncases:\n${lines.join("")}`;
  }
  const once = twiceEscapedBytes(yaml) + PART_FRAME_BYTES;
  assert.ok(once <= CONTENT_PART_MAX_BYTES, `precondition: one copy fits a part (${once})`);
  assert.ok(once + twiceEscapedBytes(yaml) > CONTENT_PART_MAX_BYTES, "precondition: two copies do not");
  writeFileSync(join(content, TESTS), yaml);
  const { loaded } = await load(TESTED, "dmn");
  const stale = await call("save_decision_tests", {
    repo: loaded.repo,
    path: TESTED,
    cases: [{ name: "One", given: { customerSegment: "standard", orderValue: 1, overdueInvoices: 0 } }],
    baseVersion: "stale",
  });
  t.diagnostic(`a test suite of ${mb(Buffer.byteLength(yaml))}: its conflict took ${stale.bytes} bytes`);
  await stillOpen("save_decision_tests");
  assert.equal(stale.answer.isError, false, "the conflict is an answer");
  assert.ok(stale.bytes <= CONTENT_PART_MAX_BYTES, `the conflict took ${stale.bytes} bytes`);
  const conflict = JSON.parse(stale.answer.text) as Record<string, unknown>;
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.baseVersion, baseVersionOf(yaml), "the version on disk");
  assert.equal(conflict.currentContent, undefined, "without the YAML: two copies would not fit one part");
  assert.equal(conflict.currentYaml, undefined);
  assert.ok(disk(TESTS) === yaml, "the suite on disk stays");
});
