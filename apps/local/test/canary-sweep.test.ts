/**
 * The design's canary sweep over broken files (docs/local-designiq-design.md#ci-tests):
 * per notation a fixture that is broken on the canary's line, the canary in a slot no
 * outline shows (DI geometry, an attribute, a foreign field, a coordinate), run over
 * stdio through validate, get_outline, open_*, edit_text, edit_model, layout_model, the
 * DMN tools and the save gate (edit_text's save, and the modeler's save_model_content
 * in the mcpb kind), the modeler's "Open…" and "New …" (widget_list_models,
 * widget_list_folder, widget_create_model), plus fixtures that read but carry canaries in
 * extension elements, unused attributes and DI, and a decision's test file with canaries past the
 * cut of a case name and a given key (edit_model's behaviour lines name its cases). Parsers quote
 * their input, so every refusal and every finding must arrive as rule id and line only.
 *
 * At the end: no model-visible result carries a canary or file syntax, and no stderr
 * line of either server carries a canary or a stack. A canary counts in part too (leaks,
 * canaryFragments): ten characters in a row of its random part, so a hidden text cut
 * short, or split by a line break or an escape, is still a leak; the slots an outline
 * shows on purpose (a name, a note) carry their canaries past the cut. The modeler's own results
 * (app-only) may carry the file; the server's log never does.
 *
 * The valid fixtures with canaries in comments, foreign fields and notes, and the
 * edit round trips, are server-tools.test.ts's; the outline views over every fixture
 * of the repository are outline-leak.test.ts's. A failing assertion names the
 * fixture, the tool and the case, never a canary or the file's text.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { layoutModesOf } from "@designiq/model-engines";
import { EDIT_NOTATIONS, ENGINES } from "@designiq/model-engines/engines";
import { byExtension } from "@designiq/notations";

import { rootIdOf } from "../src/domain/folder.ts";
import { bpmnProcess, canary } from "./fixtures.ts";
import { exampleCopy, FILE_SYNTAX, homeDir, leaks, OPEN_TOOLS, type Recorded, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const fixture = (path: string): string => readFileSync(join(REPO, path), "utf8");

const recorded: Recorded[] = [];
const sessions: Session[] = [];
const hidden: string[] = [];
let content = "";
/** the HOME of the plugin and mcpb sessions: import_model's private places lie in it */
const home = homeDir();
let rootId = "";
let plugin: Session;
let desk: Session;

const hide = (): string => {
  const c = canary();
  hidden.push(c);
  return c;
};
const disk = (path: string): string => readFileSync(join(content, path), "utf8");
const write = (path: string, text: string): void => writeFileSync(join(content, path), text);

/** `text` with the first match of `pattern` replaced, failing loudly when the fixture changed */
function breakAt(name: string, text: string, pattern: RegExp, replace: (canary: string) => string): string {
  assert.match(text, pattern, `fixture ${name}: the line to break`);
  const c = hide();
  return text.replace(pattern, () => replace(c));
}

/** broken on the canary's line, per notation: path → how it breaks */
const BROKEN: Record<string, string> = {};
const VENDOR_BPMN = "processes/vendor-slots.bpmn";
/** a decision whose requirements repeat an id that holds a canary */
const REQUIREMENT_IDS = "processes/requirement-ids.dmn";
/** the stored test cases of processes/hidden-slots.dmn, canaries where no result shows them */
const HIDDEN_TESTS = "processes/hidden-slots.tests.yaml";
/** a Context Map that reads, canaries where no result shows them */
const HIDDEN_CM = "processes/hidden-slots.cm.json";
/** a board that reads, canaries where no result shows them */
const HIDDEN_BOARD = "processes/hidden-slots.board";
/** a Team Topology that reads, canaries where no result shows them */
const HIDDEN_TT = "processes/hidden-slots.tt";
/** a Value Chain that reads, canaries where no result shows them */
const HIDDEN_VC = "processes/hidden-slots.vc.json";
/**
 * a file per notation whose type, kind, pattern or role list holds a long text with a canary past the outline's
 * cut at 120 characters (a file the schema model refuses can hold any text there; a BPMN file can name a vendor
 * attribute or an extension element with any text), the element its views open, the one view scope opens (the
 * element's own when absent) and the text view find looks for
 */
const LONG_FIELDS: Readonly<Record<string, { element: string; scope?: string; find?: string }>> = {
  "processes/long-types.tt": { element: "team_checkout" },
  "processes/long-types.vc.json": { element: "step-inbound" },
  "processes/long-patterns.cm.json": { element: "rel_auth_cfp" },
  "processes/long-types.board": { element: "n_odd" },
  "processes/long-names.bpmn": { element: "Task_1", scope: "long_names", find: "longvalue" },
};
/** canaries in a BPMN element's vendor attribute and extension element, swept by their own test */
const vendor = { attribute: canary(), value: canary(), body: canary() };
const vendorRecorded: Recorded[] = [];

