/**
 * The Live Host's MCP endpoint — AI clients talk to the LIVE platform state
 * through the same application use-cases the REST routes call, in-process.
 * Mounted at POST /mcp by api.ts (which authenticates first: session id, dev
 * token or OIDC JWT — one auth surface for humans and agents).
 *
 * Stateless Streamable HTTP on the official SDK, one fresh McpServer per
 * request (the pattern of packages/mcp/http.ts): tools close over the CALLER's
 * session, so per-repo authorization runs per tool call — there is no warm
 * state a different principal could ever be handed.
 *
 * Write path: save_bpmn_xml REQUIRES the baseVersion from a prior get — the
 * compare-and-set lives in application/content.ts; a stale token returns the
 * current XML as a retryable result (not an error), so agents re-derive and
 * retry. All validation (BPMN structure, BPMNDI coverage, size cap) is
 * enforced server-side in the use-case, never only here.
 *
 * Todos (list/create/close) ride the IssueTracker port — model-anchored work
 * items live in the customer's OWN tracker, never in a platform database. The
 * tools register only when the platform HAS tracker credentials, so an agent's
 * tools/list tells it the truth instead of failing at call time.
 *
 * LIVE_MCP_READONLY=1 (opts.mcpReadOnly) registers no write tools at all —
 * absent from tools/list, not erroring (agents plan against reality).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

import { fileDeepLink, processDeepLink } from "@designiq/contracts/deep-link";
import { type CanvasPresence, presenceColor, roomName } from "@designiq/contracts/live";
import type {
  ContentConflictWire,
  RoomPresenceWire,
  TodoTypeWire,
  TodoWire,
  WidgetBootWire,
} from "@designiq/contracts/live-host";
import { mcpAppToolName } from "@designiq/contracts/mcp-app";
import type { TodoModelRef } from "@designiq/contracts/todo-anchor";
import { analyzeDecision, simulateDecision } from "@designiq/decisions";
import { parseTestSuite, type TestCase, testsPathFor } from "@designiq/decisions/tests";
import { DIAGRAMS_IN_DOCUMENTS, fail, ok, READ, safe, WRITE } from "@designiq/mcp-kit";
import { mountStatelessMcp } from "@designiq/mcp-kit/mount";
import { byExtension, byId, hasTodos, modelStem, NOTATIONS } from "@designiq/notations";
import { deriveDecision, deriveProcess, deriveView, hasDeriver } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { hasTemplate } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { Session } from "../adapters/sqlite/sessions.ts";
import type { AgentPresence } from "../application/agent-presence.ts";
import { authorizeRepo } from "../application/authz.ts";
import {
  type BpmnEditIo,
  type ChangeOptions,
  editProcess,
  engineFindings,
  kindsList,
  layoutProcess,
  type LayoutRequest,
  OP_NAMES,
  opsTable,
  outlineProcess,
  type OutlineRequest,
  triggersList,
} from "../application/bpmn-edit.ts";
import {
  checkContent,
  type ContentDeps,
  getContent,
  modelIdsOf,
  putContent,
  refContextOf,
} from "../application/content.ts";
import { readDecisionTests, runTestsFor, saveTestsFor } from "../application/decision-tests.ts";
import { findDecisionPath, findModelPath, findProcessPath } from "../application/find-model.ts";
import { modelPath } from "../application/model-path.ts";
import {
  decisionUsers,
  listAllModels,
  listChanges,
  listDecisions,
  listProcesses,
  listRepos,
  type OverviewDeps,
} from "../application/overview.ts";
import { roomPresence, type RoomPresenceDeps } from "../application/room-presence.ts";
import { createDecision, createNotationModel, createProcess } from "../application/scaffold.ts";
import {
  closeTodoFor,
  fileTodo,
  listOpenTodos,
  listTodoTypesFor,
  TODO_ID,
  todoListModel,
} from "../application/todos.ts";
import type { WsTicketStore } from "../application/ws-tickets.ts";
import { changedElementIds, changedSnapshotIds } from "../domain/model-diff.ts";
import { docCodecForPath } from "../domain/rooms.ts";
import type { GitProvider } from "../ports/git-provider.ts";
import type { IssueTracker } from "../ports/issue-tracker.ts";
import { release, type ReleaseDeps, releaseFiles } from "../release.ts";
import type { ConnectedRepo } from "../repos/registry.ts";

/** everything the tools need — ApiOptions satisfies this structurally (the
 *  house DI convention), declared here so http/mcp.ts and http/api.ts share no
 *  import cycle */
export type McpDeps = OverviewDeps &
  ContentDeps &
  ReleaseDeps &
  RoomPresenceDeps & {
    github: GitProvider;
    /** the release half of a repository's own connection (a GitLab); undefined: github */
    providerFor?: (repo: ConnectedRepo) => GitProvider | undefined;
    /** issue-tracker seam (model-anchored todos) — absent when the platform has
     * no credentials to act on the tracker; the todo tools then do not register */
    issues?: IssueTracker;
    /** todos still on their way from a renamed model's old id (#208) are
     *  listed with its own — absent without a tracker */
    todoJobs?: { sourcesOf(repo: string, model: TodoModelRef): string[] };
    mcpReadOnly?: boolean;
    /** the semantic BPMN tools of ADR 0009 (get_process_outline, edit_process,
     *  layout_process) — opt-in (LIVE_MCP_BPMN_EDIT=1) until the A/B gate is run */
    bpmnEdit?: boolean;
    /** built web assets — the MCP-App widgets (WIDGET_FILES, one single-file
     *  bundle per modeler) are read from here */
    webDist: string;
    /** the host's public URL — the widget derives its ws endpoint from it */
    publicUrl: string;
    /** ws tickets for the widget's live Yjs connection — absent = no live mode */
    wsTickets?: WsTicketStore;
    /** agent presence (application/agent-presence.ts): the caller's agent
     *  shows up in every room a tool touches — absent = agents stay invisible */
    presence?: Pick<AgentPresence, "touch">;
  };

// tool result codec: @designiq/mcp-kit — safe() runs WITHOUT a prefix here, the
// AppErrors from the use-cases carry actionable, agent-readable messages
// (validation findings, conflict guidance, authz denials)

// ── MCP-App widgets (the embedded modelers) ──────────────────────────────────
// The single-file HTML files built by apps/web (vite.mcp-app*.config.ts), one
// per WidgetSpec below (WIDGET_SPECS). Read once per process, memoised —
// a fresh McpServer per request must not mean a disk read per POST. The hash
// rides in the ui:// URI so a redeploy busts whatever cache the host keeps
// (its cadence is undocumented).
export interface Widget {
  html: string;
  uri: string;
}
const widgetCache = new Map<string, Widget | null>();
/** `configSalt` folds the served-time boot payload into the uri hash: hosts
 *  cache resources BY URI, so a config-only change (LIVE_PUBLIC_URL migration,
 *  the readonly flip) must mint a new uri or cached widgets keep booting with
 *  the stale payload until the web dist itself changes. */
function loadWidget(webDist: string, file: string, name: string, configSalt: string): Widget | undefined {
  // webDist is part of the key too: production has one dist per process, but
  // the test suite hands every server its own tmp dist — a widget absent from
  // one must never be answered from another's memo
  const key = `${webDist}\0${file}\0${configSalt}`;
  const cached = widgetCache.get(key);
  if (cached !== undefined) return cached ?? undefined;
  let html: string;
  try {
    html = readFileSync(join(webDist, file), "utf8");
  } catch {
    // web dist without this widget (older build) — /mcp works, just without it
    widgetCache.set(key, null);
    return undefined;
  }
  const hash = createHash("sha256").update(html).update("\0").update(configSalt).digest("hex").slice(0, 8);
  const widget = { html, uri: `ui://designiq/${name}-${hash}.html` };
  widgetCache.set(key, widget);
  return widget;
}

// ── input shapes (zod v4 raw shapes, ported from the retired apps/live-mcp) ──
// Building blocks, spread into larger shapes; every registration wraps its
// final shape in z.object() — SDK v2 takes Standard Schema objects (raw
// shapes only via a deprecated overload).
const repoArg = z.string().describe("repository full name, 'owner/repo'");
const processRef = {
  repo: repoArg,
  id: z.string().optional().describe("process id = BPMN file stem (from list_processes)"),
  path: z.string().optional().describe("repo-relative BPMN path (alternative to id; needed for sub-processes)"),
};
const decisionRef = {
  repo: repoArg,
  id: z.string().optional().describe("decision id = DMN file stem (from list_decisions)"),
  path: z.string().optional().describe("repo-relative DMN path (alternative to id)"),
};
/** a model of ANY notation: id (= file stem) or path, `notation` to pick one
 *  when a stem is shared across notations (bpmn wins without it) */
const modelRef = {
  repo: repoArg,
  id: z.string().optional().describe("model id = file stem (from list_models)"),
  path: z.string().optional().describe("repo-relative model path (alternative to id)"),
  notation: z.string().optional().describe("registry notation id — disambiguates a stem shared across notations"),
};
/** the id-or-path half of every ref shape (repo is resolved separately) */
type RefArgs = { id?: string; path?: string; notation?: string };
/** every notation id the registry knows — tool copy lists them from here */
const NOTATION_IDS = NOTATIONS.map((n) => n.id).join(", ");
/** the notations a blank model can be created for (templates.ts) */
const CREATABLE_IDS = NOTATIONS.filter((n) => hasTemplate(n.id))
  .map((n) => n.id)
  .join(", ");
/** the notations todos are filed on (@designiq/notations `todos`) */
const TODO_NOTATION_IDS = NOTATIONS.filter((n) => hasTodos(n.id))
  .map((n) => n.id)
  .join(", ");
/** what the schema models of the Miragon JSON notations refuse (the
 *  validator's checkSchemaModel) — an agent cannot see a canvas fail, so the
 *  tools that check and save say up front which files they will not take */
const SCHEMA_REFUSALS =
  "A .tt/.ttm.json, .cm.json or .vc.json file is checked with its notation's schema model, and whatever " +
  "the model refuses is an ERROR at its JSON path (e.g. `nodes.1.id: duplicate id`), because the canvas " +
  "cannot open that file: a duplicate id; the ids the diagram keeps for itself (tt-root, cm-root, vc-root, " +
  "any id starting with __implicitroot, assoc_<annotation id> in a Team Topology, and in all three the names " +
  "of built-in object properties such as constructor or toString); in all three nesting deeper than 100 " +
  "levels; in a Team Topology that is not version 1 (a file without version included) an interaction without " +
  "position or size; in a Context Map a list instead of an object, a version above 1 or coordinates and sizes " +
  "beyond 1,000,000; in a Value Chain extra keys in bounds or waypoints, coordinates beyond ±1e9 and __proto__ " +
  "keys. A Context Map's strategic-DDD rules are WARNs only.";

