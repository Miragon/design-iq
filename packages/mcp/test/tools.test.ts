/**
 * designiq-mcp-server tool behaviour (packages/mcp/tools.ts). Drives the REAL server
 * over an in-memory transport — a linked Client↔Server pair, no stdio/HTTP boot —
 * so the tools are exercised exactly as an MCP client would. Content is a
 * self-contained slim fixture (designiq.yml + .bpmn files, no process.yaml): a
 * process IS a .bpmn, its view is DERIVED from the BPMN.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { DIAGRAMS_IN_DOCUMENTS, READ } from "@designiq/mcp-kit";
import { toolNamesIn, toolText } from "@designiq/mcp-kit/testing";
import { NOTATIONS } from "@designiq/notations";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

import { createMcpServer } from "../tools.ts";

// ── slim content fixture: two BPMN processes, one calling the other ──────────
const ORDER_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" name="Order to Cash" processRef="P"/></bpmn:collaboration>
  <bpmn:process id="P" name="Order to Cash">
    <bpmn:laneSet>
      <bpmn:lane id="L_Clerk" name="Clerk">
        <bpmn:flowNodeRef>Start</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Check</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Gw</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="L_Billing" name="Billing">
        <bpmn:flowNodeRef>Invoice</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>End</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start" name="Order received"><bpmn:outgoing>f1</bpmn:outgoing></bpmn:startEvent>
    <bpmn:userTask id="Check" name="Check credit limit"><bpmn:incoming>f1</bpmn:incoming><bpmn:outgoing>f2</bpmn:outgoing></bpmn:userTask>
    <bpmn:exclusiveGateway id="Gw" name="Approved?"><bpmn:incoming>f2</bpmn:incoming><bpmn:outgoing>f3</bpmn:outgoing></bpmn:exclusiveGateway>
    <bpmn:callActivity id="Invoice" name="Handle invoice" calledElement="invoice-handling"><bpmn:incoming>f3</bpmn:incoming><bpmn:outgoing>f4</bpmn:outgoing></bpmn:callActivity>
    <bpmn:endEvent id="End" name="Cash collected"><bpmn:incoming>f4</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="f1" sourceRef="Start" targetRef="Check"/>
    <bpmn:sequenceFlow id="f2" sourceRef="Check" targetRef="Gw"/>
    <bpmn:sequenceFlow id="f3" sourceRef="Gw" targetRef="Invoice"/>
    <bpmn:sequenceFlow id="f4" sourceRef="Invoice" targetRef="End"/>
  </bpmn:process>
</bpmn:definitions>`;

const INVOICE_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="INV" name="Invoice handling">
    <bpmn:startEvent id="s"><bpmn:outgoing>a</bpmn:outgoing></bpmn:startEvent>
    <bpmn:serviceTask id="send" name="Send invoice"><bpmn:incoming>a</bpmn:incoming><bpmn:outgoing>b</bpmn:outgoing></bpmn:serviceTask>
    <bpmn:endEvent id="e"><bpmn:incoming>b</bpmn:incoming></bpmn:endEvent>
    <bpmn:sequenceFlow id="a" sourceRef="s" targetRef="send"/>
    <bpmn:sequenceFlow id="b" sourceRef="send" targetRef="e"/>
  </bpmn:process>
</bpmn:definitions>`;

function slimRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-"));
  writeFileSync(join(root, "designiq.yml"), "processes: processes\n");
  mkdirSync(join(root, "processes", "subprocesses"), { recursive: true });
  writeFileSync(join(root, "processes", "order-to-cash.bpmn"), ORDER_BPMN);
  writeFileSync(join(root, "processes", "subprocesses", "invoice-handling.bpmn"), INVOICE_BPMN);
  // a wardley map with a circular dependency — the non-BPMN notation of the
  // fixture (get_view, graphHints-driven find_cycles)
  writeFileSync(
    join(root, "processes", "strategy.owm"),
    "component Checkout [0.8, 0.6]\ncomponent Platform [0.3, 0.4]\nCheckout -> Platform\nPlatform -> Checkout\n",
  );
  return root;
}

let client: Client;
let server: ReturnType<typeof createMcpServer>;

before(async () => {
  server = createMcpServer(slimRepo());
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "mcp-test", version: "0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
});

after(async () => {
  await client.close();
  await server.close();
});

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string }> {
  return toolText(await client.callTool({ name, arguments: args }));
}

async function callJson(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { isError, text } = await call(name, args);
  assert.ok(!isError, `${name} unexpectedly errored: ${text}`);
  return JSON.parse(text);
}

test("registration: the ten read-only tools are exposed (no rich-layout tools)", async () => {
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "enumerate_paths",
    "find_cycles",
    "get_model",
    "get_process",
    "get_view",
    "list_models",
    "list_processes",
    "which_models_use",
    "which_processes_use",
    "who_owns",
  ]);
});

test("serverInfo names the package's own version, not a number of its own (review L53)", async () => {
  const s = createMcpServer(slimRepo());
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "mcp-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    assert.deepEqual(
      { name: c.getServerVersion()?.name, version: c.getServerVersion()?.version },
      { name: "designiq-mcp", version },
    );
  } finally {
    await c.close();
  }
});

test("instructions: present with a title, and every tool they name is registered — with and without list_todos", async () => {
  for (const todos of [undefined, { repo: "acme/models", token: "t" }]) {
    const mode = todos ? "with list_todos" : "zero-auth default";
    const s = createMcpServer(slimRepo(), todos);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "mcp-test", version: "0" });
    await Promise.all([s.connect(st), c.connect(ct)]);
    try {
      assert.equal(c.getServerVersion()?.title, "designIQ model repository (read-only)", mode);
      const instructions = c.getInstructions() ?? "";
      assert.match(instructions, /^designIQ is /, `${mode}: the instructions open with the product`);
      const registered = new Set((await c.listTools()).tools.map((t) => t.name));
      const mentioned = toolNamesIn(instructions);
      // the drift guard: prose may never name a tool this server lacks
      assert.deepEqual(
        mentioned.filter((name) => !registered.has(name)),
        [],
        `${mode}: instructions name unregistered tools`,
      );
      for (const name of ["list_models", "get_view", "get_model"]) {
        assert.ok(mentioned.includes(name), `${mode}: instructions name ${name}`);
      }
      assert.equal(mentioned.includes("list_todos"), todos !== undefined, `${mode}: list_todos only when registered`);
      for (const n of NOTATIONS) assert.ok(instructions.includes(n.label), `${mode}: names ${n.label}`);
      // where a diagram goes: the ONE sentence both servers send, never a file of its own
      assert.ok(instructions.includes(DIAGRAMS_IN_DOCUMENTS), `${mode}: says where a diagram goes`);
      assert.doesNotMatch(instructions, /\.mmd|\.mermaid/, `${mode}: no standalone diagram files`);
    } finally {
      await c.close();
      await s.close();
    }
  }
});

test("titles: every tool carries a short, unique display title — with and without list_todos", async () => {
  for (const todos of [undefined, { repo: "acme/models", token: "t" }]) {
    const mode = todos ? "with list_todos" : "zero-auth default";
    const s = createMcpServer(slimRepo(), todos);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "mcp-test", version: "0" });
    await Promise.all([s.connect(st), c.connect(ct)]);
    try {
      const tools = (await c.listTools()).tools;
      // hosts show the title to people instead of the snake_case name — a tool
      // without one falls back to the name, so a forgotten title is drift
      assert.deepEqual(
        tools.filter((t) => !t.title?.trim()).map((t) => t.name),
        [],
        `${mode}: tools without a title`,
      );
      const byTitle = new Map<string, string>();
      for (const t of tools) {
        const title = t.title ?? "";
        assert.equal(byTitle.get(title), undefined, `${mode}: ${t.name} reuses the title of ${byTitle.get(title)}`);
        byTitle.set(title, t.name);
        // sentence case, verb first, no trailing period, short
        assert.match(title, /^[A-Z][a-z]+ /, `${mode}: ${t.name} title "${title}" starts with a capitalised verb`);
        assert.ok(!title.endsWith("."), `${mode}: ${t.name} title "${title}" ends without a period`);
        assert.ok(title.length <= 40, `${mode}: ${t.name} title "${title}" is short`);
      }
      assert.equal(tools.find((t) => t.name === "list_models")?.title, "List models", mode);
    } finally {
      await c.close();
      await s.close();
    }
  }
});

test("list_models: grouped by notation, rows enriched via extract+deriveView", async () => {
  const grouped = await callJson("list_models");
  assert.deepEqual(Object.keys(grouped.models).sort(), ["bpmn", "wardley"]);
  assert.deepEqual(grouped.models.bpmn.map((m: { id: string }) => m.id).sort(), ["invoice-handling", "order-to-cash"]);
  assert.match(grouped.models.wardley[0].summary, /^Wardley Map with /);
  // notations with extract+derive get the derived core on every row —
  // the acceptance path of epic #118 step 3 (zero consumer changes)
  const row = grouped.models.bpmn.find((m: { id: string }) => m.id === "order-to-cash");
  assert.match(row.summary, /^Process with /);
  assert.equal(typeof row.stats.steps, "number");
});

test("list_models: one broken model degrades to its bare row, the listing survives", async () => {
  // a live-edited checkout may hold transiently broken files — a per-row
  // throw must never kill the whole tool call
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-broken-"));
  writeFileSync(join(root, "designiq.yml"), "models: models\n");
  mkdirSync(join(root, "models"), { recursive: true });
  writeFileSync(join(root, "models", "order-to-cash.bpmn"), ORDER_BPMN);
  writeFileSync(join(root, "models", "teams.tt"), "{ broken json");
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "broken-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const { isError, text } = toolText(await c.callTool({ name: "list_models", arguments: {} }));
    assert.ok(!isError, `listing must survive one broken file: ${text}`);
    const grouped = JSON.parse(text);
    assert.deepEqual(Object.keys(grouped.models).sort(), ["bpmn", "team-topology"]);
    assert.deepEqual(grouped.models["team-topology"], [{ id: "teams", path: "models/teams.tt" }]);
    assert.match(grouped.models.bpmn[0].summary, /^Process with /);

    // which_models_use over the same repo: order-to-cash calls invoice-handling,
    // which does NOT exist here — the dangling (resolved:false) path is pinned
    const dangling = toolText(await c.callTool({ name: "which_models_use", arguments: { id: "invoice-handling" } }));
    assert.ok(!dangling.isError);
    const hits = JSON.parse(dangling.text);
    assert.deepEqual(hits.referencedBy, [
      {
        from: "models/order-to-cash.bpmn",
        notation: "bpmn",
        element: "Invoice",
        rel: "calls",
        resolved: false,
      },
    ]);
  } finally {
    await c.close();
    await s.close();
  }
});

test("which_models_use: reference-level impact across notations, incl. dangling", async () => {
  // order-to-cash calls invoice-handling (a real process) — resolved
  const hits = await callJson("which_models_use", { id: "invoice-handling" });
  assert.equal(hits.target, "invoice-handling");
  assert.deepEqual(
    hits.referencedBy.map((h: { from: string; rel: string; resolved: boolean }) => `${h.from}:${h.rel}:${h.resolved}`),
    ["processes/order-to-cash.bpmn:calls:true"],
  );
  // an id nothing references
  const none = await call("which_models_use", { id: "no-such-model" });
  assert.ok(!none.isError && /No model references 'no-such-model'/.test(none.text));
});

test("get_view: the derived view of ANY notation — wardley and bpmn", async () => {
  const wardley = await callJson("get_view", { id: "strategy" });
  assert.equal(wardley.notation, "wardley");
  assert.equal(wardley.path, "processes/strategy.owm");
  assert.deepEqual(wardley.stats, { components: 2, dependencies: 2 });
  assert.match(wardley.summary, /2 components, 2 dependencies/);

  const process = await callJson("get_view", { id: "order-to-cash" });
  assert.equal(process.notation, "bpmn");
  assert.ok(process.detail, "the rich DerivedProcess rides in detail");
});

test("find_cycles: graphHints make the graph tools notation-aware", async () => {
  // the wardley fixture has Checkout -> Platform -> Checkout
  const cycles = await callJson("find_cycles", { id: "strategy" });
  assert.equal(cycles.cycles.length, 1);
  assert.deepEqual([...cycles.cycles[0]].sort(), ["Checkout", "Checkout", "Platform"].sort());

  // bpmn keeps its exact behavior (no cycle in the fixture)
  const none = await call("find_cycles", { id: "order-to-cash" });
  assert.ok(!none.isError && /No cycles/.test(none.text));
});

test("get_model: any-notation resolution, unknown ids list every model with its notation", async () => {
  const wardley = await callJson("get_model", { id: "strategy" });
  assert.equal(wardley.notation, "wardley");
  assert.equal(wardley.nodes.length, 2);

  const unknown = await call("get_model", { id: "nope" });
  assert.ok(unknown.isError && /Unknown model 'nope'/.test(unknown.text));
  assert.match(unknown.text, /strategy \(wardley\)/);
});

test("get_model / get_view: a Team Topology carries its flows, annotations and title", async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-tt-"));
  writeFileSync(join(root, "designiq.yml"), "models: models\n");
  mkdirSync(join(root, "models"), { recursive: true });
  const box = { position: { x: 0, y: 0 }, size: { width: 9, height: 9 } };
  writeFileSync(
    join(root, "models", "shop.tt"),
    JSON.stringify({
      version: 3,
      title: "Online shop",
      nodes: [{ id: "checkout", type: "stream-aligned", label: "Checkout", ...box }],
      interactions: [],
      flows: [{ id: "flow", label: "Flow of change", ...box }],
      annotations: [{ id: "note", text: "Splits in Q3", attachedTo: "checkout", ...box }],
    }),
  );
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "tt-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const j = async (name: string, args: Record<string, unknown>) => {
      const { isError, text } = toolText(await c.callTool({ name, arguments: args }));
      assert.ok(!isError, text);
      return JSON.parse(text);
    };
    const graph = await j("get_model", { id: "shop" });
    assert.deepEqual(graph.nodes.slice(1), [
      { id: "flow", type: "flow", name: "Flow of change" },
      { id: "note", type: "annotation", name: "Splits in Q3", extra: { attachedTo: "checkout" } },
    ]);
    assert.deepEqual(graph.meta, { title: "Online shop" });
    const view = await j("get_view", { id: "shop" });
    assert.equal(view.name, "Online shop");
    assert.deepEqual(view.stats, { teams: 1, interactions: 0, flows: 1, annotations: 1 });
    assert.deepEqual(view.detail.annotations, [{ id: "note", text: "Splits in Q3", attachedTo: "checkout" }]);
  } finally {
    await c.close();
    await s.close();
  }
});

test("a board: listed with its title, its graph, its view of the models it shows, and the models it shows know it", async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-board-"));
  writeFileSync(join(root, "designiq.yml"), "models: models\n");
  mkdirSync(join(root, "models", "boards"), { recursive: true });
  writeFileSync(join(root, "models", "order-to-cash.bpmn"), ORDER_BPMN);
  writeFileSync(
    join(root, "models", "boards", "workshop.board"),
    [
      `{"format":"structured-model","meta":{"title":"Workshop","version":1},"version":1}`,
      `{"id":"e_1","kind":"edge","label":"open","source":"n_note","target":"n_order"}`,
      `{"file":"models/credit-check.dmn","height":400,"id":"n_credit","kind":"node","type":"model","width":600,"x":700,"y":0,"z":"b"}`,
      `{"height":160,"id":"n_note","kind":"node","text":"Who approves?\\nAsk sales.","type":"text","width":240,"x":0,"y":600,"z":"c"}`,
      `{"file":"models/order-to-cash.bpmn","height":540,"id":"n_order","kind":"node","type":"model","width":940,"x":0,"y":0,"z":"a"}`,
      "",
    ].join("\n"),
  );
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "board-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const j = async (name: string, args: Record<string, unknown> = {}) => {
      const { isError, text } = toolText(await c.callTool({ name, arguments: args }));
      assert.ok(!isError, text);
      return JSON.parse(text);
    };
    const listed = await j("list_models");
    assert.deepEqual(listed.models.board, [
      {
        id: "workshop",
        path: "models/boards/workshop.board",
        name: "Workshop",
        summary: "Board with 2 models, 1 note, 1 arrow",
        stats: { models: 2, notes: 1, images: 0, groups: 0, arrows: 1 },
      },
    ]);

    const graph = await j("get_model", { id: "workshop" });
    assert.equal(graph.notation, "board");
    assert.equal(graph.file, "models/boards/workshop.board");
    assert.deepEqual(
      graph.nodes.map((n: { id: string; type: string; name?: string }) => [n.id, n.type, n.name]),
      [
        ["n_credit", "model", "models/credit-check.dmn"],
        ["n_note", "text", "Who approves?"],
        ["n_order", "model", "models/order-to-cash.bpmn"],
      ],
    );
    assert.deepEqual(graph.edges, [{ id: "e_1", from: "n_note", to: "n_order", kind: "arrow", name: "open" }]);

    const view = await j("get_view", { id: "workshop", notation: "board" });
    assert.equal(view.name, "Workshop");
    assert.deepEqual(view.detail.models, [
      { element: "n_credit", path: "models/credit-check.dmn", notation: "dmn", id: "credit-check", group: null },
      { element: "n_order", path: "models/order-to-cash.bpmn", notation: "bpmn", id: "order-to-cash", group: null },
    ]);
    assert.deepEqual(view.detail.notes, [{ element: "n_note", text: "Who approves?\nAsk sales.", group: null }]);

    // the process is shown, the decision is not in the repo (anymore)
    assert.deepEqual((await j("which_models_use", { id: "order-to-cash" })).referencedBy, [
      { from: "models/boards/workshop.board", notation: "board", element: "n_order", rel: "shows", resolved: true },
    ]);
    assert.deepEqual((await j("which_models_use", { id: "credit-check" })).referencedBy, [
      { from: "models/boards/workshop.board", notation: "board", element: "n_credit", rel: "shows", resolved: false },
    ]);

    // a board has no flow: its arrows are annotations, not a process
    const paths = toolText(await c.callTool({ name: "enumerate_paths", arguments: { id: "workshop" } }));
    assert.ok(!paths.isError && /boards have no flow semantics/.test(paths.text), paths.text);
  } finally {
    await c.close();
    await s.close();
  }
});

test("shared stems: bpmn wins by default, the notation arg disambiguates, unknown honors the filter", async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-shared-"));
  writeFileSync(join(root, "designiq.yml"), "models: models\n");
  mkdirSync(join(root, "models"), { recursive: true });
  writeFileSync(join(root, "models", "order.bpmn"), ORDER_BPMN);
  writeFileSync(join(root, "models", "order.owm"), "component A [0.5, 0.5]\ncomponent B [0.2, 0.7]\nA -> B\n");
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "shared-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const j = async (name: string, args: Record<string, unknown>) => {
      const { isError, text } = toolText(await c.callTool({ name, arguments: args }));
      assert.ok(!isError, text);
      return JSON.parse(text);
    };
    // bpmn-first on the shared stem (back-compat: process ids keep meaning what they meant)
    assert.equal((await j("get_model", { id: "order" })).notation, "bpmn");
    // the notation arg reaches all four generalized tools
    assert.equal((await j("get_model", { id: "order", notation: "wardley" })).notation, "wardley");
    assert.equal((await j("get_view", { id: "order", notation: "wardley" })).notation, "wardley");
    const noCycles = toolText(
      await c.callTool({ name: "find_cycles", arguments: { id: "order", notation: "wardley" } }),
    );
    assert.ok(!noCycles.isError && /No cycles in order's flow/.test(noCycles.text));
    const paths = await j("enumerate_paths", { id: "order", notation: "wardley" });
    assert.equal(paths.pathCount, 1, "no-incoming fallback: A starts the only chain");

    // an unknown id under a notation filter lists ONLY that notation, noun-phrased
    const filtered = toolText(await c.callTool({ name: "get_view", arguments: { id: "ghost", notation: "wardley" } }));
    assert.ok(filtered.isError);
    assert.match(filtered.text, /Unknown Wardley Map 'ghost'/);
    assert.doesNotMatch(filtered.text, /\(bpmn\)/);
  } finally {
    await c.close();
    await s.close();
  }
});

test("graph tools: notations without graphHints opt out gracefully; cyclic-only wardley yields the 0-path note", async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-nohints-"));
  writeFileSync(join(root, "designiq.yml"), "models: models\n");
  mkdirSync(join(root, "models"), { recursive: true });
  writeFileSync(join(root, "models", "teams.tt"), JSON.stringify({ version: 2, nodes: [] }));
  writeFileSync(join(root, "models", "loop.owm"), "component A [0.5, 0.5]\ncomponent B [0.2, 0.7]\nA -> B\nB -> A\n");
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "nohints-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const paths = toolText(await c.callTool({ name: "enumerate_paths", arguments: { id: "teams" } }));
    assert.ok(!paths.isError && /Team Topologies have no flow semantics/.test(paths.text));
    const cycles = toolText(await c.callTool({ name: "find_cycles", arguments: { id: "teams" } }));
    assert.ok(!cycles.isError && /have no flow semantics/.test(cycles.text));

    // a purely cyclic wardley map has no entry nodes — 0 paths, with the note
    const looped = toolText(await c.callTool({ name: "enumerate_paths", arguments: { id: "loop" } }));
    assert.ok(!looped.isError);
    const out = JSON.parse(looped.text);
    assert.equal(out.pathCount, 0);
    assert.match(out.note, /isolated or cyclic-only/);
  } finally {
    await c.close();
    await s.close();
  }
});

test("contributions: a read-only capability module registers after the core", async () => {
  const seen: string[] = [];
  const s = createMcpServer(slimRepo(), undefined, [
    (server, root) => {
      seen.push(root);
      server.registerTool("my_readonly_tool", { description: "contributed", annotations: READ }, async () => ({
        content: [{ type: "text" as const, text: "hi" }],
      }));
    },
  ]);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "contrib-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const names = (await c.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes("my_readonly_tool"));
    assert.ok(names.includes("list_models"), "core registration untouched");
    assert.equal(seen.length, 1, "the contribution received the content root");
    assert.ok(seen[0] && seen[0].length > 0);
  } finally {
    await c.close();
    await s.close();
  }
});

test("list_processes: one row per .bpmn with derived name + stats", async () => {
  const rows = await callJson("list_processes");
  const otc = rows.find((r: { id: string }) => r.id === "order-to-cash");
  assert.ok(otc, "order-to-cash is listed");
  assert.equal(otc.name, "Order to Cash"); // derived from the single pool
  assert.equal(otc.path, "processes/order-to-cash.bpmn");
  assert.ok(otc.steps >= 2 && otc.roles === 2);
  assert.ok(
    rows.some((r: { id: string }) => r.id === "invoice-handling"),
    "the nested sub-process file is discovered too",
  );
});

test("get_process: derived view — steps with roles, gateways, sub-process calls", async () => {
  const p = await callJson("get_process", { id: "order-to-cash" });
  assert.equal(p.name, "Order to Cash");
  assert.equal(p.path, "processes/order-to-cash.bpmn");
  assert.deepEqual(
    p.roles.map((r: { name: string }) => r.name),
    ["Clerk", "Billing"],
  );
  assert.equal(p.steps.find((s: { id: string }) => s.id === "Check")?.role, "Clerk");
  assert.deepEqual(p.calls, [{ id: "Invoice", name: "Handle invoice", calledElement: "invoice-handling" }]);
});

test("get_process: unknown id → isError listing what's available", async () => {
  const r = await call("get_process", { id: "does-not-exist" });
  assert.ok(r.isError);
  assert.match(r.text, /Unknown process 'does-not-exist'/);
  assert.match(r.text, /order-to-cash/);
});

test("get_model: parses the BPMN into a graph with real element names", async () => {
  const g = await callJson("get_model", { id: "order-to-cash" });
  assert.equal(g.file, "processes/order-to-cash.bpmn");
  assert.ok(g.nodes.some((n: { name?: string }) => n.name === "Check credit limit"));
  assert.ok(g.edges.length > 0);
});

test("enumerate_paths: returns start→end paths", async () => {
  const all = await callJson("enumerate_paths", { id: "order-to-cash" });
  assert.ok(all.pathCount >= 1);
  assert.ok(Array.isArray(all.paths[0]) && all.paths[0].length > 0);
});

test("find_cycles: the acyclic flow reports no cycles", async () => {
  const { isError, text } = await call("find_cycles", { id: "order-to-cash" });
  assert.ok(!isError);
  assert.match(text, /No cycles/);
});

test("who_owns: resolves owning roles from the BPMN lanes", async () => {
  const o = await callJson("who_owns", { id: "order-to-cash" });
  assert.deepEqual(
    o.roles.map((r: { role: string }) => r.role),
    ["Clerk", "Billing"],
  );
  const clerk = o.roles.find((r: { role: string }) => r.role === "Clerk");
  assert.ok(clerk.steps.includes("Check credit limit"));
});

test("who_owns: a process with no lanes reports no modeled owner", async () => {
  const { isError, text } = await call("who_owns", { id: "invoice-handling" });
  assert.ok(!isError);
  assert.match(text, /no lanes or pools/);
});

test("which_processes_use: finds the caller of a sub-process; misses succeed with a message", async () => {
  const hits = await callJson("which_processes_use", { query: "invoice-handling" });
  assert.ok(hits.some((h: { id: string }) => h.id === "order-to-cash"));
  const miss = await call("which_processes_use", { query: "nonexistent-xyz" });
  assert.ok(!miss.isError);
  assert.match(miss.text, /No process references 'nonexistent-xyz'/);
});

test("not a content repo: tools report the missing designiq.yml, never crash", async () => {
  const bare = mkdtempSync(join(tmpdir(), "designiq-mcp-bare-"));
  const s = createMcpServer(bare);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "t", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  const r = await c.callTool({ name: "list_processes", arguments: {} });
  const text = (r.content as Array<{ text?: string }>)[0]?.text ?? "";
  assert.ok(r.isError);
  assert.match(text, /not a content repo/);
  assert.match(text, /Expected a root designiq\.yml naming the models folder/);
  // the legacy name is still read, so the message names it too
  assert.match(text, /or legacy bpmiq\.yml/); // legacy-name-ok: the pre-rename contract file
  await c.close();
  await s.close();
});

test("legacy contract file: a repo with only the pre-rename name is still served", async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-legacy-"));
  writeFileSync(join(root, "bpmiq.yml"), "models: models\n"); // legacy-name-ok: persisted in customer repos, readable forever
  mkdirSync(join(root, "models"), { recursive: true });
  writeFileSync(join(root, "models", "order-to-cash.bpmn"), ORDER_BPMN);
  const s = createMcpServer(root);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: "legacy-test", version: "0" });
  await Promise.all([s.connect(st), c.connect(ct)]);
  try {
    const { isError, text } = toolText(await c.callTool({ name: "list_processes", arguments: {} }));
    assert.ok(!isError, text);
    assert.deepEqual(
      JSON.parse(text).map((p: { id: string }) => p.id),
      ["order-to-cash"],
    );
  } finally {
    await c.close();
    await s.close();
  }
});