before(async () => {
  content = exampleCopy();
  const bpmn = bpmnProcess("broken_di", "Broken DI");
  BROKEN["processes/broken-di.bpmn"] = breakAt(
    "bpmn",
    bpmn,
    /<dc:Bounds x="240" y="80"/,
    (c) => `<dc:Bounds x="240" y=${c}`,
  );
  const dmn = fixture("process-documentation/processes/credit-limit-check.dmn");
  BROKEN["processes/broken-attr.dmn"] = breakAt(
    "dmn",
    dmn,
    /<decision id="credit-limit-check" name="Credit limit check">/,
    (c) => `<decision id="credit-limit-check" name="Credit limit check" unused=${c}>`,
  );
  BROKEN["processes/broken.owm"] = breakAt(
    "wardley",
    fixture("packages/notations/test/fixtures/tea.owm"),
    /component Tea \[0\.63, 0\.81\]/,
    (c) => `component Tea [0.63, ${c}`,
  );
  BROKEN["processes/broken.storm"] = breakAt(
    "event storming",
    fixture("process-documentation/processes/order-to-cash.storm"),
    /event Order Placed \[620, 300\]/,
    (c) => `event Order Placed [${c}, 300`,
  );
  BROKEN["processes/broken.tt"] = breakAt(
    "team topology",
    fixture("packages/notations/test/fixtures/sample.tt"),
    /"x": 560/,
    (c) => `"x": ${c}`,
  );
  BROKEN["processes/broken.cm.json"] = breakAt(
    "context map",
    fixture("packages/notations/test/fixtures/conference.cm.json"),
    /"x": 40/,
    (c) => `"x": ${c}`,
  );
  BROKEN["processes/broken.vc.json"] = breakAt(
    "value chain",
    fixture("packages/notations/test/fixtures/porter.vc.json"),
    /"x": 460/,
    (c) => `"x": ${c}`,
  );
  BROKEN["processes/broken.board"] = breakAt(
    "board",
    [
      JSON.stringify({ format: "structured-model", meta: { title: "Broken board", version: 1 }, version: 1 }),
      JSON.stringify({
        id: "n_note",
        kind: "node",
        type: "text",
        text: "Ask finance",
        x: 1,
        y: 2,
        width: 3,
        height: 4,
      }),
      "",
    ].join("\n"),
    /"x":1,/,
    (c) => `"x":${c},`,
  );
  BROKEN["processes/broken.md"] = breakAt(
    "markdown",
    "# Broken guide\n\nIntro.\n\n## Diagram\n\n```mermaid\nTYPE\n  a --> b\n```\n\n## After\n\nMore.\n",
    /^TYPE$/m,
    (c) => c,
  );
  for (const [path, text] of Object.entries(BROKEN)) write(path, text);

  // files that read, canaries in comments, DI, extension elements and unused attributes
  write(
    "processes/hidden-slots.bpmn",
    bpmnProcess("hidden_slots", "Hidden slots")
      .replace('<bpmn:task id="Task_1" name="Check order">', (m) => `<!-- ${hide()} -->\n    ${m}`)
      .replace(
        '<dc:Bounds x="392" y="102"',
        () => `<dc:Bounds xmlns:x="urn:designiq-test" x="392" y="102" x:label="${hide()}"`,
      ),
  );
  // bpmn-cli's show lines spell an element's vendor attributes and extension elements with their
  // values; the design lists both as slots nothing shows, so get_outline names them only
  write(
    VENDOR_BPMN,
    bpmnProcess("vendor_slots", "Vendor slots").replace(
      '<bpmn:task id="Task_1" name="Check order">',
      () =>
        `<bpmn:task id="Task_1" name="Check order" xmlns:x="urn:designiq-test" x:note="${vendor.attribute}">` +
        `<bpmn:extensionElements><x:prop value="${vendor.value}">${vendor.body}</x:prop></bpmn:extensionElements>`,
    ),
  );
  // a comment and a camunda attribute as well: the DMN engine's edit and dry run meet them (PR 10)
  write(
    "processes/hidden-slots.dmn",
    dmn
      .replace("?>\n", () => `?>\n<!-- ${hide()} -->\n`)
      .replace(
        /<decision id="credit-limit-check" name="Credit limit check">/,
        () =>
          `<decision id="credit-limit-check" name="Credit limit check" ` +
          `xmlns:camunda="http://camunda.org/schema/1.0/dmn" camunda:versionTag="${hide()}">` +
          `\n    <extensionElements><x:prop xmlns:x="urn:designiq-test" value="${hide()}">${hide()}</x:prop>` +
          "</extensionElements>",
      )
      .replace(/<dc:Bounds /, () => `<dc:Bounds xmlns:x="urn:designiq-test" x:label="${hide()}" `),
  );
  // its stored test cases, canaries in a comment, past the cut of case 5's name (the case the sweep's edit turns
  // red) and past the cut of a given key no column reads (a case that fails before and after every change)
  const tests = fixture("process-documentation/processes/credit-limit-check.tests.yaml");
  const raised = "  - name: Key account above the ceiling goes to a human\n";
  assert.ok(tests.includes(raised), "fixture: case 5 of the example's test file");
  write(
    HIDDEN_TESTS,
    `# ${hide()}\n` +
      tests.replace(
        raised,
        () => `  - name: ${`Key account above the ceiling goes to a human ${"x".repeat(90)}`}${hide()}\n`,
      ) +
      "\n  - name: A key no column reads\n" +
      `    given: { customerSegment: standard, orderValue: 1000, overdueInvoices: 0, k${"x".repeat(130)}${hide()}: 1 }\n` +
      "    expect:\n      value: approve\n",
  );
  // a requirement's own id, used twice: dmn/ids quotes it, and the outline names a requirement by its ends only
  const requirement = (kind: string, ref: string, href: string, id: string): string =>
    `<${kind} id="${id}"><${ref} href="${href}" /></${kind}>`;
  const informationId = `IR_${hide()}`;
  const authorityId = `AR_${hide()}`;
  write(
    REQUIREMENT_IDS,
    dmn
      .replace(
        /<decision id="credit-limit-check" name="Credit limit check">/,
        (m) => `<knowledgeSource id="Source_policy" name="Credit policy" />\n  ${m}`,
      )
      .replace(/<decisionTable id="DecisionTable_credit_limit_check"/, (m) =>
        [
          requirement("informationRequirement", "requiredInput", "#InputData_segment", informationId),
          requirement("informationRequirement", "requiredInput", "#InputData_segment", informationId),
          requirement("authorityRequirement", "requiredAuthority", "#Source_policy", authorityId),
          requirement("authorityRequirement", "requiredAuthority", "#Source_policy", authorityId),
          m,
        ].join("\n    "),
      ),
  );
  // a Context Map that reads, canaries in a position's note (the write drops it), a context's and a
  // relationship's foreign field and the document's own
  const map = JSON.parse(fixture("packages/notations/test/fixtures/conference.cm.json")) as {
    contexts: Array<Record<string, unknown> & { position: Record<string, unknown> }>;
    relationships: Array<Record<string, unknown>>;
  };
  map.contexts[0]!.position.note = hide();
  map.contexts[1]!.color = hide();
  map.relationships[0]!.routing = hide();
  write(HIDDEN_CM, `${JSON.stringify({ ...map, author: hide() }, null, 2)}\n`);
  // a Team Topology that reads, canaries in a position's key (the write drops it), a team's, an
  // interaction's and a flow's foreign field, the document's own and an annotation's attachedTo that names
  // nothing
  const topology = JSON.parse(fixture("packages/notations/test/fixtures/sample.tt")) as {
    nodes: Array<Record<string, unknown> & { position: Record<string, unknown> }>;
    interactions: Array<Record<string, unknown>>;
    flows: Array<Record<string, unknown>>;
    annotations: Array<Record<string, unknown>>;
  };
  topology.nodes[0]!.position[hide()] = 1;
  topology.nodes[1]!["x-colour"] = hide();
  topology.interactions[0]!.routing = hide();
  topology.flows[0]!.extra = { note: hide() };
  topology.annotations.push({
    id: "ann_hidden",
    text: "A note on nothing",
    position: { x: 1100, y: 60 },
    size: { width: 200, height: 64 },
    attachedTo: hide(),
  });
  write(HIDDEN_TT, `${JSON.stringify({ ...topology, author: hide() }, null, 2)}\n`);
  // a Value Chain that reads, canaries in its meta, a step's colour and link, a connection's and an org unit's
  // foreign field and the document's own
  const chain = JSON.parse(fixture("packages/notations/test/fixtures/porter.vc.json")) as {
    meta: Record<string, unknown>;
    elements: Array<Record<string, unknown> & { id: string }>;
    connections: Array<Record<string, unknown>>;
  };
  chain.meta.owner = hide();
  const inbound = chain.elements.find((e) => e.id === "step-inbound")!;
  inbound.color = hide();
  inbound.link = hide();
  chain.elements.find((e) => e.id === "org-development")![hide()] = true;
  chain.connections[0]!.style = hide();
  write(HIDDEN_VC, `${JSON.stringify({ ...chain, author: hide() }, null, 2)}\n`);
  // a board that reads, canaries in its meta, an arrow's and a note's foreign attribute (its key), a group's
  // z and an element of a kind the board does not know
  write(
    HIDDEN_BOARD,
    `${[
      { format: "structured-model", meta: { title: "Hidden slots", version: 1, owner: hide() }, version: 1 },
      { id: "e_1", kind: "edge", source: "n_model", target: "n_note", sourceHandle: "top", color: hide() },
      { id: "n_group", kind: "node", type: "group", text: "Discovery", x: 0, y: 0, width: 800, height: 600, z: hide() },
      {
        id: "n_model",
        kind: "node",
        type: "model",
        file: "processes/order-to-cash.bpmn",
        parent: "n_group",
        x: 32,
        y: 64,
        width: 300,
        height: 200,
        z: "b",
      },
      {
        id: "n_note",
        kind: "node",
        type: "text",
        text: "Ask finance",
        x: 900,
        y: 20,
        width: 200,
        height: 100,
        z: "c",
        [hide()]: 1,
      },
      { id: "n_odd", kind: "comment", text: hide() },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n")}\n`,
  );
  // the long fields: 130 characters of text, then the canary; a role list whose 41st role is one
  const long = (): string => `${"x".repeat(130)}${hide()}`;
  const types = JSON.parse(fixture("packages/notations/test/fixtures/sample.tt")) as {
    nodes: Array<Record<string, unknown>>;
  };
  types.nodes[0]!.type = long();
  write("processes/long-types.tt", `${JSON.stringify(types, null, 2)}\n`);
  const steps = JSON.parse(fixture("packages/notations/test/fixtures/porter.vc.json")) as {
    elements: Array<Record<string, unknown> & { id: string }>;
    connections: Array<Record<string, unknown>>;
  };
  steps.elements.find((e) => e.id === "step-inbound")!.elementType = long();
  steps.connections[0]!.connectionType = long();
  write("processes/long-types.vc.json", `${JSON.stringify(steps, null, 2)}\n`);
  const patterns = JSON.parse(fixture("packages/notations/test/fixtures/conference.cm.json")) as {
    relationships: Array<Record<string, unknown>>;
  };
  patterns.relationships[0]!.pattern = long();
  patterns.relationships[1]!.upstreamRoles = [...Array.from({ length: 40 }, () => "OHS"), hide()];
  write("processes/long-patterns.cm.json", `${JSON.stringify(patterns, null, 2)}\n`);
  write(
    "processes/long-types.board",
    [
      { format: "structured-model", meta: { title: "Long types", version: 1 }, version: 1 },
      { id: "n_group", kind: "node", type: "group", text: "Discovery", x: 0, y: 0, width: 800, height: 600, z: "a" },
      { id: "n_odd", kind: "node", type: long(), parent: "n_group", x: 1, y: 2, width: 3, height: 4, z: "b" },
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(""),
  );
  // a BPMN task's vendor attribute, its extension elements (one with an attribute and a child) and a start event's
  // only extension element, each named with 130 characters and a canary
  const vendorName = (letter: string): string => `x:${letter.repeat(131)}${hide()}`;
  write(
    "processes/long-names.bpmn",
    bpmnProcess("long_names", "Long names")
      .replace("xmlns:bpmn=", 'xmlns:x="urn:designiq-test" xmlns:bpmn=')
      .replace(
        '<bpmn:task id="Task_1" name="Check order">',
        () =>
          `<bpmn:task id="Task_1" name="Check order" ${vendorName("a")}="longvalue"><bpmn:extensionElements>` +
          `<${vendorName("e")} /><x:p ${vendorName("k")}="1"><${vendorName("c")} /></x:p></bpmn:extensionElements>`,
      )
      .replace(
        '<bpmn:startEvent id="StartEvent_1" name="Order received">',
        () =>
          `<bpmn:startEvent id="StartEvent_1" name="Order received">` +
          `<bpmn:extensionElements><${vendorName("o")} /></bpmn:extensionElements>`,
      ),
  );
  const planted = Object.keys(BROKEN)
    .concat(Object.keys(LONG_FIELDS))
    .concat([
      "processes/hidden-slots.bpmn",
      "processes/hidden-slots.dmn",
      HIDDEN_TESTS,
      REQUIREMENT_IDS,
      HIDDEN_CM,
      HIDDEN_BOARD,
      HIDDEN_TT,
      HIDDEN_VC,
    ])
    .map(disk)
    .join("\n");
  assert.ok(
    hidden.every((c) => planted.includes(c)),
    "fixture: every canary is planted",
  );
  assert.ok(
    Object.values(vendor).every((c) => disk(VENDOR_BPMN).includes(c)),
    "fixture: the vendor canaries are planted",
  );
  rootId = rootIdOf(realpathSync.native(content));
  [plugin, desk] = await Promise.all([
    Session.open("plugin", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: content, HOME: home } }),
    Session.open("mcpb", recorded, { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: content, HOME: home } }),
  ]);
  sessions.push(plugin, desk);
});

