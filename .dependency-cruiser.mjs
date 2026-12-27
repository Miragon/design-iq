/**
 * Architecture rules (ArchUnit-style) for the designIQ workspace — run `pnpm arch`.
 *
 * Public-repo rule set (ADR 0004): identical to the pre-split config minus the
 * control-plane-specific rules — that app lives in the private overlay repo,
 * which carries its own .dependency-cruiser.mjs.
 *
 * Two rule generations live here:
 *  - TODAY rules: scoped to the current file layout, with explicit TODO(arch-N)
 *    grandfathers. The PR that moves a module DELETES its grandfather line.
 *  - HEXAGONAL rules (domain/ports/application/adapters/http): keyed to the
 *    target folders — inert until a folder exists, then enforced automatically.
 *
 * Docs: https://github.com/sverweij/dependency-cruiser
 */

/** the web modules that only ever load in a lazy chunk (ADR 0006): the
 *  Markdown view with its mermaid fence (no quantifier inside a quantified
 *  group: the safe-regex check refuses it) */
const MARKDOWN_VIEW = "markdown/(markdown-view|view|render|sanitize|fences|mermaid-fence)";
/** ... and the Markdown source's tooling (Insert diagram), attached to the
 *  shell's Monaco through WebNotationPlugin.attachSource */
const MARKDOWN_SOURCE = "markdown/(source-tools|insert-diagram|diagram-starters)";
/** the board's engine (@miragon/board-renderer on React Flow) and designIQ's
 *  host for it: every module of notations/board but its manifest, plugin.ts */
const BOARD_HOST =
  "board/(editor|host|models|open-model|model-state|model-texts|product-mount|release|derived-refs|references|images|presence)";

/** ... and the editor: its routes' screens and the modules that create Monaco
 *  editors, which ship in the editor's own chunk with Monaco (router.tsx loads
 *  them through lazyRouteComponent) */
const EDITOR_HOST = "(routes/editor|components/(live-editor|history-diff-dialog)|lib/monaco-environment)";

/** what Miragon/modeler-suite takes of @designiq/model-engines in S1 of ADR 0011 and is still here: three Miragon
 *  engines. The engine kit and, of core/, the contract, the catalog text and the dropped-fields count went first:
 *  they are @miragon/modeler-operations, which the engines import as a package. Context Map's engine went next: it is
 *  @miragon/context-maps-operations (CONTEXT_MAPS_ENTRY) */
const SUITE_SET = "^packages/model-engines/src/(board|value-chain|team-topology)/";
/** what the S1 set may import of this workspace: itself */
const SUITE_SET_IMPORTS = SUITE_SET;
/** ... and the Board engine, of the Board's reading, the rule for a model's file both are handed (ModelFiles): the two
 *  go into one package, @miragon/board-operations, where the engine reaches the reading through this same index */
const BOARD_READING_INDEX = "^packages/notations/reading/board/index\\.ts$";
/** the S1 set's one designIQ import, until S1 moves it into @miragon/team-topologies-schema-model (ADR 0011,
 *  decision 6): the ends of a Team Topology's interactions, which the Team Topology engine seats */
const TEAM_TOPOLOGY_ENDS = "^packages/notations/team-topology\\.ts$";

/** the engine-level tests of the S1 set: each Miragon engine's (test/engine-<notation>*.ts, among them the list of
 *  the files they read, test/engine-<notation>-inputs.ts), which run an engine directly with the kit's
 *  engine-level helpers (@miragon/modeler-operations/conformance). The kit's own engine-level tests went with the
 *  kit, Context Map's with its engine. kit-ids.test.ts, which holds the kit's kebabOf to processIdFromName,
 *  kit-collected.test.ts, engine-kit-toy.test.ts with the file it reads (kit-inputs.ts: designIQ's host on the
 *  kit's toy engine), engine-in.test.ts, which holds the engines' inputs to their originals,
 *  engine-out-context-map.test.ts, which holds the browser round trip's Context Maps, fence.test.ts, which sees what
 *  this cruise cannot (a JSON import, a path out of the package), and frozen-for-upstream.test.ts are designIQ's own */
const ENGINE_LEVEL_TESTS = "^packages/model-engines/test/engine-(board|value-chain|team-topology)[.-]";

/** what Miragon/modeler-suite takes of @designiq/notations in S1 of ADR 0011 and is still here: a notation's reading
 *  (extract, derive, findings and outline, reading/<notation>/), the Board's right now. The reading kit they share
 *  went first, with the engine kit (@miragon/modeler-operations), Context Map's reading with its engine */
const READING_SET = "^packages/notations/reading/";
/** the reading modules the SPA loads in its first chunk (derive.ts imports them eagerly) and designIQ local's domain
 *  reads with: they load no package but the kit's root entry */
const READING_ZERO_DEP = "^packages/notations/reading/board/(derive|outline|files|index)\\.ts$";
/** the reading-level tests, which go with the readings: test/reading-<notation>*.ts (designIQ's own tests of the same
 *  output through extract.ts and derive.ts are test/<notation>-golden.test.ts) */
const READING_LEVEL_TESTS = "^packages/notations/test/reading-";

/** the kit's root entry, published by Miragon/modeler-suite (ADR 0011, S1): pure, no I/O and no side effects
 *  (`sideEffects: false`), the engine kit and the reading kit designIQ held as copies until the swap */
const KIT_ENTRY = "(^|/)node_modules/@miragon/modeler-operations/dist/index\\.(js|d\\.ts)$";
/** Context Map's operations package, published by Miragon/modeler-suite (ADR 0011, S1), by its two entries. The
 *  package itself is the engine and the findings, on the schema model and zod; ./reading is the graph, the derived
 *  view and the outline on the kit's root entry alone, as pure as that */
