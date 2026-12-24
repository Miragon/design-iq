/**
 * designIQ local as a client designIQ did not write sees it: the MCP Inspector's CLI
 * (test/inspector.ts), which starts the server from source in the mcpb kind for every question
 * and answers with the result as it crossed the wire and an exit code of its own. The other suites
 * drive the server through test/mcp-session.ts, designIQ's own reading of the protocol; here a
 * client that knows nothing of designIQ has to
 *
 * - finish the handshake and list the tools, each input a JSON Schema that compiles and that no
 *   shipping client is known to refuse (the Inspector's --strict);
 * - find the modeler behind each tool that opens one and behind the app-only ones, which its host
 *   keeps from the model, and behind no other: the resource read, its MIME type, and no CSP,
 *   permission or origin asked of the host;
 * - read, try (dryRun) and change a Context Map, and get a refusal as isError with the words that
 *   say what to do instead.
 *
 * The change is that of check N1 of docs/local-designiq-phase-2.md, and check N7 is held here: no
 * answer on a Context Map carries a coordinate, a size, a waypoint or a piece of the file's JSON. The
 * map's coordinates and sizes are numbers that occur nowhere else, so one that reaches an answer
 * is seen whatever is written around it.
 *
 * A run costs a process of the Inspector and one of the server, about 1.5 s: they all start before
 * the first test, a few at once, and the tests read their answers. Not in test:portable: on Windows
 * it would add ten starts of a client on the SDK transport test/mcp-session.ts already runs there,
 * and no line of the server that behaves another way.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import type { JsonSchemaType, Tool } from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";

import { SERVER_NAME, SERVER_TITLE } from "../src/domain/names.ts";
import { type Cli, type CliAnswer, endsInOrder, inspectorCli, sourceServer } from "./inspector.ts";
import { APP_ONLY, exampleWithFixtures, FILE_SYNTAX, OPEN_TOOLS, widgetFixture } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

// a run that is ended (Ctrl+C, a timeout) leaves no process and no folder behind
endsInOrder(1);

const MAP = "processes/conference.cm.json";

interface Box {
  position: { x: number; y: number };
  size: { width: number; height: number };
}
interface ContextMap {
  contexts: (Box & { id: string; label: string })[];
  relationships: { id: string; from: string; to: string }[];
}

/** a content folder whose Context Map has coordinates and sizes that occur nowhere else (3 xxx, 7 xxx, 2x7, 1x3) */
function folder(): string {
  const content = exampleWithFixtures();
  const map = JSON.parse(readFileSync(join(content, MAP), "utf8")) as ContextMap;
  map.contexts.forEach((c, i) => {
    c.position = { x: c.position.x + 3007, y: c.position.y + 7003 };
    c.size = { width: 207 + 10 * i, height: 113 + 10 * i };
  });
  writeFileSync(join(content, MAP), JSON.stringify(map, null, 2));
  return content;
}
const mapOf = (content: string): string => readFileSync(join(content, MAP), "utf8");

// ── the runs ────────────────────────────────────────────────────────────────

/** at most this many runs at once: the test runner has files of its own beside this one */
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];
/** `cli`, waiting for its turn */
const inTurn =
  (cli: Cli): Cli =>
  async (...args) => {
    if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await cli(...args);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };

const clientOf = (content: string): Cli => {
  const dir = tempDir("designiq-inspector-");
  return inTurn(inspectorCli(sourceServer(content, dir, widgetFixture()), dir));
};
const tool = (cli: Cli, name: string, args: Record<string, unknown>): Promise<CliAnswer> =>
  cli("--method", "tools/call", "--tool-name", name, "--tool-args-json", JSON.stringify(args), "--format", "json");

/** N1's change: Payments, downstream of Submission Handling, behind an ACL */
const PAYMENTS = [
  { op: "add", kind: "generic", name: "Payments", as: "$payments" },
  {
    op: "connect",
    pattern: "customer-supplier",
    upstream: "ctx_submission",
    downstream: "$payments",
    set: { downstreamRoles: ["ACL"] },
  },
];
/** N1's refusal: CfP Management and Submission Handling have a relationship already */
const SECOND = [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }];

/** read and refused, never changed */
const kept = folder();
/** changed by the real edit */
const changed = folder();
const original = mapOf(kept);
const [onKept, onChanged] = [clientOf(kept), clientOf(changed)];

const runs = {
  initialize: onKept("--method", "initialize", "--format", "json"),
  tools: onKept("--method", "tools/list", "--advertise-apps", "--strict", "--format", "json"),
  apps: onKept("--method", "tools/list", "--advertise-apps", "--app-info"),
  overview: tool(onKept, "get_outline", { path: MAP }),
  element: tool(onKept, "get_outline", { path: MAP, view: { kind: "element", id: "ctx_submission" } }),
  dryRun: tool(onKept, "edit_model", { path: MAP, ops: PAYMENTS, dryRun: true }),
  textLane: tool(onKept, "edit_text", { path: MAP, find: "User Access", replace: "Access" }),
  second: tool(onKept, "edit_model", { path: MAP, ops: SECOND }),
  edit: tool(onChanged, "edit_model", { path: MAP, ops: PAYMENTS }),
};
const payments = runs.edit.then(() =>
  tool(onChanged, "get_outline", { path: MAP, view: { kind: "element", id: "ctx_payments" } }),
);