/** what an agent writes into a board, which it cannot see drawn: the format,
 *  and what the board's strict reader refuses (@miragon/board-schema-model
 *  parseBoardText): a text it refuses is never saved, whatever `lint` says,
 *  since the live board could not hold what the reader skips */
const BOARD_FORMAT =
  "A board (.board) is JSON lines: one header line " +
  '{"format":"structured-model","meta":{"title":…},"version":1}, then one line per element, sorted by id, keys ' +
  'sorted. A node: "id", "kind":"node", "type" model, text (a note, Markdown in "text"), image or group (its label ' +
  'in "text"), integer "x", "y", "width", "height", "z" (paint order, a string such as "a" or "am"), "parent" (a ' +
  'group\'s id; positions inside a group are relative to it) and for a model or an image "file", the ' +
  'repository-relative path. An arrow: "id", "kind":"edge", "source", "target", "sourceHandle"/"targetHandle" ' +
  '(top, right, bottom, left), "label". A node without numeric x, y, width, height and a string z is kept but not ' +
  "drawn. A model node shows another model of the repository in place (never a board), which is read and changed " +
  "in its own file. The board's reader refuses these, and no save takes them, whatever `lint` says: a line " +
  "that is no JSON object, no header or a second one, a repeated id, a header version other than 1 or header " +
  "keys other than format, version and meta, and a key named __proto__.";

/** edit_process's copy: the contract, then the op table and the kinds the
 *  engine derives from its own schema (they follow the pinned version) */
const EDIT_PROCESS_DESCRIPTION = [
  "BPMN only: change a LIVE process with operations on its element ids (get_process_outline lists them) instead " +
    "of rewriting its XML. The diagram is computed: a hand-drawn one is kept, new elements go next to their " +
    "neighbours. New ids follow element-id-naming's defaults (userTask_checkInvoice, flow_checkInvoiceToShip), not " +
    'the file\'s style; `"as": "$name"` names what an op creates for later ops. The ops run in their order; the ' +
    "diagram-only ones come after every model op of the batch and see what those made. One transaction: refused as a whole when " +
    "an op fails or the change adds a validation error, else saved like save_bpmn_xml. A concurrent change gets " +
    "the ops applied again to the new version (`baseVersion` makes it a conflict). The result lists what was " +
    "created, changed and removed (use ids from a saved result; a dry run's may change), the warnings it added and " +
    "the layout score (lower is better), without any XML. A write does not redraw the diagram by itself: end a " +
    "process built from scratch over several calls with layout_process (mode 'redraw'), and a batch whose new " +
    'elements the engine cannot place (lanes, pools) with {"op":"layout"}: the save gate refuses undrawn shapes.',
  'Example: [{"op":"add","kind":"userTask","name":"Check invoice","after":"Activity_ReceiveInvoice","as":"$check"},' +
    '{"op":"add","kind":"boundaryEvent:timer","name":"2 days","on":"$check","set":{"timer":"P2D"},"as":"$late"},' +
    '{"op":"add","kind":"endEvent","name":"Invoice escalated","after":"$late"}]',
  `Ops (* = required):\n${opsTable()}`,
  "A new node goes `after` X (appended after a gateway or a path's end, else spliced into X's outgoing flow), " +
    "`before` Y, into `flow` F, between `after` X and `before` Y, unconnected `in` a process, pool or " +
    "sub-process, or `on` an activity (boundary events); `to` T also connects it. `split`: a gateway, its " +
    "branches and the join. `remove` bridges the gap (`withBranch`: removes the path behind). `set` (on `set` and `add`): " +
    'name, doc, condition, default, lane, calledElement, calledDecision, prefixed vendor keys; "" removes. A ' +
    "format op's `path` is [fromId, toId].",
  `Kinds: ${kindsList()}. Triggers follow the kind (boundaryEvent:timer) with their keys: ${triggersList()}. ` +
    "In designIQ a sub-process is its own .bpmn, linked from a callActivity (`calledElement` = its file stem); a " +
    "businessRuleTask links its .dmn by `calledDecision` (file stem).",
  "An engine error starts with its code (E_NOT_FOUND, …); a save the gate refuses with its verdict. A hint may " +
    'name an op as a CLI command: `bpmn move <file> X --lane L` is {"op":"move","ids":["X"],"lane":"L"}.',
].join("\n\n");

// ── MCP-App widgets: the static half of a registry row — DATA, module-level,
// so the test suite's stub list (WIDGET_FILES) derives from the SAME list the
// server registers from (the tool-list pins there stay literal on purpose: a
// new row must show up in a reviewed diff). The per-server half (how a call
// resolves, links and summarises) lives inside createLiveMcpServer. ─────────
interface WidgetSpec {
  /** registry notation id — the generated rows resolve `id` WITH it
   *  (findModelPath is bpmn-first without it) */
  notation: string;
  /** the widget upgrades to live co-editing (mint_ws_ticket is registered for
   *  the served widgets that do; the DMN widget deliberately never mints) */
  live: boolean;
  /** apps/web/dist/<file> — apps/web/package.json's build chain emits it */
  file: string;
  /** `ui://designiq/<name>-<hash8>.html` (the tests pin the prefix) */
  name: string;
  /** open_modeler / open_decision_modeler are wire-pinned; the rest come from
   *  mcpAppToolName (@designiq/contracts/mcp-app — the SPA's assist prompt
   *  derives the same name) */
  tool: string;
  /** the display title hosts show instead of the tool name — the pinned twins
   *  spell their notation, the generated rows derive it from the label */
  title: string;
  description: string;
  /** processRef / decisionRef(+scenario) for the pinned twins (unchanged
   *  wire), a noun-worded {repo, id?, path?} when generated */
  inputSchema: z.ZodRawShape;
}

const BPMN_WIDGET: WidgetSpec = {
  notation: "bpmn",
  live: true,
  file: "mcp-app.html",
  name: "modeler",
  tool: "open_modeler",
  title: "Open BPMN modeler",
  description:
    "Open the interactive BPMN modeler widget for a process (BPMN only; DMN and the other canvas " +
    "notations have their own modeler tools). Renders an embedded diagram " +
    "editor in MCP-Apps-capable clients (claude.ai, Claude Desktop) — including the process's " +
    "todos, with a badge on every anchored element; other clients get a " +
    "text summary — use get_process/get_bpmn_xml there instead. The result's " +
    "`opened.url` links the same model in the full designIQ web modeler.",
  inputSchema: processRef,
};
const DMN_WIDGET: WidgetSpec = {
  notation: "dmn",
  live: false,
  file: "mcp-app-dmn.html",
  name: "decision-modeler",
  tool: "open_decision_modeler",
  title: "Open DMN modeler",
  description:
    "Open the interactive DMN decision modeler widget: the decision table plus a SIMULATOR — " +
    "enter values, see which rules match. Pass `scenario` (variable → value, like " +
    "simulate_decision's `given`) to open it with that case already applied and highlighted, " +
    "which is how to SHOW someone a failing case instead of describing it. The widget also " +
    "runs and captures the decision's test cases. Non-apps clients get a text summary — use " +
    "get_decision / simulate_decision there. The result's `opened.url` links the same " +
    "decision in the designIQ web app.",
  inputSchema: {
    ...decisionRef,
    scenario: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional()
      .describe("input values to pre-fill the simulator with, keyed by variable name"),
  },
};
/** the notations whose widget is a Miragon renderer on the widget core
 *  (apps/web/src/mcp-app/miragon-main.ts). Adding one = this id + its renderer
 *  spec in apps/web/src/notations/miragon (the build derives the bundle).
 *  The board is deliberately absent: it holds a live session per model it
 *  shows, and a widget's ws ticket (mint_ws_ticket) admits one room. */
const GENERATED_WIDGET_NOTATIONS = [
  "wardley",
  "team-topology",
  "event-storming",
  "context-map",
  "value-chain",
] as const;
/** a core-based widget: everything derives from the descriptor */
const generatedWidget = (id: string): WidgetSpec => {
  const n = byId(id);
  // a typo here must fail the boot, not surface as a phantom tool at call time
  if (!n) throw new Error(`widget registry: unknown notation '${id}'`);
  const noun = n.noun.singular;
  return {
    notation: n.id,
    live: true,
    file: `mcp-app-${n.id}.html`,
    name: `${n.id}-modeler`,
    tool: mcpAppToolName(n.id),
    title: `Open ${n.label} modeler`,
    description:
      `Open the interactive ${n.label} modeler widget for a ${noun} (${n.extensions.join("/")}). Renders the ` +
      "canvas inline in MCP-Apps-capable clients (claude.ai, Claude Desktop): edits save through the same " +
      "validated, conflict-guarded path as save_model_content and upgrade to live co-editing where the host " +
      `allows the socket. With a tracker it carries the ${noun}'s todos, a badge on every anchored element. ` +
      "Other clients get a text summary — use get_view / get_model_content there. The " +
      `result's \`opened.url\` links the same ${noun} in the designIQ web app.`,
    inputSchema: {
      repo: repoArg,
      id: z.string().optional().describe(`${noun} id = file stem (from list_models)`),
      path: z.string().optional().describe(`repo-relative ${noun} path (alternative to id)`),
    },
  };
};
const WIDGET_SPECS: readonly WidgetSpec[] = [
  BPMN_WIDGET,
  DMN_WIDGET,
  ...GENERATED_WIDGET_NOTATIONS.map(generatedWidget),
];
/** the dist files the widgets live in — test/mcp.test.ts writes its stubs from this list */
export const WIDGET_FILES: readonly string[] = WIDGET_SPECS.map((w) => w.file);

// ── server instructions: what an assistant reads at initialize, before any
// tool. The SDK takes them only in the constructor, so they are composed from
// the SAME switches the registration runs on (read-only, tracker, served
// widgets); test/mcp.test.ts pins every tool name they mention against
// tools/list in each mode. ──────────────────────────────────────────────────

/** "a, b and c" */
const andList = (items: readonly string[]): string =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
/** tool names, backticked */
const named = (names: readonly string[]): string => andList(names.map((n) => `\`${n}\``));
/** every registered notation with its file extensions */
const NOTATION_FILES = andList(NOTATIONS.map((n) => `${n.label} (${n.extensions.join("/")})`));