const CONTEXT_MAPS_ENTRY = "(^|/)node_modules/@miragon/context-maps-operations/dist/index\\.(js|d\\.ts)$";
const CONTEXT_MAPS_READING = "(^|/)node_modules/@miragon/context-maps-operations/dist/reading\\.(js|d\\.ts)$";

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    /* ── A. cross-package topology ─────────────────────────────────────── */
    {
      name: "no-app-to-app",
      severity: "error",
      comment: "Apps are independently deployable; shared code lives in packages/*.",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: ["^apps/$1/"] },
    },
    {
      name: "no-package-to-app",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },

    /* ── B. I/O discipline (today's layout; grandfathers shrink to zero) ── */
    {
      name: "child-process-only-in-designated-adapters",
      severity: "error",
      comment: "Shelling out (git) is an adapter concern.",
      from: {
        path: "^(apps|packages)/",
        pathNot: [
          "(^|/)test/",
          "\\.test\\.ts$",
          // live-host: every subprocess (git) goes through adapters/git/run.ts —
          // workspaces + release use runGit, nothing else shells out.
          "^apps/live-host/src/adapters/git/run\\.ts$",
          // designIQ local's .mcpb build (a build script, no server code): buildStamp asks git
          // for the commit it bundles, which whereami names; the server itself runs no git.
          "^apps/local/scripts/build-files\\.ts$",
        ],
      },
      to: { dependencyTypes: ["core"], path: "^(node:)?child_process$" },
    },
    {
      name: "sqlite-only-in-stores",
      severity: "error",
      from: {
        path: "^(apps|packages)/",
        pathNot: [
          "(^|/)test/",
          "\\.test\\.ts$",
          "^apps/live-host/src/(repos/registry|repos/token-minter)\\.ts$",
          "^apps/live-host/src/adapters/sqlite/",
          // TODO(arch-2) GRANDFATHERED: the composition root opens DatabaseSync directly.
          // live-host's lineage store is extracted (adapters/sqlite/lineage-store.ts),
          // but server.ts still OPENS the db and prepares the /healthz deep-liveness
          // write (health table) — move that behind a store, then DELETE this line.
          "^apps/live-host/src/server\\.ts$",
        ],
      },
      // type-only DatabaseSync imports are fine anywhere (erased at runtime) —
      // the rule guards who OPENS/uses the database, not who names its type
      to: { dependencyTypes: ["core"], dependencyTypesNot: ["type-only"], path: "^(node:)?sqlite$" },
    },
    {
      name: "decisions-lib-stays-isomorphic",
      severity: "error",
      comment:
        "@designiq/decisions runs in the BROWSER too (the SPA's DMN editor and the " +
        "MCP-App widget import it, see packages/decisions/README.md). It has no " +
        "Node entry: the decision gate (./gate) is run by the validator's " +
        "--decisions, which reads the files, and the test-file use-case (./sidecar) " +
        "takes its I/O injected (a DecisionTestsStore). Nothing in the package may " +
        "touch an I/O builtin, or the bundlers break and server and browser drift apart " +
        "again; nor node:crypto, as the version token a store hands back is the host's " +
        "(a browser has no synchronous sha256).",
      from: { path: "^packages/decisions/", pathNot: ["(^|/)test/"] },
      to: {
        dependencyTypesNot: ["type-only"],
        path: "^(node:)?(child_process|crypto|fs|fs/promises|http|https|http2|net|tls|dns|sqlite|worker_threads|os|path)$",
      },
    },
    {
      name: "mcp-servers-use-the-kit",
      severity: "error",
      comment:
        "The stateless Streamable-HTTP transport is constructed ONCE, in " +
        "@designiq/mcp-kit/mount. A second copy is how packages/mcp and the Live " +
        "Host's /mcp drifted (one lost the else-res.end(); ADR 0005).",
      from: { path: "^(apps|packages)/", pathNot: ["^packages/mcp-kit/"] },
      // the SERVER transport only (SDK v2: @modelcontextprotocol/node is nothing
      // but the node:http Streamable-HTTP adapter) — the client-side transport
      // (smoke scripts, future in-repo MCP clients) is not this rule's concern
      to: { path: "node_modules/@modelcontextprotocol/node/" },
    },
    {
      name: "mcp-kit-index-stays-browser-safe",
      severity: "error",
      comment:
        "@designiq/mcp-kit's '.' entry is imported by the widget bundles — no Node " +
        "builtins, no SDK there; the transport lives behind ./mount. ./widgets, the " +
        "static widget list the servers serve the widgets from and apps/web checks " +
        "its build against, is held to the same rule, and so is ./json-bytes, which " +
        "counts an answer's bytes without building it.",
      from: { path: "^packages/mcp-kit/(index|widgets|json-bytes)\\.ts$" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: ["^(node:)?(fs|fs/promises|http|https|net|tls|path|crypto)$", "node_modules/@modelcontextprotocol/"],
      },
    },
    {
      name: "mcp-kit-widgets-read-the-registry-only",
      severity: "error",
      comment:
        "@designiq/mcp-kit/widgets is pure data on the notation registry: it imports " +
        "@designiq/notations through its browser-safe index and @designiq/contracts through " +
        "./mcp-app, the one tool-name derivation, and nothing else (./codecs, ./extract, " +
        "./content would drag yaml, fast-xml-parser or the board's codec into every importer; " +
        "./mount or http-kit would drag Node in).",
      from: { path: "^packages/mcp-kit/widgets\\.ts$" },
      to: {
        path: ".+",
        pathNot: ["^packages/notations/index\\.ts$", "^packages/contracts/src/mcp-app\\.ts$"],
      },
    },
    {
      name: "one-bpmn-reader",
      severity: "error",
      comment:
        "fast-xml-parser is configured ONCE, in @designiq/notations/extract " +
        "(parseXml + the XMLValidator re-export). The validator's byte-identical " +
        "parser copy is how the two BPMN walks drifted (#86).",
      from: { path: "^(apps|packages)/", pathNot: ["^packages/notations/extract\\.ts$"] },
      to: { path: "(^|/)node_modules/fast-xml-parser/" },
    },
    {
      name: "bpmn-cli-core-only",
      severity: "error",
      comment:
        "The BPMN editing engine (@miragon/bpmn-cli, ADR 0009) is used through its " +
        "browser-safe core: strings in, strings out, saved through the content save " +
        "path (gate, compare-and-set, live write). Its CLI parses argv and writes " +
        "files past all three — it does not belong in the platform.",
      from: { path: "^(apps|packages)/" },
      // dist/node/ up to 0.8, dist/node.js and dist/node.d.ts in 0.9; 0.10 has no ./node entry
      to: { path: "node_modules/@miragon/bpmn-cli/(dist/(node[./]|cli\\.)|bin/)" },
    },
    {
      name: "bpmn-kinds-has-zero-imports",
      severity: "error",
      comment:
        "bpmn-kinds.ts is the ONE BPMN taxonomy and derive.ts runtime-imports it " +
        "into the browser bundles — it may import NOTHING (a ./extract import " +
        "would drag fast-xml-parser in transitively, and no-circular is only a warn).",
      from: { path: "^packages/notations/bpmn-kinds\\.ts$" },
      to: { dependencyTypesNot: ["type-only"], path: ".+" },
    },
    {
      name: "notations-xml-losses-has-zero-imports",
      severity: "error",
      comment:
        "xml-losses.ts is the text-only loss check of an XML model: live-client re-exports it into the " +
        "browser's canvases and the MCP-App widget, and an editing engine without a DOM checks its write " +
        "with it. It reads the text with regular expressions and may import nothing (./extract would drag " +
        "fast-xml-parser into every canvas bundle).",
      from: { path: "^packages/notations/xml-losses\\.ts$" },
      to: { dependencyTypesNot: ["type-only"], path: ".+" },
    },
    {
      name: "notations-index-and-derive-stay-browser-safe",
      severity: "error",
      comment:
        "@designiq/notations' index.ts, derive.ts, templates.ts, counts.ts and mermaid.ts are imported by " +
        "apps/web (the SPA value-imports processIdFromName, derive types, " +
        "hasTemplate for the New menu, repoCountsLine for the repo cards and the " +
        "Mermaid source lines for the diagram errors) and " +
        "apps/vscode (repoCountsLine and byExtension in the repo picker and its read-only board view); " +
        "markdown.ts, the validator's fence " +
        "scanner, is held to the same rule so any browser surface can read a document the way " +
        "the gate does, and so is graph.ts, the flow analyses (paths, cycles) the stdio " +
        "MCP servers share — no fs, no yaml, no fast-xml-parser " +
        "there; those live behind ./content and ./extract. " +
        "team-topology.ts, the ends of a Team Topology's interactions read from where they sit, " +
        "is held to it as well. " +
        "This was an unenforced header comment in both files until it mattered.",
      from: { path: "^packages/notations/(index|derive|templates|counts|mermaid|markdown|graph|team-topology)\\.ts$" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: ["^(node:)?(fs|fs/promises|path|child_process)$", "(^|/)node_modules/(yaml|fast-xml-parser)/"],
      },
    },
    {
      name: "notations-paths-stays-pure",
      severity: "error",
      comment:
        "@designiq/notations/paths holds the lexical rules of a model file's path (modelPathRefusal, " +
        "outsideModelsFolder) that the Live Host's domain layer (domain/rooms.ts splitRoom, toDiskPath) " +
        "and designIQ local's path gate share. It is pure: node:path is all it may use, no fs, no " +
        "subprocess, no yaml or XML. The realpath guards that read the disk live behind ./content.",
      from: { path: "^packages/notations/paths\\.ts$" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: ["^(node:)?(fs|fs/promises|child_process)$", "(^|/)node_modules/(yaml|fast-xml-parser)/"],
      },
    },
    {
      name: "content-core-stays-core",
      severity: "error",
      comment:
        "@designiq/content-core holds the content write rules both designIQ servers share (ADR 0010): " +
        "the version token, the save gate's content checks in their order and the atomic file replace. " +
        "The Live Host's live documents and designIQ local's files sit on top of it, never inside: no " +
        "Yjs, no Hocuspocus, no live-client, no http-kit (a refusal is data, not an AppError), no git " +
        "subprocess, no SQLite and no network. Naming a type is fine.",
      from: { path: "^packages/content-core/", pathNot: ["(^|/)test/"] },
      to: {
        dependencyTypesNot: ["type-only"],
        path: [
          "(^|/)node_modules/(yjs|y-protocols|@hocuspocus)/",
          "^packages/(live-client|http-kit)/",
          "^(node:)?(child_process|sqlite|http|https|http2|net|tls)$",
        ],
      },
    },
    {
      name: "content-core-not-in-browser",
      severity: "error",
      comment:
        "@designiq/content-core is Node-only: the validator it runs reads node:fs at load, and its " +
        "replace writes files. The SPA reaches the save gate over HTTP, never by importing it.",
      from: { path: "^apps/web/" },
      to: { path: "^packages/content-core/" },
    },
    {
      name: "model-engines-not-in-browser",
      severity: "error",
      comment:
        "@designiq/model-engines is Node-only in both entries: '.' loads the validator (node:fs) " +
        "and http-kit (node:crypto), ./node starts a worker thread. The SPA and the widgets reach " +
        "the engine over HTTP or MCP, never by importing it.",
      from: { path: "^apps/web/" },
      to: { path: "^packages/model-engines/" },
    },
    {
      name: "model-engines-do-no-io",
      severity: "error",
      comment:
        "@designiq/model-engines computes, it does not fetch or store (ADR 0010): the use-cases get " +
        "their content read, write and check handed in (BpmnEditIo), so the Live Host's live documents " +
        "and designIQ local's files sit behind the same code. No fs, no subprocess, no network, no " +
        "SQLite in the package. Naming a type is fine.",
      from: { path: "^packages/model-engines/", pathNot: ["(^|/)test/"] },
      to: {
        dependencyTypesNot: ["type-only"],
        path: "^(node:)?(fs|fs/promises|child_process|http|https|http2|net|tls|dns|sqlite)$",
      },
    },
    {
      name: "model-engines-index-starts-no-thread",
      severity: "error",
      comment:
        "@designiq/model-engines' '.' entry starts no thread: the use-cases take the engine handed in " +
        "(BpmnEngineRunner, ChangeRunner). Only the Node entry (src/node.ts), the two worker runners " +
        "(src/bpmn/engine.ts, BpmnEngine; src/worker/runner.ts, WorkerRunner, the registered engines and " +
        "their gate) and their workers (src/bpmn/engine-worker.ts, src/worker/change-worker.ts) touch " +
        "worker_threads, and nothing else in src may import those five: depcruise checks direct edges " +
        "only, so an import of a runner would pull the thread into '.' unseen.",
      from: {
        path: "^packages/model-engines/src/",
        pathNot: [
          "^packages/model-engines/src/(node|bpmn/engine|bpmn/engine-worker|worker/runner|worker/change-worker)\\.ts$",
        ],
      },
      to: {
        dependencyTypesNot: ["type-only"],
        path: [
          "^(node:)?worker_threads$",
          "^packages/model-engines/src/(node|bpmn/engine|bpmn/engine-worker|worker/runner|worker/change-worker)\\.ts$",
        ],
      },
    },
    {
      name: "model-engines-index-loads-no-engine",
      severity: "error",
      comment:
        "@designiq/model-engines' '.' and ./node take the engine registry as an argument (editModel, " +
        "layoutModel) and import no engine: the engines and everything they load (schema models, dmn-moddle, " +
        "the DMN analysis) are the ./engines entry (src/engines.ts), the only module that imports an engine " +
        "folder. Nothing else in src imports engines.ts or an engine folder but the change worker " +
        "(src/worker/change-worker.ts), a thread's entry that WorkerRunner (./node) starts by URL with its " +
        "first task, and nothing in src imports the change worker: depcruise checks direct edges, so an " +
        "import of it would load every engine into ./node unseen. core/, bpmn/, worker/runner.ts, " +
        "index.ts and node.ts stay clear of all three, and of the package that holds Context Map's engine " +
        "(CONTEXT_MAPS_ENTRY: ADR 0011, S1; one-context-map-engine says where it is loaded).",
      from: {
        path: "^packages/model-engines/src/",
        pathNot:
          "^packages/model-engines/src/(engines\\.ts$|worker/change-worker\\.ts$|(board|value-chain|team-topology|dmn)/)",
      },
      to: {
        path: [
          "^packages/model-engines/src/(engines\\.ts$|worker/change-worker\\.ts$|(board|value-chain|team-topology|dmn)/)",
          CONTEXT_MAPS_ENTRY,
        ],
      },
    },
    {
      name: "live-host-loads-no-engines",
      severity: "error",
      comment:
        "The Live Host imports @designiq/model-engines' '.' and ./node only: the model engines of ./engines " +
        "run in designIQ local until the Live Host's own PR gives them a worker (ADR 0010, " +
        "docs/local-designiq-phase-2.md). A request thread of the Live Host must not run them inline, nor the one " +
        "that is a package of its own (Context Map's, CONTEXT_MAPS_ENTRY: ADR 0011, S1).",
      from: { path: "^apps/live-host/" },
      to: { path: ["^packages/model-engines/src/engines\\.ts$", CONTEXT_MAPS_ENTRY] },
    },
    {
      name: "model-engines-stay-host-agnostic",
      severity: "error",
      comment:
        "@designiq/model-engines serves two hosts, the Live Host's /mcp and designIQ local's stdio " +
        "server, so it knows neither: no live document (Yjs, Hocuspocus, live-client), no MCP SDK or " +
        "result shape (mcp-kit, mcp), no modeler, renderer or DOM library, no SPA package. A host " +
        "wires the engine into its own transport.",
      from: { path: "^packages/model-engines/" },
      to: {
        path: [
          "(^|/)node_modules/(yjs|y-protocols|@hocuspocus|@modelcontextprotocol|bpmn-js|dmn-js|diagram-js|react|react-dom|@xyflow)/",
          "(^|/)node_modules/@miragon/[^/]+-renderer/",
          "^packages/(live-client|mcp-kit|mcp|ui-kit|api-client)/",
        ],
      },
    },
    {
      name: "suite-set-imports-nothing-of-designiq",
      severity: "error",
      comment:
        "ADR 0011, S0: the Board, Value Chain and Team Topology engines (SUITE_SET) go to " +
        "Miragon/modeler-suite in S1, copied as they are but for their import paths, and the suite imports nothing " +
        "of designIQ. The kit they build on went first and is a package (@miragon/modeler-operations), Context " +
        "Map's engine next (@miragon/context-maps-operations). So they " +
        "import no workspace package or app (@designiq/*, @miragon/design-iq-*), and of @designiq/model-engines " +
        "only each other: not the gate, the host's types, the change loop, the registry, the worker, BPMN or DMN. " +
        "What designIQ says to them comes in from the host: its tool words " +
        "(ToolWords, `validate` included), its listed models (ModelRefs, content-core's RefContext by structure), " +
        "its rule for a model's file (the Board engine's ModelFiles, @designiq/notations/model-files), its names in the " +
        "catalog text (CatalogNames, core/registry.ts catalogNamesOf) and the validator rules an engine words itself " +
        "(the registry's ownRules). Two imports are let through, each its engine's alone: the Team Topology " +
        "engine's of @designiq/notations/team-topology (TEAM_TOPOLOGY_ENDS), which S1 moves into the schema model " +
        "first (suite-set-team-topology-ends-only), and the Board engine's of the Board's reading by its index " +
        "(BOARD_READING_INDEX), which goes into the same package (suite-set-board-reading-only). Type-only imports " +
        "count.",
      from: { path: SUITE_SET },
      to: {
        path: [
          "^(apps|packages)/",
          "^@designiq/",
          "^@miragon/design-iq-",
          "(^|/)node_modules/(@designiq/|@miragon/design-iq-)",
        ],
        pathNot: [SUITE_SET_IMPORTS, TEAM_TOPOLOGY_ENDS, BOARD_READING_INDEX],
      },
    },
    {
      name: "suite-set-board-reading-only",
      severity: "error",
      comment:
        "The Board's reading (packages/notations/reading/board/) and its engine go into one package of " +
        "Miragon/modeler-suite, so the Board engine and its engine-level tests may import the reading, by its " +
        "index.ts alone: the rule for a model's file both are handed (ModelFiles). The other engines take nothing " +
        "of it.",
      from: {
        path: [SUITE_SET, ENGINE_LEVEL_TESTS],
        pathNot: ["^packages/model-engines/src/board/", "^packages/model-engines/test/engine-board[.-]"],
      },
      to: { path: BOARD_READING_INDEX },
    },
    {
      name: "suite-set-team-topology-ends-only",
      severity: "error",
      comment:
        "The one designIQ import suite-set-imports-nothing-of-designiq lets through, " +
        "@designiq/notations/team-topology (the ends of a Team Topology's interactions, which ADR 0011's S1 moves " +
        "into @miragon/team-topologies-schema-model, decision 6), is the Team Topology engine's alone: the other " +
        "engines take nothing of it.",
      from: { path: SUITE_SET, pathNot: "^packages/model-engines/src/team-topology/" },
      to: { path: TEAM_TOPOLOGY_ENDS },
    },
    {
      name: "engine-level-tests-import-nothing-of-designiq",
      severity: "error",
      comment:
        "ADR 0011, S0: the engine-level tests (ENGINE_LEVEL_TESTS) go to Miragon/modeler-suite with the three " +
        "Miragon engines still here in S1, so they import what those may: no workspace package or app (@designiq/*, with " +
        "http-kit and content-core, @miragon/design-iq-*), and of @designiq/model-engines only what goes with " +
        "them (SUITE_SET, the engines' folders), never the gate, the host's types (core/host-types.ts), the change " +
        "loop, the registry (src/engines.ts), the entries or the worker; of test/ only each other, never " +
        "designIQ's engine kit (engine-kit.ts). The kit and its engine checks are a package " +
        "(@miragon/modeler-operations and its ./conformance). They run " +
        "an engine directly and assert its EngineRefusal (isEngineRefusal) and its goldens; a new model's text is a " +
        "literal, the bytes of designIQ's template, which engine-kit-<notation>.test.ts holds equal to templateFor. " +
        "What designIQ's host adds (the gate, its lint and checks, the AppError `<notation>-edit/<code>`, the " +
        "change loop, the worker runner) stays in engine-kit.ts and engine-kit-<notation>*.test.ts. What the engines " +
        "are let through, their tests are too: @designiq/notations/team-topology (TEAM_TOPOLOGY_ENDS), which S1 " +
        "moves into the schema model first and which engine-level-tests-team-topology-ends-only keeps the Team " +
        "Topology tests' alone, and the Board's reading by its index (BOARD_READING_INDEX), the Board tests' alone " +
        "(suite-set-board-reading-only). Type-only imports count.",
      from: { path: ENGINE_LEVEL_TESTS },
      to: {
        path: [
          "^(apps|packages)/",
          "^@designiq/",
          "^@miragon/design-iq-",
          "(^|/)node_modules/(@designiq/|@miragon/design-iq-)",
        ],
        pathNot: [SUITE_SET, ENGINE_LEVEL_TESTS, TEAM_TOPOLOGY_ENDS, BOARD_READING_INDEX],
      },
    },
    {
      name: "engine-level-tests-team-topology-ends-only",
      severity: "error",
      comment:
        "The one designIQ import engine-level-tests-import-nothing-of-designiq lets through, " +
        "@designiq/notations/team-topology, is the Team Topology engine's tests' alone, as it is the engine's " +
        "(suite-set-team-topology-ends-only).",
      from: { path: ENGINE_LEVEL_TESTS, pathNot: "^packages/model-engines/test/engine-team-topology[.-]" },
      to: { path: TEAM_TOPOLOGY_ENDS },
    },
    {
      name: "reading-set-imports-nothing-of-designiq",
      severity: "error",
      comment:
        "ADR 0011, S1: each notation's reading (packages/notations/reading/<notation>/: extract, derive, findings, " +
        "outline) goes to Miragon/modeler-suite beside its engine, into the notation's operations package (the " +
        "Board's into @miragon/board-operations), copied as it is but for its import paths. The kit the readings " +
        "share (the graph, the derived view, a finding's shape and the outline's shapes of decision 16) is " +
        "@miragon/modeler-operations. So a reading imports no workspace package or app (@designiq/*, " +
        "@miragon/design-iq-*) and of @designiq/notations nothing outside reading/: designIQ's extract.ts and " +
        "derive.ts, the validator's notation modules and designIQ local's outline import it and hand off, never " +
        "the reverse. What only designIQ knows comes in from it: which file is a model, and of which notation " +
        "(ModelFiles, which @designiq/notations/model-files answers). Type-only imports count.",
      from: { path: READING_SET },
      to: {
        path: [
          "^(apps|packages)/",
          "^@designiq/",
          "^@miragon/design-iq-",
          "(^|/)node_modules/(@designiq/|@miragon/design-iq-)",
        ],
        pathNot: [READING_SET],
      },
    },
    {
      name: "reading-set-does-no-io",
      severity: "error",
      comment:
        "A reading turns a model's text into its graph, its view, its findings or its outline and is handed that " +
        "text: it reads no file and runs in a browser as well (the SPA loads the Board's extract and derive), so " +
        "nothing in the reading set imports a Node builtin (fs, node:fs, fs/promises, path, worker_threads, ...). " +
        "Type-only imports are erased and pass.",
      from: { path: READING_SET },
      to: { dependencyTypesNot: ["type-only"], path: "^(node:)?[a-z_/]+$" },
    },
    {
      name: "reading-loads-no-package-where-the-spa-loads-it",
      severity: "error",
      comment:
        "The reading modules derive.ts loads (the SPA's first chunk, rule notations-index-and-derive-stay-browser-safe) " +
        "and the ones designIQ local's domain reads with import no npm package (READING_ZERO_DEP) but the kit's root " +
        "entry (KIT_ENTRY), which has no side effects and loads no schema model and no zod. A schema model there " +
        "would come into the SPA's first chunk. The Board's extract and findings read a board with its schema model " +
        "(@miragon/board-schema-model) and are modules of their own, which extract.ts and the validator import. " +
        "Type-only imports are erased and pass.",
      from: { path: READING_ZERO_DEP },
      to: { dependencyTypesNot: ["type-only"], path: "(^|/)node_modules/", pathNot: [KIT_ENTRY] },
    },
    {
      name: "reading-level-tests-import-nothing-of-designiq",
      severity: "error",
      comment:
        "ADR 0011, S1: the reading-level tests (READING_LEVEL_TESTS, test/reading-<notation>*.ts) go to " +
        "Miragon/modeler-suite with the reading they test, as the engine-level tests go with the engines, so they " +
        "import what it may: the reading set and each other, no workspace package or app (@designiq/*, " +
        "@miragon/design-iq-*) and nothing else of @designiq/notations. They call a reading directly and read the " +
        "files their inputs module declares (test/reading-<notation>-inputs.ts), inside the package. designIQ's own " +
        "tests of the same output through extract.ts and derive.ts (test/<notation>-golden.test.ts) stay. " +
        "Type-only imports count.",
      from: { path: READING_LEVEL_TESTS },
      to: {
        path: [
          "^(apps|packages)/",
          "^@designiq/",
          "^@miragon/design-iq-",
          "(^|/)node_modules/(@designiq/|@miragon/design-iq-)",
        ],
        pathNot: [READING_SET, READING_LEVEL_TESTS],
      },
    },
    {
      name: "one-bpmn-engine",
      severity: "error",
      comment:
        "The BPMN engine (@miragon/bpmn-cli, ADR 0009) is run in ONE place, @designiq/model-engines: " +
        "its worker thread, its validator and its error mapping. A second caller would run the engine " +
        "on the host's event loop again (review M59) and drift from the tool words. Tests may use it " +
        "directly; the Live Host's devDependency shares the package's exact pin (entries.test.ts).",
      from: { path: "^(apps|packages)/", pathNot: ["^packages/model-engines/", "(^|/)test/", "\\.test\\.ts$"] },
      to: { path: "(^|/)node_modules/@miragon/bpmn-cli/" },
    },
    {
      name: "kit-conformance-in-tests-only",
      severity: "error",
      comment:
        "The kit's ./conformance (@miragon/modeler-operations/conformance, ADR 0011, S1: the engine checks, the " +
        "engine-level helpers and the toy engine) asserts with node:assert and is for tests: the engine-level " +
        "tests and designIQ's engine kit run it, and no module of a package or an app loads it.",
      from: { path: "^(apps|packages)/", pathNot: ["(^|/)test/", "\\.test\\.ts$"] },
      to: { path: "(^|/)node_modules/@miragon/modeler-operations/dist/conformance\\." },
    },
    {
      name: "kit-by-its-entries",
      severity: "error",
      comment:
        "The kit (@miragon/modeler-operations) is imported by its two entries, the package and ./conformance, " +
        "never by a file of its dist: a chunk's name changes with every build, and the entries are its API. " +
        "test/contract.test.ts loads the module that defines EngineRefusal a second time, by a URL it computes " +
        "at run time, to stand in for a second copy of the kit.",
      from: { path: "^(apps|packages)/" },
      to: {
        path: "(^|/)node_modules/@miragon/modeler-operations/",
        pathNot: ["(^|/)node_modules/@miragon/modeler-operations/dist/(index|conformance)\\.(js|d\\.ts)$"],
      },
    },
    {
      name: "one-context-map-engine",
      severity: "error",
      comment:
        "Context Map's engine is a package (@miragon/context-maps-operations, ADR 0011, S1), and its root entry is " +
        "imported in TWO places: the engine registry (packages/model-engines/src/engines.ts), which gives the engine " +
        "designIQ's notation id and is run in designIQ local alone, and the validator's Context Map module, which " +
        "words its findings. That entry loads the schema model and zod, so whoever reads a map (notations' " +
        "extract.ts and derive.ts, which the SPA and the MCP server load, and designIQ local's outline) takes " +
        "./reading, which loads neither. The findings have no entry of their own: with the validator the engine's " +
        "code is loaded in the Live Host too, where nothing calls it. Tests may use both entries directly.",
      from: {
        path: "^(apps|packages)/",
        pathNot: [
          "^packages/model-engines/src/engines\\.ts$",
          "^packages/validator/src/notations/context-map\\.ts$",
          "(^|/)test/",
          "\\.test\\.ts$",
        ],
      },
      to: { path: CONTEXT_MAPS_ENTRY },
    },
    {
      name: "operations-by-their-entries",
      severity: "error",
      comment:
        "An operations package (@miragon/context-maps-operations) is imported by its entries, the package and " +
        "./reading, never by a file of its dist, as the kit is (kit-by-its-entries): a chunk's name changes with " +
        "every build, and the entries are its API.",
      from: { path: "^(apps|packages)/" },
      to: {
        path: "(^|/)node_modules/@miragon/context-maps-operations/",
        pathNot: [CONTEXT_MAPS_ENTRY, CONTEXT_MAPS_READING],
      },
    },
    {
      name: "validator-notations-stand-alone",
      severity: "error",
      comment:
        "A notation's module of the validator (packages/validator/src/notations/) checks a model text of " +
        "its own notation and imports no other notation's module, nor what sits above the notations: the " +
        "dispatch (check.ts), the checks of the folder (folder.ts: discovery, duplicate ids, references " +
        "between models), the CLI and the public entry. What they share sits below them (finding.ts, " +
        "xml.ts, dsl.ts, schema.ts) and is held to the same rule, so that a notation's checks can move to " +
        "its operations package alone (ADR 0011, S1). Naming a type is no exception.",
      from: { path: "^packages/validator/src/(notations/|(finding|xml|dsl|schema)\\.ts$)" },
      to: { path: "^packages/validator/src/(notations/|(check|folder|validate|cli)\\.ts$|cli/)" },
    },
    {
      name: "pure-modules-stay-pure",
      severity: "error",
      comment:
        "Unit-testable pure logic: no RUNTIME dependency on I/O builtins. `import type` " +
        "is fine (erased; verbatimModuleSyntax makes it explicit). Transitional list; " +
        "replaced by domain-is-pure once the hexagonal folders land.",
      from: {
        path: ["^apps/live-host/src/domain/"],
      },
      to: {
        dependencyTypesNot: ["type-only"],
        path: "^(node:)?(child_process|fs|fs/promises|http|https|http2|net|tls|dns|sqlite|worker_threads)$",
      },
    },

    /* ── C. frontend rules ─────────────────────────────────────────────── */
    {
      name: "spa-not-to-backend-src",
      severity: "error",
      comment: "SPAs talk to backends over HTTP/WS, never by importing server code.",
      from: { path: "^apps/web/" },
      to: { path: "^apps/(live-host|vscode)/src/" },
    },
    {
      name: "web-markdown-engine-loads-lazily",
      severity: "error",
      comment:
        "ADR 0006: markdown-it, markdown-it-footnote and DOMPurify ship in the Markdown view's own chunk. Only the " +
        "view's modules (MARKDOWN_VIEW) import them, and each other, statically; everything else " +
        "reaches the view through import() (the manifest, notations/markdown/plugin.ts). One " +
        "static import from an eager module would pull the engine into the main bundle with a " +
        "green build. The Markdown source's tooling (MARKDOWN_SOURCE) is held to the same rule: " +
        "it reads the view's own parse, and the manifest's attachSource reaches it through import().",
      from: {
        path: "^apps/web/src/",
        pathNot: [`^apps/web/src/notations/${MARKDOWN_VIEW}\\.ts$`, `^apps/web/src/notations/${MARKDOWN_SOURCE}\\.ts$`],
      },
      to: {
        dynamic: false,
        dependencyTypesNot: ["type-only"],
        path: [
          "(^|/)node_modules/(markdown-it|markdown-it-footnote|dompurify)/",
          `^apps/web/src/notations/${MARKDOWN_VIEW}\\.ts$`,
          `^apps/web/src/notations/${MARKDOWN_SOURCE}\\.ts$`,
          // the SPA's "@/" alias does not resolve in this cruise: match the import as written
          `^@/notations/${MARKDOWN_VIEW}(\\.ts)?$`,
          `^@/notations/${MARKDOWN_SOURCE}(\\.ts)?$`,
        ],
      },
    },
    {
      name: "web-board-engine-loads-lazily",
      severity: "error",
      comment:
        "ADR 0006: the board's canvas (@miragon/board-renderer, React Flow on React) and designIQ's host for it " +
        "(BOARD_HOST: the reference parsing pulls in the XML reader) ship in the board's own chunk. Only " +
        "the host's modules import the renderer, React Flow and each other statically; everything else " +
        "reaches the host through import() (the manifest, notations/board/plugin.ts). One static import " +
        "from an eager module would pull React Flow into the main bundle with a green build. An " +
        "`import type` is erased and free. depcruise does not follow node_modules, so the renderer's own " +
        "lazy parts are its own concern (they load behind import() in its package).",
      from: {
        path: "^apps/web/src/",
        pathNot: `^apps/web/src/notations/${BOARD_HOST}\\.ts$`,
      },
      to: {
        dynamic: false,
        dependencyTypesNot: ["type-only"],
        path: [
          "(^|/)node_modules/(@miragon/board-renderer|@xyflow/react)/",
          `^apps/web/src/notations/${BOARD_HOST}\\.ts$`,
          // the SPA's "@/" alias does not resolve in this cruise: match the import as written
          `^@/notations/${BOARD_HOST}(\\.ts)?$`,
        ],
      },
    },
    {
      name: "widgets-carry-no-board",
      severity: "error",
      comment:
        "There is no board widget: a single-file MCP-App widget would inline React and React Flow. The " +
        "widgets reach neither the board's renderer nor designIQ's host for it, dynamic imports included.",
      from: { path: "^apps/web/src/mcp-app/" },
      to: {
        path: [
          "(^|/)node_modules/(@miragon/board-renderer|@xyflow/react)/",
          "^apps/web/src/notations/board/",
          "^@/notations/board/",
        ],
      },
    },
    {
      name: "mermaid-loads-lazily",
      severity: "error",
      comment:
        "ADR 0006: an editor engine loads behind a dynamic import, never in the eager bundle or " +
        "the repo overview. mermaid is the largest of them, so the web app reaches it only " +
        "through import() (lib/mermaid-render.ts); an `import type` is erased and free.",
      from: { path: "^apps/web/" },
      to: { path: "(^|/)node_modules/mermaid/", dependencyTypesNot: ["type-only"], dynamic: false },
    },
    {
      name: "mermaid-renders-in-its-frame",
      severity: "error",
      comment:
        "Issue 293: mermaid lays a diagram out in the document it runs in, the diagram's images, styles " +
        "and links as written, and sanitizes the SVG only after. So lib/mermaid-render.ts runs in " +
        "the Mermaid frame alone (lib/mermaid-frame-entry.ts, under mermaid-frame.html's policy), " +
        "and the page draws through lib/mermaid-frame.ts. Any other runtime import would draw in " +
        "the page's own document with a green build; an `import type` is erased and free.",
      from: { path: "^apps/web/src/", pathNot: "^apps/web/src/lib/mermaid-frame-entry\\.ts$" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: ["^apps/web/src/lib/mermaid-render\\.ts$", "^@/lib/mermaid-render(\\.ts)?$"],
      },
    },
    {
      name: "mermaid-loads-in-the-renderer-only",
      severity: "error",
      comment:
        "Issue 293, the other half of mermaid-renders-in-its-frame: that rule guards the renderer, " +
        'mermaid-loads-lazily only static imports. An import("mermaid") anywhere else in the app ' +
        "would run mermaid in the page's own document with a green build, so lib/mermaid-render.ts " +
        "is the one module that loads it, dynamic imports included.",
      from: { path: "^apps/web/src/", pathNot: "^apps/web/src/lib/mermaid-render\\.ts$" },
      to: { path: "(^|/)node_modules/mermaid/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "local-widget-engines-load-lazily",
      severity: "error",
      comment:
        "designIQ local's one widget (mcp-app-local.html: local-main.ts, local-kit.ts) carries every engine in " +
        "one single-file bundle and evaluates one when a model of its notation opens: each spec module " +
        "(mcp-app/specs/) is reached through import() in local-kit.ts. Only the Live Host's entries (main.ts, " +
        "dmn-main.ts, miragon-main.ts), the specs, the engines and the modules only a spec imports (dmn-checks.ts, " +
        "legend.ts, todos.ts) import an engine statically. One static import from any other widget module, the " +
        "local entry and the kit included, would evaluate bpmn-js, dmn-js or a renderer at boot with a green " +
        "build. The engine host (engines/host.ts) and the nouns table (specs/nouns.ts) hold no engine. An " +
        "`import type` is erased and free. The rule sees direct imports only (a reachability rule would follow " +
        "the kit's import() too), so its targets also name every module outside mcp-app/ that imports an engine " +
        "statically, itself or through another: the DMN simulation, the SPA's bpmn-js and dmn-js editors and " +
        "their modules, the BPMN diff and the board. A module outside mcp-app/ that comes to import an engine " +
        "joins this list. The SPA's @/ alias does not resolve in this cruise, so its imports are matched as " +
        "written and never followed.",
      from: {
        path: "^apps/web/src/mcp-app/",
        pathNot: [
          "^apps/web/src/mcp-app/(main|dmn-main|miragon-main|dmn-checks|legend|todos)\\.ts$",
          "^apps/web/src/mcp-app/(specs|engines)/",
        ],
      },
      to: {
        dynamic: false,
        dependencyTypesNot: ["type-only"],
        path: [
          "^apps/web/src/mcp-app/(specs|engines)/",
          "^apps/web/src/notations/miragon/(?!index|vendor-css)",
          // outside mcp-app/: the modules that import an engine statically, themselves or through another
          "^apps/web/src/lib/dmn-simulation\\.ts$",
          "^apps/web/src/notations/(bpmn-editor|bpmn-diff|bpmn-color|bpmn-io-menu|dmn-editor)\\.tsx?$",
          "^apps/web/src/notations/(bpmn-sticky|board)/",
          // the SPA's "@/" alias does not resolve in this cruise: match the import as written
          "^@/mcp-app/(specs|engines)/",
          "^@/notations/miragon/(?!index|vendor-css)",
          "^@/lib/dmn-simulation($|\\.)",
          "^@/notations/(bpmn-editor|bpmn-diff|bpmn-color|bpmn-io-menu|dmn-editor)($|\\.)",
          "^@/notations/(bpmn-sticky|board)($|/)",
          "(^|/)node_modules/(bpmn-js[^/]*|dmn-js[^/]*|diagram-js|@emaarco|@miragon/[^/]+-renderer)/",
        ],
        pathNot: ["^apps/web/src/mcp-app/(engines/host|specs/nouns)\\.ts$"],
      },
    },
    {
      name: "local-widget-carries-no-todos",
      severity: "error",
      comment:
        "designIQ local has no tracker: its one widget (local-main.ts on local-kit.ts and the specs) mounts no " +
        "Todos card. The specs (mcp-app/specs/) take the card as an option that only the Live Host's entries " +
        "hand in (main.ts, miragon-main.ts), so todos.ts, which also asks Claude by ui/message to implement a " +
        "todo, and the todo canvases stay out of the local bundle. Any other widget module importing them " +
        "would put them into it with a green build, dead code that sends a message. Dynamic imports count; " +
        "an `import type` is erased and free. A direct rule, not a reachability one: reachability follows " +
        "the erased type-only imports too (bpmn-sticky's toolbar action names the SPA registry's types).",
      from: { path: "^apps/web/src/mcp-app/", pathNot: "^apps/web/src/mcp-app/(main|miragon-main|todos)\\.ts$" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: [
          "^apps/web/src/mcp-app/todos\\.ts$",
          "^apps/web/src/lib/todo-(surface-)?canvas\\.ts$",
          // the SPA's "@/" alias does not resolve in this cruise: match the import as written
          "^@/lib/todo-(surface-)?canvas(\\.ts)?$",
        ],
      },
    },
    {
      name: "widgets-draw-no-mermaid",
      severity: "error",
      comment:
        "Issue 293: the MCP-App widgets draw no Mermaid. A single-file widget has no frame document to " +
        "lay a diagram out in (lib/mermaid-frame.ts), and mermaid in the widget's own document would " +
        "hold a hostile diagram's markup there. A widget that shows Mermaid is a decision of its " +
        "own, not an import.",
      from: { path: "^apps/web/src/mcp-app/" },
      to: {
        path: [
          "(^|/)node_modules/mermaid/",
          "^apps/web/src/lib/mermaid-",
          "^apps/web/src/notations/markdown/",
          "^@/lib/mermaid-",
          "^@/notations/markdown/",
        ],
      },
    },
    {
      name: "monaco-loads-lazily",
      severity: "error",
      comment:
        "ADR 0006, review M41/M47/M65: Monaco (with y-monaco, which binds it to the live text) ships in the " +
        "editor's own chunk. Only the editor's modules (EDITOR_HOST) import it, and each other, statically; " +
        "the router reaches them through import() (lazyRouteComponent). One static import from an eager " +
        "module put all of Monaco, 4.5 MB of script, into the start page with a green build. An " +
        "`import type` is erased and free (the plugins name Monaco's types: its API is handed to them).",
      from: { path: "^apps/web/src/", pathNot: `^apps/web/src/${EDITOR_HOST}\\.tsx?$` },
      to: {
        dynamic: false,
        dependencyTypesNot: ["type-only"],
        path: [
          "(^|/)node_modules/(monaco-editor|y-monaco)/",
          // a worker import (`?worker`) stays unresolved in this cruise: match it as written
          "^(monaco-editor|y-monaco)(/|$)",
          `^apps/web/src/${EDITOR_HOST}\\.tsx?$`,
          // the SPA's "@/" alias does not resolve in this cruise: match the import as written
          // (no quantifier inside a quantified group: the safe-regex check refuses it)
          `^@/${EDITOR_HOST}(\\.ts|\\.tsx)?$`,
        ],
      },
    },
    {
      name: "mermaid-grammar-loads-lazily",
      severity: "error",
      comment:
        "ADR 0006, the way Monaco ships its own languages: lib/monaco-languages.ts registers the " +
        "`mermaid` id up front and reaches the grammar (lib/mermaid-monarch.ts, with the diagram " +
        "types it is built from) only through import(), the first time a ```mermaid fence is " +
        "highlighted. A static import would put it in the main bundle with a green build.",
      from: { path: "^apps/web/src/" },
      to: {
        dynamic: false,
        dependencyTypesNot: ["type-only"],
        path: ["^apps/web/src/lib/mermaid-monarch\\.ts$", "^@/lib/mermaid-monarch(\\.ts)?$"],
      },
    },

    /* ── D. hexagonal layer rules (inert until the folders exist) ──────── */
    {
      name: "domain-is-pure",
      severity: "error",
      comment:
        "domain/ = pure business logic: no I/O builtins, no npm, no outer layers. The npm modules let through are " +
        "the kit's root entry (KIT_ENTRY) and Context Map's reading on it (CONTEXT_MAPS_READING), as pure as the " +
        "domain: designIQ local's outline reads with them.",
      from: { path: "^apps/([^/]+)/src/domain/" },
      to: {
        dependencyTypesNot: ["type-only"],
        pathNot: [KIT_ENTRY, CONTEXT_MAPS_READING],
        path: [
          "^apps/$1/src/(application|adapters|http)/",
          "^apps/$1/src/server\\.ts$",
          "^(node:)?(child_process|fs|fs/promises|http|https|http2|net|tls|dns|sqlite|worker_threads)$",
          "node_modules/",
        ],
      },
    },
    {
      name: "application-no-adapter-impls",
      severity: "error",
      comment: "application/ orchestrates domain + ports; adapter IMPLEMENTATIONS only as types.",
      from: { path: "^apps/([^/]+)/src/application/" },
      to: { path: "^apps/$1/src/(adapters|http)/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "adapters-not-to-http-or-application",
      severity: "error",
      comment: "A driven adapter implements a port; it never reaches into the app's inside.",
      from: { path: "^apps/([^/]+)/src/adapters/" },
      to: { path: "^apps/$1/src/(http|application)/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "adapters-no-cross-vendor",
      severity: "error",
      comment: "adapters/<vendor> stay swappable — no imports between vendor folders.",
      from: { path: "^apps/([^/]+)/src/adapters/([^/]+)/" },
      to: {
        path: "^apps/$1/src/adapters/",
        pathNot: ["^apps/$1/src/adapters/$2/"],
        dependencyTypesNot: ["type-only"], // naming another adapter's TYPE is fine
      },
    },
    {
      name: "ports-are-contracts",
      severity: "error",
      comment: "ports/ holds interfaces (+ inert helpers/fakes): no I/O, no outer layers.",
      from: { path: "^apps/([^/]+)/src/ports/" },
      to: {
        dependencyTypesNot: ["type-only"],
        path: [
          "^apps/$1/src/(adapters|http|application)/",
          "^(node:)?(child_process|fs|fs/promises|http|https|net|tls|dns|sqlite)$",
        ],
      },
    },

    /* ── E. hygiene ────────────────────────────────────────────────────── */
    {
      name: "no-undeclared-deps",
      severity: "warn",
      comment: "Import only what your own package.json declares (shamefully-hoist hides this).",
      from: { path: "^(apps|packages)/" },
      to: {
        dependencyTypes: ["npm-no-pkg", "npm-unknown"],
        pathNot: ["^vscode$", "^@/"],
      },
    },
    {
      name: "no-unresolvable",
      severity: "error",
      comment: "An import that doesn't resolve is broken code or a missing dependency.",
      from: { path: "^(apps|packages)/", pathNot: ["(^|/)test/", "\\.test\\.ts$"] },
      to: { couldNotResolve: true, pathNot: ["^vscode$", "^@/"] },
    },
    {
      name: "no-circular",
      severity: "warn",
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
    },
    {
      name: "no-orphans",
      severity: "info",
      from: {
        orphan: true,
        pathNot: [
          "\\.d\\.ts$",
          "(^|/)test/",
          "\\.test\\.ts$",
          // SPA files import each other via the "@/" tsconfig alias, which this
          // base-tsconfig cruise can't resolve — orphan detection is blind there
          "^apps/web/src/",
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: {
      // NB: scope the dist-exclusion to workspace paths — a bare "(^|/)dist/" also
      // matches node_modules/**/dist/ and silently turns npm imports "unknown".
      path: [
        // the cruise reads no JSON, so no rule sees a JSON import: for the sets that import nothing of designIQ
        // (the rules named -import(s)-nothing-of-designiq), packages/model-engines/test/fence.test.ts reads their
        // files' TypeScript AST for a JSON import and for a relative path out of their package
        "\\.(css|svg|json)$",
        "^(apps|packages)/.*?/dist/",
        "^apps/vscode/(out|\\.vscode-test)/",
        "^apps/beluga/(out|release)/",
      ],
    },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "default"],
      mainFields: ["module", "main", "types"],
      extensions: [".ts", ".tsx", ".d.ts", ".js", ".mjs", ".cjs"],
    },
    moduleSystems: ["es6", "cjs"],
    cache: true,
  },
};