after(async () => {
  for (const s of sessions) await s.close().catch(() => undefined);
});

const notationOf = (path: string): string => byExtension(path)?.id ?? "unknown";

test("validate, get_outline and the open tools answer a broken file with rule ids and lines, never its words", async () => {
  for (const path of Object.keys(BROKEN)) {
    const label = `${notationOf(path)} ${path}`;
    const checked = await plugin.call("validate", { path });
    assert.equal(checked.isError, false, `${label} validate: answered`);
    const outlined = await plugin.call("get_outline", { path });
    if (outlined.isError) {
      assert.match(
        outlined.text,
        /line \d+|validate names/,
        `${label} get_outline: a refusal names a line or points to validate`,
      );
    }
    const open = OPEN_TOOLS.find((t) => t === openToolOf(path));
    if (open !== undefined) {
      for (const s of [plugin, desk]) {
        const opened = await s.call(open, { path });
        assert.equal(opened.isError, false, `${label} ${open} (${s.label}): one header line`);
      }
    }
  }
  const all = await plugin.call("validate", {});
  assert.equal(all.isError, false, "validate of every model: answered");
  const reported = (all.structured?.diagnostics as Array<{ file: string; ruleId: string; line?: number }>) ?? [];
  for (const path of ["processes/broken-di.bpmn", "processes/broken.tt", "processes/broken.board"]) {
    const finding = reported.find((d) => d.file === path);
    assert.ok(finding, `validate of every model: ${path} has a finding`);
    assert.ok(finding.ruleId.length > 0, `validate of every model: ${path} has a rule id`);
  }
});

