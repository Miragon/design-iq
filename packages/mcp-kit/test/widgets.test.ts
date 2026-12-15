import assert from "node:assert/strict";
import { test } from "node:test";

import { mcpAppToolName } from "@designiq/contracts/mcp-app";
import { byId, NOTATIONS } from "@designiq/notations";

import {
  LOCAL_WIDGET,
  MCP_APP_WIDGETS,
  MIRAGON_WIDGET_NOTATIONS,
  MODELER_NOTATIONS,
  modelerNotationOf,
  WIDGET_FILES,
} from "../widgets.ts";

test("MCP_APP_WIDGETS: the seven rows, literally and in order", () => {
  // literal on purpose: a new row, a renamed tool or a moved bundle must show up
  // in a reviewed diff (hosts know the tool names, the web build the file names,
  // and the Live Host binds mint_ws_ticket to the FIRST served live row)
  assert.deepEqual(MCP_APP_WIDGETS, [
    {
      notation: "bpmn",
      live: true,
      file: "mcp-app.html",
      name: "modeler",
      tool: "open_modeler",
      title: "Open BPMN modeler",
    },
    {
      notation: "dmn",
      live: false,
      file: "mcp-app-dmn.html",
      name: "decision-modeler",
      tool: "open_decision_modeler",
      title: "Open DMN modeler",
    },
    {
      notation: "wardley",
      live: true,
      file: "mcp-app-wardley.html",
      name: "wardley-modeler",
      tool: "open_wardley_modeler",
      title: "Open Wardley Map modeler",
    },
    {
      notation: "team-topology",
      live: true,
      file: "mcp-app-team-topology.html",
      name: "team-topology-modeler",
      tool: "open_team_topology_modeler",
      title: "Open Team Topology modeler",
    },
    {
      notation: "event-storming",
      live: true,
      file: "mcp-app-event-storming.html",
      name: "event-storming-modeler",
      tool: "open_event_storming_modeler",
      title: "Open Event Storming modeler",
    },
    {
      notation: "context-map",
      live: true,
      file: "mcp-app-context-map.html",
      name: "context-map-modeler",
      tool: "open_context_map_modeler",
      title: "Open Context Map modeler",
    },
    {
      notation: "value-chain",
      live: true,
      file: "mcp-app-value-chain.html",
      name: "value-chain-modeler",
      tool: "open_value_chain_modeler",
      title: "Open Value Chain modeler",
    },
  ]);
});

test("MCP_APP_WIDGETS: every tool is mcpAppToolName's, every notation registered, nothing twice", () => {
  for (const w of MCP_APP_WIDGETS) {
    assert.equal(w.tool, mcpAppToolName(w.notation), w.notation);
    assert.ok(
      NOTATIONS.some((n) => n.id === w.notation),
      `${w.notation} is a registered notation`,
    );
  }
  for (const key of ["notation", "file", "name", "tool", "title"] as const) {
    const values = MCP_APP_WIDGETS.map((w) => w[key]);
    assert.equal(new Set(values).size, values.length, `${key} is unique`);
  }
});

test("MCP_APP_WIDGETS: no board and no Markdown document has a widget", () => {
  // widgets-carry-no-board and widgets-draw-no-mermaid (pnpm arch) on the web side
  assert.ok(!MCP_APP_WIDGETS.some((w) => w.notation === "board" || w.notation === "markdown"));
  assert.ok(!MCP_APP_WIDGETS.some((w) => byId(w.notation)?.docShape === "structured"));
});

test("MCP_APP_WIDGETS: short display titles, the Miragon rows named by their label", () => {
  for (const w of MCP_APP_WIDGETS) {
    assert.match(w.title, /^Open [A-Z]/, w.title);
    assert.ok(w.title.length <= 40, `${w.title} stays short`);
    assert.ok(!w.title.endsWith("."), `${w.title} has no trailing period`);
  }
  for (const id of MIRAGON_WIDGET_NOTATIONS) {
    const row = MCP_APP_WIDGETS.find((w) => w.notation === id);
    assert.equal(row?.title, `Open ${byId(id)?.label} modeler`);
  }
});

test("MIRAGON_WIDGET_NOTATIONS: the rows after bpmn and dmn, in their order", () => {
  assert.deepEqual(
    MCP_APP_WIDGETS.map((w) => w.notation),
    ["bpmn", "dmn", ...MIRAGON_WIDGET_NOTATIONS],
  );
});

test("WIDGET_FILES: the file column, in row order", () => {
  assert.deepEqual(
    WIDGET_FILES,
    MCP_APP_WIDGETS.map((w) => w.file),
  );
});

test("MODELER_NOTATIONS: the notation column, in row order", () => {
  assert.deepEqual(
    MODELER_NOTATIONS,
    MCP_APP_WIDGETS.map((w) => w.notation),
  );
});

test("modelerNotationOf: every extension of the seven notations names its notation", () => {
  const cases: [string, string][] = [
    ["processes/a.bpmn", "bpmn"],
    ["processes/a.dmn", "dmn"],
    ["maps/tea.owm", "wardley"],
    ["maps/tea.wmap", "wardley"],
    ["teams/org.tt", "team-topology"],
    ["teams/org.ttm.json", "team-topology"],
    ["boards/o2c.storm", "event-storming"],
    ["maps/shop.cm.json", "context-map"],
    ["chains/porter.vc.json", "value-chain"],
  ];
  for (const [path, notation] of cases) assert.equal(modelerNotationOf(path), notation, path);
  // every extension of every modeler notation is covered above
  const covered = new Set(cases.map(([p]) => p.slice(p.indexOf(".", p.lastIndexOf("/")))));
  for (const id of MODELER_NOTATIONS) {
    for (const ext of byId(id)?.extensions ?? []) assert.ok(covered.has(ext), `${ext} is pinned`);
  }
});

test("modelerNotationOf: no modeler for Markdown, a board, another file or no path", () => {
  for (const path of ["docs/readme.md", "boards/overview.board", "notes.txt", "a.json", "", undefined]) {
    assert.equal(modelerNotationOf(path), undefined, String(path));
  }
});

test("LOCAL_WIDGET: designIQ local's one file, never one the Live Host serves", () => {
  assert.deepEqual(LOCAL_WIDGET, { file: "mcp-app-local.html", name: "modeler", budget: 4_000_000 });
  assert.ok(!WIDGET_FILES.includes(LOCAL_WIDGET.file));
});