function liveInstructions(on: {
  readOnly: boolean;
  todos: boolean;
  widgets: readonly WidgetSpec[];
  bpmnEdit: boolean;
}): string {
  const write = !on.readOnly;
  // the pinned widget names (open_modeler, open_decision_modeler) do not say
  // their notation — the label does
  const widgetTools = on.widgets.map((w) =>
    w.tool.includes(w.notation.replaceAll("-", "_")) ? `\`${w.tool}\`` : `\`${w.tool}\` (${byId(w.notation)?.label})`,
  );
  const neutralTools = [
    "`get_view` (the derived structure)",
    `\`get_model_content\` (the source text${write ? " plus the baseVersion a save needs" : ""})`,
    "`validate_model`",
    ...(write ? ["`create_model`", "`save_model_content`"] : []),
  ];
  return [
    "designIQ is a Git-native workspace where teams model their business and their architecture together, live; " +
      `through these tools you ${write ? "read, check and change" : "read and check"} the same models they work on.`,
    `Each connected repository keeps its models as files, one model per file with the file stem as its id, in these notations: ${NOTATION_FILES}.`,
    DIAGRAMS_IN_DOCUMENTS,
    "A board shows other models of the repository in place, by their paths, beside notes, images, groups and " +
      "arrows: `get_view` lists what a board shows, and each model on it is read and changed in its own file.",
    "Start with `list_repos`, then `list_models` to see which models a repository holds.",
    `These tools are notation-neutral: ${andList(neutralTools)}.`,
    `BPMN and DMN have deeper tooling: for processes ${named(["get_process", ...(on.bpmnEdit ? ["get_process_outline"] : []), "get_bpmn_xml", "validate_bpmn"])}; ` +
      `for decisions ${named(["get_decision", "simulate_decision", "analyze_decision", "run_decision_tests", ...(write ? ["save_decision_tests"] : [])])}` +
      (on.todos
        ? `; and todos on models and their elements in the repository's issue tracker (${named(write ? ["list_todos", "list_todo_types", "create_todo", "close_todo"] : ["list_todos"])})`
        : "") +
      ".",
    on.bpmnEdit && write
      ? "To change a process, read it with `get_process_outline` and send operations on its element ids to " +
        "`edit_process` — the diagram is laid out for you; do not fetch its XML to make an edit. Use `save_bpmn_xml` " +
        "only for what the operations cannot express. `layout_process` tidies a diagram, or redraws it when asked."
      : "",
    write
      ? "Every save lands in the live document: people with the model open see it at once (`get_presence` shows who), " +
        "and a save on a stale baseVersion is merged line by line where the others changed other lines " +
        "(`merged: true`) and returns a conflict to re-apply your edit to where they changed the same ones " +
        "(a board never merges), never an overwrite."
      : "This host is read-only for assistants: you can read, check and show models but not change or release them.",
    write
      ? "Nothing reaches Git until a release: `list_changes` shows what is not yet released, and `release_process` " +
        "opens a pull request that is reviewed and merged at the Git provider."
      : "`list_changes` shows the edits people have made that are not yet released to Git.",
    widgetTools.length > 0
      ? `To show a model to a person, open its modeler widget instead of pasting source text: ${andList(widgetTools)}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** one test case of a decision suite — the wire shape of `<stem>.tests.yaml` */
const testCaseSchema = z.object({
  name: z.string().describe("what this case is about, in the team's own words"),
  given: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .describe("input values keyed by variable name"),
  expect: z
    .object({
      value: z.unknown().optional().describe("the decision's expected result (null = no rule matches)"),
      rules: z
        .array(z.string())
        .optional()
        .describe("rule ids that MUST fire — catches a right answer for the wrong reason"),
      decisions: z
        .record(z.string(), z.object({ value: z.unknown().optional(), rules: z.array(z.string()).optional() }))
        .optional()
        .describe("expectations per decision, for chained DRDs"),
    })
    .optional()
    .describe("omit to record the current behaviour instead (golden master)"),
});
const testCasesArg = z.array(testCaseSchema);
type TestCaseArg = z.infer<typeof testCaseSchema>;

/** the process a model path belongs to — id IS the file stem (the content
 *  contract, @designiq/notations/content), so a path always names its process */
const processIdOf = modelStem;
/** the decision id of a .dmn path — the same file-stem rule */
const decisionIdOf = modelStem;

/** stands in for the path of a caller-supplied (unsaved) model */
const PROVIDED = "<provided xml>";

/**
 * A per-capability tool contribution — the composition hook capability modules
 * (the @designiq/decisions pattern) plug their live tools into. Contributions run
 * AFTER the core registration, against the same deps and caller session; the
 * decision-semantics quartet migrates onto this hook once a second semantics
 * module exists (epic #118 — the same restraint as the sidecar-test framework).
 *
 * Contributions run regardless of LIVE_MCP_READONLY — a contribution that
 * registers WRITE tools must gate them on deps.mcpReadOnly itself, exactly
 * like the core registration does. Like every core tool, a contributed one
 * carries a short, unique `title` (sentence case, verb first) — the name
 * hosts show people instead of the snake_case tool name.
 */
export type LiveToolContribution = (server: McpServer, deps: McpDeps, session: Session) => void;

export function createLiveMcpServer(
  opts: McpDeps,
  session: Session,
  contributions: readonly LiveToolContribution[] = [],
): McpServer {
  // the boot marker sits inside a quoted JS string in the HTML head; a double
  // stringify yields the correctly escaped string literal. `<` is escaped on
  // top: JSON never does, and a "</script>" inside a value (publicUrl is
  // operator env) would terminate the inline script element. Baked into the
  // served resource; the loadWidget salt below busts host resource caches when
  // any of these fields change — a per-SESSION field must never ride here.
  const boot = JSON.stringify(
    JSON.stringify({ readonly: opts.mcpReadOnly === true, publicUrl: opts.publicUrl } satisfies WidgetBootWire),
  ).replaceAll("<", "\\u003C");
  // the widgets this server serves — resolved BEFORE the server exists, so
  // the instructions name exactly the open_* tools registered further down.
  // A row whose dist file is missing (an older web build) is simply absent.
  const served = WIDGET_SPECS.flatMap((spec) => {
    const widget = loadWidget(opts.webDist, spec.file, spec.name, boot);
    return widget ? [{ spec, widget }] : [];
  });

  const server = new McpServer(
    { name: "designiq-live", title: "designIQ Live Host", version: "1.0.0" },
    {
      instructions: liveInstructions({
        readOnly: Boolean(opts.mcpReadOnly),
        todos: Boolean(opts.issues),
        widgets: served.map((s) => s.spec),
        bpmnEdit: Boolean(opts.bpmnEdit),
      }),
    },
  );

  /** registry 404 + per-repo write authz — the shared application-layer gate;
   *  safe() surfaces the AppError message to the agent verbatim */
  const requireRepo = (fullName: string): Promise<ConnectedRepo> => authorizeRepo(opts, session, fullName);

  // ── agent presence: the AI client acting for the caller shows up in a room
  // like a co-editor for a while after every model-touching call — a read
  // announces it, a save also publishes the elements it changed as its
  // selection, so co-editors see WHERE the agent worked (the agent's cursor).
  // application/agent-presence.ts owns the lease; absent deps = dark. ───────
  const principal = { login: session.user.login, name: session.user.name };
  const seen = (r: ConnectedRepo, path: string, canvas?: () => CanvasPresence | undefined): void =>
    opts.presence?.touch(roomName(r.fullName, path), principal, canvas);
  /** the extractor of a lint:"warn" save may choke on what it let through —
   *  a presence marker must never fail a save that already happened */
  const graphOf = (path: string, text: string) => {
    try {
      return extractModelGraph(path, text);
    } catch {
      return undefined;
    }
  };
  const readContent = async (r: ConnectedRepo, path: string) => {
    const content = await getContent(opts, r, path);
    seen(r, content.path);
    return content;
  };
  /** the elements a save changed: a structured document's by their
   *  attributes (a board node an agent only moved counts), any other by its
   *  ModelGraph */
  const changedIds = (path: string, previous: string, next: string): string[] => {
    const codec = (opts.docCodec ?? docCodecForPath)(path);
    if (codec) return changedSnapshotIds(codec.decode(previous), codec.decode(next));
    return changedElementIds(graphOf(path, previous), graphOf(path, next));
  };
  const writeContent = async (r: ConnectedRepo, path: string, body: Parameters<typeof putContent>[3]) => {
    const out = await putContent(opts, r, path, body);
    if (out.ok) {
      const saved = out.result.path;
      seen(r, saved, () => ({ cursor: null, selection: changedIds(saved, out.previous, out.next) }));
    }
    return out;
  };

  const resolveBpmnPath = async (repo: ConnectedRepo, id?: string, path?: string): Promise<string> => {
    if (path) return path;
    if (!id) throw new Error("provide either `id` or `path`.");
    return findProcessPath(opts, repo, id);
  };

  /** the .dmn sibling of resolveBpmnPath (id = decision file stem) */
  const resolveDmnPath = async (repo: ConnectedRepo, id?: string, path?: string): Promise<string> => {
    if (path) return path;
    if (!id) throw new Error("provide either `id` or `path`.");
    return findDecisionPath(opts, repo, id);
  };

  /** ANY notation: a path wins, an id resolves through the registry-wide
   *  discovery (bpmn-first on a shared stem unless `notation` says otherwise) */
  const resolveModelPath = async (repo: ConnectedRepo, a: RefArgs): Promise<string> => {
    // a caller's path names a room (a ticket, the presence of one): checked like a
    // content path, so it can name no other repository's room (review L77)
    if (a.path) return modelPath(opts.registry, repo, a.path, "content/invalid-path");
    if (!a.id) throw new Error("provide either `id` or `path`.");
    return findModelPath(opts, repo, a.id, a.notation);
  };

  /** the repo's models and models folder: the reference-check context of
   *  checkModel (the same the save gate and the CLI pass); undefined without
   *  a repo */
  const repoRefContext = async (repo?: string) => {
    if (!repo) return undefined;
    const r = await requireRepo(repo);
    return refContextOf(await opts.workspaces.ensure(r));
  };

  /** parse a .dmn into the decision view — one message for every "not DMN" case.
   *  A caller-supplied XML has no path (PROVIDED): address the extractor by
   *  notation id. A REAL path must still resolve to DMN by its extension, so a
   *  .bpmn handed to a decision tool is refused instead of silently deriving
   *  an empty decision. */
  const decisionViewOf = (path: string, xml: string) => {
    const graph = extractModelGraph(path === PROVIDED ? "dmn" : path, xml);
    if (!graph || graph.notation !== "dmn") throw new Error(`not a DMN model: ${path}`);
    return deriveDecision(graph);
  };

  /** the DMN a simulation/analysis runs on: an explicit `xml` (dry run, no repo
   *  needed — the validate_bpmn pattern) or the LIVE document of a decision */
  const dmnSource = async (
    repo?: string,
    id?: string,
    path?: string,
    xml?: string,
  ): Promise<{ view: ReturnType<typeof decisionViewOf>; at: { path: string | null; baseVersion?: string } }> => {
    if (xml !== undefined) {
      return { view: decisionViewOf(path ?? PROVIDED, xml), at: { path: path ?? null } };
    }
    if (!repo) throw new Error("provide `repo` (with `id` or `path`), or an explicit `xml` to dry-run.");
    const r = await requireRepo(repo);
    const content = await readContent(r, await resolveDmnPath(r, id, path));
    return {
      view: decisionViewOf(content.path, content.content),
      at: { path: content.path, baseVersion: content.baseVersion },
    };
  };

  // ── notation-twin tool factories: the BPMN and DMN tools differ only in the
  // tool name, the description nouns, the resolver and the wire key — one
  // factory per pair keeps the schemas (incl. describe() strings) from
  // drifting (save_dmn_xml arrived as 46 byte-identical lines of its twin) ───
  const lintArg = z
    .enum(["block", "warn"])
    .optional()
    .describe(
      "default 'block': ERROR findings refuse the save — keep it for agent edits. " +
        "'warn' saves anyway and returns findings (the modeler widget's autosave).",
    );

  /** the stale-baseVersion result every save tool answers — retryable data,
   *  not an error. `currentContent` is THE payload field (#154); the legacy key
   *  (`currentXml` on the bpmn/dmn saves, `currentYaml` on the sidecar save)
   *  rides along as a deprecated alias for one release — the generic save was
   *  born without one. */
  const conflictResult = (c: ContentConflictWire, legacyKey?: "currentXml" | "currentYaml") =>
    ok({
      ok: false,
      conflict: true,
      path: c.path,
      currentContent: c.currentContent,
      ...(legacyKey ? { [legacyKey]: c.currentContent } : {}),
      baseVersion: c.baseVersion,
      message: c.error,
    });

  const registerGetContentTool = (cfg: {
    name: string;
    title: string;
    description: string;
    ref: typeof processRef | typeof modelRef;
    resolve: (r: ConnectedRepo, a: RefArgs) => Promise<string>;
    /** the bpmn/dmn twins keep the deprecated `xml` alias on their result for
     *  one release (#154); the generic tool never carried it */
    legacyAlias: boolean;
  }): void => {
    server.registerTool(
      cfg.name,
      { title: cfg.title, description: cfg.description, inputSchema: z.object(cfg.ref), annotations: READ },
      safe(async ({ repo, ...ref }: { repo: string } & RefArgs) => {
        const r = await requireRepo(repo);
        const { xml: _legacy, ...content } = await readContent(r, await cfg.resolve(r, ref));
        return ok(cfg.legacyAlias ? { ...content, xml: _legacy } : content);
      }),
    );
  };

  const registerCreateTool = <T>(cfg: {
    name: string;
    title: string;
    /** wire key of the created row AND the audit-log noun */
    what: "process" | "decision";
    description: string;
    create: (r: ConnectedRepo, workspace: string, body: { name: string; folder?: string }) => Promise<T>;
    pathOf: (created: T) => string;
  }): void => {
    server.registerTool(
      cfg.name,
      {
        title: cfg.title,
        description: cfg.description,
        inputSchema: z.object({
          repo: repoArg,
          name: z.string().describe("human title; the file stem is its kebab-case slug"),
          folder: z.string().optional().describe("target folder relative to the models root"),
        }),
        annotations: WRITE,
      },
      safe(async ({ repo, name, folder }: { repo: string; name: string; folder?: string }) => {
        const r = await requireRepo(repo);
        const workspace = await opts.workspaces.ensure(r);
        const created = await cfg.create(r, workspace, { name, folder });
        console.log(`${cfg.what} created in ${r.fullName} by @${session.user.login} via mcp: ${cfg.pathOf(created)}`);
        return ok({ [cfg.what]: created });
      }),
    );
  };

  const registerSaveTool = (cfg: {
    name: string;
    title: string;
    description: string;
    ref: typeof processRef | typeof modelRef;
    /** the payload argument: `xml` on the wire-pinned bpmn/dmn twins, `content`
     *  on the generic save (#154) */
    payloadKey: "xml" | "content";
    payloadDoc: string;
    baseVersionDoc: string;
    resolve: (r: ConnectedRepo, a: RefArgs) => Promise<string>;
    /** deprecated conflict alias the twins still emit; none on the generic save */
    legacyConflictKey?: "currentXml";
  }): void => {
    server.registerTool(
      cfg.name,
      {
        title: cfg.title,
        description: cfg.description,
        inputSchema: z.object({
          ...cfg.ref,
          [cfg.payloadKey]: z.string().describe(cfg.payloadDoc),
          baseVersion: z.string().describe(cfg.baseVersionDoc),
          lint: lintArg,
        }),
        annotations: WRITE,
      },
      safe(
        async ({
          repo,
          baseVersion,
          lint,
          ...rest
        }: {
          repo: string;
          baseVersion: string;
          lint?: "block" | "warn";
        } & RefArgs &
          Partial<Record<"xml" | "content", string>>) => {
          const r = await requireRepo(repo);
          const text = rest[cfg.payloadKey] ?? "";
          const out = await writeContent(r, await cfg.resolve(r, rest), { content: text, baseVersion, lint });
          if (!out.ok) return conflictResult(out.conflict, cfg.legacyConflictKey);
          console.log(`content saved: ${r.fullName}/${out.result.path} by @${session.user.login} via mcp`);
          return ok({ ok: true, ...out.result });
        },
      ),
    );
  };

  // ── semantic BPMN editing (ADR 0009, opt-in: LIVE_MCP_BPMN_EDIT=1) — the
  // engine is @miragon/bpmn-cli (application/bpmn-edit.ts); the change is
  // saved through writeContent like save_bpmn_xml, so the save gate, the
  // minimal-diff write and the agent presence apply unchanged ───────────────
  const registerBpmnEditTools = (): void => {
    const bpmnIo = (r: ConnectedRepo): BpmnEditIo => ({
      read: (path) => readContent(r, path),
      write: (path, body) => writeContent(r, path, body),
      check: (path, body) => checkContent(opts, r, path, body),
      modelIds: async () => modelIdsOf(await opts.workspaces.ensure(r)),
    });
    /** the engine edits BPMN only: a path of another notation is the caller's mistake, not a parse error */
    const bpmnPath = async (r: ConnectedRepo, id?: string, path?: string): Promise<string> => {
      const resolved = await resolveBpmnPath(r, id, path);
      if (byExtension(resolved)?.id !== "bpmn") throw new Error(`not a BPMN model: ${resolved}`);
      return resolved;
    };
    const changeArgs = {
      dryRun: z
        .boolean()
        .optional()
        .describe("compute and report without saving; `wouldSave` says whether the save gate would take it"),
      lint: lintArg,
      baseVersion: z
        .string()
        .optional()
        .describe(
          "apply only to this version (from get_process_outline or a previous result): a newer document is a " +
            "conflict instead of the operations applied again — use it when a repeated call must not apply twice",
        ),
    };

    server.registerTool(
      "get_process_outline",
      {
        title: "Get BPMN process outline",
        description:
          "BPMN only: a LIVE process as compact text, without XML or diagram geometry — every element with its id, " +
          "kind, name, lane, links (calledElement, calledDecision), trigger and vendor implementation, the sequence " +
          "flows with names and conditions, pools, message flows, annotations and the problems the engine sees; " +
          "`saveGate` lists the save gate's findings (an edit is saved only while there are no errors). One view at " +
          "a time: `around` (with `depth`) the neighbourhood of one element — the view for a local change in a " +
          "large model; `element` one element in its context (where it sits, its lane, before and after, what " +
          "catches it, its message flows); `scope` one process, pool or sub-process; `find` the elements whose " +
          "id, name, annotation text or vendor value contains a text. The ids are what edit_process addresses.",
        inputSchema: z.object({
          ...processRef,
          around: z.string().optional().describe("only this element's neighbourhood along the flows"),
          depth: z.number().int().min(0).max(20).optional().describe("with `around`: flow steps from it (default 2)"),
          element: z.string().optional().describe("this element in its context"),
          scope: z.string().optional().describe("only this process, pool or sub-process"),
          find: z
            .string()
            .optional()
            .describe("the elements whose id, name, annotation text or vendor value contains this text"),
        }),
        annotations: READ,
      },
      safe(async ({ repo, id, path, ...view }: { repo: string; id?: string; path?: string } & OutlineRequest) => {
        const r = await requireRepo(repo);
        return ok(await outlineProcess(bpmnIo(r), await bpmnPath(r, id, path), view, session.user.login));
      }),
    );

    if (opts.mcpReadOnly) return;

    server.registerTool(
      "edit_process",
      {
        title: "Edit a BPMN process",
        description: EDIT_PROCESS_DESCRIPTION,
        inputSchema: z.object({
          ...processRef,
          ops: z
            .array(z.looseObject({ op: z.enum(OP_NAMES) }))
            .min(1)
            .describe("the operations, applied in their order as one transaction (the diagram-only ones too)"),
          ...changeArgs,
        }),
        annotations: WRITE,
      },
      safe(
        async ({
          repo,
          id,
          path,
          ops,
          ...change
        }: { repo: string; id?: string; path?: string; ops: unknown[] } & ChangeOptions) => {
          const r = await requireRepo(repo);
          const out = await editProcess(bpmnIo(r), await bpmnPath(r, id, path), ops, {
            ...change,
            owner: session.user.login,
          });
          if (out.ok && out.written) {
            console.log(`process edited: ${r.fullName}/${out.path} by @${session.user.login} via mcp`);
          }
          return ok(out);
        },
      ),
    );

    server.registerTool(
      "layout_process",
      {
        title: "Lay out a BPMN process",
        description:
          "BPMN only: lay out the diagram of a LIVE process; only the geometry changes. 'tidy' keeps the drawing and " +
          "only removes overlaps and gaps under 20 px with minimal moves (edit_process's `tidy` op does the same for " +
          "a part). 'redraw' draws the whole diagram anew — colours and diagram ids survive, positions do not: it " +
          "replaces the drawing people made and see, so redraw only when asked, or for an import or a scaffold. " +
          "edit_process lays out what it changes by itself. Saved like edit_process.",
        inputSchema: z.object({
          ...processRef,
          mode: z.enum(["tidy", "redraw"]),
          expand: z.array(z.string()).optional().describe("redraw: sub-process ids to draw expanded"),
          collapse: z.array(z.string()).optional().describe("redraw: sub-process ids to draw collapsed"),
          ...changeArgs,
        }),
        annotations: WRITE,
      },
      safe(
        async ({
          repo,
          id,
          path,
          dryRun,
          lint,
          baseVersion,
          ...request
        }: { repo: string; id?: string; path?: string } & LayoutRequest & ChangeOptions) => {
          const r = await requireRepo(repo);
          const out = await layoutProcess(bpmnIo(r), await bpmnPath(r, id, path), request, {
            dryRun,
            lint,
            baseVersion,
            owner: session.user.login,
          });
          if (out.ok && out.written) {
            console.log(
              `process laid out (${request.mode}): ${r.fullName}/${out.path} by @${session.user.login} via mcp`,
            );
          }
          return ok(out);
        },
      ),
    );
  };

  server.registerTool(
    "list_repos",
    {
      title: "List repositories",
      description:
        "List the repositories you can access on this Live Host, with your permission, the live session count and " +
        "the number of BPMN processes and DMN decisions (null until the repository has been opened on this host). " +
        "modelCount and modelCounts (notation id → count) count the models of every notation the same way. " +
        "lastChangeAt is when the repository last changed (a live edit or its default branch), the same for everyone. " +
        "favorite and lastOpenedAt are the caller's own data — whether you marked the repository as a favorite and " +
        "when you last opened it in the web app — never anyone else's. " +
        "Call list_models next for every model of a repository, in all notations.",
      annotations: READ,
    },
    safe(async () => ok({ repos: await listRepos(opts, session) })),
  );

  server.registerTool(
    "list_processes",
    {
      title: "List BPMN processes",
      description:
        "List the BPMN processes in a repository (id, name, path, dirty flag, live session count). " +
        "list_models lists the models of every notation.",
      inputSchema: z.object({ repo: repoArg }),
      annotations: READ,
    },
    safe(async ({ repo }: { repo: string }) => {
      const r = await requireRepo(repo);
      const workspace = await opts.workspaces.ensure(r);
      return ok({ processes: await listProcesses(opts, r, workspace) });
    }),
  );

  server.registerTool(
    "list_models",
    {
      title: "List models",
      description:
        `List EVERY model of the repository, grouped by notation (${NOTATION_IDS}) — the starting ` +
        "point for any repository. Each row: id (file stem), path, notation, dirty flag (changed, not " +
        "yet released), live session count. list_processes / list_decisions are the BPMN- and DMN-only listings.",
      inputSchema: z.object({ repo: repoArg }),
      annotations: READ,
    },
    safe(async ({ repo }: { repo: string }) => {
      const r = await requireRepo(repo);
      const workspace = await opts.workspaces.ensure(r);
      const models = await listAllModels(opts, r, workspace);
      const grouped: Record<string, typeof models> = {};
      for (const m of models) (grouped[m.notation] ??= []).push(m);
      return ok({ models: grouped });
    }),
  );

  server.registerTool(
    "get_process",
    {
      title: "Get BPMN process view",
      description:
        "BPMN only: the derived process view (name, roles from lanes, steps, flow, sub-process calls) from the " +
        "LIVE BPMN — the same shape the read-only content-repo MCP server derives. get_view covers every notation.",
      inputSchema: z.object(processRef),
      annotations: READ,
    },
    safe(async ({ repo, id, path }: { repo: string; id?: string; path?: string }) => {
      const r = await requireRepo(repo);
      const bpmnPath = await resolveBpmnPath(r, id, path);
      const content = await readContent(r, bpmnPath);
      const graph = extractModelGraph(content.path, content.content);
      if (!graph) return fail(`could not derive a process view from ${content.path}.`);
      return ok({ id: id ?? null, path: content.path, baseVersion: content.baseVersion, ...deriveProcess(graph) });
    }),
  );

  server.registerTool(
    "get_view",
    {
      title: "Get model view",
      description:
        "The derived view of ANY live model — its own name, a one-line summary, stats, and the " +
        "rich notation payload in `detail` where one exists (the process view for BPMN, the decision " +
        "tables for DMN, the elements of a canvas model under the ids its canvas uses, which todos anchor " +
        "to; for a board the models it shows with their path, notation and id, and its notes, images, groups " +
        "and arrows). Works for every notation with extract+derive capabilities " +
        `(${NOTATIONS.filter((n) => hasDeriver(n.id))
          .map((n) => n.id)
          .join(", ")}). Read this before the source text when you need the structure.`,
      inputSchema: z.object({
        repo: repoArg,
        id: z.string().optional().describe("model id = file stem (from list_models)"),
        path: z.string().optional().describe("repo-relative model path (alternative to id)"),
        notation: z.string().optional().describe("registry notation id — disambiguates a stem shared across notations"),
      }),
      annotations: READ,
    },
    safe(async ({ repo, id, path, notation }: { repo: string; id?: string; path?: string; notation?: string }) => {
      const r = await requireRepo(repo);
      const content = await readContent(r, await resolveModelPath(r, { id, path, notation }));
      const graph = extractModelGraph(content.path, content.content);
      const view = graph && deriveView(graph);
      if (!view) return fail(`no derived view for ${content.path} — the notation has no extract/derive capability.`);
      // id from the RESOLVED path — a caller-supplied id must not ride along
      // verbatim when a conflicting `path` won the resolution
      return ok({ id: modelStem(content.path), path: content.path, baseVersion: content.baseVersion, ...view });
    }),
  );

  server.registerTool(
    "get_presence",
    {
      title: "Show who is in a model",
      description:
        "Who is in a model's live room RIGHT NOW: every person with the model open — name, the " +
        "element ids they have selected, their pointer in model coordinates — and the AI clients " +
        "acting in it (kind 'agent'). `you` marks the caller's own presence, i.e. the person you act " +
        "for: 'the element I selected' resolves to that peer's `selection`. Empty when nobody has " +
        "the model open. A read; it announces nothing itself.",
      inputSchema: z.object(modelRef),
      annotations: READ,
    },
    safe(async ({ repo, ...ref }: { repo: string } & RefArgs) => {
      const r = await requireRepo(repo);
      const path = await resolveModelPath(r, ref);
      const peers = roomPresence(opts, roomName(r.fullName, path), session.user.login);
      return ok({ repo: r.fullName, path, peers } satisfies RoomPresenceWire);
    }),
  );

  registerGetContentTool({
    name: "get_bpmn_xml",
    title: "Get BPMN XML",
    description:
      "BPMN only: the current LIVE XML of a process plus the baseVersion token save_bpmn_xml requires " +
      "for conflict-safe writes — the same content get_model_content returns for any notation.",
    ref: processRef,
    resolve: (r, a) => resolveBpmnPath(r, a.id, a.path),
    legacyAlias: true,
  });

  server.registerTool(
    "validate_bpmn",
    {
      title: "Validate BPMN XML",
      description:
        "BPMN only: dry-run the platform validator on BPMN XML WITHOUT writing anything — structure, BPMNDI " +
        "coverage, callActivity links (against the repo's processes when `repo` is given). " +
        "Iterate here until ok before calling save_bpmn_xml; validate_model checks any notation.",
      inputSchema: z.object({
        xml: z.string().describe("the complete BPMN XML to check"),
        repo: repoArg.optional(),
        path: z.string().optional().describe("repo-relative path, used to label findings"),
      }),
      annotations: READ,
    },
    safe(async ({ xml, repo, path }: { xml: string; repo?: string; path?: string }) => {
      // THE one check dispatch (incl. the generic dangling-reference rule) —
      // the same path the CLI and the save gate run, so all three agree
      const refs = await repoRefContext(repo);
      const file = path ?? "<bpmn>";
      const findings = [
        ...(checkModel(xml, { path: file, notation: "bpmn", ...refs }) ?? []),
        ...(await engineFindings(xml, file, session.user.login)),
      ];
      return ok({ ok: !findings.some((f) => f.severity === "ERROR"), findings });
    }),
  );

  if (opts.bpmnEdit) registerBpmnEditTools();

  // ── ANY notation: the generic model tools (#155). ONE set for the whole
  // registry beside the wire-pinned bpmn/dmn twins — ids resolve registry-
  // wide (bpmn-first on a shared stem, `notation` picks another); the text
  // travels as `content` in the notation's own format. ───────────────────

  registerGetContentTool({
    name: "get_model_content",
    title: "Get model content",
    description:
      `The current LIVE source text of a model of ANY notation (${NOTATION_IDS}) plus the baseVersion token ` +
      "save_model_content requires for conflict-safe writes. For BPMN and DMN this is the same XML " +
      "get_bpmn_xml / get_dmn_xml return; for a board its JSON lines (canonical: sorted, one element per line). " +
      "A board file whose text the board's reader refuses is not opened and answers an error naming the line. " +
      "Read get_view first when you need the derived structure, not the source.",
    ref: modelRef,
    resolve: resolveModelPath,
    legacyAlias: false,
  });

  server.registerTool(
    "validate_model",
    {
      title: "Validate a model",
      description:
        "Dry-run the platform validator on the text of a model of ANY notation WITHOUT writing anything — " +
        "the same check every save and the designiq-validate CLI run (structure + DI coverage for the XML " +
        "notations, the schema model for Team Topology, Context Map and Value Chain JSON, the baseline parse " +
        "for the others, the board's strict reader for a board, dangling references against the repo's models " +
        "when `repo` is given, and a board node naming a model that moved by its old path). " +
        `${SCHEMA_REFUSALS} ${BOARD_FORMAT} ` +
        "The notation comes from `path`'s extension or an explicit `notation`. " +
        "Iterate here until ok before calling save_model_content.",
      inputSchema: z.object({
        content: z.string().describe("the complete document text to check"),
        repo: repoArg.optional(),
        path: z
          .string()
          .optional()
          .describe("repo-relative path — selects the notation by extension and labels findings"),
        notation: z
          .string()
          .optional()
          .describe(`registry notation id (${NOTATION_IDS}) — required when \`path\` has no registered extension`),
      }),
      annotations: READ,
    },
    safe(
      async ({
        content,
        repo,
        path,
        notation,
      }: {
        content: string;
        repo?: string;
        path?: string;
        notation?: string;
      }) => {
        const refs = await repoRefContext(repo);
        const findings = checkModel(content, { path: path ?? `<${notation ?? "model"}>`, notation, ...refs });
        if (!findings) {
          return fail(
            notation
              ? `'${notation}' is no registered notation — pass one of: ${NOTATION_IDS}.`
              : `no registered notation for ${path ? `'${path}'` : "the payload"} — pass \`notation\` (one of: ${NOTATION_IDS}).`,
          );
        }
        return ok({ ok: !findings.some((f) => f.severity === "ERROR"), findings });
      },
    ),
  );

  // ── DMN decisions: the .dmn sibling of the process tools. A decision IS a
  // .dmn file (id = file stem), so every tool takes the same id-or-path ref. ──

  server.registerTool(
    "list_decisions",
    {
      title: "List DMN decisions",
      description: "List the DMN decisions in a repository (id, name, path, dirty flag, live session count).",
      inputSchema: z.object({ repo: repoArg }),
      annotations: READ,
    },
    safe(async ({ repo }: { repo: string }) => {
      const r = await requireRepo(repo);
      const workspace = await opts.workspaces.ensure(r);
      return ok({ decisions: await listDecisions(opts, r, workspace) });
    }),
  );

  server.registerTool(
    "get_decision",
    {
      title: "Get DMN decision view",
      description:
        "Derived decision view from the LIVE DMN: every decision with its hit policy, input/output columns " +
        "and rules (FEEL source text, `when`/`then` aligned to the columns), plus the DRD wiring " +
        "(input data and required decisions). Read this instead of the XML to reason about the logic.",
      inputSchema: z.object(decisionRef),
      annotations: READ,
    },
    safe(async ({ repo, id, path }: { repo: string; id?: string; path?: string }) => {
      const r = await requireRepo(repo);
      const dmnPath = await resolveDmnPath(r, id, path);
      const content = await readContent(r, dmnPath);
      const decisionId = id ?? decisionIdOf(content.path);
      const workspace = await opts.workspaces.ensure(r);
      return ok({
        id: decisionId,
        path: content.path,
        baseVersion: content.baseVersion,
        ...decisionViewOf(content.path, content.content),
        // the impact side: which processes delegate to this decision
        usedBy: await decisionUsers(workspace, decisionId),
      });
    }),
  );

  registerGetContentTool({
    name: "get_dmn_xml",
    title: "Get DMN XML",
    description:
      "The current LIVE DMN XML of a decision plus the baseVersion token save_dmn_xml requires " +
      "for conflict-safe writes.",
    ref: decisionRef,
    resolve: (r, a) => resolveDmnPath(r, a.id, a.path),
    legacyAlias: true,
  });

  server.registerTool(
    "simulate_decision",
    {
      title: "Simulate a DMN decision",
      description:
        "Run one scenario through a decision and report WHICH RULES FIRED. `given` is keyed by variable " +
        "name (from get_decision/analyze_decision — the input expressions, not the column labels). " +
        "Evaluates the whole DRD in dependency order, so chained decisions come back one by one with " +
        "their matched rule ids, outputs and any hit-policy violation. Unknown or missing keys are " +
        "reported instead of silently matching nothing. Nothing is written; pass `xml` to try an edit " +
        "you have not saved yet.",
      inputSchema: z.object({
        repo: repoArg.optional(),
        id: z.string().optional().describe("decision id = DMN file stem (from list_decisions)"),
        path: z.string().optional().describe("repo-relative DMN path (alternative to id)"),
        given: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
          .describe('input values keyed by variable name, e.g. {"kundentyp":"stamm","bestellwert":500}'),
        xml: z.string().optional().describe("simulate THIS DMN instead of the stored one (dry run)"),
      }),
      annotations: READ,
    },
    safe(
      async ({
        repo,
        id,
        path,
        given,
        xml,
      }: {
        repo?: string;
        id?: string;
        path?: string;
        given: Record<string, string | number | boolean | null>;
        xml?: string;
      }) => {
        const source = await dmnSource(repo, id, path, xml);
        return ok({ ...source.at, ...simulateDecision(source.view, given) });
      },
    ),
  );

  server.registerTool(
    "analyze_decision",
    {
      title: "Analyze a DMN decision",
      description:
        "Static analysis of a decision — everything wrong with it that needs NO test data: FEEL that " +
        "does not parse (the engine treats it as 'did not match', so it is otherwise invisible), rules " +
        "that can never fire or violate the hit policy, requirements whose variable nothing reads, " +
        "cycles. Also returns, per variable, the literals and numeric boundaries its rules use — the " +
        "raw material for writing test cases. Pass `xml` to check an unsaved edit.",
      inputSchema: z.object({
        repo: repoArg.optional(),
        id: z.string().optional().describe("decision id = DMN file stem (from list_decisions)"),
        path: z.string().optional().describe("repo-relative DMN path (alternative to id)"),
        xml: z.string().optional().describe("analyze THIS DMN instead of the stored one (dry run)"),
      }),
      annotations: READ,
    },
    safe(async ({ repo, id, path, xml }: { repo?: string; id?: string; path?: string; xml?: string }) => {
      const source = await dmnSource(repo, id, path, xml);
      return ok({ ...source.at, ...analyzeDecision(source.view) });
    }),
  );

  server.registerTool(
    "run_decision_tests",
    {
      title: "Run DMN decision tests",
      description:
        "Run a decision's test cases — the versioned suite in '<decision>.tests.yaml' next to the model, " +
        "or the `cases` you pass in (a trial run that saves nothing). Reports per case pass/fail/pending " +
        "with the value it actually produced, plus RULE COVERAGE: which rules no case ever made decide " +
        "the outcome. A decision without a suite comes back empty and passing — check uncoveredRules.",
      inputSchema: z.object({
        ...decisionRef,
        cases: testCasesArg.optional().describe("run THESE cases instead of the stored suite (nothing is saved)"),
        xml: z.string().optional().describe("test THIS DMN instead of the stored one (dry run)"),
      }),
      annotations: READ,
    },
    safe(
      async ({
        repo,
        id,
        path,
        cases,
        xml,
      }: {
        repo: string;
        id?: string;
        path?: string;
        cases?: TestCaseArg[];
        xml?: string;
      }) => {
        const r = await requireRepo(repo);
        const dmnPath = await resolveDmnPath(r, id, path);
        const content = xml === undefined ? await readContent(r, dmnPath) : undefined;
        const view = decisionViewOf(dmnPath, xml ?? content?.xml ?? "");
        return ok({
          decisionPath: dmnPath,
          ...(await runTestsFor(opts, r, dmnPath, view, cases ? { cases: cases as TestCase[] } : undefined)),
        });
      },
    ),
  );

  server.registerTool(
    "get_decision_tests",
    {
      title: "Get DMN decision tests",
      description:
        "The stored test suite of a decision (raw YAML + the baseVersion save_decision_tests needs). " +
        "Returns exists:false when the decision has no suite yet — then save without a baseVersion.",
      inputSchema: z.object(decisionRef),
      annotations: READ,
    },
    safe(async ({ repo, id, path }: { repo: string; id?: string; path?: string }) => {
      const r = await requireRepo(repo);
      const dmnPath = await resolveDmnPath(r, id, path);
      const stored = await readDecisionTests(opts, r, dmnPath);
      if (!stored) return ok({ exists: false, path: testsPathFor(dmnPath), decisionPath: dmnPath });
      return ok({ exists: true, decisionPath: dmnPath, ...stored, suite: parseTestSuite(stored.raw, stored.path) });
    }),
  );

  server.registerTool(
    "list_changes",
    {
      title: "List unreleased changes",
      description:
        "Files that differ from origin in a repository — the live edits of any notation not yet released, " +
        "i.e. what release_process can pick from.",
      inputSchema: z.object({ repo: repoArg }),
      annotations: READ,
    },
    safe(async ({ repo }: { repo: string }) => {
      const r = await requireRepo(repo);
      const workspace = await opts.workspaces.ensure(r);
      // a model edited a second ago is listed, as its editors have it (review L26)
      await opts.flush?.(r).catch(() => undefined);
      return ok({ changes: await listChanges(opts, r, workspace) });
    }),
  );

  if (!opts.mcpReadOnly) {
    registerCreateTool({
      name: "create_process",
      title: "Create a BPMN process",
      what: "process",
      description:
        "Create a new BPMN process from the validator-clean blank template: a plain process (no pool) named " +
        "`name` that holds one unnamed start event, `startEvent_start`, and nothing else (no end event, no " +
        "flow). Returns its ProcessInfo incl. the bpmn path for get/save. " +
        (opts.bpmnEdit
          ? "With edit_process, add the path from startEvent_start (`after` startEvent_start) to an end event in one change"
          : "With save_bpmn_xml, add the path from startEvent_start to an end event in one save") +
        ": a step without an outgoing flow is a validation error.",
      create: (r, workspace, body) => createProcess(r, workspace, body),
      pathOf: (created) => created.bpmn,
    });

    registerSaveTool({
      name: "save_bpmn_xml",
      title: "Save BPMN XML",
      description:
        "Validate and save complete BPMN XML into the LIVE document (co-editors see it immediately). " +
        "baseVersion (from get_bpmn_xml) is REQUIRED; a stale one is merged line by line ({merged:true}) " +
        "when the changes since touch other lines, else returns {conflict:true, currentContent} — re-derive your edit against currentContent and retry.",
      ref: processRef,
      payloadKey: "xml",
      payloadDoc: "the complete BPMN XML (must include a full BPMNDI section)",
      baseVersionDoc: "the baseVersion from a prior get_bpmn_xml — call that first",
      resolve: (r, a) => resolveBpmnPath(r, a.id, a.path),
      legacyConflictKey: "currentXml",
    });

    registerCreateTool({
      name: "create_decision",
      title: "Create a DMN decision",
      what: "decision",
      description:
        "Create a new DMN decision from the blank template (one empty decision table). Returns its " +
        "DecisionInfo incl. the path for get_dmn_xml/save_dmn_xml.",
      create: (r, workspace, body) => createDecision(r, workspace, body),
      pathOf: (created) => created.path,
    });

    registerSaveTool({
      name: "save_dmn_xml",
      title: "Save DMN XML",
      description:
        "Validate and save complete DMN XML into the LIVE document (co-editors see it immediately). " +
        "baseVersion (from get_dmn_xml) is REQUIRED; a stale one is merged line by line ({merged:true}) " +
        "when the changes since touch other lines, else returns {conflict:true, currentContent} — re-derive your edit against currentContent and retry. Keep the DMNDI " +
        "section complete or the visual editor breaks. Structural validation runs here; for the " +
        "logic run analyze_decision / run_decision_tests before saving.",
      ref: decisionRef,
      payloadKey: "xml",
      payloadDoc: "the complete DMN XML (must include the DMNDI section)",
      baseVersionDoc: "the baseVersion from a prior get_dmn_xml — call that first",
      resolve: (r, a) => resolveDmnPath(r, a.id, a.path),
      legacyConflictKey: "currentXml",
    });

    server.registerTool(
      "create_model",
      {
        title: "Create a model",
        description:
          `Create a new model of ANY template-capable notation (${CREATABLE_IDS}) from its blank template. ` +
          "Returns its ModelInfo incl. the path for get_model_content/save_model_content. A notation without " +
          "a template answers with an error: its files arrive via git only. create_process / create_decision " +
          "are the BPMN- and DMN-specific variants. A new board holds only its header with the title: add its " +
          "elements with save_model_content (validate_model describes the format). A Mermaid diagram is no " +
          "model of its own: it goes as a ```mermaid fence into a markdown document.",
        inputSchema: z.object({
          repo: repoArg,
          notation: z.string().describe(`registry notation id — one of: ${CREATABLE_IDS}`),
          name: z.string().describe("human title; the file stem is its kebab-case slug"),
          folder: z.string().optional().describe("target folder relative to the models root"),
        }),
        annotations: WRITE,
      },
      safe(
        async ({ repo, notation, name, folder }: { repo: string; notation: string; name: string; folder?: string }) => {
          const r = await requireRepo(repo);
          const workspace = await opts.workspaces.ensure(r);
          const created = await createNotationModel(r, workspace, { notation, name, folder });
          console.log(
            `${created.notation} model created in ${r.fullName} by @${session.user.login} via mcp: ${created.path}`,
          );
          return ok({ model: created });
        },
      ),
    );

    registerSaveTool({
      name: "save_model_content",
      title: "Save model content",
      description:
        "Validate and save the complete text of a model of ANY notation into the LIVE document " +
        "(co-editors see it immediately). The same platform check as validate_model gates it (structure + " +
        "DI for the XML notations, the schema model for Team Topology, Context Map and Value Chain JSON, the " +
        "baseline parse for the others, dangling references against the repo); its ERROR findings refuse the " +
        "save. A .tt/.ttm.json, .cm.json or .vc.json its schema model rejects is refused that way, since its " +
        "canvas could not open it: a duplicate id, a reserved id (tt-root, cm-root, vc-root, __implicitroot…, " +
        "assoc_<annotation id>, constructor) and the other rejections validate_model lists. A board text the " +
        "board's reader refuses (validate_model lists what) is refused whatever `lint` says; a save over a " +
        "board file the host cannot open repairs it (its conflict answer carries the file's text). " +
        "baseVersion (from get_model_content) is REQUIRED; a stale one is merged line by line ({merged:true}) " +
        "when the changes since touch other lines (not for a board), else returns {conflict:true, " +
        "currentContent} — re-derive your edit against currentContent and retry. " +
        "For BPMN and DMN, save_bpmn_xml / save_dmn_xml do the same.",
      ref: modelRef,
      payloadKey: "content",
      payloadDoc: "the complete document text in the notation's own format (XML, DSL, JSON, JSON lines for a board, …)",
      baseVersionDoc: "the baseVersion from a prior get_model_content — call that first",
      resolve: resolveModelPath,
    });

    server.registerTool(
      "save_decision_tests",
      {
        title: "Save DMN decision tests",
        description:
          "Write a decision's test suite to '<decision>.tests.yaml' next to the model — a normal repo " +
          "file that reviews and ships in the release PR. The FIRST save needs no baseVersion (the file " +
          "is created); later ones require the one from get_decision_tests. Pass record:true to freeze " +
          "what each case WITHOUT an `expect` currently produces (golden master) — that is the honest " +
          "way to author expectations mechanically; anything else should come from the business.",
        inputSchema: z.object({
          ...decisionRef,
          cases: testCasesArg.describe("the complete suite — this REPLACES the stored cases"),
          baseVersion: z.string().optional().describe("from get_decision_tests; omit only for the first save"),
          record: z.boolean().optional().describe("fill cases without `expect` with the current behaviour"),
        }),
        annotations: WRITE,
      },
      safe(
        async ({
          repo,
          id,
          path,
          cases,
          baseVersion,
          record,
        }: {
          repo: string;
          id?: string;
          path?: string;
          cases: TestCaseArg[];
          baseVersion?: string;
          record?: boolean;
        }) => {
          const r = await requireRepo(repo);
          const dmnPath = await resolveDmnPath(r, id, path);
          const content = await readContent(r, dmnPath);
          const view = decisionViewOf(content.path, content.content);
          const out = await saveTestsFor(
            opts,
            r,
            dmnPath,
            view,
            { cases: cases as TestCase[] },
            { baseVersion, record },
          );
          if ("conflict" in out) return conflictResult(out.conflict, "currentYaml");
          console.log(`decision tests saved: ${r.fullName}/${out.path} by @${session.user.login} via mcp`);
          return ok({ ok: true, ...out });
        },
      ),
    );

    server.registerTool(
      "release_process",
      {
        title: "Release changes as pull request",
        description:
          "Open a pull request that releases live changes to git: either an explicit selection of changed " +
          "files of any notation (`files`, from list_changes) or one BPMN process (`processId`). Merge rights " +
          "stay at the git provider. The result's `warnings` name the models a rename or move in it leaves " +
          "pointing at the old id or path on the default branch: release them too.",
        inputSchema: z.object({
          repo: repoArg,
          processId: z.string().optional().describe("release exactly this process as one PR"),
          files: z.array(z.string()).optional().describe("or: release exactly these repo-relative files as one PR"),
          title: z.string().optional().describe("PR/commit title"),
        }),
        annotations: WRITE,
      },
      safe(
        async ({
          repo,
          processId,
          files,
          title,
        }: {
          repo: string;
          processId?: string;
          files?: string[];
          title?: string;
        }) => {
          const r = await requireRepo(repo);
          const provider = opts.providerFor?.(r) ?? opts.github;
          if (processId) {
            const result = await release(opts, session, provider, r, processId);
            console.log(`released ${r.fullName}#${processId} by @${result.by} via mcp → ${result.pr}`);
            return ok({ release: result });
          }
          if (files && files.length > 0) {
            const result = await releaseFiles(opts, session, provider, r, { files, title });
            console.log(
              `released ${r.fullName} (${result.files.length} file(s)) by @${result.by} via mcp → ${result.pr}`,
            );
            return ok({ release: result });
          }
          return fail("provide either `processId` or a non-empty `files` array.");
        },
      ),
    );
  }

  // ── Todos: model-anchored work items in the repo's OWN tracker (ports/
  // issue-tracker.ts). Registered only WITH a tracker — an agent's tools/list
  // then reflects reality instead of every call failing. Listing is a read and
  // survives read-only mode; filing and closing are writes and do not. ───────
  if (opts.issues) {
    const issues = opts.issues;

    server.registerTool(
      "list_todos",
      {
        title: "List open todos",
        description:
          `OPEN todos on models (${TODO_NOTATION_IDS}) — work items filed from the live model into the ` +
          "repo's issue tracker. Pass `id`/`path` (and `notation` for a stem shared across notations) to narrow " +
          "to ONE model, omit them for the whole repo. Each row carries its tracker url, in `anchor` the model " +
          "(`notation`, `model`) and the anchored elements, the author and, in `anchor.type`, the issue template " +
          "it was filed with (absent: a plain todo).",
        inputSchema: z.object(modelRef),
        annotations: READ,
      },
      safe(async ({ repo, ...ref }: { repo: string } & RefArgs) => {
        const r = await requireRepo(repo);
        // a filter needs no existence check — an unknown model is simply an
        // empty list, never an error (the tracker-side label filter decides)
        const model = await todoListModel(opts, r, ref);
        // incl. a renamed model's todos still on their way in (#208)
        const todos = await listOpenTodos(issues, opts.todoJobs, r, model, opts);
        return ok({ repo: r.fullName, model: model ?? null, todos: todos satisfies TodoWire[] });
      }),
    );

    if (!opts.mcpReadOnly) {
      server.registerTool(
        "list_todo_types",
        {
          title: "List todo types",
          description:
            "The forms a todo can be filed with in this repository: its issue templates (bug, feature, …) " +
            "and/or the built-in `todo` (a title and a free-text description). Each type lists its fields " +
            "with kind, label, options and whether they are required; `markdown` fields are the form's hints " +
            "to read, never to fill. Call it before create_todo and fill every required field.",
          inputSchema: z.object({ repo: repoArg }),
          annotations: READ,
        },
        safe(async ({ repo }: { repo: string }) => {
          const r = await requireRepo(repo);
          return ok({ repo: r.fullName, types: (await listTodoTypesFor(issues, r)) satisfies TodoTypeWire[] });
        }),
      );

      server.registerTool(
        "create_todo",
        {
          title: "Create a todo on a model",
          description:
            `File a todo on a model (${TODO_NOTATION_IDS}) into the repository's issue tracker. Anchor it to ` +
            "concrete elements via `elements`, by the ids the canvas uses: a process's from get_process or " +
            "get_bpmn_xml, a canvas model's (Wardley Map, Event Storming board, Context Map, Team Topology, " +
            "Value Chain) from get_view's `detail` (a Wardley component's id is `cmp_` and its name in " +
            "lowercase with other characters as `_`, e.g. `cmp_cup_of_tea`: take it from `detail.elements`, " +
            "never build it; its name is in `name`). The modeler shows a badge on each one. An id the model " +
            "does not have is refused, and the error names the closest ids it has. Omit `elements` for a todo " +
            "on the whole model (a Markdown document takes none). The item is bot-authored, you stay " +
            "attributed. " +
            "Pick a `type` from list_todo_types and pass its `fields` by id: input and textarea take a string, " +
            "dropdown an option label (a list when it allows several), checkboxes the list of checked labels. " +
            "A missing required field fails with the list of what is missing.",
          inputSchema: z.object({
            ...modelRef,
            title: z.string().describe("what needs to be done — the tracker item's title"),
            type: z.string().optional().describe("a type id from list_todo_types; omit for the built-in `todo`"),
            fields: z
              .record(z.string(), z.union([z.string(), z.array(z.string())]))
              .optional()
              .describe("the type's field values by field id"),
            body: z.string().optional().describe("free-text description (markdown) of the built-in `todo`"),
            elements: z
              .array(
                z.object({
                  id: z.string().describe("element id of the model (get_process, get_view): the anchor"),
                  name: z.string().nullable().optional().describe("display name; snapshotted for readability"),
                }),
              )
              .optional()
              .describe("elements of the model this todo is about; omit for a todo on the whole model"),
          }),
          annotations: WRITE,
        },
        safe(
          async ({
            repo,
            id,
            path,
            notation,
            title,
            type,
            fields,
            body,
            elements,
          }: {
            repo: string;
            id?: string;
            path?: string;
            notation?: string;
            title: string;
            type?: string;
            fields?: Record<string, string | string[]>;
            body?: string;
            elements?: Array<{ id: string; name?: string | null }>;
          }) => {
            const r = await requireRepo(repo);
            // validation, server-side anchor resolution and the audit line are
            // the shared use-case — same rules as POST /todos
            const todo = await fileTodo(
              opts,
              issues,
              session,
              r,
              { title, body, type, fields, model: id, notation, file: path, elements },
              "mcp",
            );
            return ok({ todo: todo satisfies TodoWire });
          },
        ),
      );

      server.registerTool(
        "close_todo",
        {
          title: "Close a todo",
          description:
            "Close (complete) a todo in the repository's tracker. `todoId` is the tracker-native id from " +
            "list_todos — NOT a process id. The close is bot-authored with an attribution comment naming you.",
          inputSchema: z.object({
            repo: repoArg,
            todoId: z
              .string()
              .regex(TODO_ID)
              .describe("tracker-native todo id from list_todos (GitHub and GitLab: the issue number)"),
          }),
          annotations: WRITE,
        },
        safe(async ({ repo, todoId }: { repo: string; todoId: string }) => {
          const r = await requireRepo(repo);
          await closeTodoFor(opts, issues, session, r, todoId, "mcp");
          return ok({ ok: true, repo: r.fullName, todoId });
        }),
      );
    }
  }

  // ── MCP Apps: the embedded modelers — ONE registry row per single-file
  // widget apps/web MAY have built (WIDGET_SPECS; `served` and the boot
  // payload are resolved at the top). Registered in BOTH modes: opening is a
  // read; the readonly marker turns the widget into a viewer. A row whose dist
  // file is missing (an older web build) registers nothing and never fails —
  // /mcp works, just without that widget. ─────────────────────────────────
  // the live Yjs connection needs connect-src for our ws AND https origin —
  // declared per spec (McpUiResourceCsp); hosts that ignore it leave the
  // widget on its bridge-autosave fallback, never broken
  const wsOrigin = opts.publicUrl.replace(/^http/, "ws");
  const csp = { connectDomains: [wsOrigin, opts.publicUrl] };
  const serveWidget = (widget: Widget): void => {
    registerAppResource(
      server,
      widget.uri,
      widget.uri,
      { mimeType: RESOURCE_MIME_TYPE, _meta: { ui: { csp } } },
      async (uri) => ({
        contents: [
          {
            uri: uri.toString(),
            mimeType: RESOURCE_MIME_TYPE,
            // replacer FUNCTION: a plain replacement string would expand `$`
            // patterns ($&, $') lurking in the operator-controlled boot value
            text: widget.html.replace('"__DESIGNIQ_BOOT__"', () => boot),
            _meta: { ui: { csp } },
          },
        ],
      }),
    );
  };

  /** the per-server half of a row: how a call resolves, links and summarises */
  interface WidgetBehaviour {
    resolve(r: ConnectedRepo, a: RefArgs): Promise<string>;
    /** the same model in the web app — the link non-apps clients surface */
    url(fullName: string, path: string): string;
    /** LEAN on purpose: hosts cap tool results (~150k chars) and the widget
     *  fetches the text itself via get_model_content — never the model text */
    summary(path: string, content: string): unknown;
  }
  const behaviourOf = (spec: WidgetSpec): WidgetBehaviour => {
    switch (spec.notation) {
      case "bpmn":
        return {
          resolve: (r, a) => resolveBpmnPath(r, a.id, a.path),
          // the process route — the widget adds the canvas selection as ?element=
          url: (fullName, path) => processDeepLink(opts.publicUrl, fullName, processIdOf(path)),
          summary: (path, content) => {
            const graph = extractModelGraph(path, content);
            const view = graph ? deriveProcess(graph) : undefined;
            return view
              ? { name: view.name, roles: view.roles, steps: view.steps.length }
              : "modeler opened (no derivable view)";
          },
        };
      case "dmn":
        return {
          resolve: (r, a) => resolveDmnPath(r, a.id, a.path),
          // decisions open on the file-editor splat route (the repo overview's target)
          url: (fullName, path) => fileDeepLink(opts.publicUrl, fullName, path),
          summary: (path, content) => {
            const view = decisionViewOf(path, content);
            return {
              name: view.name,
              decisions: view.decisions.map((d) => ({
                id: d.id,
                hitPolicy: d.hitPolicy ?? null,
                rules: d.rules.length,
              })),
            };
          },
        };
      default: {
        const n = byId(spec.notation)!; // generatedWidget already proved it exists
        return {
          resolve: async (r, a) => {
            // the notation is fixed by the tool: a stem shared with a .bpmn twin
            // opens THIS notation's file; and a `path` wins server-side, so a
            // foreign file must fail HERE, not inside the single-engine iframe
            const path = await resolveModelPath(r, { id: a.id, path: a.path, notation: n.id });
            if (byExtension(path)?.id !== n.id) {
              throw new Error(`not a ${n.noun.singular}: ${path} — pass a ${n.extensions.join(" / ")} file.`);
            }
            return path;
          },
          // every non-BPMN model opens on the file-editor splat route
          url: (fullName, path) => fileDeepLink(opts.publicUrl, fullName, path),
          summary: (path, content) => {
            const graph = extractModelGraph(path, content);
            const view = graph ? deriveView(graph) : undefined;
            // `detail` stays out (timelines etc. — the agent has get_view for that)
            return view
              ? { name: view.name, summary: view.summary, stats: view.stats }
              : "modeler opened (no derivable view)";
          },
        };
      }
    }
  };

  for (const { spec, widget } of served) {
    serveWidget(widget);
    const b = behaviourOf(spec);
    registerAppTool(
      server,
      spec.tool,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: z.object(spec.inputSchema),
        annotations: READ,
        // "openai/outputTemplate" is ChatGPT's compatibility alias for
        // ui.resourceUri — current builds read the MCP-Apps key, older ones
        // only the alias; registerAppTool passes extra _meta keys through
        _meta: { ui: { resourceUri: widget.uri }, "openai/outputTemplate": widget.uri },
      },
      // `scenario` (dmn) is never read here — it reaches the widget via ontoolinput.
      // Lean result on purpose: hosts cap tool results (~150k chars) and the
      // widget fetches the text itself — never send it here
      safe(async ({ repo, id, path }: { repo: string; id?: string; path?: string }) => {
        const r = await requireRepo(repo);
        const content = await readContent(r, await b.resolve(r, { id, path }));
        return ok({
          opened: { repo: r.fullName, path: content.path, url: b.url(r.fullName, content.path) },
          summary: b.summary(content.path, content.content),
        });
      }),
    );
  }

  // live Yjs upgrade for every served LIVE-capable widget — hoisted out of the
  // bpmn block (#156): a dist with only the wardley bundle must still go live.
  // Write-gated like every repo tool (requireRepo), absent in read-only mode
  // (the viewers stay on bridge reads) and absent when no live-capable widget
  // is served (a dmn-only dist never minted before either). The resource
  // binding stays what it was: the FIRST such widget — bpmn when its bundle is
  // present (today's exact _meta); an app-visibility tool binds to one
  // resource and hosts are only verified against this shape.
  const first = served.find((s) => s.spec.live)?.widget;
  if (first && !opts.mcpReadOnly && opts.wsTickets) {
    const wsTickets = opts.wsTickets;
    registerAppTool(
      server,
      "mint_ws_ticket",
      {
        title: "Mint a live-editing ticket",
        description:
          "Mint a short-lived, single-use WebSocket ticket for the modeler widgets' live " +
          "co-editing connection (Hocuspocus/Yjs) to a model of ANY notation. Internal to the " +
          "widgets — agents edit via save_model_content (or save_bpmn_xml / save_dmn_xml) instead.",
        inputSchema: z.object(modelRef),
        annotations: READ,
        _meta: { ui: { resourceUri: first.uri, visibility: ["app"] } },
      },
      safe(async ({ repo, ...ref }: { repo: string } & RefArgs) => {
        const r = await requireRepo(repo);
        const room = roomName(r.fullName, await resolveModelPath(r, ref));
        const ticket = wsTickets.issue(
          { login: session.user.login, name: session.user.name, avatarUrl: null, provider: session.user.provider },
          room,
          // the live connection it admits ends with this session (application/live-grants.ts)
          session,
        );
        return ok({
          ticket,
          url: opts.publicUrl.replace(/^http/, "ws"),
          room,
          expiresInSeconds: 60,
          // the presence the widget announces once connected — the HUMAN in
          // the AI host, same name and color as in the web app
          user: { name: session.user.name || session.user.login, color: presenceColor(session.user.login) },
        });
      }),
    );
  }

  for (const contribute of contributions) contribute(server, opts, session);

  return server;
}

/** Stateless Streamable HTTP mount (@designiq/mcp-kit). api.ts has already
 *  authenticated `session` and answered non-POST. */
export function handleMcp(req: IncomingMessage, res: ServerResponse, opts: McpDeps, session: Session): Promise<void> {
  // save_bpmn_xml carries whole models — same body budget as the content PUT
  return mountStatelessMcp(req, res, createLiveMcpServer(opts, session), {
    maxBytes: opts.maxDocBytes * 2 + 65_536,
  });
}