test("list_models over broken files, the whole models folder, one folder, one notation and after a place: paths, names and counts", async () => {
  for (const args of [
    {},
    { folder: "processes" },
    { folder: "processes/", notation: "wardley" },
    // every path of the models folder lies after "processes/"
    { after: "processes/" },
  ]) {
    const label = `list_models ${JSON.stringify(args)}`;
    const listed = await plugin.call("list_models", args);
    assert.equal(listed.isError, false, `${label}: answered`);
    const paths = (listed.structured?.models as Array<{ path: string }>).map((m) => m.path);
    for (const path of Object.keys(BROKEN).filter((p) => !("notation" in args) || notationOf(p) === "wardley")) {
      assert.ok(paths.includes(path), `${label}: ${path} is listed, by its path`);
    }
    assert.equal(listed.structured?.more, 0, `${label}: under the cap`);
  }
  // a refused folder echoes the caller's argument, never a file
  const refused = await plugin.call("list_models", { folder: "processes/../processes" });
  assert.equal(refused.structured?.code, "path/traversal", "a traversal: refused");
});

/** the open tool of a path's notation, if it has a modeler */
function openToolOf(path: string): string | undefined {
  const id = notationOf(path);
  return {
    bpmn: "open_modeler",
    dmn: "open_decision_modeler",
    wardley: "open_wardley_modeler",
    "team-topology": "open_team_topology_modeler",
    "event-storming": "open_event_storming_modeler",
    "context-map": "open_context_map_modeler",
    "value-chain": "open_value_chain_modeler",
  }[id];
}

test("edit_text on a broken file: an edit elsewhere saves and names the old problem by line; a new break is refused unechoed", async () => {
  const elsewhere: Record<string, [string, string]> = {
    "processes/broken.owm": ["title Tea Shop", "title Tea Shop (draft)"],
    "processes/broken.storm": ["title Order to Cash", "title Order to Cash (draft)"],
    "processes/broken.md": ["Intro.", "Intro, revised."],
  };
  for (const [path, [find, replace]] of Object.entries(elsewhere)) {
    const label = `${notationOf(path)} ${path}`;
    const saved = await plugin.call("edit_text", { path, find, replace });
    assert.equal(saved.isError, false, `${label} edit_text elsewhere: saved through the save gate`);
    assert.ok(disk(path).includes(replace), `${label} edit_text elsewhere: on disk`);
  }
  // a replacement that breaks a line, with a canary in its broken coordinate
  const before = disk("processes/broken.owm");
  const broken = await plugin.call("edit_text", {
    path: "processes/broken.owm",
    find: "component Water [0.38, 0.82]",
    replace: `component Water [0.38, ${hide()}`,
  });
  assert.equal(broken.isError, true, "wardley edit_text that breaks a line: refused");
  assert.equal(disk("processes/broken.owm"), before, "wardley edit_text that breaks a line: nothing written");
  const storm = disk("processes/broken.storm");
  const stormBroken = await plugin.call("edit_text", {
    path: "processes/broken.storm",
    find: "command Ship Order [980, 300]",
    replace: `command Ship Order [${hide()}, 300`,
  });
  assert.equal(stormBroken.isError, true, "storm edit_text that breaks a line: refused");
  assert.equal(disk("processes/broken.storm"), storm, "storm edit_text that breaks a line: nothing written");
});