// ── what an answer says ─────────────────────────────────────────────────────

interface ToolResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
}

/** the JSON a run printed, once it ended with `status` */
function answered<T>(run: CliAnswer, status = 0): T {
  assert.equal(run.status, status, `the Inspector's exit code, after:\n${run.stderr.slice(-2000)}`);
  return JSON.parse(run.stdout) as T;
}
const resultOf = (run: CliAnswer, status = 0): ToolResult => answered<{ result: ToolResult }>(run, status).result;
const textOf = (result: ToolResult): string => result.content.map((c) => c.text ?? "").join("\n");

/** without white space and escapes: JSON inside a text block, compact or indented, reads as in the file */
const squeezed = (text: string): string => text.replace(/[\s\\]+/g, "");

/**
 * what `result` carries of the maps in `files` that no answer may: a number of the drawing, file syntax, two fields
 * that follow each other in the file (one alone may be an operation the answer proposes: {"op":"set","id":"…"})
 */
function leaksOf(result: ToolResult, files: readonly string[]): string[] {
  const wire = JSON.stringify(result);
  const texts = [wire, textOf(result)];
  const flat = squeezed(wire);
  const found = new Set<string>();
  for (const needle of [...FILE_SYNTAX, '"x"', '"y"', '"width"', '"height"', '"size"', '"contexts":[']) {
    const holds = (t: string): boolean => (typeof needle === "string" ? t.includes(needle) : needle.test(t));
    if ([...texts, flat].some(holds)) found.add(`file syntax ${String(needle)}`);
  }
  for (const file of files) {
    for (const { id, position, size } of (JSON.parse(file) as ContextMap).contexts)
      for (const [name, n] of Object.entries({ ...position, ...size }))
        if (texts.some((t) => new RegExp(`(?<![\\w.])${n}(?![\\w])`).test(t))) found.add(`${id}'s ${name}, ${n}`);
    const lines = file.split("\n").map(squeezed);
    for (const [i, line] of lines.entries()) {
      const pair = `${line}${lines[i + 1] ?? ""}`.replace(/,$/, "");
      if (/^"\w+":[^[{]+,"\w+":[^[{]+$/.test(pair) && flat.includes(pair)) found.add(`the file's ${pair}`);
    }
  }
  return [...found];
}

// ── the tests ───────────────────────────────────────────────────────────────

test("the handshake: a server that names itself and its tools, and tells the model how to use them", async () => {
  const { result } = answered<{
    result: {
      serverInfo: { name: string; title?: string };
      protocolVersion: string;
      capabilities: Record<string, unknown>;
      instructions?: string;
    };
  }>(await runs.initialize);
  assert.equal(result.serverInfo.name, SERVER_NAME);
  assert.equal(result.serverInfo.title, SERVER_TITLE);
  assert.match(result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(result.capabilities.tools, "tools");
  assert.ok(result.capabilities.resources, "the modeler's resource");
  assert.match(result.instructions ?? "", /Model files never pass through this conversation whole/);
});

test("tools/list: every input schema compiles, names only properties it has and passes the Inspector's --strict", async () => {
  const { result, schemaFindings = [] } = answered<{
    result: {
      tools: Tool[];
    };
    schemaFindings?: { toolName: string; findings: { severity: string; path: string }[] }[];
  }>(await runs.tools);
  const names = result.tools.map((t) => t.name);
  assert.equal(new Set(names).size, names.length, "each name once");
  for (const name of [...OPEN_TOOLS, ...APP_ONLY, "get_outline", "edit_model", "edit_text", "validate"])
    assert.ok(names.includes(name), `lists ${name}`);
  const ajv = new AjvJsonSchemaValidator();
  for (const t of result.tools) {
    assert.ok((t.description ?? "").length > 0, `${t.name}: a description`);
    assert.equal(t.inputSchema.type, "object", t.name);
    // the Claude API refuses a tool with one of these at the top, which --strict does not know
    for (const union of ["anyOf", "oneOf", "allOf"]) assert.ok(!(union in t.inputSchema), `${t.name}: a top ${union}`);
    for (const schema of [t.inputSchema, t.outputSchema])
      if (schema !== undefined)
        assert.doesNotThrow(() => ajv.getValidator(schema as JsonSchemaType), `${t.name}: a schema that compiles`);
    for (const key of t.inputSchema.required ?? [])
      assert.ok(key in (t.inputSchema.properties ?? {}), `${t.name}: requires ${key}, which it does not describe`);
  }
  // the exit code (0, not 6) says the same; a warning is a construct some clients handle unevenly, and stays one
  const refused = schemaFindings.flatMap((s) => s.findings.filter((f) => f.severity === "error").map((f) => [s, f]));
  assert.deepEqual(refused, [], "no construct a shipping client refuses");
});

test("the MCP App: the tools that open a modeler and the modeler's own name one readable resource, no other tool does", async () => {
  const run = await runs.apps;
  assert.equal(run.status, 0, run.stderr.slice(-2000));
  const apps = run.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown> & { toolName: string; hasApp: boolean });
  const withApp = apps.filter((a) => a.hasApp);
  assert.deepEqual(withApp.map((a) => a.toolName).sort(), [...OPEN_TOOLS, ...APP_ONLY].sort());
  assert.ok(apps.length > withApp.length, "the other tools were asked too");
  const uris = new Set(withApp.map((a) => a.resourceUri));
  assert.equal(uris.size, 1, "one widget");
  assert.match(String([...uris][0]), new RegExp(`^ui://${SERVER_NAME}/${LOCAL_WIDGET.name}-[0-9a-f]{8}\\.html$`));
  for (const { toolName, ...app } of withApp) {
    // the resource was read (its MIME type is the read content's, a failed read says resourceError). Nothing else
    // is there: no CSP, so the host sets the restrictive default of the MCP Apps spec, no permission, no domain
    assert.deepEqual(
      app,
      {
        hasApp: true,
        resourceUri: [...uris][0],
        resourceMimeType: RESOURCE_MIME_TYPE,
        // the spec's word for "keep this tool from the model"; an open tool leaves it out, so model and app call it
        ...((APP_ONLY as readonly string[]).includes(toolName) ? { visibility: ["app"] } : {}),
      },
      toolName,
    );
  }
});

test("a Context Map read: its contexts and relationships in words", async () => {
  const [overview, element] = [resultOf(await runs.overview), resultOf(await runs.element)];
  assert.match(textOf(overview), /6 contexts, 6 relationships/);
  const { contexts, relationships } = JSON.parse(original) as ContextMap;
  for (const c of contexts) assert.ok(textOf(overview).includes(`${c.id} ${JSON.stringify(c.label)}`), c.id);
  for (const r of relationships) assert.ok(textOf(overview).includes(`${r.id}: ${r.from} -> ${r.to}`), r.id);
  assert.match(textOf(element), /ctx_submission "Submission Handling"/);
});

test("a dry run says what the change would do and writes nothing", async () => {
  const result = resultOf(await runs.dryRun);
  assert.equal(result.structuredContent?.dryRun, true);
  assert.equal(result.structuredContent?.written, false);
  assert.equal(result.structuredContent?.wouldSave, true);
  // which side is the placement rules' (packages/model-engines); here it counts that the answer names one
  assert.match(textOf(result), /placed ctx_payments (?:right of|left of|above|below) ctx_submission/);
});

test("an edit lands in the file: Payments on free ground, the warning on its ACL, nothing else moved", async () => {
  const result = resultOf(await runs.edit);
  assert.equal(result.structuredContent?.written, true);
  assert.match(textOf(result), /protect-or-cooperate: rel_submission_payments/);
  const [before, after] = [JSON.parse(original) as ContextMap, JSON.parse(mapOf(changed)) as ContextMap];
  const added = after.contexts.find((c) => c.id === "ctx_payments");
  assert.ok(added, "Payments is in the file");
  for (const { id, position, size } of before.contexts)
    assert.ok(
      added.position.x >= position.x + size.width ||
        position.x >= added.position.x + added.size.width ||
        added.position.y >= position.y + size.height ||
        position.y >= added.position.y + added.size.height,
      `Payments overlaps ${id}`,
    );
  assert.deepEqual(
    after.contexts.filter((c) => c.id !== added.id),
    before.contexts,
  );
  assert.deepEqual(
    after.relationships.filter((r) => r.id !== "rel_submission_payments"),
    before.relationships,
  );
});

test("a refusal is an error the model can act on: isError, a code, what to do instead, and the file as it was", async () => {
  const textLane = resultOf(await runs.textLane, 5);
  assert.equal(textLane.isError, true);
  assert.equal(textLane.structuredContent?.code, "text-edit/not-text-lane");
  assert.match(textOf(textLane), /not Context Map models: edit_model changes it \(describe_operations lists/);
  const second = resultOf(await runs.second, 5);
  assert.equal(second.isError, true);
  assert.equal(second.structuredContent?.code, "context-map-edit/rule");
  assert.ok(
    textOf(second).includes(
      'ctx_cfp and ctx_submission already have rel_cfp_submission; send instead {"op":"set","id":"rel_cfp_submission"',
    ),
    textOf(second),
  );
  await runs.dryRun;
  assert.equal(mapOf(kept), original, "neither a refusal nor the dry run wrote to the file");
});

test("N7: no answer on a Context Map carries a coordinate, a size, a waypoint or the file's JSON", async () => {
  const answers = {
    overview: resultOf(await runs.overview),
    element: resultOf(await runs.element),
    dryRun: resultOf(await runs.dryRun),
    edit: resultOf(await runs.edit),
    payments: resultOf(await payments),
    textLane: resultOf(await runs.textLane, 5),
    second: resultOf(await runs.second, 5),
  };
  assert.match(textOf(answers.payments), /ctx_payments "Payments"/, "the question of N7, on the context just added");
  const files = [original, mapOf(changed)];
  for (const [name, result] of Object.entries(answers)) assert.deepEqual(leaksOf(result, files), [], name);
});
