/**
 * A decision tool's answer is measured before it is written (mcp/results.ts,
 * mcp/decision-tools.ts): an answer past APP_ANSWER_MAX_BYTES is refused in
 * words, and on the way no string longer than that limit is built, whatever the
 * payload holds. Issue #576, 6: the answer held its payload twice (the text and
 * structuredContent) and was stringified whole to be measured. A payload of 301
 * MB of JSON made designIQ local's server process die (FATAL ERROR: Zone
 * Allocation failed), and one past what a string holds answered "analyze_decision
 * failed (internal error)". The decision reader here hands in such payloads
 * without an analysis that writes them (the analysis itself writes no long id
 * more than once since).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import type { DecisionAnalysis } from "@designiq/decisions/analyze";
import { type BpmnEngineRunner, InlineRunner } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { APP_ANSWER_MAX_BYTES } from "../src/domain/content-parts.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { appResult, modelResult, payloadAnswerBytes } from "../src/mcp/results.ts";
import { homeDir } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const DMN = "processes/d.dmn";
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="D" namespace="http://designiq.dev/dmn/d">
  <decision id="d" name="D">
    <decisionTable id="DT_d" hitPolicy="FIRST">
      <input id="Input_1" label="x"><inputExpression id="IE_1" typeRef="number"><text>x</text></inputExpression></input>
      <output id="Output_1" name="r" typeRef="number" />
      <rule id="Rule_1"><inputEntry id="e1"><text>1</text></inputEntry><outputEntry id="e2"><text>1</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>
`;

/** an analysis of `count` findings whose messages share one string of `length` characters */
function analysisOf(count: number, length: number): DecisionAnalysis {
  const message = `rule 'Rule_1' is unreachable: the earlier '${"x".repeat(length)}' matches whenever it does`;
  return {
    findings: Array.from({ length: count }, () => ({ severity: "WARN" as const, code: "rule-shadowed", message })),
    variables: [],
    rules: [{ decision: "d", ruleIds: ["Rule_1"] }],
    ok: true,
  };
}

const servers: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of servers) await close();
});

/** designIQ local in this process on a folder of one decision, its decision reader answering `analysis` */
async function serverWith(analysis: () => DecisionAnalysis): Promise<Client> {
  const content = tempDir("designiq-answer-size-");
  mkdirSync(join(content, "processes"));
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, DMN), XML);
  const bpmn: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this session")) };
  const { server } = createLocalServer({
    kind: "plugin",
    version: "0.0.0-test",
    env: { designiqRoot: content, cwd: tempDir("designiq-cwd-"), home: homeDir() },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn, runner: new InlineRunner(ENGINES), registry: ENGINES },
    decisions: { view: () => Promise.resolve(null), analysis: () => Promise.resolve(analysis()) },
    log: () => undefined,
    runtime: {
      pid: 0,
      node: process.version,
      platform: "test",
      startedAt: "",
      kindSource: "test",
      envNames: [],
      build: { from: "source", commit: null },
    },
  });
  const client = new Client({ name: "designiq-answer-size-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  servers.push(() => client.close());
  return client;
}

/** `run` with the longest string JSON.stringify returned meanwhile */
async function longestStringified<T>(run: () => Promise<T>): Promise<{ value: T; longest: number }> {
  const stringify = JSON.stringify;
  let longest = 0;
  JSON.stringify = function (this: unknown, ...args: Parameters<typeof stringify>): string {
    const out = stringify.apply(this, args);
    if (typeof out === "string") longest = Math.max(longest, out.length);
    return out;
  } as typeof JSON.stringify;
  try {
    return { value: await run(), longest };
  } finally {
    JSON.stringify = stringify;
  }
}

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>): string =>
  ((result.content ?? []) as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n");

test("an analysis whose answer would not fit one message is refused in words, and no string past the limit is built on the way", async () => {
  for (const [what, count, length] of [
    // 21 MB of JSON: refused in words before, after building its 21 MB and 42 MB answers to measure them
    ["three times the limit", 20, 1_000_000],
    // 600 MB of JSON: past what a string holds, "analyze_decision failed (internal error)" before
    ["past what a string holds", 600, 1_000_000],
  ] as const) {
    const client = await serverWith(() => analysisOf(count, length));
    const { value: result, longest } = await longestStringified(() =>
      client.callTool({ name: "analyze_decision", arguments: { path: DMN } }),
    );
    const text = textOf(result);
    assert.equal(result.isError, true, `${what}: refused`);
    assert.match(text, /too large for one message of this connection/, `${what}: in words: ${text.slice(0, 200)}`);
    assert.equal((result.structuredContent as { code?: string } | undefined)?.code, "answer/too-large", what);
    assert.ok(longest <= APP_ANSWER_MAX_BYTES, `${what}: a string of ${longest} characters was built`);
    // the server still answers
    await client.ping();
  }
});

test("an analysis whose answer fits is answered as before: its JSON as the text, structuredContent the same", async () => {
  const client = await serverWith(() => analysisOf(3, 1_000));
  const result = await client.callTool({ name: "analyze_decision", arguments: { path: DMN } });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(textOf(result)) as DecisionAnalysis & { path: string };
  assert.equal(payload.path, DMN);
  assert.equal(payload.findings.length, 3);
  assert.deepEqual(result.structuredContent, payload);
});

test("payloadAnswerBytes counts the bytes of the answer it is not built for: the app-only one and the model-visible one", () => {
  const payloads = [
    {},
    { path: "processes/d.dmn", findings: [{ message: 'quote " backslash \\ newline \n \u0001 ä € \ud83d\ude00' }] },
    { text: "\ud800 lone", nested: [null, true, 1.5, undefined, { deep: ["x"] }] },
  ];
  for (const payload of payloads) {
    const app = Buffer.byteLength(JSON.stringify(appResult(payload)));
    const model = Buffer.byteLength(JSON.stringify(modelResult(JSON.stringify(payload), payload)));
    assert.equal(payloadAnswerBytes(payload), app, JSON.stringify(payload));
    assert.equal(payloadAnswerBytes(payload, { structured: true }), model, JSON.stringify(payload));
  }
  // past the limit the count stops: more than the limit, not the whole
  const large = { text: "x".repeat(1_000_000) };
  const stopped = payloadAnswerBytes(large, { structured: true, limit: 1_000 });
  assert.ok(stopped > 1_000 && stopped < 1_000_000, `${stopped}`);
});