test("edit_model and layout_model on a broken file of an engine notation are refused unechoed; other notations unread", async () => {
  for (const path of Object.keys(BROKEN)) {
    const notation = notationOf(path);
    const label = `${notation} ${path}`;
    const before = disk(path);
    const edited = await plugin.call("edit_model", { path, ops: [{ op: "set", id: "Task_1", set: { name: "x" } }] });
    assert.equal(edited.isError, true, `${label} edit_model: refused`);
    if (EDIT_NOTATIONS.includes(notation)) {
      if (notation !== "bpmn") {
        assert.equal(
          edited.structured?.code,
          `${notation}-edit/parse`,
          `${label} edit_model: the engine cannot read it`,
        );
        // the Miragon engines take the tool the refusal points to from the host: designIQ local's validate
        assert.match(edited.text, /\bvalidate names the problem\b/, `${label} edit_model: it points to validate`);
      }
      for (const mode of layoutModesOf(ENGINES, notation)) {
        const laid = await plugin.call("layout_model", { path, mode });
        assert.equal(laid.isError, true, `${label} layout_model ${mode}: refused`);
      }
    } else {
      assert.equal(edited.structured?.code, "edit-model/no-engine", `${label} edit_model: no engine, unread`);
    }
    assert.equal(disk(path), before, `${label}: unchanged`);
  }
  assert.ok(EDIT_NOTATIONS.includes("context-map"), "the broken Context Map met its engine");
  assert.ok(EDIT_NOTATIONS.includes("board"), "the broken board met its engine");
  assert.ok(EDIT_NOTATIONS.includes("team-topology"), "the broken Team Topology met its engine");
  assert.ok(EDIT_NOTATIONS.includes("value-chain"), "the broken Value Chain met its engine");
  assert.ok(EDIT_NOTATIONS.includes("dmn"), "the broken decision met its engine");
  // a file that reads, canaries in a comment and in DI: an edit and a layout keep them out of the report
  for (const ops of [
    [{ op: "set", id: "Task_1", set: { name: "Check the order" } }],
    [{ op: "add", kind: "userTask", name: "Notify customer", after: "Task_1" }],
  ]) {
    const answer = await plugin.call("edit_model", { path: "processes/hidden-slots.bpmn", ops });
    assert.equal(answer.isError, false, "hidden slots bpmn edit_model: saved");
  }
  const laid = await plugin.call("layout_model", { path: "processes/hidden-slots.bpmn", mode: "redraw" });
  assert.equal(laid.isError, false, "hidden slots bpmn layout_model: answered");
  // a decision with hidden slots (a comment, a camunda attribute, an extension element, DI): a dry run and an edit
  for (const dryRun of [true, false]) {
    const answer = await plugin.call("edit_model", {
      path: "processes/hidden-slots.dmn",
      ops: [{ op: "set", id: "Rule_key_account", set: { annotation: "Key accounts first" } }],
      dryRun,
    });
    assert.equal(answer.isError, false, `hidden slots dmn edit_model${dryRun ? " dry run" : ""}: answered`);
  }
  // a change that turns case 5 red: refused, then with accept a dry run and an edit; the behaviour lines name
  // the cases by number and cut name, never a canary of the test file
  const raise = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];
  const red = await plugin.call("edit_model", { path: "processes/hidden-slots.dmn", ops: raise });
  assert.equal(red.structured?.code, "dmn-edit/tests-would-fail", "hidden slots dmn: a case turns red, refused");
  assert.match(red.text, /\{"op":"accept","failing":\[5\]\}/, "hidden slots dmn: the cut name by its number");
  for (const dryRun of [true, false]) {
    const answer = await plugin.call("edit_model", {
      path: "processes/hidden-slots.dmn",
      ops: [...raise, { op: "accept", failing: [5] }],
      dryRun,
    });
    assert.equal(answer.isError, false, `hidden slots dmn accept${dryRun ? " dry run" : ""}: answered`);
  }
  // its requirements diagram (PR 11): every layout mode, edits that add, place, connect and disconnect, and a
  // remove refused because a column still reads the element
  const dmnModes = layoutModesOf(ENGINES, "dmn");
  assert.deepEqual(dmnModes, ["tidy", "redraw", "repair"], "hidden slots dmn: the engine has every layout mode");
  for (const mode of dmnModes) {
    const answer = await plugin.call("layout_model", { path: "processes/hidden-slots.dmn", mode });
    assert.equal(answer.isError, false, `hidden slots dmn layout_model ${mode}: answered`);
  }
  for (const ops of [
    [
      { op: "add", kind: "inputData", name: "Country", as: "$country" },
      { op: "connect", source: "$country", target: "credit-limit-check" },
    ],
    [
      { op: "add", kind: "knowledgeSource", name: "Credit policy", near: "credit-limit-check", as: "$policy" },
      { op: "connect", source: "$policy", target: "credit-limit-check" },
    ],
    [{ op: "disconnect", source: "InputData_country", target: "credit-limit-check" }],
    [{ op: "remove", ids: ["InputData_country"] }],
  ]) {
    const answer = await plugin.call("edit_model", { path: "processes/hidden-slots.dmn", ops });
    assert.equal(answer.isError, false, "hidden slots dmn DRD edit_model: saved");
  }
  const stillRead = await plugin.call("edit_model", {
    path: "processes/hidden-slots.dmn",
    ops: [{ op: "remove", ids: ["InputData_segment"] }],
  });
  assert.equal(stillRead.structured?.code, "dmn-edit/still-read", "hidden slots dmn: a column still reads it");
  // a Context Map with hidden slots: an edit and every layout mode, the final sweep checks their answers
  for (const ops of [
    [{ op: "set", id: "ctx_cfp", set: { name: "Call for papers" } }],
    [{ op: "add", kind: "supporting", name: "Reviews", near: "ctx_cfp" }],
  ]) {
    const answer = await plugin.call("edit_model", { path: HIDDEN_CM, ops });
    assert.equal(answer.isError, false, "hidden slots context map edit_model: saved");
  }
  const cmModes = layoutModesOf(ENGINES, "context-map");
  assert.ok(cmModes.length > 0, "hidden slots context map: the engine has layout modes");
  for (const mode of cmModes) {
    const answer = await plugin.call("layout_model", { path: HIDDEN_CM, mode });
    assert.equal(answer.isError, false, `hidden slots context map layout_model ${mode}: answered`);
  }
  await plugin.call("get_outline", { path: HIDDEN_CM });
  await plugin.call("validate", { path: HIDDEN_CM });
  // a board with hidden slots: edits that place, group and connect, and every layout mode
  for (const ops of [
    [{ op: "set", id: "n_note", set: { text: "Ask finance about the limit" } }],
    [{ op: "add", kind: "note", text: "Check the limit", near: "n_note", as: "$check" }],
    [{ op: "add", kind: "model", file: "processes/credit-limit-check.dmn", in: "n_group" }],
    [{ op: "group", ids: ["n_note"], name: "Questions" }],
    [{ op: "connect", source: "n_model", target: "n_credit_limit_check_dmn", label: "decides" }],
  ]) {
    const answer = await plugin.call("edit_model", { path: HIDDEN_BOARD, ops });
    assert.equal(answer.isError, false, "hidden slots board edit_model: saved");
  }
  const boardModes = layoutModesOf(ENGINES, "board");
  assert.ok(boardModes.length > 0, "hidden slots board: the engine has layout modes");
  for (const mode of boardModes) {
    const answer = await plugin.call("layout_model", { path: HIDDEN_BOARD, mode });
    assert.equal(answer.isError, false, `hidden slots board layout_model ${mode}: answered`);
  }
  await plugin.call("get_outline", { path: HIDDEN_BOARD });
  await plugin.call("validate", { path: HIDDEN_BOARD });
  // a Team Topology with hidden slots: every layout mode while the file still holds every canary (the
  // first write drops the one in a position), then edits that place, seat, widen, note and detach
  const ttModes = layoutModesOf(ENGINES, "team-topology");
  assert.ok(ttModes.length > 0, "hidden slots team topology: the engine has layout modes");
  for (const mode of ttModes) {
    const answer = await plugin.call("layout_model", { path: HIDDEN_TT, mode });
    assert.equal(answer.isError, false, `hidden slots team topology layout_model ${mode}: answered`);
  }
  for (const ops of [
    [{ op: "set", id: "team_checkout", set: { name: "Checkout" } }],
    [
      { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
      { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
    ],
    [{ op: "add", kind: "annotation", text: "Owns the fraud rules", on: "team_fraud" }],
    [{ op: "set", id: "ann_hidden", set: { on: "flow_main" } }],
    [{ op: "remove", ids: ["int_checkout_fraud"] }],
  ]) {
    const answer = await plugin.call("edit_model", { path: HIDDEN_TT, ops });
    assert.equal(answer.isError, false, "hidden slots team topology edit_model: saved");
  }
  const refused = await plugin.call("edit_model", {
    path: HIDDEN_TT,
    ops: [{ op: "connect", mode: "collaboration", between: ["team_discovery", "team_platform"] }],
  });
  assert.equal(refused.structured?.code, "team-topology-edit/pair-exists", "hidden slots team topology: a refusal");
  await plugin.call("get_outline", { path: HIDDEN_TT });
  await plugin.call("validate", { path: HIDDEN_TT });
  // a Value Chain with hidden slots: edits that splice, assign, re-splice, bridge and set, and every layout mode
  for (const ops of [
    [{ op: "set", id: "step-inbound", set: { name: "Inbound", color: "#335DE5" } }],
    [{ op: "add", kind: "step", name: "Returns", after: "step-service", as: "$returns" }],
    [{ op: "add", kind: "orgUnit", name: "Customer Service", for: "step-returns" }],
    [{ op: "add", kind: "step", name: "Quality", after: "step-inbound" }],
    [{ op: "move", ids: ["step-testing"], under: "step-assembly" }],
    [{ op: "remove", ids: ["step-outbound"], bridge: true }],
  ]) {
    const answer = await plugin.call("edit_model", { path: HIDDEN_VC, ops });
    assert.equal(answer.isError, false, "hidden slots value chain edit_model: saved");
  }
  const vcModes = layoutModesOf(ENGINES, "value-chain");
  assert.ok(vcModes.length > 0, "hidden slots value chain: the engine has layout modes");
  for (const mode of vcModes) {
    const answer = await plugin.call("layout_model", { path: HIDDEN_VC, mode });
    assert.equal(answer.isError, false, `hidden slots value chain layout_model ${mode}: answered`);
  }
  await plugin.call("get_outline", { path: HIDDEN_VC });
  await plugin.call("validate", { path: HIDDEN_VC });
  const outlined = await plugin.call("get_outline", { path: "processes/hidden-slots.bpmn" });
  assert.equal(outlined.isError, false, "hidden slots bpmn get_outline: answered");
  for (const view of [
    { kind: "element", id: "Task_1" },
    { kind: "find", text: "x" },
  ]) {
    await plugin.call("get_outline", { path: "processes/hidden-slots.bpmn", view });
    await plugin.call("get_outline", { path: "processes/hidden-slots.dmn", view });
  }
  assert.equal((await plugin.call("validate", { path: "processes/hidden-slots.dmn" })).isError, false);
});

test("the DMN tools on a broken decision and on one with hidden slots answer without them", async () => {
  // the decision engine's reader is more lenient than the validator's: it may answer, never with the canary
  const path = "processes/broken-attr.dmn";
  for (const [tool, args] of [
    ["simulate_decision", { path, given: { customerSegment: "blocked", orderValue: 1, overdueInvoices: 0 } }],
    ["analyze_decision", { path }],
    ["run_decision_tests", { path, cases: [{ name: "one", given: { customerSegment: "standard" } }] }],
  ] as const) {
    await plugin.call(tool, args);
  }
  const hiddenPath = "processes/hidden-slots.dmn";
  const sim = await plugin.call("simulate_decision", {
    path: hiddenPath,
    given: { customerSegment: "blocked", orderValue: 50, overdueInvoices: 0 },
  });
  assert.equal(sim.isError, false, "simulate on a decision with hidden slots: answered");
  assert.equal((await plugin.call("analyze_decision", { path: hiddenPath })).isError, false, "analyze: answered");
});

test("get_outline cuts a type, kind, pattern, role list or vendor name a file writes as free text, in every view", async () => {
  for (const [path, { element: id, scope, find }] of Object.entries(LONG_FIELDS)) {
    const label = `${notationOf(path)} ${path}`;
    for (const view of [
      undefined,
      { kind: "element", id },
      { kind: "around", id },
      { kind: "scope", id: scope ?? id },
      { kind: "find", text: find ?? "x" },
    ]) {
      const answer = await plugin.call("get_outline", view ? { path, view } : { path });
      assert.equal(answer.isError, false, `${label} get_outline ${view?.kind ?? "overview"}: answered`);
      if (view === undefined || view.kind === "element") {
        // not assert.match: its failure would print the text, canary and all
        assert.ok(answer.text.includes("…"), `${label} get_outline ${view?.kind ?? "overview"}: a cut text`);
      }
    }
    await plugin.call("validate", { path });
  }
});

test("validate names a DMN requirement by its ends, never by its own id, even in a finding about that id", async () => {
  const path = REQUIREMENT_IDS;
  const checked = await plugin.call("validate", { path });
  assert.equal(checked.isError, false, "requirement ids validate: answered");
  const reported = (checked.structured?.diagnostics as Array<{ ruleId: string }>) ?? [];
  assert.ok(
    reported.filter((d) => d.ruleId === "dmn/ids").length >= 2,
    "requirement ids validate: both repeated ids are found",
  );
  for (const view of [
    { kind: "overview" },
    { kind: "element", id: "credit-limit-check" },
    { kind: "around", id: "Source_policy" },
  ]) {
    const outlined = await plugin.call("get_outline", { path, view });
    assert.equal(outlined.isError, false, `requirement ids get_outline ${view.kind}: answered`);
  }
});

test("the modeler's save through the save gate: a broken text is refused or saved with findings, the log stays clean", async () => {
  const id = (await desk.app<{ repo: string }>("get_model_content", { path: "processes/broken.tt" })).repo;
  assert.equal(id, rootId, "the modeler's read names the root id");
  for (const path of Object.keys(BROKEN)) {
    const label = `${notationOf(path)} ${path}`;
    const read = await desk.app<{ content: string; baseVersion: string }>("get_model_content", { path });
    for (const lint of ["block", "warn"] as const) {
      // the file as it is, and once more with a second break, its canary on that line
      const again = `${read.content}${path.endsWith(".md") ? "\n```mermaid\n" : "\n"}${hide()} [\n`;
      for (const text of [read.content, again]) {
        const current = await desk.app<{ baseVersion: string | null }>("model_version", { repo: id, path });
        const answer = await desk.call("save_model_content", {
          repo: id,
          path,
          content: text,
          baseVersion: current.baseVersion,
          lint,
        });
        if (!answer.isError) {
          const out = JSON.parse(answer.text) as { ok: boolean; conflict?: boolean };
          assert.ok(out.ok || out.conflict !== true, `${label} save (${lint}): no conflict on the current version`);
        }
      }
    }
  }
});

test("a BPMN element's vendor attributes and extension elements show by name, never their values or bodies", async () => {
  const s = await Session.open("plugin vendor", vendorRecorded, { kind: "plugin", env: { DESIGNIQ_ROOT: content } });
  sessions.push(s);
  const views = [
    undefined,
    { kind: "element", id: "Task_1" },
    { kind: "around", id: "Task_1" },
    { kind: "scope", id: "vendor_slots" },
    { kind: "find", text: vendor.attribute },
    { kind: "find", text: vendor.body },
  ];
  const outlines: string[] = [];
  for (const view of views) {
    const answer = await s.call("get_outline", view ? { path: VENDOR_BPMN, view } : { path: VENDOR_BPMN });
    assert.equal(answer.isError, false, `get_outline ${JSON.stringify(view)}: answered`);
    outlines.push(answer.text);
  }
  await s.call("edit_model", { path: VENDOR_BPMN, ops: [{ op: "set", id: "Task_1", set: { name: "Check it" } }] });
  await s.call("validate", { path: VENDOR_BPMN });
  for (const [slot, value] of Object.entries(vendor)) {
    assert.deepEqual(leaks(vendorRecorded, [value]), [], `vendor slots: the ${slot} in a model-visible result`);
  }
  // by name: the attribute, the extension element's type, the hits on a vendor value
  const [overview, element, around, , byAttribute, byBody] = outlines;
  assert.match(overview!, /task Task_1 "Check order" \[x:note, ext: x:prop\]/);
  assert.match(element!, /^attrs: x:note$/m);
  assert.match(element!, /^ext 0: x:prop \(attributes value; a body\)$/m);
  assert.match(around!, /task Task_1 "Check order" \[x:note, x:prop\]/);
  assert.match(byAttribute!, /task Task_1 "Check order" \(in vendor_slots\) \[x:note\]/);
  assert.match(byBody!, /task Task_1 "Check order" \(in vendor_slots\) \[x:prop\]/);
});

test("the start answer, the designIQ workspace and the recent folders name paths, never a model's text", async () => {
  const env = { HOME: homeDir(), DESIGNIQ_STATE_DIR: tempDir("designiq-state-") };
  const workspace = join(realpathSync.native(env.HOME), "designIQ");
  const chat = await Session.open("workspace chat", recorded, { kind: "mcpb", ui: true, env, cwd: "/" });
  sessions.push(chat);
  const start = await chat.call("list_models");
  assert.equal(start.structured?.code, "folder/not-found", "workspace chat: the start answer");
  const made = await chat.call("init_content_repo", { path: "~/designIQ", confirmed: true });
  assert.equal(made.isError, false, "workspace chat: init_content_repo made the workspace");
  const c = hide();
  writeFileSync(
    join(workspace, "hidden.bpmn"),
    bpmnProcess("hidden", "hidden").replace("?>\n", () => `?>\n<!-- ${c} -->\n`),
  );
  assert.ok(readFileSync(join(workspace, "hidden.bpmn"), "utf8").includes(c), "fixture: the canary is planted");
  const listed = await chat.call("list_models", { root: workspace });
  assert.equal(listed.isError, false, "workspace chat: list_models in the workspace");
  // a second folder, used in another session: two recent folders, so the next chat gets the start answer
  const code = await Session.open("recents plugin", recorded, { kind: "plugin", env });
  sessions.push(code);
  assert.equal((await code.call("use_folder", { path: content })).isError, false, "recents plugin: use_folder");
  const next = await Session.open("next chat", recorded, { kind: "mcpb", env, cwd: "/" });
  sessions.push(next);
  const offered = await next.call("get_outline", { path: "hidden.bpmn" });
  assert.equal(offered.structured?.code, "folder/not-found", "next chat: the start answer");
  assert.deepEqual(offered.structured?.recents, [realpathSync.native(content), workspace]);
  await next.call("whereami");
  await next.call("use_folder", { path: workspace });
  await code.call("whereami");
  const state = readdirSync(env.DESIGNIQ_STATE_DIR).map((f) => readFileSync(join(env.DESIGNIQ_STATE_DIR, f), "utf8"));
  assert.ok(
    state.every((text) => !hidden.some((h) => text.includes(h)) && !text.includes("<bpmn")),
    "the state file holds paths only",
  );
});

test("import_model: a file's comments, DI, cut-off text and parse errors stay out of the answer; a refused source is never echoed", async () => {
  const downloads = tempDir("designiq-downloads-");
  const first = hidden.length;
  const put = (name: string, text: string | Uint8Array): string => {
    writeFileSync(join(downloads, name), text);
    return join(downloads, name);
  };
  // past the 120 characters an outline shows of a note or a sticky's name (the design's per-item cut)
  const words =
    "Ask the team about the kettle before anyone orders another one for the shop floor and the café ".repeat(2);
  assert.ok(words.length > 150, "fixture: the text before the canary is longer than the cut");
  const sources = [
    put(
      "imported-slots.bpmn",
      bpmnProcess("imported_slots", "Imported slots")
        .replace("?>\n", () => `?>\n<!-- ${hide()} -->\n`)
        .replace(
          '<dc:Bounds x="392" y="102"',
          () => `<dc:Bounds xmlns:x="urn:designiq-test" x="392" y="102" x:label="${hide()}"`,
        ),
    ),
    put(
      "imported-notes.owm",
      `${fixture("packages/notations/test/fixtures/tea.owm")}note ${words}${hide()} [0.4, 0.3]\n// ${hide()}\n`,
    ),
    put(
      "imported-lines.storm",
      fixture("process-documentation/processes/order-to-cash.storm")
        .replace("command Ship Order [980, 300]", () => `command Ship Order [980, 300] // ${hide()}`)
        .concat(`hotspot ${words}${hide()} [620, 700]\n`),
    ),
    put("imported-broken.tt", `{"version": 3, "title": ${hide()}}\n`),
  ];
  /** a model file in a private place of the sessions' home folder, whose text would read */
  const inHome = (rel: string, text: string): string => {
    const file = join(home, ...rel.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  const refused = [
    put("imported-notes.txt", `${hide()}\n`),
    put(
      "imported-utf16.bpmn",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(bpmnProcess("utf16", hide()), "utf16le")]),
    ),
    inHome(".claude/notes.md", `# ${hide()}\n\n${hide()}\n`),
    inHome("Library/Preferences/x.bpmn", bpmnProcess("preferences", hide())),
  ];
  const privatePlaces = refused.slice(2);
  const planted = [...sources, ...refused].map((p) => readFileSync(p)).join("\n");
  const plantedUtf16 = readFileSync(refused[1]!).toString("utf16le");
  assert.ok(
    hidden.slice(first).every((c) => planted.includes(c) || plantedUtf16.includes(c)),
    "fixture: every import canary is planted",
  );
  for (const s of [plugin, desk]) {
    for (const source of sources) {
      const label = `${s.label} import ${source.split(/[\\/]/).pop()}`;
      const answer = await s.call("import_model", { source });
      assert.equal(answer.isError, false, `${label}: imported (${String(answer.structured?.code ?? "")})`);
      // the outline is in the answer, so the sweep holds it to the cut; a file that does not parse has none
      const parses = !source.endsWith(".tt");
      assert.equal(answer.structured?.outline !== null, parses, `${label}: an outline ${parses ? "" : "not "}shown`);
    }
    for (const source of refused) {
      const label = `${s.label} import ${source.split(/[\\/]/).pop()}`;
      const answer = await s.call("import_model", { source });
      assert.equal(answer.isError, true, `${label}: refused`);
      if (privatePlaces.includes(source)) {
        assert.equal(answer.structured?.code, "import/private-place", `${label}: refused for its place`);
      }
    }
  }
  // the second session found every file imported already: the answer from validate's findings, sanitized too
  const broken = await desk.call("import_model", { source: sources[3]! });
  assert.equal(broken.structured?.alreadyImported, true, "the broken file: already imported");
  assert.ok((broken.structured?.errors as number) > 0, "the broken file: its parse error counted");
});

test("the modeler's Open… and New… over broken files: hidden from the model, paths and names only, no text without the key", async () => {
  const tools = new Map((await desk.client.listTools()).tools.map((t) => [t.name, t]));
  for (const name of ["widget_list_models", "widget_list_folder", "widget_create_model"]) {
    const ui = (tools.get(name)?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
    assert.deepEqual(ui?.visibility, ["app"], `${name}: tools/list hides it from the model`);
    assert.ok(!(await plugin.client.listTools()).tools.some((t) => t.name === name), `${name}: not in the plugin kind`);
  }
  const id = (await desk.app<{ repo: string }>("get_model_content", { path: "processes/broken.owm" })).repo;
  assert.equal(id, rootId, "the modeler's first read names the root id");
  const ours: Recorded[] = [];
  for (const { notation } of MCP_APP_WIDGETS) {
    // a model that calls it anyway, without the key: what it reads back is swept as model-visible
    const keyless = await desk.call("widget_list_models", { repo: id, notation }, { key: false });
    assert.ok(keyless.isError, `${notation}: refused without the key`);
    ours.push({
      where: `keyless widget_list_models ${notation}`,
      text: keyless.raw,
      decoded: keyless.text,
      visible: true,
    });
    assert.ok(!keyless.text.includes("processes/"), `${notation}: a refused list names no model`);
    // the widget's own list (app-only) carries no file text either: paths, notations and names
    const listed = await desk.call("widget_list_models", { repo: id, notation });
    assert.equal(listed.isError, false, `${notation}: listed`);
    ours.push({ where: `widget_list_models ${notation}`, text: listed.raw, decoded: listed.text, visible: true });
    const rows = (JSON.parse(listed.text) as { models: Array<Record<string, unknown>> }).models;
    for (const row of rows)
      assert.deepEqual(Object.keys(row).sort(), ["name", "notation", "path"], `${notation}: a row`);
    for (const path of Object.keys(BROKEN).filter((p) => notationOf(p) === notation)) {
      assert.ok(
        rows.some((r) => r.path === path),
        `${notation}: ${path} is listed, by its path`,
      );
    }
    // the picker's query over the broken files: the same rows, narrowed, and a count
    const queried = await desk.call("widget_list_models", { repo: id, notation, query: "BROKEN" });
    assert.equal(queried.isError, false, `${notation}: listed with a query`);
    ours.push({
      where: `widget_list_models ${notation} query`,
      text: queried.raw,
      decoded: queried.text,
      visible: true,
    });
    const narrowed = JSON.parse(queried.text) as { models: Array<{ path: string }>; more: number };
    assert.equal(narrowed.more, 0, `${notation}: the query's matches, all of them`);
    for (const path of Object.keys(BROKEN).filter((p) => notationOf(p) === notation)) {
      assert.ok(
        narrowed.models.some((r) => r.path === path),
        `${notation}: ${path} matches "BROKEN" by its path`,
      );
    }
  }
  // the tree's folder over the broken files, and every notation's filter: paths, notations and names only
  const folder = await desk.call("widget_list_folder", { repo: id });
  assert.equal(folder.isError, false, "the models folder listed");
  ours.push({ where: "widget_list_folder", text: folder.raw, decoded: folder.text, visible: true });
  const tree = JSON.parse(folder.text) as { models: Array<Record<string, unknown>> };
  for (const path of Object.keys(BROKEN).filter((p) => p.lastIndexOf("/") === "processes".length)) {
    assert.ok(
      tree.models.some((r) => r.path === path),
      `widget_list_folder: ${path} is listed, by its path`,
    );
  }
  for (const row of tree.models) assert.deepEqual(Object.keys(row).sort(), ["name", "notation", "path"], "a row");
  const across = await desk.call("widget_list_models", { repo: id, query: "BROKEN" });
  assert.equal(across.isError, false, "every notation's filter");
  ours.push({ where: "widget_list_models query", text: across.raw, decoded: across.text, visible: true });
  const keylessFolder = await desk.call("widget_list_folder", { repo: id }, { key: false });
  assert.ok(keylessFolder.isError && !keylessFolder.text.includes("processes/"), "a folder without the key: refused");
  ours.push({
    where: "keyless widget_list_folder",
    text: keylessFolder.raw,
    decoded: keylessFolder.text,
    visible: true,
  });
  const title = canary();
  const keyless = await desk.call(
    "widget_create_model",
    { repo: id, notation: "wardley", path: "processes/keyless.owm", title },
    { key: false },
  );
  assert.ok(keyless.isError, "a create without the key: refused");
  ours.push({ where: "keyless widget_create_model", text: keyless.raw, decoded: keyless.text, visible: true });
  const created = await desk.call("widget_create_model", {
    repo: id,
    notation: "wardley",
    path: "processes/from-the-modeler.owm",
    title,
  });
  assert.equal(created.isError, false, "the widget's create");
  ours.push({ where: "widget_create_model", text: created.raw, decoded: created.text, visible: true });
  assert.ok(disk("processes/from-the-modeler.owm").includes(title), "fixture: the title is in the new file");
  // a create named like a broken model of its notation, or over it: refused by paths, in the model's and the form's words
  const twin = await plugin.call("create_model", { path: "processes/broken.wmap", title });
  assert.ok(twin.isError, "create_model with broken.owm's file name: refused");
  assert.ok(twin.text.includes("processes/broken.owm"), "create_model: the refusal names the other model's path");
  ours.push({
    where: "create_model with a broken model's file name",
    text: twin.raw,
    decoded: twin.text,
    visible: true,
  });
  for (const path of ["processes/broken.wmap", "processes/broken.owm"]) {
    const refused = await desk.call("widget_create_model", { repo: id, notation: "wardley", path, title });
    assert.ok(refused.isError, `widget_create_model ${path}: refused`);
    assert.ok(refused.text.includes("Choose another name."), `widget_create_model ${path}: in the form's words`);
    ours.push({ where: `widget_create_model ${path}`, text: refused.raw, decoded: refused.text, visible: true });
  }
  assert.ok(!readdirSync(join(content, "processes")).includes("broken.wmap"), "no twin was written");
  assert.deepEqual(leaks(ours, [...hidden, title]), [], "a canary or the typed title in an answer of either tool");
  assert.deepEqual(leaks(ours, FILE_SYNTAX), [], "file syntax in an answer of either tool");
  assert.ok(!desk.stderr.some((line) => line.includes(title)), "the log never names the typed title");
});

// ── the sweep ───────────────────────────────────────────────────────────────

test("no model-visible result or stderr line carries a canary, file syntax or a stack", () => {
  assert.ok(recorded.filter((r) => r.visible).length > 60, "the sweep has results to look at");
  assert.deepEqual(leaks(recorded, hidden), [], "a canary in a model-visible result");
  const brackets = FILE_SYNTAX.filter((n) => n instanceof RegExp);
  const syntax = FILE_SYNTAX.filter((n) => !(n instanceof RegExp));
  assert.deepEqual(leaks(recorded, syntax), [], "file syntax in a model-visible result");
  // the DMN tools answer JSON, whose number arrays ("boundaries":[0,3]) are no coordinates
  const notDmn = recorded.filter((r) => !/ (simulate_decision|analyze_decision|run_decision_tests)\(/.test(r.where));
  assert.deepEqual(leaks(notDmn, brackets), [], "coordinate brackets in a model-visible result");
  for (const s of sessions) {
    const secrets = [...hidden, ...Object.values(vendor)];
    // a line as a record of its own, so a canary in part is found there too
    const lines = s.stderr.map((line, i) => ({ where: String(i), text: line, decoded: line, visible: true }));
    const bad = [...leaks(lines, secrets), ...s.stderr.filter((line) => /^\s+at /.test(line))];
    assert.equal(bad.length, 0, `${s.label}: stderr carries a canary or a stack`);
  }
});
