# ADR 0011. Modeling tools in Miragon/modeler-suite: engines, readings, the local app, BPMN and DMN

- **Status:** accepted (2026-12-18; proposed 2026-12-16, revised 2026-12-17). The user decided D1 to
  D17, D15 by leaving it to Claude ([Decision](#decision)). As the suite's founder, its main author
  and its only code owner (`suite:.github/CODEOWNERS:1-2`), the user also agreed on 2026-12-18 to
  the suite's part, which [Miragon/modeler-suite#755 feat: operations, readings and a local MCP app
  for every modeler, moved from designIQ][ms755] proposes
  ([preconditions](#preconditions-and-open-questions)). What it changes in ADR 0005, 0006, 0009 and
  0010 ([below](#what-this-changes-in-adr-0010-0009-0006-and-0005)) is noted in those ADRs' status
  lines. Stage S0 is merged. Line numbers are those of the commits named under Context; in the files
  S0 changed they have moved since. What was added on 2026-12-18 (decisions 16 and 17, S0's merged
  state, S1's seams and gates, the fence and Dependabot notes under Keeping the copies from
  drifting) cites designIQ `adf9789` and the suite `a4adc98b`. The answers of 2026-12-19 to the
  suite issue's decisions are under [S1](#s1-engines-and-readings-one-notation-at-a-time).
- **Context:** the user's decisions D1 to D17 in a conversation with Claude (2026-12-16 to
  2026-12-18);
  unpublished inventories of the code, three designs, a judged recommendation and its
  verification of the same day, read at designIQ `3d924f7`, Miragon/modeler-suite (the suite)
  `2ccf233` and Miragon/bpmn-modeler `8fe90b3`; the upstream issues named below.
- **Related:** [0003](0003-module-architecture-and-shared-packages.md) (the `pnpm arch` fences,
  retargeted here), [0005](0005-in-process-mcp-and-oidc-resource-server.md) (the Live Host's
  `/mcp`, which becomes designIQ's only MCP server), [0006](0006-notation-plugins-and-structured-doc-shape.md) (the notation
  registry; bpmn-js and dmn-js as the first two plugins),
  [0009](0009-bpmn-editing-through-bpmn-cli.md) (bpmn-cli, which stays the BPMN engine),
  [0010](0010-local-designiq.md) (designIQ local; its decision 8 is widened, and it is
  superseded when S4 retires designIQ local)
- **Evidence:** paths are designIQ's unless they start with `suite:` or `bm:`
  (Miragon/bpmn-modeler). Facts are **verified** in the code at those commits unless marked
  **reported**, **inferred** or **not verified**. Line counts are TypeScript without tests, all
  lines; a count of "code lines" leaves out blank and comment lines, as the suite's lint does.

## Context

**What designIQ has today.** All modeling tools live in this monorepo:

| Piece                                                                                        | Where                                                                                                               | Size (lines)                                                                                    |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Op engines for Context Map, Board, Team Topology, Value Chain, DMN; their kit, gate, worker  | `packages/model-engines/src` (`engines.ts:20-26`)                                                                   | kit 1,510, core 1,501, worker 505; CM 1,610, Board 2,142, TT 3,645, VC 2,688, DMN 5,972         |
| BPMN engine                                                                                  | `@miragon/bpmn-cli` 0.10.0, exact pin (`packages/model-engines/package.json:27`), glue in `src/bpmn` (ADR 0009)     | glue 847                                                                                        |
| Readings: registry, extract, derive, refs, templates, codecs, Team Topology interaction ends | `packages/notations`                                                                                                | 5,687                                                                                           |
| The save gate's content checks, the version token, the atomic replace                        | `packages/content-core`                                                                                             | 375                                                                                             |
| designIQ local: stdio server, Claude Code plugin with guard hook, `.mcpb` (ADR 0010)         | `apps/local`, private, not on npm (`apps/local/package.json:4`)                                                     | `src` 18,037; not counted: `scripts` 1,844 (`build-mcpb.ts` among them), the guard hook's 3,816 |
| The Live Host's `/mcp` (ADR 0005, 0009)                                                      | `apps/live-host/src/http/mcp.ts`                                                                                    |                                                                                                 |
| MCP-App widgets: the Live Host's seven, designIQ local's one                                 | `apps/web/src/mcp-app`; the local one stays under 4,000,000 bytes (`packages/mcp-kit/widgets.ts:103`)               | 17,538                                                                                          |
| Decisions: simulation, analysis, test cases, gate                                            | `@designiq/decisions`, private (`packages/decisions/package.json:4`), on `@emaarco/dmn-js-simulation` 0.8.0 (`:25`) | 7,841                                                                                           |
| Platform validator, bin `designiq-validate`                                                  | `@miragon/design-iq-validator`; content repos and five skills run `npx @miragon/design-iq-validator@5`              | `validate.ts` 1,903                                                                             |
| BPMN and DMN canvases                                                                        | bpmn-js 18.33.1 and dmn-js 18.1.0, used directly (`apps/web/package.json:41`, `:46`; ADR 0006 decision 5)           |                                                                                                 |

**What the suite and Miragon/bpmn-modeler have.**

- **The suite** holds seven notations and the board on `@miragon/modeler-api` 2.0.0, the contract
  designIQ's web client already hosts, its conformance kit included (`apps/web/package.json:29`,
  `apps/web/test/browser/miragon-conformance.browser.test.ts`). Its stated purpose is "Strategy
  and architecture diagrams as plain text, right next to your code" (`suite:README.md:6`). It has
  no MCP server, op catalog or engine package; `suite:packages` holds `api`, `confluence`, `shell`.
- **Confluence's Rovo tools** `list-models`, `get-model` and `save-model`
  (`suite:extensions/confluence/manifest.yml:180-236`) sit on a notation-free core,
  `@miragon/modeler-confluence`, private at 0.0.0 (`suite:packages/confluence/package.json:2-4`),
  and a `ConfluenceNotation` per modeler (`suite:packages/confluence/src/core/notation.ts:8-23`).
  `get` returns the model's whole text (`suite:packages/confluence/src/server/model-tools.ts:60-75`);
  "a text that leaves out most of a model deletes it" (`suite:packages/confluence/README.md:66`).
  Tracked in [Miragon/modeler-suite#724 feat(confluence): Miragon Modeler for Confluence, an
  Atlassian Forge app for all modelers][ms724].
- **The suite's Claude plugins** are five skill plugins: four per modeler (Wardley Maps, Event
  Storming, Team Topologies, Business Model Canvas) and `modeler-kit` with the new-modeler skill
  (`suite:CLAUDE.md:266-270`; `modeler-kit` at `suite:.claude-plugin/marketplace.json:11-22`); Value
  Chain has a project skill only (`suite:CLAUDE.md:271`). None has an MCP server or a hook. Their skills tell Claude to write the
  file itself, also in "Miragon AI Design" (`suite:CLAUDE.md:272-274`), which designIQ local's
  guard denies inside a content repository (`apps/local/plugin/hooks/guard.mjs:8-10`).
- **The board's BPMN adapter** (`suite:modelers/board/apps/editors/src/bpmn/collaborative-bpmn.ts`,
  569 lines) implements the contract on `@miragon/bpmn-modeler` 1.13.0
  (`suite:modelers/board/apps/editors/package.json:24`), opens a text without platform metadata
  as Camunda 7 (`collaborative-bpmn.ts:23-24`) and carries ten pinned conformance skips
  (`suite:modelers/board/CLAUDE.md:135-137`).
- **Miragon/bpmn-modeler** publishes `@miragon/bpmn-modeler` 1.15.1 (with `./design` and
  `./viewer`) and `@miragon/dmn-modeler` 0.12.0, both Apache-2.0
  (`bm:packages/bpmn-modeler/package.json:4-5`, `:56-63`;
  `bm:packages/dmn-modeler/package.json:4-5`).
  The DMN modeler has a built-in simulation on `@emaarco/dmn-js-simulation` 0.7.0
  (`bm:packages/dmn-modeler/package.json:65`); designIQ's DRD walk depends on 0.8.0
  ([#590 fix(decisions): the DRD loop reads a string as its column's type as dmn-js-simulation
  0.8.0 does][pr590]). [Miragon/bpmn-modeler#2008 [Epic] Collaborative BPMN modelling: VS Code
  with designIQ, and the modeler-api contract][bm2008] plans its own contract adapter in Stage B
  ("Editor first, viewer directly after. Then designIQ is offered the switch.");
  [Miragon/bpmn-modeler#3100 [Epic] Collaborative DMN modelling][bm3100] is "Deferred until
  #2008 Stage A is closed" (its words).

**The duplication found.**

| What                                        | designIQ                                                                                                                                                                                                                                                                              | The suite                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.storm` parsers (two)                      | its own in `packages/notations/extract.ts:746-959`, ids held to the canvas's by `storm-ids.test.ts`; the validator reads with the DSL (`packages/validator/src/validate.ts:49`)                                                                                                       | `@miragon/event-storming-dsl`, whose `IdAllocator` is not exported                                                                                                                                                                                                                                           |
| Team Topology interactions (three readings) | `interactionEnds`: seated or corridor, the lower team is the provider (`packages/notations/team-topology.ts:341`)                                                                                                                                                                     | plain overlap (`suite:modelers/team-topologies/apps/confluence/src/topology-reading.ts:52-63`); overlap minus containing teams (`suite:modelers/team-topologies/plugins/team-topologies-modeler/skills/tt-format/scripts/check.mjs:515-521`)                                                                 |
| Outline formats (two)                       | a header line, element ids, views and a byte budget (`apps/local/src/domain/outline/types.ts`)                                                                                                                                                                                        | Markdown sections without ids (`suite:packages/confluence/src/core/model-outline.ts`)                                                                                                                                                                                                                        |
| Finding codes and severities                | rule ids; DSL findings sorted by regexes on English messages (`packages/validator/src/validate.ts:937-965`); DSL findings are WARN (`:1015`, `:1026`), Context Map semantic findings WARN (`:1211`), a Context Map schema failure ERROR (`:1207` through `schemaError`, `:1114-1117`) | `ParseDiagnostic` is `{line, message, text}` without a code (`suite:modelers/wardley-maps/packages/dsl/src/parser.ts:346-350`, `suite:modelers/event-storming/packages/dsl/src/parser.ts:97-101`); Confluence refuses a save on any finding (`suite:packages/confluence/src/core/agent-model-save.ts:36-37`) |
| Templates                                   | written by hand (`packages/notations/templates.ts:113-159`); only the board's comes from upstream (`:12`)                                                                                                                                                                             | the schema models' serializers                                                                                                                                                                                                                                                                               |
| Suffixes                                    | `.cm.json` and `.vc.json` only (`packages/notations/index.ts:137`, `:153`)                                                                                                                                                                                                            | also `.cm` and `.vc` (`suite:modelers/board/apps/editors/src/suffixes.ts:19-20`)                                                                                                                                                                                                                             |
| Notation ids                                | `context-map`, `team-topology`                                                                                                                                                                                                                                                        | `context-maps`, `team-topologies` (`suite:modelers/context-maps/packages/renderer/src/collaborative/CollaborativeContextMaps.ts:29`, `suite:modelers/team-topologies/packages/renderer/src/collaborative/CollaborativeTeamTopologies.ts:36`)                                                                 |

**What designIQ had decided.** ADR 0010 decision 8: "the engines go to a new
`packages/model-engines` and, once real sessions settle the op vocabulary, to
Miragon/modeler-suite (2026-12-03)" (`docs/adr/0010-local-designiq.md:249-250`). E21 (c) ported
the VcLayouter and the board helpers "now, with no issue upstream: the user expects the model
engines to move into Miragon/modeler-suite soon, and the port with them (2026-12-09)" (`:329-331`).
A recommendation of 2026-12-16 moved only the engines and kept the MCP layer and designIQ local
here; the user widened the move the same day (decisions 8 and 9) and on 2026-12-17 split the two
products: the local app is the suite's alone, and designIQ's MCP is a web server of its own server
(decisions 8 and 14).

**What the Live Host's `/mcp` offers today.** Operations for BPMN only (`get_process_outline`,
`edit_process`, `layout_process`), the decision tools, todos, presence, repositories and changes;
every other notation is read and saved as a whole text (`get_model_content`, `save_model_content`;
the tool names in `apps/live-host/src/http/mcp.ts`). The engines of designIQ local are not on it:
ADR 0010 left "the generic tools on the Live Host" for a pull request of their own
(`docs/adr/0010-local-designiq.md:349`).

## Decision

Decisions 1 to 17 are the user's D1 to D17. Decisions 1 to 13 were decided on 2026-12-16;
decisions 2 and 8 were restated and decision 14 added on 2026-12-17; decision 15 was decided on
2026-12-18 by Claude, to whom the user left it, as what decision 14 implies; decisions 16 and 17
were added on 2026-12-18.

1. **The dependency rule: designIQ depends on the suite, never the reverse.** The AI and MCP
   tooling of the modelers and the local app live in Miragon/modeler-suite. No `@designiq/*`
   package appears anywhere in the suite. "Never the reverse" covers designIQ's packages published
   under `@miragon` too (`@miragon/design-iq-validator`, `@miragon/design-iq-mcp`,
   `@miragon/design-iq-local`): code that moves imports the validator today
   (`packages/model-engines/src/core/gate.ts:39`, `core/findings.ts:13`, `bpmn/validator.ts:8`,
   `bpmn/edit.ts:32`; `packages/content-core/src/index.ts:29`).
2. **The suite defines the contracts; designIQ plugs in.** A notation contract for tools (codec,
   template, reading, engine, an optional text lane and a widget spec), tool modules that take the
   store and the transport as ports, and ports for the folder rule, the checks and extra tools per
   notation. designIQ is a host of them, as it is of `@miragon/modeler-api` today. The same tool
   modules run in the suite app (stdio, a folder on disk) and in designIQ's server (HTTP, its
   repositories and live rooms).
3. **Engines: a notation-free kit plus one operations package per modeler.**
   `@miragon/modeler-operations` (`suite:packages/operations`, with `./conformance`) and
   `@miragon/<modeler>-operations` under `suite:modelers/<modeler>/packages/operations`. The user is code owner of these packages, as the user is of the whole suite today
   (`suite:.github/CODEOWNERS:1-2`); the lasting terms come with [Miragon/modeler-suite#327][ms327].
4. **The reading side moves with the engines:** outline, extract and findings per notation.
5. **Start now, without a behaviour change:** the seam is cut in designIQ (the engines and their
   kit import nothing of designIQ), the per-engine tests assert `EngineRefusal` codes, the missing
   goldens are added (the board; the Context Map and Team Topology layout modes), Team Topology
   goes from 0.23.0 to 0.24.1, the suite issue is filed and the small suite enablers land (stage
   S0). Each notation moves only after its check of [section 9][plan9] passed: Context Map after
   N1, Board after N2, Value Chain after N3, Team Topology after N4; N7 before the first swap. N0,
   N5, N6 and N8 do not touch code that moves.
6. **Team Topology interaction ends: designIQ's rule becomes canonical** (seated or corridor, the
   lower team is the provider) and moves into `@miragon/team-topologies-schema-model`; the
   suite's Confluence reading and the `tt-format` checker follow it. A team drawn around others (a
   platform grouping) is no party to an interaction over it and a team inside it, as the checker
   has read it all along (2026-12-28, put into designIQ's rule before the move).
7. **Upstream uses the suite's notation ids** (`context-maps`, `team-topologies`; `value-chain`
   is the same). designIQ maps them by registry key, so its refusal codes
   (`<id>-edit/<code>`, E13 of ADR 0010) and catalog texts stay byte-identical.
8. **The local app is the suite's alone:** one stdio MCP server with the modeler widget for
   Claude Code and Claude Desktop, for the suite's notations, shown to users as "Miragon Design".
   It carries no designIQ plug-ins: no `designiq.yml`, no Markdown or Mermaid, no designIQ
   validator rules. designIQ local is retired once the suite app covers its notations (S4); until
   then it runs on the suite's parts as they arrive.
9. **BPMN and DMN become suite notations**, so the suite holds every modeling tool and designIQ is
   the collaboration platform on top. Their modelers are Miragon's own, `@miragon/bpmn-modeler`
   and `@miragon/dmn-modeler` from Miragon/bpmn-modeler, never bpmn-js or dmn-js directly. BPMN's
   engine stays `@miragon/bpmn-cli`.
10. **The `@miragon/modeler-api` adapters for both modelers live in the suite first** (the
    board's BPMN adapter is the start) and move into Miragon/bpmn-modeler in a second step.
11. **designIQ's web client switches to the Miragon BPMN and DMN modelers too**, after
    [Miragon/bpmn-modeler#2957 [Feature] Restyle the BPMN and DMN modelers to the Miragon design
    system][bm2957] and [Miragon/bpmn-modeler#3100 [Epic] Collaborative DMN modelling][bm3100].
12. **`@designiq/decisions` moves to the suite first**, later probably next to
    `@miragon/dmn-modeler` in Miragon/bpmn-modeler, whose DMN side has only the UI simulation and
    an unpublished structural diff (`bm:libs/dmn-diff`) and whose
    [Miragon/bpmn-modeler#1567 [Feature] Add DMN linting (dmnlint) on par with bpmnlint][bm1567]
    is open. If that repository's maintainers agree early, it moves there directly.
13. **No separate suite MCP product beside this:** the suite's local app is the MCP product.
14. **designIQ's MCP is a web server of the designIQ server only.** designIQ packages the suite's
    tool modules into an MCP server of its own, which only the Live Host offers, over HTTP at
    `/mcp`, beside designIQ's own tools (repositories, live rooms, presence, todos, release as a
    pull request, Markdown, the platform validator). designIQ ships no local MCP product.
15. **`@miragon/design-iq-mcp` (`packages/mcp`) retires with designIQ local in S4.** It is a
    local MCP server too (read-only, on a checkout, over stdio and HTTP), so decision 14 ends it.
    It stays published and unchanged until the suite app reads a folder of the suite's notations
    locally (S3) and designIQ local goes (S4); then it is deprecated on npm, the docs that name it
    (`docs/getting-started.md:31`, `README.md`, CLAUDE.md's map) point to Miragon Design for a
    local folder and to the Live Host's `/mcp` for designIQ, and the package leaves the workspace
    with designIQ's next major.
16. **The outline's shapes go into the kit in S1.** An operations package's reading returns the
    shape designIQ local's outline draws today: `GraphModel`, `Item` and `Link`, with the
    `BlockSpec` and `DslLine` that `GraphModel` names (`apps/local/src/domain/outline/graph.ts:36-104`),
    `ITEM_TEXT_CAP` (`outline/types.ts:16`), `cut` with its mark (`outline/budget.ts:10`, `:108`)
    and `ELEMENT_TEXT_CAP` (`budget.ts:13`), which the Wardley and Event Storming outlines import.
    They move into `@miragon/modeler-operations` with the first reading, so each notation's
    outline (`outline/graph-notations.ts`) moves with its engine (decision 4); with the reading's
    `ModelGraph` types (`@designiq/notations/extract`, S1's reading seam) and `interactionMode`
    (`@designiq/notations/team-topology`, decision 6) moved as well, it imports nothing of
    designIQ. The rest of the outline (the views, the budget, `json-error`) stays for the server
    core in S2. The kit already exports a `cut` of its own
    (`packages/model-engines/src/kit/report.ts:21`), with the same cap of 120 (`NAME_CAP`, `:9`)
    but turning control characters into spaces (`:23`), so one of the two is renamed. Since
    [#616][pr616] the shapes sit in a reading kit (`packages/notations/reading/kit/`), which goes
    into `@miragon/modeler-operations` with the engine kit; there the outline's cut is `cutText`
    (`reading/kit/outline.ts:27`), which designIQ local's `budget.ts` re-exports as `cut`
    (`apps/local/src/domain/outline/budget.ts:13`). The first reading needed more of the kit than
    the shapes: `NotationOutline`, `str`, `idOf` and `titleOf` (`reading/kit/outline.ts:103-117`),
    the derived view (`DerivedView` and `counted`, `reading/kit/derive.ts`), a finding's shape
    (`ReadingFinding`, `reading/kit/findings.ts`) and the graph types (`reading/kit/graph.ts`).
    The validator's `SchemaIssue` and `issuePath` (`packages/validator/src/schema.ts:9-22`) stay
    in designIQ: a reading's finding carries the schema model's message and path as data, and the
    host words them.
17. **New models take their text from the suite's `newModelText`,** a deliberate exception to
    decision 5's "without a behaviour change". The suite writes a title more strictly than
    designIQ's templates (`packages/notations/templates.ts:113-159`): runs of white space,
    no-break spaces, C1 controls and lone surrogates become one space or go, and Wardley Maps and
    Event Storming write the comment markers with U+2215 (`//` as `∕∕` unless it follows a `:`,
    `/*` as `∕*`). A new file with such a title therefore differs, which new template goldens
    record; stored files do not change. The escape also mends a fault of designIQ's own Wardley
    and Event Storming templates (`templates.ts:113-115`, `:134-136`): a map or an Event Storming
    board titled `Orders // Returns` reads back as `Orders`, in designIQ's readings and on the
    canvas alike.

Everything from here to the end of this section (the target architecture, the ports, the cut
list, the stages and how the copies are kept from drifting) is the plan this ADR accepts. Working names and pull request titles may change as each stage is
cut, and so may the estimates under Consequences; the stages' gates do not.

**How the stages read decision 5.** Its last sentence holds for the engines of S1. With decisions
8 and 9 more code moves, and three of those checks then touch it: N0 (a modeler open while Claude
edits, `docs/local-designiq-phase-2.md:1951`) and N8 (the guard in Claude Code, `:2046`) check
the widget and the guard that move in S3, N5 and N6 the DMN engine that moves in S4. They become
gates of those stages.

### Target architecture

| Layer                         | Repository, path                                                            | Package (names other than D3's are working names)                | Holds                                                                                                                                                                                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Notation packages per modeler | suite `modelers/<m>/packages/{schema-model,dsl,renderer}` (exist)           | `@miragon/<m>-schema-model`, `-dsl`, `-renderer`                 | formats, parsers, canvases; gain `newModelText`, diagnostic codes, source maps, interaction ends                                                                                                                                                                               |
| Operations and reading        | suite `modelers/<m>/packages/operations`                                    | `@miragon/<m>-operations`                                        | the op engine and layout modes; the reading (graph, outline items with ids, findings with code, severity and line, summary); the notation's member of the contract                                                                                                             |
| Kit                           | suite `packages/operations`                                                 | `@miragon/modeler-operations`, `./conformance`                   | engine contract, `EngineRefusal` with a `Symbol.for` brand, op, address, geometry and report helpers, catalog text, the outline's shapes (decision 16), the engine conformance kit                                                                                             |
| Notation contract             | suite, a `./notation` entry of the kit or a package of its own (open)       | none yet                                                         | `ModelNotation` (D2) and a registry built from a list                                                                                                                                                                                                                          |
| Server core                   | suite `packages/<core>`                                                     | working name `@miragon/modeler-mcp`                              | the tool modules over a store port and a transport port; gate order; change loop; worker runner; for the app a folder store (path gate, lock, compare-and-set, atomic replace) and stdio; `./protocol` for widgets. designIQ binds the same modules to HTTP and its live rooms |
| Widget host                   | suite, `./widget` of the core or a package of its own (open)                | none yet                                                         | the suite app's one widget as an `IdeEditorHost` of `@miragon/modeler-shell/ide`, on the shell's chrome; no live sync, todos or presence                                                                                                                                       |
| App                           | suite `extensions/<app>`                                                    | working name `@miragon/design`, a bin, a plugin, a `.mcpb`       | Miragon Design, one app for every suite notation, with no designIQ plug-ins; its own folder rule, guard hook and skill                                                                                                                                                         |
| BPMN and DMN (from S4)        | suite `modelers/bpmn`, `modelers/dmn`; adapters later in bpmn-modeler (D10) | `@miragon/bpmn-operations`, `@miragon/dmn-operations`, decisions | bpmn-cli glue; the DMN engine; decisions; the contract adapters on the Miragon modelers                                                                                                                                                                                        |

**What designIQ keeps:** the Live Host (rooms, REST, auth, multi-repo, release as a pull request)
and on it designIQ's one MCP server, `/mcp` over HTTP, composed of the suite's tool modules and
designIQ's own tools (decision 14), the web client, `@designiq/live-client`, the VS Code extension, the `designiq.yml`
contract, the platform validator and its CLI as a composition of suite findings and designIQ's
own rules, `packages/mcp` until S4 (decision 15), designIQ's widget chrome and lifecycle (about 11,400 lines of
`apps/web/src/mcp-app`, reported), which the Live Host's seven widgets keep running on
(`packages/mcp-kit/widgets.ts:58-87`), and designIQ's notations and features without a suite
counterpart (Markdown, Mermaid, the BPMN stickies, todos, presence).

### Ports designIQ plugs into

| Port                     | What the suite asks                                                                        | designIQ's part                                                                                                                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store                    | list models; read a text with its version; save against a base version, refused when stale | the Live Host's repositories and live rooms; the suite app has a folder store, and Confluence's `ModelRepository` has the same shape (`suite:packages/confluence/src/core/ports.ts:7-16`)                                                |
| Transport                | how the tools reach a client                                                               | Streamable HTTP at the Live Host's `/mcp` with its OIDC resource server (ADR 0005); the suite app uses stdio                                                                                                                             |
| Folder rule              | where the models are; how a model is found and a reference resolves                        | `designiq.yml` (legacy `bpmiq.yml`, `packages/notations/content.ts:36-171`) on designIQ's server; a model id is its file stem. The suite app has its own rule                                                                            |
| Checks                   | the gate's check step and `validate`                                                       | `checkModel` (`packages/validator/src/validate.ts:1297`), rule ids `<designIQ id>/<code>`; the gate's mode `lint: "block"` or `"warn"` is the host's (`packages/content-core/src/index.ts:122`, `model-engines/src/core/contract.ts:18`) |
| Extra tools per notation | more tools on the same server                                                              | on designIQ's server: the decision tools (until S4, when decisions moves), Markdown's text lane, todos, presence, repositories and changes                                                                                               |
| Ids and words            | a host id per suite id; tool names                                                         | the registry key map (D7); the `open_*` names, which `packages/contracts/src/mcp-app.ts:13-20` derives from the id, pinned to today's (from the suite ids they would read `open_context_maps_modeler`, `open_team_topologies_modeler`)   |

There is no widget port. The suite app's widget carries no designIQ code (decision 8), and the
Live Host's seven widgets stay designIQ's own chrome with live binding, todos, presence, the
conflict card and "Open in designIQ". designIQ's additions to a modeler's mount (the BPMN sticky
module and colour picker, the DMN Checks card) stay in those widgets and in the web client.

### Cut list

| designIQ module                                                                                                                                                                                                                                                                                                                 | Target (repository: package)                                                                                                                 | Stage                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `model-engines/src/kit`, `core/contract.ts` (without the host's types since [#614][pr614]), `core/catalog.ts`, `core/fields.ts`; the engine checks `test/kit-conformance.ts` and the toy engine `test/kit-toy.ts` with its fixture; the reading kit `packages/notations/reading/kit/` with the outline's shapes (decision 16)   | suite: `@miragon/modeler-operations`, `./conformance`                                                                                        | S1                        |
| `model-engines/src/context-map`; its reading `packages/notations/reading/context-map/` (extract, derive, findings, outline; since [#616][pr616])                                                                                                                                                                                | suite: `@miragon/context-maps-operations`                                                                                                    | S1, after N1              |
| `model-engines/src/board`; its reading `packages/notations/reading/board/` (extract, derive, findings, outline)                                                                                                                                                                                                                 | suite: `@miragon/board-operations`                                                                                                           | S1, after N2              |
| `model-engines/src/value-chain`, its VcLayouter port; its reading `packages/notations/reading/value-chain/` (extract, derive, findings, outline)                                                                                                                                                                                | suite: `@miragon/value-chain-operations`                                                                                                     | S1, after N3              |
| `packages/notations/team-topology.ts` (`interactionEnds`, `facing`)                                                                                                                                                                                                                                                             | suite: `@miragon/team-topologies-schema-model`                                                                                               | S1, before the TT engine  |
| `model-engines/src/team-topology`; its reading `packages/notations/reading/team-topology/` (extract, derive, findings, outline)                                                                                                                                                                                                 | suite: `@miragon/team-topologies-operations`                                                                                                 | S1, after N4              |
| Wardley and Event Storming readings (`packages/notations/extract.ts:616-659`, `:746-959`; `apps/local/src/domain/outline/{wardley,event-storming,dsl}.ts`; derive's `STORM_STICKY_KINDS`, which `outline/event-storming.ts:8` imports)                                                                                          | suite: `@miragon/{wardley,event-storming}-operations`, reading only                                                                          | S1, last                  |
| The engine goldens (`packages/model-engines/test/fixtures/engine-out/`) and their browser round trip into the renderers (`apps/web/test/browser/engine-output.browser.test.ts:41-44`); the engine-level tests' inputs (`test/fixtures/engine-in/<notation>/`, since [#615][pr615])                                              | suite: with each operations package; designIQ's test drops a notation once the suite opens them in the renderer                              | S1, S4                    |
| Templates per notation (`packages/notations/templates.ts:113-159`)                                                                                                                                                                                                                                                              | suite: `newModelText` per schema model (Wardley Maps and Event Storming: the DSL package)                                                    | S0, used from S1          |
| The registry core and dispatch tables of `packages/notations` (extract, derive, refs, templates, codecs); `notations/graph.ts` (the flow analyses `packages/mcp` and designIQ local use)                                                                                                                                        | suite: the notation contract; `@designiq/notations` becomes a façade                                                                         | S2                        |
| `content-core` (`baseVersionOf`, the size cap, the gate skeleton, `./replace`); the scan, walk and link guards of `notations/content.ts`; `notations/paths.ts`                                                                                                                                                                  | suite: the server core                                                                                                                       | S2                        |
| `model-engines/src/core/{gate,change,dispatch,registry,runner,findings,behaviour,graph-ids,host-types}.ts`, `src/worker`; the host checks `test/engine-kit.ts`                                                                                                                                                                  | suite: the server core, the checks as a port                                                                                                 | S2                        |
| The generic parts of `apps/local/src/{mcp,adapters/fs}`, `domain/outline/{outline,graph,budget,types,json-error}.ts` less the shapes decision 16 moves in S1, `domain/text-edit`                                                                                                                                                | suite: the server core (S2), the app (S3)                                                                                                    | S2, S3                    |
| `mcp-kit`'s widget-side half, `json-bytes`, `testing`; `contracts`' `modeler.ts`, `mcp-app.ts` and the app-only wire                                                                                                                                                                                                            | suite: the server core's `./protocol`                                                                                                        | S2                        |
| designIQ local's widget: the local-only part of `apps/web/src/mcp-app` (`core/{change-probe,local,modeler-memory,models-actions,open-gate,origin,restore,switch,tree}.ts`, `chrome/{origin,empty-card,visibility}.ts`, `models-panel.ts`, `local-kit.ts`, `local-main.ts` and their CSS: 3,517 lines)                           | suite: the widget host, on the shell's chrome                                                                                                | S3                        |
| The model tools of the Live Host's `/mcp` (`get_model_content`, `save_model_content`, the BPMN tools `get_process_outline`, `edit_process`, `layout_process`, the decision tools)                                                                                                                                               | stay, rebuilt on the suite's tool modules over a store of the Live Host's rooms: outlines, operations and layout for every notation          | S2                        |
| `apps/local` as a whole                                                                                                                                                                                                                                                                                                         | retired; its users move to Miragon Design                                                                                                    | S4                        |
| `apps/local/plugin` (the guard hook and the `designiq-local` skill), `scripts/build-mcpb.ts`                                                                                                                                                                                                                                    | suite: the app; copied and generalised to the suite's notations and folder rule, leaving designIQ's notation table and `designiq.yml` behind | S3                        |
| `model-engines/src/bpmn` (catalog text, wording, findings mapping); the BPMN reading, `bpmn-kinds.ts`, `xml-losses.ts`; the BPMN checks                                                                                                                                                                                         | suite: `@miragon/bpmn-operations` on bpmn-cli                                                                                                | S4                        |
| `packages/decisions` with the DMN parse it needs                                                                                                                                                                                                                                                                                | suite: a decisions package under `modelers/dmn`; later bpmn-modeler                                                                          | S4, before the DMN engine |
| `model-engines/src/dmn`; the DMN reading and checks; `apps/local/src/domain/outline/dmn.ts`                                                                                                                                                                                                                                     | suite: `@miragon/dmn-operations`                                                                                                             | S4, after N5 and N6       |
| The board's BPMN adapter (suite) and a new DMN adapter                                                                                                                                                                                                                                                                          | suite: adapter packages; later bpmn-modeler                                                                                                  | S4; later                 |
| The BPMN and DMN mounts of `apps/web`; `packages/live-client/src/bpmn-sync.ts`, `dmn-sync.ts`                                                                                                                                                                                                                                   | stay; switch to the Miragon modelers                                                                                                         | S5                        |
| `designiq.yml` and the CLI bootstrap (`notations/cli.ts`), `notations/elements.ts` (todo anchors), `notations/retarget.ts` (renames, for now: see the folder checks below), Markdown, Mermaid, `bpmn-sticky.ts`, `counts.ts`, todos, designIQ's widget chrome and the Live Host's widget list, `mcp-kit`'s HTTP codec and mount | stay in designIQ                                                                                                                             | none                      |

### Stages

Each stage ends with something that pays off even if the program stops there. S0 cut the seam for S1's engines; S1, S2, S3 and S4 each start with designIQ pull requests that
cut the seam for that stage's set, behind a fence like S0's, before the suite copies it, so that no copy carries `@designiq/*`
into the suite.

#### S0. The seam and the enablers (merged 2026-12-18)

Gate: CI only. Every designIQ pull request changes no behaviour: the engine goldens
(`packages/model-engines/test/fixtures/engine-out/`) and the browser round trip stay
byte-identical.

| Repository | Pull request                                                                            | What it does                                                                                                                                                                                                                                                                                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| designIQ   | `refactor(model-engines): the Miragon engines and their kit import nothing of designIQ` | a copy of `processIdFromName`; a structural `ModelRefs`; a board files factory; a host word for "validate" (`packages/model-engines/src/context-map/read.ts:20` and three more); noun and refusal prefix from the host (`src/core/catalog.ts:49-52`); `isEngineRefusal`; `ownRules` into the registry (`src/context-map/ops.ts:238`); a fence that forbids `@designiq/*` there |
| designIQ   | `test(model-engines): the engine tests assert EngineRefusal codes`                      | today they assert `AppError` codes through the gate (`packages/model-engines/test/engine-kit-context-map.test.ts:300-303`) and take designIQ's templates; about 12,000 lines of tests of the four engines and the kit                                                                                                                                                          |
| designIQ   | `test(model-engines): goldens for the board and the layout modes`                       | the board has none, Context Map and Team Topology none for `tidy`, `redraw` and `repair`                                                                                                                                                                                                                                                                                       |
| designIQ   | `chore(deps): Team Topology family 0.23.0 to 0.24.1`                                    | the pin sits in four files: `packages/model-engines/package.json:30`, `packages/notations/package.json:46`, `packages/validator/package.json:56` and the renderer's in `apps/web/package.json:31`; the suite is at 0.24.1                                                                                                                                                      |
| designIQ   | `refactor(validator): a module per notation, the folder checks and the CLI`             | splits `validate.ts` behind a fence; a golden CLI report (text and JSON, with and without `--decisions` and `--sanitize`) and every rule id pinned                                                                                                                                                                                                                             |
| suite      | the suite issue, [#755][ms755]                                                          | ownership (D3), names, ids (D7), the interaction-end rule (D6), moved as measured, the release cascade, the app's folder rule                                                                                                                                                                                                                                                  |
| suite      | `feat(wardley-maps)`, `feat(event-storming)`: diagnostic codes, source maps, ids        | a `code` on `ParseDiagnostic`; the Wardley source map and the Event Storming `IdAllocator` exported                                                                                                                                                                                                                                                                            |
| suite      | `feat(<modeler>): newModelText` per schema model; `feat(board)`: the board constants    | as `newBoardText` already is; the board's placement constants into `board-schema-model`                                                                                                                                                                                                                                                                                        |
| suite      | `docs(team-topologies): tt-format names the host`                                       | `suite:modelers/team-topologies/plugins/team-topologies-modeler/skills/tt-format/SKILL.md:192-193` names `save_model_content`, which designIQ local registers app-only                                                                                                                                                                                                         |

Pays off: designIQ's engines can be proven copies; the validator can read codes instead of
regexes; templates can come from upstream; the Team Topology pin is current.

Merged on 2026-12-18: in designIQ the goldens [#602][pr602], the seam [#603][pr603], the
engine-level tests [#604][pr604], Team Topology 0.24.1 [#605][pr605], the validator split
[#606][pr606] and a fix of `@designiq/decisions` the split's goldens found, [#607][pr607] (a
decision without an id crashed the analysis); in the suite the Wardley Maps and Event Storming
diagnostic codes [#756][ms756] and [#757][ms757], one grammar for the finding codes of every modeler, `<subject>-<problem>`, which C4's released
codes join only with a breaking release (`suite:CONTRIBUTING.md`, "Finding codes"), `newModelText` [#758][ms758],
the board's placement constants [#759][ms759], which the board's rule "moved as measured" now
names as its sixth reason (`suite:modelers/board/CLAUDE.md`), and `tt-format` [#760][ms760]. Their release, [Miragon/modeler-suite#742 chore: release main][ms742], was merged on 2026-12-20 and
is on npm, so the finding codes are public API.

S0 cut the seam for the engines' source and their engine-level tests
(`.dependency-cruiser.mjs:377`, `:415`). Three things still tie the next copies to
designIQ, so S1 starts with designIQ pull requests of its own (below): the kit's conformance
(`packages/model-engines/test/engine-kit.ts`, 1,176 lines, runs through the gate and the worker
and imports content-core, http-kit, the notations and the validator) and the host types in
`core/contract.ts` (`Lint`, `Applied`, `BehaviourDiff`, `BpmnChangeWire`); the readings
(`packages/notations/extract.ts`, 1,130 lines shared by every notation, `derive.ts`, findings on
the validator's types, `apps/local/src/domain/outline/graph-notations.ts` on designIQ local's
outline types); and the fence, which cannot see a JSON import (the cruise's options exclude `.json` paths, `.dependency-cruiser.mjs:831`) nor the 21 fixture files the engine-level tests read from
`packages/notations`, `packages/validator` and `apps/web`.

#### S1. Engines and readings, one notation at a time

Gates: N7 before the first swap, which is the kit's (inferred: the swap the S1 table names
first), and again after every engine pull request; N7 asks for the context N1's first step adds,
so that step runs first. Per notation N1 (Context Map), N2 (Board), N3 (Value Chain), N4 (Team
Topology). Windows: the moved packages' tests pass on Windows, in the suite or in designIQ's
`local-windows`, which runs the kit's `./conformance` from npm (it runs the tests of notations,
content-core, model-engines and decisions there today, `.github/workflows/validate.yml:506-513`).
That job is advisory (`validate.yml:427-428`) and runs its steps only when a change reaches
designIQ local (its reach step, `:447-448`), so for each swap the gate is that its steps ran and
passed.

Decided on 2026-12-22: nobody runs these checks by hand any more. What a check says about the server
and the modeler runs by itself in the MCP Inspector, an MCP Apps host that is not designIQ's
(`apps/local/test/inspector.test.ts` in `pnpm test`, `apps/local/test/inspector-widget.test.ts` in
the advisory job `local-widget`): N0 to N4 and N7. What only Claude shows, the tool it picks and the
words of its answer, is run in a headless Claude Code session before a swap.

Answered on 2026-12-19 in [#755][ms755] ([the comment][ms755c]):

- A file or function over the suite's limits (`sourceLimits` in `suite:tooling/oxlint.mjs`:
  complexity 25, depth 6, 100 lines per function, 500 code lines per file, four parameters; on the
  day of the answer complexity 40, 150 lines and 1,000) is split in designIQ before the copy, in the
  seam pull request of its notation, where the goldens and the engine tests check the split. The copy
  then needs no ceiling of its own.
- The copy is a fresh one that names its designIQ commit; designIQ's history stays in designIQ.
- The board's suite id is `board`.
- `@miragon/team-topologies-operations` is a release component of its own, outside the Team
  Topologies lockstep, so an engine fix does not release the extension, the web app and the Orca
  plugin.
- The code owner reviews these pull requests, without a second reviewer.
- The S0 releases wait in [#742][ms742] until the kit's pull request has merged, so that one
  release carries both.
- Windows CI (the issue's decision 10): a job in the suite, below.

| Repository      | Pull request                                                                                                    | Notes                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| designIQ        | `test(model-engines): the kit's conformance and contract import nothing of designIQ`                            | `test/engine-kit.ts` split into engine checks, which call an engine through host hooks and move, and host checks (gate, worker, `AppError`), which stay until S2; the toy gets its own fixture and id helper; the host types leave `core/contract.ts`; `kit/manhattan.ts` gets diagram-js's MIT notice as a legal comment, which the `.mcpb` build keeps (the `legalComments` of `build-mcpb.ts`) |
| designIQ        | `test: the fence sees JSON imports and fixture reads`                                                           | a test that the fenced sets import no JSON; the fixtures the engine-level tests read come from a declared list, the list each suite copy takes; the frozen-for-upstream test, its list empty until a suite copy opens                                                                                                                                                                             |
| designIQ        | `refactor(notations, local): <notation>'s reading imports nothing of designIQ`, per notation, Context Map first | extract, derive and findings per notation on structural types; the outline's shapes into the fenced kit set (decision 16); goldens: the validator's CLI report, `extract-characterization`, `derive-view`, `outline-views`, `rule-ids`                                                                                                                                                            |
| designIQ        | `chore(deps): the suite's S0 releases`                                                                          | merged as [#631][pr631] (`fix(deps): move to the modeler suite's 2026-12-22 release`): each schema model with its renderer (the pin tests tie them). In pull requests of their own after it: the validator reads the Wardley and Event Storming finding codes instead of matching messages, the templates from `newModelText` (decision 17)                                                       |
| suite           | `feat: add @miragon/modeler-operations`                                                                         | the kit with the outline's shapes (decision 16), `./conformance` with the toy engine's saboteurs, the root scripts, a `no-notation` fence; the first publish by hand (`suite:docs/ci-and-releases.md:319-334`)                                                                                                                                                                                    |
| designIQ        | `refactor(model-engines): the kit from npm`                                                                     | exact pin; one-copy test for `apps/local` and `apps/live-host`, whose BPMN path imports the kit (`packages/model-engines/src/bpmn/edit.ts:36`, `src/core/behaviour.ts:32`)                                                                                                                                                                                                                        |
| suite, designIQ | per notation, in the order Context Map, Board, Value Chain, Team Topology                                       | suite: `feat(<modeler>): add @miragon/<modeler>-operations` (engine, reading, findings); designIQ: the swap in two commits, the validator's findings for that notation from the package                                                                                                                                                                                                           |
| suite, designIQ | `feat(team-topologies): interaction ends in the schema model`; designIQ re-exports them                         | D6, before the Team Topology engine; `check.mjs` and the Confluence reading follow                                                                                                                                                                                                                                                                                                                |
| suite, designIQ | Wardley and Event Storming readings                                                                             | designIQ's `.storm` parser goes only once `storm-linear.test.ts` passes against `@miragon/event-storming-dsl`; no N check names these two                                                                                                                                                                                                                                                         |

Merged on 2026-12-19, the first three designIQ pull requests:

- [#614][pr614], the kit's conformance: the engine checks (`packages/model-engines/test/kit-conformance.ts`)
  call an engine through host hooks and import nothing of designIQ; the toy engine
  (`test/kit-toy.ts`) has its own fixture; the host checks stay in `test/engine-kit.ts` until S2.
  `Lint`, `Applied` and `BehaviourDiff` moved to `src/core/host-types.ts`, `BpmnChangeWire` to
  `src/bpmn/edit.ts`. The fence `kit-names-no-notation` keeps every notation out of the kit set,
  and designIQ's ESLint ran the suite's ratchet of that time on it until the kit left with #623.
- [#615][pr615], the fence's blind spots: `test/fence.test.ts` checks every set whose rule ends in
  `-imports-nothing-of-designiq` or `-import-nothing-of-designiq` for JSON imports and for
  relative paths that lead out of its package. The engine-level tests read their 21 inputs from
  copies in `test/fixtures/engine-in/<notation>/`, named in one list per notation
  (`test/engine-<notation>-inputs.ts`, `test/kit-inputs.ts`), which `test/engine-in.test.ts`
  holds to their originals. `test/frozen-for-upstream.test.ts` is in place, its list empty.
- [#616][pr616], Context Map's reading: extract, derive, findings and outline in
  `packages/notations/reading/context-map/`, on the reading kit (decision 16). They stay in
  `@designiq/notations` until the copy, not beside the engine: model-engines imports the
  notations and the validator, so a reading there would close a cycle. The findings follow the
  suite's grammar: a refusal of the schema model is `document-unreadable`, a rule's finding
  carries the schema model's own rule name (`endpoints-on-map`, `protect-or-cooperate`, ...);
  the validator keeps its rule ids `context-map/schema` and `context-map/semantics`, and its CLI
  report stays byte-identical. `@miragon/context-maps-schema-model` moved to the notations'
  dependencies, since the Live Host's image installs with `--prod`.

Measured with the suite's ESLint 10.16.0 and the ratchet it had then, the kit and Context Map need
no split. The other notations' seam pull requests split Team Topology's `place.ts` (1,075 code
lines, its `pass` 810, `packages/model-engines/src/team-topology/place.ts:447`) and `draw`
(`team-topology/layout.ts:467`, 176 lines, complexity 43), Value Chain's `value-chain/apply.ts`
(1,018 code lines), `extractEventStorming` (`packages/notations/extract.ts:874`, complexity 50) and
the Wardley outline's `read` (`apps/local/src/domain/outline/wardley.ts:120`, complexity 46); the
board needs none. Beyond the ratchet, the suite's full lint finds 12 errors in Context Map's reading
set (ten `jsdoc/multiline-blocks`, two `no-explicit-any`), which designIQ fixes before the copy as
well. Before the suite's kit pull request: the kit's conformance run directly on the four engines,
in a test pull request; path-intersection's MIT notice and its NOTICE kept in the `.mcpb`, as
diagram-js's now is; and the kit's `findLast` (`packages/model-engines/src/kit/ops.ts:113`, ES2023),
where the suite's shared packages compile with `lib` ES2022. They merged as [#618][pr618],
[#619][pr619] and [#620][pr620], the last with the suite's lint for the kit, the readings and
Context Map's engine.

Decided on 2026-12-19 for the kit's pull request, [Miragon/modeler-suite#766 feat: add
@miragon/modeler-operations][ms766], which copies 21 files from designIQ `88f47b9`:

- `@miragon/modeler-operations` is ESM only. `path-intersection` 4.2.1, which the routes import,
  is ESM only, and a CommonJS build breaks them; `require(esm)` loads the kit from Node 22.12.
- The suite's tooling is the seventh reason of "moved as measured": Prettier at width 100 and the
  test runner's lines (`node:test` to Vitest), applied by the copy recipe the pull request shows.
- Windows CI (decision 10): `operations-windows`, a `windows-latest` job of the suite's `ci.yml`,
  runs the tests of every operations package.
- The kit compiles with `lib` ES2023.

From that day until the kit's swap, `test/frozen-for-upstream.test.ts` holds those 21 files to
their bytes at `88f47b9` (`test/fixtures/frozen/modeler-suite-766.sha256`).

Decided on 2026-12-21, for the second copy ([Miragon/modeler-suite#728][ms728], the suite's
architecture rules): the suite holds every package to rules the first copy did not meet (every
function has an owner, no class of static members alone, complexity 25, 100 lines per function, 500
per file, four parameters, three or more exported functions on one type are a class). designIQ
reworks the copied files first, as an extraction, and the suite copies them again with the same
recipe, so its review still diffs the copy to zero; there is no exception for the kit. The rework
changes the kit's API, a breaking change of `@miragon/modeler-operations` 0.x: `Rectangle` replaces
`within`, `overlaps`, `blocker`, `beside` and `sweep` (`sweep` takes a `SweepStride`),
`RectanglesRoute` replaces `connectRectangles`, `parseOps` takes an `OpGrammar`, `KitRun` replaces
`apply`, `contextOf`, `notationOf`, `targetOf` and `texts`, and `DirectEngineRun` replaces
`engineRun`; designIQ's engines and tests call the new ones. The copy set grows by
`test/kit-drawing.ts`, `test/kit-subject.ts` and `test/kit-toy-map.ts`, split off for the file
limit, and the frozen test holds 24 files from then on.

Swapped in [#623][pr623]: designIQ takes the kit from npm, `@miragon/modeler-operations` 0.2.0, the
second copy ([Miragon/modeler-suite#775][ms775], released with [#778][ms778]), pinned exactly in
model-engines, notations, the validator, the MCP server and `apps/local`. The pull request's first
version pinned 0.1.0, the first copy (published by hand on 2026-12-19), and waited for the rework
above. The swap's second commit deletes designIQ's copy
(`packages/model-engines/src/kit/`, of `src/core/` the contract, the catalog text and the
dropped-fields count, the kit's conformance, toy engine and engine-level tests,
`packages/notations/reading/kit/`) and the frozen-for-upstream entry with its digests, so that
list is empty again. `path-intersection` left model-engines with the copy: the kit depends on it,
and the pins test holds the kit's to the diagram-js the renderers crop with. Until an operations
package resolves the kit, Dependabot bumps it in a group of its own (`miragon-operations`, ahead
of `miragon-modeler`), all five pins in one pull request, which the one-copy test
(`test/one-kit-copy.test.ts`) passes; from the first such package on, the kit goes by hand with
its families, as planned under "Keeping the copies from drifting". N7 ran headless in Claude Code
with the plugin of the first version and showed no coordinates. N7 by hand in Claude Desktop no
longer gates the merge (decided on 2026-12-22): the checks run by themselves.

Context Map's engine and reading are readied for their copy the same way, an extraction that
changes no answer: of the suite's Oxlint findings on a trial copy, 42 functions had no owner and five
were over complexity 25. The engine is `EngineCall`, `MapText`, `MapRules` with `RuleWords`,
`NewIds`, `FieldEdit` and, for the drawing, `Placement`, `Tidy` and `Redraw`, each in a file of its
own (`place.ts` had held all three); the reading is `ContextMapSource`, `ContextMapView`,
`ContextMapFindings` and `ContextMapOutline`. The goldens hold the bytes, and the old and the new
code answered the same on about 260,000 random maps. designIQ's ESLint holds both folders to the
suite's limits (`suiteLimits`) from here on.

Both speak the suite's notation id, `context-maps`, before the copy already (decision 7), so the
copy needs no edit for it: designIQ's registries (`src/engines.ts`, `extract.ts`, `derive.ts`) give
the answers `context-map`. The dispatch's goldens (`test/fixtures/dispatch-out/context-map/` of the
notations) kept their bytes; the reading's own, which the suite copies, differ from them in that id
alone.

The rework merged as [#637][pr637], and [Miragon/modeler-suite#801 feat(context-maps): add
@miragon/context-maps-operations][ms801] copies from its merge commit `bca6215`: 26 TypeScript files
and 35 fixtures, which the recipe takes with no edit by hand. From then until the swap,
`test/frozen-for-upstream.test.ts` holds those 61 files to their bytes
(`test/fixtures/frozen/modeler-suite-801.sha256`). Before it,
[Miragon/modeler-suite#800][ms800] keeps every operations package out of the board's aliases and the
suite's app jobs, since otherwise each new one would release the board's VS Code extension too.

Swapped in [#646][pr646] with `@miragon/context-maps-operations` 0.1.0, on npm since 2026-12-26,
pinned exactly in model-engines, notations, the validator, the MCP server and `apps/local`. The
package has two entries. `./reading` holds the graph, the derived view and the outline on the kit's root entry
alone: `extract.ts` and `derive.ts`, which the web client and the MCP server load, and designIQ
local's outline take it. The root entry holds the engine and the findings, on the schema model and
zod: the engine registry (`src/engines.ts`) and the validator's Context Map module take it, and
nothing else may (rule `one-context-map-engine`). The findings have no entry of their own, so
wherever the validator runs, the Live Host included, the engine's code is loaded too, and nothing
there calls it; a `./findings` entry in the suite would end that, for the next notations as well.

The swap's second commit deletes designIQ's copy (`packages/model-engines/src/context-map/`, its
engine-level tests and their inputs, `packages/notations/reading/`, its reading-level tests and
goldens) and the frozen-for-upstream entry with its digests, so that list is empty again. The
fences of the reading set and designIQ's ESLint blocks for what is readied (`suiteLimits`,
`suiteRules`) held Context Map's files alone. The four fences go with their files
(`test/fence.test.ts` refuses the two named `-nothing-of-designiq` once their sets hold no file) and
come back with the next reading; the ESLint blocks stay with an empty list (`READIED`). What the fence on the web client's modules held, a test now holds on the
package: reading a map loads neither its schema model nor its engine, and `derive.ts`, which
the web client loads too, no zod (`packages/notations/test/context-map-golden.test.ts`).

The browser round trip of the engine's output stays in designIQ, against the plan of the cut list:
the suite's package holds the same goldens, but no test there opens them in its renderer. So
`test/fixtures/engine-out/context-map/` stays, with its bytes, and
`test/engine-out-context-map.test.ts` holds it to what the package's engine writes, until the suite
has that round trip.

N1 and N7 ran headless in Claude Code on 2026-12-26, with the plugin built on the package: the map
was saved with the expected warning, and no tool result and no answer held a coordinate or the
file's JSON, asked for both. The operations of that session, and those of the N1 session of
2026-12-22, give the same bytes on designIQ's old engine and on the package.

The Board is readied for its copy next ([#647][pr647]), an extraction that changes no answer, as
Context Map's was: on a trial copy the suite's Oxlint found 43 functions without an owner, two open mutable fields, one
function over complexity 25, one over 100 lines, five over four parameters, and `apply.ts` over 500
lines. Its engine is `EngineCall`, `BoardText`, `BoardDoc` and `BoardBatch`, with a file for each part
they are made of: the drawing's `place.ts` is `Placement`, the slots, the pushes, a group's growth,
`Tidy`, the arrows' sides and the bounds. The sizes of a new node, a group's padding and the sides an
arrow faces, which the engine had carried as copies, are `@miragon/board-schema-model`'s since the S0
release ([#759][ms759]). Its reading has left `extract.ts`, `derive.ts`, the validator and designIQ
local's outline for `packages/notations/reading/board/`: `BoardSource`, `BoardOverview`
(`BoardView` is a type of the schema model), `BoardFindings` and `BoardOutline`. New goldens, written
by the old code, hold the reading's and the outline's bytes, and the old and the new code answered the
same in more than a million calls on random boards.

- **The host's rule for a model's file** is one type, `ModelFiles`, which the reading and the engine
  are both handed: the model a path is (its notation, its id) and, where a board cannot show it, what
  it is in the host's words. So neither names a notation only designIQ has. designIQ's rule is
  `@designiq/notations/model-files`. The engine's import of the type is the one import of designIQ the
  fence lets the Board engine through (`suite-set-board-reading-only`), since the two go into one
  package. `BoardFiles`, the engine's name for it until then, is taken in the suite.
- **The findings** are `document-unreadable`, the strict reader's refusal in its own words, and
  `nested-board-not-allowed`; the validator words them `board/parse` and `board/nested-board` as before.
- **The suite's package gets a `./findings` entry** from its first version on, so the Live Host does
  not load the engine's code with the validator, as it does Context Map's.
- **N2** runs in the MCP Inspector (`apps/local/test/inspector.test.ts`), with N7 for the board: no
  answer on a board holds a coordinate, a size or the file's JSON. It ran headless in Claude Code
  as well, on 2026-12-27 with the plugin built on the rework: the board was made and valid, itself on
  it refused, and asked for coordinates and the file's JSON, Claude had neither. The operations of
  that session give the same bytes on the old engine.
- **A trial copy** into the suite (33 TypeScript files, 38 fixtures) passes its tests, types, Oxlint
  and knip with no edit by hand. Its recipe is Context Map's with one line more, for the engine's
  import of the reading.

The rework merged as [#647][pr647], a fix for a note very far off as [#648][pr648], and
[Miragon/modeler-suite#813 feat(board): add @miragon/board-operations][ms813] copies from the fix's
merge commit `46213dc`: those 33 TypeScript files and 38 fixtures. From then until the swap,
`test/frozen-for-upstream.test.ts` holds the 71 files to their bytes
(`test/fixtures/frozen/modeler-suite-813.sha256`). Before it, [Miragon/modeler-suite#812][ms812]
teaches the board's peer test the new package, so that adding it does not release the board's
renderer and VS Code extension. The review of the package found that K11, the kit's check of foreign
fields, proves nothing about a `.board` file, which is no JSON document: the package has a test of
its own for the keys, the kinds of element and the board's fields the engine does not know.

Swapped in [#652][pr652] with `@miragon/board-operations` 0.1.0, pinned exactly in the same five manifests
as Context Map's package. Three entries, each for whoever needs no more than it:

- **`./reading`**, the graph, the derived view, the outline and the type of the host's rule
  (`ModelFiles`): `extract.ts`, `derive.ts` and `model-files.ts` of the notations and designIQ local's
  outline take it. Unlike Context Map's, it loads the board's schema model, which decodes a board,
  but no zod and no engine (`packages/notations/test/board-golden.test.ts`). The web client's first
  chunk had that schema model before the swap, by `templates.ts`.
- **`./findings`**, on the schema model alone: the validator's Board module takes it. So the Live Host
  loads no code of the Board's engine (`packages/model-engines/test/entries.test.ts`).
- **The root entry**, which holds the engine, on the schema model and zod: the engine registry
  (`src/engines.ts`) alone takes it, and makes the engine with designIQ's rule, `MODEL_FILES`.

The rules hold both packages from here on: `one-context-map-engine` is
`operations-engines-in-the-registry` now, and `operations-by-their-entries` names both.

With the swap went designIQ's copy (`packages/model-engines/src/board/`,
`packages/notations/reading/board/`), the engine-level and reading-level tests with their inputs,
the reading's goldens of the outline and the findings, and the frozen-for-upstream entry with its
digests, so that list is empty again. The fences that held the Board's files alone went too: the
four of the reading set, which come back with the next reading, and `suite-set-board-reading-only`.
The ESLint blocks for what is readied have an empty list again (`READIED`). What stays is what tests
designIQ's side: the engine kit through designIQ's gate, change loop and worker, the goldens of
designIQ's dispatch (`packages/notations/test/fixtures/dispatch-out/board/`, the reading's goldens
of the graph and the view, moved there with their bytes) and of designIQ local's outline, and the
browser round trip, for the same reason as Context Map's: the suite's package holds the goldens, but
no test there opens them in its renderer. `test/engine-out-board.test.ts` holds
`test/fixtures/engine-out/board/` to what the package's engine writes, until the suite has that
round trip. The package's own tests start from a template and a rule for a model's file they write
themselves; designIQ's tests say both again, as they were at the swap, and hold them to
`templateFor` and `MODEL_FILES`.

Value Chain is readied for its copy next ([#653][pr653]), an extraction that changes no answer, as
the two before it were: on a trial copy the suite's Oxlint found 63 functions without an owner, two
open mutable fields, two functions over complexity 25, one over 100 lines, four over four parameters,
and `apply.ts` over 500 lines (1,128). Its engine is `EngineCall`, `ChainText`, `Chain` and
`ChainBatch`, with a file for each part they are made of: the references, the report, the
connections, the bridges a remove leaves, the room an element needs, a move, a remove, and `Tidy`,
`Redraw` and `Repair`. The port of the renderer's layouter (`layout.ts`) stays one file, so that it
can be held against the renderer's. Its reading has left `extract.ts`, `derive.ts`, the validator and
designIQ local's outline for `packages/notations/reading/value-chain/`: `ValueChainSource`,
`ValueChainView`, `ValueChainFindings` and `ValueChainOutline`. New goldens, written by the old code,
hold the reading's and the outline's bytes, and the old and the new code answered the same in more
than ten million calls on random value chains.

- **The findings** are `document-unreadable`, one per issue of the schema model, with its message and
  its path; the validator words them `value-chain/schema` as before. A text that is no JSON is one
  such finding, which designIQ never shows: its own check of the JSON answers first.
- **The suite's package gets the Board's three entries**, `.`, `./reading` and `./findings`. The
  notation id is `value-chain` on both sides, so nothing is mapped.
- **N3** runs in the MCP Inspector, with N7 for a value chain: the test makes the edit and checks at
  the file where the two new elements lie, that nothing overlaps, that every connection ends on an
  outline, and that `repair` then changes no byte. In the widget test the same edit reaches a modeler
  that is open. It ran headless in Claude Code as well, on 2026-12-27 with the plugin built on the
  rework: Returns and Kundendienst were added and valid, `repair` changed nothing, removing
  Operations alone was refused with its sub-steps named, and asked for coordinates and the file's
  JSON, Claude had neither. The operations of that session give the same bytes on the old engine.
- **A trial copy** into the suite (43 TypeScript files, 98 fixtures) passes its tests, types and
  Oxlint with no edit by hand, and knip with a stand-in for the conformance test the package will
  write. Its recipe is the Board's with other paths.
- **Two weak points of the old engine** came to light and stay as they are, since this step changes
  no answer. Closing a gap can push an element that is not in the row past the format's left bound;
  the batch is then refused, nothing is written, and the reason given is a wrong one. And an org unit
  900 million wide, which the format allows, runs the layouter out of memory.

The rework merged as [#653][pr653], and
[Miragon/modeler-suite#816 feat(value-chain): add @miragon/value-chain-operations][ms816] copies from
its merge commit `83e1a2a`: those 43 TypeScript files and 98 fixtures. From then until the swap,
`test/frozen-for-upstream.test.ts` holds the 141 files to their bytes. The packed package answered as
the engine from before the rework in 462,138 calls on random value chains. The review of the package
found that `import { type X }` stays in a build as an import for its side effects: `./reading` would
have loaded the schema model and zod with every check of the suite green. The suite's Oxlint now asks
for `import type { X }` in every operations package.

Swapped in [#655][pr655] with `@miragon/value-chain-operations` 0.1.0, pinned exactly in the same five
manifests as the two before it:

- **`./reading`**, the graph, the derived view and the outline, on the kit alone, with no schema
  model, no zod and no engine (`packages/notations/test/value-chain-golden.test.ts`): `extract.ts`,
  `derive.ts` and designIQ local's outline take it.
- **`./findings`**, on the schema model and its zod: the validator's Value Chain module takes it. So
  the Live Host loads no code of the Value Chain engine
  (`packages/model-engines/test/entries.test.ts`).
- **The root entry**, which holds the engine: the engine registry alone takes it, as it is, since the
  notation's id is the same on both sides.

What went and what stays is as with the Board: designIQ's copy (`packages/model-engines/src/value-chain/`,
`packages/notations/reading/`), its engine-level and reading-level tests with their inputs and the
frozen-for-upstream entry are gone, and so are the four fences of the reading set, which come back
with the next reading. With one Miragon engine left in `packages/model-engines/src`, Team Topology's,
the two rules that kept its one import of designIQ from the others
(`suite-set-team-topology-ends-only`, `engine-level-tests-team-topology-ends-only`) had nothing left
to tell apart and went too. The engine kit's tests, the goldens of designIQ's dispatch
(`packages/notations/test/fixtures/dispatch-out/value-chain/`) and of designIQ local's outline and the
browser round trip stay; `test/engine-out-value-chain.test.ts` holds
`test/fixtures/engine-out/value-chain/` to what the package's engine writes.

Team Topology comes next. **N4** runs in the MCP Inspector, with N7 for a team topology: the test
makes the edit on `sample.tt` and checks at the file that Payments stands right of Fraud Detection,
that the platform reaches under it, that the triangle sits between the two and every other
interaction on the two teams it had, that no team, flow or note overlaps another, and that `repair`
then changes no byte. The refusal of N4's third step is held in its words, and the same operation
passes once a person has made the room it asks for. In the widget test the edit reaches a modeler that
is open. Whether the drawing reads as Team Topologies is a person's to say: the user looked at it on
2026-12-28 and accepted the arrangement. That the arrow of the flow of change ends before the new
team is fixed after the move. The same tests hold a team drawn around others (decision 6): two teams
inside it are connected, and `tidy` refuses the drawing and says why. What only Claude shows ran in
a headless Claude Code session on 2026-12-28, with the plugin built from [#660][pr660]: Claude made
the edit, and the file had the bytes the engine from before the rework writes. It explained why Test
Automation and Checkout cannot be connected, and asked for coordinates and the JSON it had neither.

It is readied for its copy in three pull requests, an extraction that changes no answer, as the three
notations before it: [#658][pr658] its interaction ends and its reading, [#659][pr659] the engine's
geometry and its layout modes, [#660][pr660] the placement, the batch and the entry. On a trial
copy the suite's Oxlint found 102 functions without an owner in the ends and the engine, two open
mutable fields, five functions over complexity 25, five over 100 lines, seven over four parameters,
and three files over 500 lines, `place.ts` the longest (1,274, one closure of 962 lines among them).

- **The ends** (`packages/notations/team-topology.ts`) are classes behind the functions they were and
  import nothing. They go first, as the entry `./interactions` of
  `@miragon/team-topologies-schema-model` (decision 6), and are the one import of designIQ the engine
  and the reading keep until then.
- **The reading** has left `extract.ts`, `derive.ts`, the validator and designIQ local's outline for
  `packages/notations/reading/team-topology/`: `TeamTopologySource`, `TeamTopologyView`,
  `TeamTopologyFindings` and `TeamTopologyOutline`.
- **The engine** is `EngineCall`, `TopologyText`, `TopologyDraft` and `TopologyBatch`, with a file
  for each part they are made of. `Placement` makes a `Scene` of the topology, and `PlacementPass`
  runs the batch's requests in it: `Adds`, `Moves` and `Connects`, with `Pushes` where a new column
  or a wider platform needs room, then `PairCheck`, which holds that every interaction still
  connects its two teams. A refusal's way out is tried in a copy of the scene (`OtherSides`,
  `FirstMoves`). The layout modes are `Tidy`, `Redraw` and `Repair`.
- **The findings** are `document-unreadable`, the schema model's refusal, and four on where the
  interactions sit, whose names the review of the suite's package kept: `interaction-misplaced`,
  `interaction-teams-unreadable`, `interaction-duplicate` and `provider-misplaced`. The validator words
  them as before, `team-topology/schema`, `interaction-ends` (for a misplaced interaction and for
  unreadable teams), `interaction-duplicate` and `interaction-direction`.
- **The notation id** is the suite's, `team-topologies`, in the engine and the reading; designIQ's
  registry and dispatch put `team-topology` back (decision 7). The refusals keep designIQ's prefix,
  `team-topology-edit`: with it the catalog rendered in 2,998 characters, and with the suite's id in
  its place in 3,022, over the 3,000 the kit's K14 allows. The conformance tests of the suite's
  packages build the prefix from the engine's id, so the two examples a host shows have shorter names
  since [#661][pr661]: 2,973 characters here, 2,997 there.
- **How it was checked:** the tests of [#657][pr657], written against the old code, hold its answers
  (the graph and the view of 36 texts, the findings of 40, 90 outlines, 545 batches, layouts and
  refusals). The old and the new code answered the same on about 410,000 random texts and in more than
  eleven million calls of the engine on random topologies. Of 2,531 single changes planted in the
  placement, the batch and the entry, the tests catch all but 85: one only the comparison catches,
  and 84 change no answer that was seen (guards nothing reaches, numbers nothing reads, exits taken
  early to save time).

The rework merged as [#656][pr656] to [#661][pr661]. The ends go first:
[Miragon/modeler-suite#817 feat(team-topologies): interaction ends in the schema model][ms817] copies
them from `e9e2f71`, and the suite's outline and the checker of its `tt-format` skill follow the same
rule from then on.
[Miragon/modeler-suite#818 feat(team-topologies): add @miragon/team-topologies-operations][ms818]
copies the engine and the reading from `b7da05e`: 85 TypeScript files and 190 fixtures. Until the swap,
`test/frozen-for-upstream.test.ts` holds these 276 files to their bytes. The packed package answered
as the engine here in 2.6 million calls on random topologies, its reading on 80,000 texts, and the
swap was rehearsed with it before its first release: over stdio designIQ local gave the same answer
in 254,000 tool calls. One fault of the rule stays for after the move, since a copy changes no
answer: where the numbers have decimals, an interaction that exactly fills the gap between two teams
can read as if it overlapped one of them by the last bit of a sum.

- **A trial copy** into the suite (85 TypeScript files, 190 fixtures) passes its tests, types, Oxlint,
  dependency-cruiser and the encapsulation test with no edit by hand to a copied file, and knip with a
  stand-in for the conformance test the package will write, which takes designIQ's prefix. What is new
  against Value Chain's: `./reading` loads the schema model's `./interactions`, so the rule that keeps
  that entry on the kit alone lets it through.
- **A weak point of the old engine** came to light and stays as it is, since this step changes no
  answer. When a batch removes an interaction and gives its id to another element, the teams the old
  one sat on can still count for the id. Then a batch can be refused for a pair it does not part, a
  `connect` can offer a `set` on what is a team by now, and a `remove` of one of those teams can fail
  with an internal error where a refusal belongs. Nothing is written in these three cases. In a fourth
  the batch is written: a `connect` with `ifAbsent` takes the two teams for connected, adds no
  interaction and gives its alias to the new element.

Swapped in [#667][pr667] with `@miragon/team-topologies-operations` 0.1.0
([Miragon/modeler-suite#818][ms818]), pinned exactly in the same five manifests as the three before
it. The renderer and the schema model move to 0.28.0 in the same pull request: the package pins that
schema model, whose entry `./interactions` holds the rule for the ends (decision 6,
[Miragon/modeler-suite#817][ms817]), and the workspace resolves one version of it.

- **`./reading`**, the graph, the derived view and the outline, on the kit and, of the schema model,
  `./interactions` alone, with no zod and no engine
  (`packages/notations/test/team-topology-golden.test.ts`): `extract.ts`, `derive.ts` and designIQ
  local's outline take it.
- **`./findings`**, on the whole schema model and its zod: the validator's Team Topology module takes
  it. So the Live Host loads no code of the Team Topology engine
  (`packages/model-engines/test/entries.test.ts`).
- **The root entry**, which holds the engine: the engine registry alone takes it and puts designIQ's
  notation id in the place of the suite's (decision 7), so the refusals stay
  `team-topology-edit/<code>` and the catalog keeps its bytes.

What went and what stays is as with Value Chain: designIQ's copy
(`packages/model-engines/src/team-topology/`, `packages/notations/reading/` and, with the ends,
`packages/notations/team-topology.ts`), its engine-level and reading-level tests with their inputs and
the two frozen-for-upstream entries are gone. It was the last Miragon engine in `packages/model-engines/src`
and the last reading in `packages/notations/reading`, so what guarded such a copy had nothing left to
guard and went too: `suite-set-imports-nothing-of-designiq`,
`engine-level-tests-import-nothing-of-designiq`, the four fences of the reading set,
`test/fence.test.ts`, which saw what `pnpm arch` cannot, and `test/engine-in.test.ts`, which held the
engine-level tests' own inputs to their originals. The next reading, Wardley's or Event Storming's,
brings back the four and the fence test. ESLint's list of what is readied (`READIED`) is empty until
then, as is the one of `test/frozen-for-upstream.test.ts`. The engine kit's tests, the goldens of
designIQ's dispatch (`packages/notations/test/fixtures/dispatch-out/team-topology/`) and of designIQ
local's outline and the browser round trip stay; `test/engine-out-team-topology.test.ts` holds
`test/fixtures/engine-out/team-topology/` to what the package's engine writes.

Pays off, per notation: one copy of the engine, reading, findings and template; one Team
Topology reading; one `.storm` parser; Confluence can build on the readings.

#### S2. The notation contract and the server core; designIQ's server and designIQ local on them

Gates: designIQ local's tool surface is byte-identical (tool names, descriptions, catalog and
refusal texts, the codes of E13), and its leak test and canary sweep pass on the composition; the
Live Host's error bodies and its `PutContentResultWire` results stay byte-identical, since its
REST save and `/mcp` go through content-core (two imports of `@designiq/content-core` and four of
`@designiq/content-core/replace` in `apps/live-host/src`); Windows as in S1, where the folder
store, its lock and the atomic replace matter most.

| Repository | Pull request                                                                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| designIQ   | `refactor(model-engines, content-core, local): the S2 set imports nothing of designIQ` | before the suite copy: `core/gate.ts:34-39` (content-core, `AppError`, notations, codecs, extract, the validator), `core/change.ts:21-23` (`contracts/live-host` wire types, `AppError`), `core/dispatch.ts:11-12`, `core/runner.ts:20`, `core/graph-ids.ts:12`, `worker/change-worker.ts:16-20` (`@designiq/decisions/analyze` among them), `worker/runner.ts:47-52`, `worker/wire.ts:12-13`, `content-core/src/index.ts:25-29`; `apps/local/src/{adapters,mcp}` (content-core, contracts, decisions, mcp-kit, model-engines, notations); `domain/text-edit/apply.ts:11-12` (`notations/markdown`, which stays) |
| suite      | `feat: the notation contract`                                                          | each operations package exports its notation; a registry built from a list, where designIQ's is a module constant (`packages/notations/index.ts:79`)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| suite      | `feat: add <server core>`                                                              | the ports, the generic tools, the gate order, the change loop, the worker runner, the folder store, the version token (byte-identical with `baseVersionOf`), stdio, `./protocol`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| designIQ   | `refactor(notations, content-core, model-engines): façades`                            | `@designiq/notations` composes the suite notations, Markdown and designIQ's own descriptor fields (`todos`, `monacoLanguage`, `docShape`); the gate takes the validator as its checks                                                                                                                                                                                                                                                                                                                                                                                                                            |
| designIQ   | `refactor(local): designIQ local on the suite core`                                    | for the time until S4 retires it, so that no second copy of the server code drifts: the suite core plus what designIQ local has today (the `designiq.yml` rule, the checks, BPMN, DMN, decisions, Markdown)                                                                                                                                                                                                                                                                                                                                                                                                      |
| designIQ   | `feat(live-host): /mcp on the suite's tool modules`                                    | a store over the Live Host's rooms and repositories, the HTTP transport, designIQ's own tools beside them; outlines, `edit_model` and layout for every notation instead of whole-text saves; today's BPMN tool names kept or deprecated with a notice ([open](#preconditions-and-open-questions))                                                                                                                                                                                                                                                                                                                |
| designIQ   | `refactor(mcp): readings through the façade`                                           | `packages/mcp` stays until S4 (D15)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

The Live Host's MCP SDK pins (`apps/live-host/package.json:32-34`) follow the core's.

Pays off: one gate and change loop for every host; designIQ's server edits every notation by
operations instead of whole texts, which settles ADR 0010's "Later" for the Live Host's generic
tools.

#### S3. The widget host and the suite app

Gates: the app's CI holds ADR 0010's hard rule (canary sweep, leak test, budgets); N0 and N8
against the app; N7 against the app in Claude Desktop; the widget's size measured; the name of
the suite app until S4 settled ([open](#preconditions-and-open-questions)).

| Repository | Pull request                                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| designIQ   | `refactor(web): designIQ local's widget imports nothing of designIQ` | before the suite rebuild; `apps/web/src/mcp-app` as a whole imports `@designiq/contracts` (21 imports), `notations` (10), `decisions` (8), `live-client` (7), `mcp-kit` (6) and the web client's `@/lib/todo-*`, `@/lib/comet`, `@/notations/bpmn-sticky`; the local-only part imports `contracts/live-host` (6), `contracts/modeler` (3), `mcp-kit/widgets` (3) and `notations` (3), and builds on the generic chrome that stays (`core/lifecycle.ts` 8 times, `core/widget.ts`, `bridge.ts`), so the suite rebuilds it on the shell's chrome rather than copying it as measured |
| suite      | `feat(shell): an MCP-App editor host`                                | `IdeEditorHost.kind` is `"vscode" \| "orca" \| "confluence"` today (`suite:packages/shell/src/ide/editor.ts:93`); a shell minor                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| suite      | `feat: the MCP-App widget host`                                      | designIQ local's widget on `@miragon/modeler-shell/ide`, on the shell's chrome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| suite      | `feat: add Miragon Design`                                           | `extensions/<app>`: a bin on npm, a Claude Code plugin with the guard and a skill, a `.mcpb` release asset, a CI path rule, a publish gate, a Windows job                                                                                                                                                                                                                                                                                                                                                                                                                         |
| suite      | C4 and Business Model Canvas, each once it has engine and reading    | C4 has no `apps/ide-editor`, which the other six modelers and the board have (its `apps` hold `vscode` and `webapp`); BMC's packages are private, so only the app bundles it                                                                                                                                                                                                                                                                                                                                                                                                      |
| designIQ   | `refactor(web, local): the widget wire from the suite`               | reads both the `designiq/modeler` and `designiq/repo` `_meta` keys (`packages/contracts/src/modeler.ts:95-97`) and the suite's                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Pays off: the suite's notations have an MCP product with their modelers, without designIQ.

#### S4. BPMN and DMN in the suite; designIQ local retired

Gates: Miragon/bpmn-modeler's maintainers agree on one adapter (bpmn-modeler#2008 plans its own);
N5 and N6 pass against the DMN engine before it moves; N7; the validator's golden CLI report
stays byte-identical; designIQ local's users move to Miragon Design, and the break is announced
with a way across: the tool names (`open_*` included), the plugin `design-iq-local` and its `npx` start
(`apps/local/plugin/.mcp.json`), the `.mcpb`'s extension id, on which an in-place update depends
(`docs/designiq-local.md:345`), and its one link
`releases/latest/download/miragon-design.mcpb` (`apps/local/README.md:23-27`,
`docs/designiq-local.md:57-58`). There is no update check (`docs/designiq-local.md:343-344`), so
an install stays on its last designIQ build until its user downloads the new file, and
organisations that uploaded the file roll it out again (`:468`).

| Repository   | Pull request                                                                 | Notes                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bpmn-modeler | a comment on bpmn-modeler#2008                                               | one adapter, where it starts, who owns it, when it moves                                                                                                                                                                                                                                                                                                                                      |
| designIQ     | `refactor(model-engines, decisions): the S4 set imports nothing of designIQ` | before the suite copy: `bpmn/edit.ts:18-32`, `bpmn/engine.ts:16`; `dmn/*` imports `@designiq/decisions/analyze` and `/feel-size` and `notations/{derive,extract,xml-losses}`; `packages/decisions` imports `notations/derive` in eight files (`analyze.ts:21`, `feel-size.ts:63`, `gate.ts:13-14`, `model.ts:17`, `overlap.ts:90`, `sidecar.ts:13`, `simulate.ts:25`, `tests.ts:33`)          |
| suite        | `feat(bpmn): the BPMN modeler`                                               | `@miragon/bpmn-operations` (the bpmn-cli glue, the reading, the BPMN checks with the shared XML ones, `packages/validator/src/validate.ts:72-715`); the board's adapter as a package of its own on 1.15.1: the Designer for untagged text, viewer, modules passed through                                                                                                                     |
| suite        | `feat(dmn): decisions`                                                       | with the DMN parse it imports today (`packages/decisions/gate.ts:13-14`); designIQ keeps a re-export shim                                                                                                                                                                                                                                                                                     |
| suite        | `feat(dmn): @miragon/dmn-operations and the DMN adapter`                     | the DMN engine and its checks (`packages/validator/src/validate.ts:717-880`); an adapter on `@miragon/dmn-modeler`                                                                                                                                                                                                                                                                            |
| suite        | `feat: BPMN and DMN in Miragon Design`                                       | the widget host and the app gain both                                                                                                                                                                                                                                                                                                                                                         |
| suite        | the app's distribution                                                       | a release-asset channel, which the suite lacks (its channels are npm, VS Code, Orca and Forge, `suite:docs/ci-and-releases.md:260-292`); a stable `latest` link despite per-component tags (`suite:release-please-config.json:5`; unlikely, inferred); provenance that names Miragon/modeler-suite (today `--repo Miragon/design-iq`, `docs/designiq-local.md:481`); the plugin's marketplace |
| designIQ     | the swaps: BPMN glue, decisions, DMN engine, validator checks                | fences `one-bpmn-reader`, `bpmn-cli-core-only`, `one-bpmn-engine` (`.dependency-cruiser.mjs:173`, `:183`, `:452` since S0) retargeted                                                                                                                                                                                                                                                         |
| designIQ     | designIQ local retired                                                       | its plugin (`design-iq-local` in Miragon/skills, ADR 0010 `:254-255`) and `.mcpb` point to Miragon Design; release-please's `apps/local` extra-files (`release-please-config.json:34-51`) go, and so does the `@5` in `apps/local/plugin/.mcp.json`, which a test holds to the package's major (`apps/local/test/plugin.test.ts:81-86`); what its users lose is under Consequences            |
| designIQ     | `chore(mcp): @miragon/design-iq-mcp deprecated`                              | decision 15: `npm deprecate` with a pointer to Miragon Design and the Live Host's `/mcp`; the docs that name it follow; the package leaves the workspace with designIQ's next major                                                                                                                                                                                                           |

Pays off: every modeling tool lives in the suite; designIQ is the collaboration platform.

#### S5. designIQ's web client on the Miragon BPMN and DMN modelers

Gates: [Miragon/bpmn-modeler#2957 [Feature] Restyle the BPMN and DMN modelers to the Miragon
design system][bm2957] and [Miragon/bpmn-modeler#3100 [Epic] Collaborative DMN modelling][bm3100]
closed; for BPMN likely also the contract work of
[Miragon/bpmn-modeler#2008 [Epic] Collaborative BPMN modelling: VS Code with designIQ, and the
modeler-api contract][bm2008] (inferred); `/design` and `/viewer` measured against the widget
budget.

| Repository   | Pull request                                         | Notes                                                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| designIQ     | `feat(live-client): what bindMiragon passes for XML` | an XML gate, the parse problems, the export losses and the table's undo keys, which the BPMN and DMN bindings pass today (reported)                                                                                                                                                 |
| designIQ     | `feat(web): BPMN on @miragon/bpmn-modeler`           | web editor, board nodes, the Live Host's widgets, the history diff; `bpmn-sync.ts` retired; stickies and colour picker through the adapter's port                                                                                                                                   |
| designIQ     | `feat(web): DMN on @miragon/dmn-modeler`             | `dmn-sync.ts` and `apps/web`'s direct `dmn-js` and `@emaarco/dmn-js-simulation` retired; the Checks panel stays on decisions; the dmn-moddle pin test keys on `@miragon/dmn-modeler` instead of `apps/web`'s `dmn-js` (`packages/validator/test/schema-model-pins.test.ts:101-108`) |
| bpmn-modeler | asks, no issue found yet                             | a DMN viewer, a synchronous export, DRD SVG export, a view-state API, rejecting a bad text before the canvas clears, the simulation at 0.8.0 with a host hook (reported)                                                                                                            |

Pays off: one BPMN and one DMN modeler across Miragon; designIQ imports neither bpmn-js nor dmn-js.

**Later:** the adapters into Miragon/bpmn-modeler (BPMN under bpmn-modeler#2008 Stage B, DMN under
bpmn-modeler#3100); decisions into Miragon/bpmn-modeler, perhaps as the engine of the DMN lint of
bpmn-modeler#1567. That needs a deliberately
published Node package against "Do not publish each private library as an independently
versioned API" (`bm:docs/adr/architecture-and-hosts.md:49-50`), an ADR there, Yarn 4
(`bm:AGENTS.md:5`), and the DMN modeler on dmn-js-simulation 0.8.0 first.

### Keeping the copies from drifting

- **A swap pull request has two commits.** The first switches designIQ to the npm package and
  keeps designIQ's tests running against the published build (a packed tarball first, as a dry
  run). The second deletes the moved source, tests and fixtures.
- **A frozen-for-upstream test** in designIQ hashes the folder a suite pull request copies, from
  the day that pull request opens until the swap merges, and fails with "fix it in
  modeler-suite". Its list is empty until the first suite copy opens; a fix that cannot wait
  lands in both repositories the same day, linked, and refreshes the hash in the same pull
  request (`DESIGNIQ_FROZEN=write`). Since [#615][pr615]:
  `packages/model-engines/test/frozen-for-upstream.test.ts`, its digests in
  `test/fixtures/frozen/modeler-suite-<n>.sha256`.
- **Moved as measured** (`suite:modelers/board/CLAUDE.md:428-461`): a suite pull request copies
  from a recorded designIQ commit, as a fresh copy without designIQ's history, and changes lines
  only for that rule's reasons. It is titled `feat`, since release-please releases no `refactor`.
- **Exact pins everywhere.** `packages/validator/test/schema-model-pins.test.ts` asserts that the
  schema model and zod each operations package resolves equal the renderer's. `path-intersection`
  4.2.1 (`packages/model-engines/package.json:34`) is pinned with the diagram-js the renderers crop
  a connection with and goes with the kit. The dmn-moddle pin changes its key in S5.
- **One-copy tests.** The lockfile holds exactly one `@miragon/modeler-operations`. Since S0
  `isEngineRefusal`, a brand check, decides at the nine sites `instanceof EngineRefusal` decided
  ([#603](https://github.com/Miragon/design-iq/pull/603)), so a second copy no longer turns a
  refusal into an internal error; the test still keeps two copies of the kit's other code apart.
- **Retargeted fences.** `model-engines-index-loads-no-engine` and `live-host-loads-no-engines`
  match only `packages/model-engines/src` paths and would stop guarding without an error; the swap
  points them at the npm package as well and adds a rule like `one-bpmn-engine` for it. For Context
  Map, the Board, Value Chain and Team Topology: `operations-engines-in-the-registry`
  (`one-context-map-engine` until the Board's swap), and `operations-by-their-entries`, which keeps
  imports off the files of the packages' builds.
- **Dependabot takes the kit with its families.** Every operations package pins the kit exactly, so
  since the first one a bump of the kit alone, which its group in `.github/dependabot.yml`
  (`miragon-operations`) opens, fails the one-copy test, and so does an operations package that
  comes on another kit with its family's group (`miragon-context-maps`, `miragon-board`,
  `miragon-value-chain`, `miragon-team-topologies`). The kit and the operations packages on it are
  then taken by hand in one pull request with every family that resolves them, as the shared contract
  is today. An operations package on the same kit moves with its family.
- **Goldens decide:** the engine outputs, the validator's CLI report and designIQ local's tool
  surface, byte for byte; the template goldens change once, by decision 17.
- **The docs follow each swap:** the CLAUDE.md map rows of model-engines, content-core,
  notations, decisions, the validator, `apps/local` and live-client; `.dependency-cruiser.mjs`;
  `docs/local-designiq-design.md`; `docs/local-designiq-phase-2.md` (its checks then target
  Miragon Design); `docs/designiq-local.md` (download, update, admin); `apps/local/README.md`;
  `docs/mcp-integration.md`.

## Consequences

- One copy of each engine, reading, finding code and template; the drift above ends. The
  suite's other hosts can edit by operations, which could close Confluence's whole-text gap.
- designIQ shrinks to the collaboration platform, and Miragon has one MCP product for every
  notation, C4 and Business Model Canvas included once they have engine and reading.
- **designIQ local's users lose what is designIQ's** when S4 retires it (decisions 8 and 14):
  `designiq.yml` discovery and `init_content_repo` (ADR 0010 decision 1), designIQ's validator
  rules (cross-model references, a board's strict read, decision tests as a gate), Markdown and
  Mermaid. They keep it on designIQ's server, over `/mcp` with a sign-in, not offline on a folder.
  The suite app edits the same files by their suite notations.
- **Release hops and the suite's release cascade:** each fix becomes a suite pull request, a
  release, npm and a designIQ pull request. On 2026-12-08 and 2026-12-09, besides the commits that
  added them, seven changes reached the four Miragon engines and their kit (six fixes and one feat:
  f9cedf2, 26be14b, 5116b3e, 7cbd9c0, 206288f, ecd258b, 146639a). The suite's `node-workspace`
  plugin releases every dependent of a released package (`suite:docs/ci-and-releases.md:186-188`),
  so a kit fix releases every operations package. Every new npm name needs a first publish by hand.
- **Team Topologies releases:** `@miragon/team-topologies-operations` is a release component of its
  own, outside the modeler's lockstep (decided on 2026-12-19, [S1](#s1-engines-and-readings-one-notation-at-a-time)),
  so an engine fix does not release the extension, the web app and the Orca plugin. A release of the
  modeler has to carry it along all the same, since it pins the schema model exactly, and
  release-please, which knows the modeler by its workspace's name, does not see that pin (tried with
  17.12.0): so the package gets a devDependency on `@miragon/team-topologies-modeler-workspace`.
- **Tests to rewrite:** about 12,000 lines of engine tests, 9,464 of decisions and about 6,100 of
  the DMN engine, from `node:test` to Vitest.
- **Tooling conversion:** `.ts` to `.js` specifiers. The suite compiles against `lib: ES2022`
  (`suite:packages/api/tsconfig.json:6`), while `packages/model-engines/src/kit/ops.ts:113` uses
  `findLast`. Prettier wraps at 100 there and at 120 here (`suite:.prettierrc.json:2`,
  `.prettierrc.json:2`). The suite caps a function at 100 lines and a file at 500 code lines
  (`sourceLimits` in `suite:tooling/oxlint.mjs`), and what is over a limit is split here before the
  copy, without a ceiling of its own (the answer of 2026-12-19, S1). Of the files that move whole in
  S4, over the file cap on 2026-12-28, counted with ESLint: `apply.ts` (1,869 code lines) and
  `cells.ts` (547) of `dmn/` and five files of `packages/decisions`, `analyze.ts` (1,100) the largest.
  S1's are split: `value-chain/apply.ts` (1,017) since [#653][pr653], and of `team-topology/`
  `layout.ts` (539) since [#659][pr659], `place.ts` (1,115) and `apply.ts` (635) since
  [#660][pr660].
- **Windows:** the suite has no Windows CI; designIQ local has `local-windows`
  (`.github/workflows/validate.yml:430`), which also runs the tests of the packages that leave in
  S1, S2 and S4 (`:506-513`). Hence the Windows gates above.
- **Licences:** `packages/model-engines/src/kit/manhattan.ts:1-19` ports diagram-js 15.30.1
  without a licence header and needs diagram-js's MIT notice. Decisions goes from MIT to
  Apache-2.0 if it moves to Miragon/bpmn-modeler (whether Miragon holds every author's copyright:
  not verified). The MCP SDK is Apache-2.0 (npm) in an MIT suite, and from S4 the app bundles the
  Apache-2.0 BPMN and DMN modelers. The owner's word on bpmn.io's licence and CC0-1.0 is still
  open (`suite:modelers/board/CLAUDE.md:133-134`).
- **Bundle size:** the BPMN modeler is about 3.9 of the board's 6.7 MB of script
  (`suite:modelers/board/CLAUDE.md:137-139`); designIQ local's one widget must stay under
  4,000,000 bytes and measured 3,582,012 with bpmn-js (ADR 0010). One page with both Miragon
  modelers may not fit (inferred); `/design` alone is not measured.
- **The validator CLI stays stable:** name, bin, flags, exit codes, JSON, rule ids and messages.
  "Within a major, a check that fails content an earlier release passed arrives as a `WARN`
  first" (`packages/validator/README.md:275-276`), so severity stays host policy. Every suite
  package it inlines must be declared, or tsdown copies it silently
  (`packages/validator/package.json:51`). Today tsdown copies `@emaarco/dmn-js-simulation` on
  purpose, so the published gate runs the exact simulator the Live Host runs (`:51`); once
  decisions comes from npm, that guarantee needs decisions' own exact pin. designIQ releases one
  component, `.` (`release-please-config.json:5-6`), whose extra-files carry the validator's
  version, the `design-iq` plugin, CLAUDE.md and the skills' `@5` marker (`:8-80`;
  `CLAUDE.md:129`): a breaking change in designIQ in any stage raises the major that content
  repositories run. So no stage lands a breaking change in designIQ, or a validator major is
  planned with it.
- **Consumers that follow:** the Live Host (`/mcp`, the content gate, the BPMN path); `apps/web`
  (widgets, the Checks panel, `test/browser/engine-output.browser.test.ts:41-44`, which reads the
  engine goldens); `apps/vscode`, which imports `@designiq/notations` and its codecs and so takes
  the S2 façade into its VSIX, while S5 changes nothing for it (BPMN already opens in Miragon's
  extension, `apps/vscode/src/extension.ts:6-7`, and it bundles neither bpmn-js nor dmn-js);
  `packages/mcp`; the five `process-documentation` skills that run the validator; the
  collaborative-modeling skill, which recognises designIQ local by its tool names (`whereami`,
  `edit_text`, `edit_model`, `describe_operations`;
  `process-documentation/.claude/skills/collaborative-modeling/SKILL.md:82-85`), ships in the
  `design-iq` plugin and is mirrored to process-documentation-starter; the `design-iq` plugin.
- **Decisions move twice**, and the program takes months, which is why each stage pays off alone.
- **Pins and Node:** the suite's Dependabot ignores every `@miragon/*` package
  (`suite:.github/dependabot.yml:33-37`), and the board still pins `@miragon/bpmn-modeler` 1.13.0
  against 1.15.1, so BPMN, DMN and bpmn-cli need an exception there. bpmn-cli 0.10.0 declares Node
  `>=24` (npm); the suite still supports Node 22 (`^22.22.2 || >=24.15.0`, `suite:package.json:6`).
  The mismatch is not new: the `.mcpb` declares a floor of Node 20 today
  (`runtimes.node` in `apps/local/scripts/build-mcpb.ts`). Whether bpmn-cli runs on Node 22: not
  verified.

**Effort** (person-days, inferred from line counts and the earlier designs; nothing measured; the
review time comes on top; C4 and Business Model Canvas are outside it):

| Stage                                                    | Estimate       |
| -------------------------------------------------------- | -------------- |
| S0: seam, tests, goldens, pin, validator split, enablers | 12 to 18       |
| S1: kit, four engines, readings of six notations         | 25 to 35       |
| S2: notation contract, server core, designIQ local on it | 15 to 25       |
| S3: widget host, Miragon Design, CI and release          | 15 to 25       |
| S4: BPMN, decisions, DMN engine, adapters, replacement   | 35 to 50       |
| S5: the web client on the Miragon modelers               | 20 to 30       |
| S1's seams in designIQ: conformance, fence, readings     | 3 to 6         |
| The seams before the S2, S3 and S4 copies                | 8 to 14        |
| Later: adapters and decisions into Miragon/bpmn-modeler  | 10 to 20       |
| **In all**                                               | **143 to 223** |

## What this changes in ADR 0010, 0009, 0006 and 0005

- **ADR 0010, decision 8** is widened: not only the engines go, but their readings, the gate,
  the change loop, the server and the app (decisions 3, 4 and 8 here). Its alternative "A
  separate repository: the user leaned towards an app in this monorepo (2026-12-03)" (`:410-411`)
  is reversed for the app; its "Later: engines upstream" (`:349`) is scheduled; its open
  question "Where the moved modules live" (`:429`) is answered. Its open question on `packages/mcp` (`:430`) is answered by
  decision 15. In S4 designIQ local is retired
  and ADR 0010 is superseded: decision 9 (distribution) passes to the suite app, and decision 1
  (`designiq.yml`) holds only for designIQ's server, while the suite app has a folder rule of its
  own. ADR 0010's "Later" for the generic tools on the Live Host is settled by S2 (decision 14).
- **ADR 0005:** the Live Host's `/mcp` becomes designIQ's only MCP server (decision 14), built on
  the suite's tool modules; its transport, sign-in and resource server stay as ADR 0005 decided.
- **ADR 0009:** bpmn-cli stays the BPMN engine, exactly pinned. Decision 1 declined a package
  `@designiq/bpmn-edit` for the Live Host's glue (`0009:53-56`); its amendment of 2026-12-04 put
  the glue into `@designiq/model-engines` (`0009:60-66`). In S4 the glue moves on to `@miragon/bpmn-operations` in the suite, and the fence `one-bpmn-engine` follows it. In S2 its tools on `/mcp`
  (`get_process_outline`, `edit_process`, `layout_process`) are rebuilt on the suite's tool
  modules; whether their names stay is open ([below](#preconditions-and-open-questions)).
- **ADR 0006, decision 5:** bpmn-js and dmn-js, the first two plugins, give way to Miragon's
  modelers in S5.

ADR 0003 keeps its text: its mechanism holds, and only the fences that guard moved code are
retargeted ([above](#keeping-the-copies-from-drifting)).

## Alternatives considered

- **Engines only, the MCP layer and designIQ local stay here** (the recommendation of
  2026-12-16): the least friction, but the suite's notations get no MCP product and the server
  stays designIQ's. Overruled by the user, 2026-12-16 (decision 8).
- **Two local apps for good,** designIQ local and Miragon Design side by side: two tool layers
  with the same tool names, two plugins and two guards on one folder. Rejected, 2026-12-16
  (decision 8: designIQ local is retired).
- **designIQ's plug-ins in the suite app** (the `designiq.yml` rule, the validator's rules,
  Markdown, the decision tools), by a plug-in mechanism in the app or a bundle of the app that
  designIQ builds (the proposal of 2026-12-16): rejected, 2026-12-17 (decision 8). The local
  bundle needs none of it.
- **A local designIQ MCP product beside the server** (designIQ local kept as a composition):
  rejected, 2026-12-17 (decision 14).
- **Moving `apps/local` whole, with its designIQ dependencies:** the suite would import
  `@designiq/*`. Rejected by the dependency rule (decision 1).
- **A repository of its own, as bpmn-cli has:** a third release line beside the suite's modelers,
  their conformance kits and release plumbing. The earlier recommendation named it the fallback if
  the suite declined; the user, the suite's main author, agreed to the suite instead (2026-12-18).
- **BPMN and DMN stay designIQ plug-ins** (option a): the suite app would lack both and designIQ
  would keep bpmn-js and dmn-js. The user chose decision 9.
- **Decisions straight into Miragon/bpmn-modeler:** preferred if its maintainers agree early
  (decision 12); otherwise blocked by the points under "Later".
- **A suite MCP product next to designIQ local** (a design of 2026-12-16: a suite server and plugin
  of their own while designIQ local stays whole): rejected, 2026-12-16 (decision 13).

## Preconditions and open questions

**Preconditions:**

- **The suite agrees:** met on 2026-12-18. The user founded the suite (its bootstrap commit,
  2026-08-27; its oldest commit, 2026-06-05, from the Wardley Maps modeler's history it took in, is
  the user's too), wrote 473 of the 705 commits people made and is its only code owner
  (`suite:.github/CODEOWNERS:1-2`), a stopgap until [Miragon/modeler-suite#327 chore: define
  long-term code ownership for the modeler suite][ms327] decides ownership per area. Since November
  another author writes most of the suite's commits (110 of 129 since 2026-11-01) and, like the
  user, is a required reviewer of its npm, VS Code and Orca releases (either one approves), so
  [#755][ms755] keeps them informed and [#327][ms327] settles the ownership of the operations
  packages, the server core, the app and, from S4, `modelers/bpmn` and `modelers/dmn` in lasting
  terms.
- **Who publishes a new `@miragon` name on npm:** each new name (the kit, the eight operations
  packages, six in S1 and BPMN and DMN in S4, and later the server core, the app and the decisions
  package) needs a first publish by hand with two-factor sign-in
  (`suite:docs/ci-and-releases.md:319-334`), which no agent can do. The suite's earlier packages
  were bootstrapped by an account that is neither the user's nor that author's GitHub login
  (reported, from npm's maintainer list). On 2026-12-19 the user chose to get publish rights in
  the scope and to do the first publishes.
- **Miragon/bpmn-modeler's maintainers agree** before S4: one adapter rather than two
  (bpmn-modeler#2008 Stage B), the DMN asks, and where decisions lands (bpmn-modeler#1567).
- **The checks of [section 9][plan9]:** N7 before the first swap and after every engine pull
  request; N1 to N4 per notation in S1; N0
  and N8 in S3; N5 and N6 in S4. What of N0 to N4 and N7 needs no Claude runs by itself
  ([S1](#s1-engines-and-readings-one-notation-at-a-time)); N5, N6 and N8 are open.
- **bpmn-modeler#2957 and bpmn-modeler#3100 closed** before S5; the latter waits on
  bpmn-modeler#2008 Stage A.

**Open questions:**

- **The Live Host's tool names after S2:** `get_process_outline`, `edit_process` and
  `layout_process` kept beside the generic `edit_model` and `layout_model`, or deprecated with a
  notice; and whether `save_model_content` stays for notations without an engine or gives way to
  the text lane (`edit_text`), as in designIQ local.
- **The suite app's name until S4.** From S3 to S4 the suite app and designIQ local would both be
  called "Miragon Design" (`apps/local/src/domain/names.ts:10`), with two guards and overlapping
  tools on one folder. A preview name for the suite app, no public release of it before S4, or
  designIQ local switching to it in S3: not decided. The suite's skills name a "Miragon AI Design"
  in which Claude writes the file itself (`suite:CLAUDE.md:272-274`,
  `suite:modelers/wardley-maps/plugins/wardley-maps-modeler/skills/wardley-mapping/SKILL.md:23`),
  the opposite of designIQ local's rule; whether it is the same product: not verified.
- **If bpmn-modeler#2008 Stage B ships its adapter before S4:** the suite adopts it, so that D10's
  second step comes first (open, for the user to confirm).
- **The suite app's folder rule,** and its text policy: the suite's skills let Claude write the
  file, designIQ's guard does not.
- **Reference checks in the suite app:** designIQ's folder checks (`refs/dangling`,
  `refs/stale-path`, `content/duplicate-id`) and the renames that rewrite references
  (`notations/retarget.ts`) stay designIQ's; whether the suite app checks references across its
  folder is the suite's to decide.
- **Names:** the app's npm package, bin and plugin (a plugin's name is permanent,
  `suite:CLAUDE.md:272-273`); the server core; the notation contract as a kit entry or a package.
- **What C4 and Business Model Canvas need:** an engine and a reading each (C4's DSL has
  `applyEdit`, `suite:modelers/c4/packages/dsl/src/index.ts:27`), an IDE editor for C4, and BMC
  published or bundled. Who builds them is open, and they are outside the estimate.

[plan9]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-phase-2.md#9-checks-only-the-user-can-do
[pr590]: https://github.com/Miragon/design-iq/pull/590
[ms327]: https://github.com/Miragon/modeler-suite/issues/327
[ms724]: https://github.com/Miragon/modeler-suite/issues/724
[ms742]: https://github.com/Miragon/modeler-suite/pull/742
[ms755]: https://github.com/Miragon/modeler-suite/issues/755
[ms755c]: https://github.com/Miragon/modeler-suite/issues/755#issuecomment-7864170570
[pr602]: https://github.com/Miragon/design-iq/pull/602
[pr603]: https://github.com/Miragon/design-iq/pull/603
[pr604]: https://github.com/Miragon/design-iq/pull/604
[pr605]: https://github.com/Miragon/design-iq/pull/605
[pr606]: https://github.com/Miragon/design-iq/pull/606
[pr607]: https://github.com/Miragon/design-iq/pull/607
[pr614]: https://github.com/Miragon/design-iq/pull/614
[pr615]: https://github.com/Miragon/design-iq/pull/615
[pr616]: https://github.com/Miragon/design-iq/pull/616
[pr618]: https://github.com/Miragon/design-iq/pull/618
[pr619]: https://github.com/Miragon/design-iq/pull/619
[pr620]: https://github.com/Miragon/design-iq/pull/620
[pr623]: https://github.com/Miragon/design-iq/pull/623
[pr631]: https://github.com/Miragon/design-iq/pull/631
[pr637]: https://github.com/Miragon/design-iq/pull/637
[pr646]: https://github.com/Miragon/design-iq/pull/646
[pr647]: https://github.com/Miragon/design-iq/pull/647
[pr648]: https://github.com/Miragon/design-iq/pull/648
[pr652]: https://github.com/Miragon/design-iq/pull/652
[pr653]: https://github.com/Miragon/design-iq/pull/653
[pr655]: https://github.com/Miragon/design-iq/pull/655
[pr656]: https://github.com/Miragon/design-iq/pull/656
[pr657]: https://github.com/Miragon/design-iq/pull/657
[pr658]: https://github.com/Miragon/design-iq/pull/658
[pr659]: https://github.com/Miragon/design-iq/pull/659
[pr660]: https://github.com/Miragon/design-iq/pull/660
[pr661]: https://github.com/Miragon/design-iq/pull/661
[pr667]: https://github.com/Miragon/design-iq/pull/667
[ms756]: https://github.com/Miragon/modeler-suite/pull/756
[ms757]: https://github.com/Miragon/modeler-suite/pull/757
[ms758]: https://github.com/Miragon/modeler-suite/pull/758
[ms759]: https://github.com/Miragon/modeler-suite/pull/759
[ms760]: https://github.com/Miragon/modeler-suite/pull/760
[ms766]: https://github.com/Miragon/modeler-suite/pull/766
[ms775]: https://github.com/Miragon/modeler-suite/pull/775
[ms778]: https://github.com/Miragon/modeler-suite/pull/778
[ms800]: https://github.com/Miragon/modeler-suite/pull/800
[ms801]: https://github.com/Miragon/modeler-suite/pull/801
[ms812]: https://github.com/Miragon/modeler-suite/pull/812
[ms813]: https://github.com/Miragon/modeler-suite/pull/813
[ms816]: https://github.com/Miragon/modeler-suite/pull/816
[ms817]: https://github.com/Miragon/modeler-suite/pull/817
[ms818]: https://github.com/Miragon/modeler-suite/pull/818
[ms728]: https://github.com/Miragon/modeler-suite/issues/728
[bm1567]: https://github.com/Miragon/bpmn-modeler/issues/1567
[bm2008]: https://github.com/Miragon/bpmn-modeler/issues/2008
[bm2957]: https://github.com/Miragon/bpmn-modeler/issues/2957
[bm3100]: https://github.com/Miragon/bpmn-modeler/issues/3100
