# designIQ local phase 2, "Alle Notationen für Claude": implementation brief

The plan of phase 2 (ADR 0010, `local-designiq-design.md` "Phases"). It is no user doc and stays off
the site (`srcExclude`). Each PR of the track names the section it implements.

Status 2026-12-07. For the agents that implement the track. Code references point at `main`,
commit `66441f3`, read in a checkout of that commit with a fresh `node_modules`.
Package versions come from its `node_modules/.pnpm`.

Shipped: PRs 1 to 12 of section 5, in the pull requests the design doc lists with what each
implements ([Phases](local-designiq-design.md#phases)); PR 13 waits for ADR 0010's open question,
and PR 14 is not built (E23 (a)). Still open is PR 12's gate: the checks N0 to N8 of section 9. What
of N0 to N4 and N7 needs no Claude runs by itself in the MCP Inspector (section 9 names what is left).

Revision 2 (2026-12-07), after a review of 31 points: every point was checked against that checkout
before it was applied. Main changes: the engine kit's tests are collected by the package's test
script; the guard hook, the tool descriptions and the user-facing texts move with the engines;
Team Topology placement gets an explicit decision (E19); the Context Map rule split follows the
schema model's own errors and warnings; DMN reports name only outline ids; PRs are smaller and
engine PRs sit on `main` side by side; new decisions E19 to E23.

Inputs:

- three fact sets of this workflow (engine host, the JSON notations, DMN), each with sources;
- two independent designs: "per-notation" (one op language per notation, engines on a shared
  kit) and "generic-first" (one structured-op core over per-notation vocabularies);
- the scratch probes those steps ran (round trips, timings, rule and placement prototypes), kept
  in the planning session, not in this repository.

Section 2 says, point by point, which design this brief takes and why. Section 8 lists every fact
with its status: "verified here" (read in the checkout while writing this brief), "verified"
(read in code by an earlier step, not re-read here), "measured" (one scratch run by an earlier
step) or "inferred".

## Starting point: what `main` already has

Phase 1 and the whole `.mcpb` track are merged (all on 2026-12-07):

| PR                                                                                                                                               | What it gives this track                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| [#490 feat(local): designIQ local phase 1, a stdio MCP server with all seven modelers (ADR 0010)](https://github.com/Miragon/design-iq/pull/490) | `apps/local`, `edit_model` for BPMN, `edit_text` for Wardley, Event Storming and Markdown, the canary sweep       |
| [#491 feat(local): start without a folder, with the designIQ workspace and recent folders](https://github.com/Miragon/design-iq/pull/491)        | the workspace the user checks below runs in                                                                       |
| [#492 feat(local): the .mcpb as a release asset, installable on macOS](https://github.com/Miragon/design-iq/pull/492)                            | the release asset every phase-2 PR ships in; the `.mcpb` bundles the BPMN worker as its own entry                 |
| [#493 feat(local): designIQ local on Windows, as a preview](https://github.com/Miragon/design-iq/pull/493)                                       | line endings kept by the store: engines must compare canonical forms after LF normalization                       |
| [#494 feat(local): files in and out, with import_model and image export for BPMN and DMN](https://github.com/Miragon/design-iq/pull/494)         | `import_model` brings hand-written files in: the first engine write of such a file is the canonical-form question |
| [#495 feat(web, local): switch and create models inside the modeler](https://github.com/Miragon/design-iq/pull/495)                              | the widgets reload after an engine write                                                                          |
| [#498 feat(local, web): a cap for the model lists, and every model still reachable](https://github.com/Miragon/design-iq/pull/498)               | nothing this track depends on                                                                                     |

The only open PR is the release PR [#489 chore(main): release 5.19.0](https://github.com/Miragon/design-iq/pull/489).
Run `gh pr list` again before you start.

**What phase 1 left for phase 2** (all verified here):

- `OP_LANE = ["bpmn"]` (`apps/local/src/domain/edit-lanes.ts:14`); every other notation without
  a lane gets "Its editing engine comes in phase 2" (`:44-46`).
- The server instructions say "Team Topologies, Context Maps and Value Chains have no edit tool
  yet" (`apps/local/src/mcp/instructions.ts:48`; the file has 56 lines, so the fact step's
  `:145-152` is wrong).
- `describe_operations` answers `engine: false` for every notation but BPMN
  (`apps/local/test/server-tools.test.ts:564-581`).
- The skill's table (`apps/local/plugin/skills/designiq-local/SKILL.md:87-97`) says "nothing yet"
  for Team Topology (`:93`), Context Map (`:94`), Value Chain (`:95`) and Board (`:97`), and
  "nothing" for DMN (`:90`).
- `docs/designiq-local.md:4-8` tells users Claude edits processes, Wardley Maps, Event Storming
  boards and documents only.
- The Claude Code plugin's guard hook tells Claude where to go instead of Read or Edit
  (`apps/local/plugin/hooks/guard.mjs:1072-1091`, `hintFor`): DMN "a person edits a decision in its
  modeler", board "designIQ has no editor for a board yet", Team Topology, Context Map and Value
  Chain fall through to "a person edits it in its modeler (open_x)". `apps/local/test/guard.test.ts:63`
  asserts that a Read of `teams.tt` names `open_team_topology_modeler`; `guard-drift.test.ts:30-51`
  holds the guard's extensions and open tools to the registry, not `hintFor`.
- The tool descriptions are BPMN-only: `edit_model` "in this version BPMN processes ... a person edits
  any model in its modeler" (`apps/local/src/mcp/edit-tools.ts:184-190`), `describe_operations` "for a
  notation without an editing engine in this version" (`:234-237`), `layout_model` "In this version
  BPMN processes" with only tidy and redraw (`:251-255`). Today 636, 216 and 379 characters.
- Other user-facing texts say what Claude cannot edit: the Claude Desktop extension page
  (`apps/local/scripts/build-mcpb.ts:232-236`; its keywords at `:281-294` name no board or Markdown),
  `docs/mcp-integration.md:51-52`, the root CLAUDE.md map row for `apps/local/`, ADR 0010
  "Consequences" (`docs/adr/0010-local-designiq.md:212`) and its open question's premise (`:241-242`),
  the design doc (`docs/local-designiq-design.md:975`, the per-notation table `:1209-1219`, `:1331`).
  `process-documentation/.claude/skills/collaborative-modeling/SKILL.md:82-85` tells Claude to "edit
  the files", which the guard denies wherever designIQ local's plugin is installed.

## Rules every PR keeps

- **The hard rule (ADR 0010).** No model-visible result carries a model file's text: not in the
  text block, not in structuredContent, not in an error, not in a stderr line. An engine's new
  text goes to `io.check` or `io.write` and nowhere else. Report lines and refusals are built
  from op index, verb, the ids the notation's outline shows, kind words, names (cut at 120
  characters) and key names. Never a coordinate, a size, waypoints, a colour value, a z key,
  DMNDI, an id the outline does not show (DMN: 4.5), a parser's message, a zod message or a
  schema model's message. One exception, DMN only: a FEEL cell may appear cut at
  `ITEM_TEXT_CAP` (120, `apps/local/src/domain/outline/types.ts:15`), the outline's budgeted slot
  (`apps/local/src/domain/outline/dmn.ts:23`; design doc "CI tests", `:1586-1589`); the canary
  sweep's DMN canaries stay out of cells. `apps/local/test/canary-sweep.test.ts` gains a case for
  every new engine, DMN included, and its `layout_model` loop (today BPMN only, `:305-308`) runs
  for every engine notation. The sweep's `leaks()` (`apps/local/test/mcp-session.ts`) finds a
  canary in part too, ten characters in a row of its random part: a canary planted in a slot a
  result shows on purpose (a name, a note) sits past that slot's cut.
- **The structuredContent mirror.** Every model-visible result repeats its text's facts as data
  (`modelResult`, `refusalResult`, `apps/local/src/mcp/results.ts:20-40`). Every edit report fits
  `ANSWER_LIMIT` (4096 bytes) after `fitLists`.
- **Shared lists come from the registry.** From PR 2 on, `insteadOf`, the instructions' "to change
  a model" paragraph, the three tool descriptions' notation lists and the `describe_operations`
  answer are generated from `@designiq/model-engines/engines`; drift tests hold the skill's table
  and the guard's embedded `EDIT_NOTATIONS` to it. An engine PR adds one registry line, one guard
  list entry, one skill row, its own folder, its kit file and its docs, nothing else shared.
- **Windows stays a preview.** From PR 1, the `local-windows` job runs
  `pnpm --filter @designiq/model-engines test` (today it runs local's `test:portable`, notations
  and content-core only, `.github/workflows/validate.yml:489-498`); from PR 10 also
  `@designiq/decisions`. Every engine's K1 and K12 have a CRLF variant. The checks W1 to W6 of the
  design doc (`docs/local-designiq-design.md:1542-1550`) are not extended.
- **BPMN stays byte-identical.** The `bpmn-cli` pin (0.10.0), its worker, `one-bpmn-engine`,
  `BpmnEditResult`, the `bpmn-edit/<code>` codes and every message. `packages/model-engines/test/bpmn-edit.test.ts`
  and the Live Host's tests for its opt-in BPMN tools pass unchanged. If one of them needs an edit,
  the PR is wrong.
- **`@designiq/model-engines` stays what the arch rules say** (`.dependency-cruiser.mjs:246-315`):
  no I/O, `'.'` starts no thread, host-agnostic (no `dmn-js`, `diagram-js`, `@miragon/*-renderer`,
  `live-client`, MCP SDK), no console output. A PR that moves the worker updates the exact paths
  in `model-engines-index-starts-no-thread`, `apps/local/scripts/build-mcpb.ts:126-137` and
  `packages/model-engines/test/entries.test.ts` together.
- **The engines stay out of the Live Host.** The Live Host imports `'.'` and `./node`
  (`apps/live-host/src/http/mcp.ts:56-57`), so the engine registry and everything it loads (schema
  models, `dmn-moddle`, the DMN analysis) live in a new subexport `./engines` that only
  `apps/local` imports. A dependency-cruiser rule in PR 1 forbids `apps/live-host` to import it
  until the Live Host's own PR.
- **Exact pins in lockstep.** A schema model, `dmn-moddle` or `zod` that the engines import is
  pinned exactly at the version the renderer or `dmn-js-shared` resolves.
  `packages/validator/test/schema-model-pins.test.ts` gains `@designiq/model-engines` as a
  consumer.
- **Ops never take coordinates.** An op names ids, `$aliases`, unique names and neighbours. New
  ids are readable and deterministic, never nanoid. Ids never change on a rename.
- **A dry run is an edit that does not write.** It returns the same report and asks the same
  gate (`io.check`), including the DMN behaviour diff.
- **Test first.** Each PR below names the tests that fail today. Write them first.
- **Gates per PR:** `pnpm arch`, `pnpm lint`, `pnpm typecheck`, and the tests of every package the
  PR touches (at least `@designiq/model-engines` and `@miragon/design-iq-local`). After a fixture
  edit, `pnpm validate`. A PR that adds a dependency also runs `build:mcpb` and records the
  `.mcpb` size in its description. Every engine PR runs K13 (timing) for its notation.
- **Words.** Server texts are English. In docs, brand-lint's hard rules apply: no em dash as a
  connector.
- **pnpm only.**

---

## 1. Goal and scope

"Alle Notationen für Claude" means: Claude changes every model of every notation itself, through
the designIQ tools, without seeing file text. Each goal can be checked.

| #   | Goal                        | Measure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Claude edits every notation | `edit_model` saves a change on BPMN, Context Map, Board, Value Chain, Team Topology and DMN; `edit_text` stays for Wardley, Event Storming and Markdown. `describe_operations` answers `engine: true` for the six op notations. A test holds the instructions, the three tool descriptions, the skill's table, the guard's `hintFor` and the `.mcpb` long description to `EDIT_NOTATIONS`: each names every engine notation as one Claude edits. A grep limited to `apps/local/src`, `apps/local/plugin/skills` and `docs/designiq-local.md` finds no "phase 2" and no "no edit tool yet" (the design doc and ADR 0010 keep the phrase by design). |
| G2  | The hard rule holds         | The canary sweep (DMN included) and the outline-leak test pass with one edit and one layout per engine notation, the DMN canary file of `outline-leak.test.ts:266-305` among them. Engine kit K9 and K10 pass. A 50-op batch on the largest fixture of each notation fits 4096 bytes after `fitLists`.                                                                                                                                                                                                                                                                                                                                             |
| G3  | BPMN unchanged              | A golden `BpmnEditResult` written before the refactor stays byte-identical. `bpmn-edit.test.ts`, `server-tools.test.ts:500-513` and the Live Host's BPMN tool tests pass without an edit.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| G4  | Deterministic, stable ids   | The same batch on the same text gives the same bytes and the same report (K4). Every existing id survives every catalog example (K5). No new id has nanoid's shape.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| G5  | Canonical writes only       | An empty batch on a canonical fixture is `unchanged` and writes nothing (K1). Every write is the schema model's serializer, `encodeBoard`, or `dmn-moddle`'s `toXML({ format: true })`. The first write of a non-canonical file says so in a note.                                                                                                                                                                                                                                                                                                                                                                                                 |
| G6  | Positions without numbers   | No overlaps after every catalog example and every layout mode (K7). Team Topology interactions keep their pairs (K-TT). `repair` on modeler-made Value Chain and Team Topology fixtures leaves the file byte-identical (K-VC, K-TT). Every element that moved is named in the report (K8).                                                                                                                                                                                                                                                                                                                                                         |
| G7  | Decision tests stay honest  | No DMN edit, dry run or not, turns a passing stored case red unless the batch names it in `accept`, which Claude sends only after the user's yes on a dry run (E10). Claude never writes an expected value (CLAUDE.md hard rule 5).                                                                                                                                                                                                                                                                                                                                                                                                                |
| G8  | Tool surface stays lean     | Still 29 tools (`apps/local/test/server.test.ts:222`); 30 if PR 13 lands, 31 more only under E23 (b). `describe_operations` text at most 3,000 characters per non-BPMN notation (K14). The three edit tool descriptions together at most 1,600 characters (today 1,231; budget proposed).                                                                                                                                                                                                                                                                                                                                                          |
| G9  | Responsive near the cap     | While one attempt runs on a synthetic document near 8,000,000 bytes, designIQ local's stdio server answers a ping within 2 s, and a save waits for no attempt: the engines and their gate run in one worker thread, the store's save gate in another (`WorkerRunner`, section 5). `apps/local/test/engine-stall.test.ts` measures it near the cap (windows-latest: 2.5 times, `kitBoundOn`); a save's own checks are not bounded. K13 still times one attempt per engine and prints its figures in every engine PR.                                                                                                                                |

**Not in this track:**

- the Live Host's generic tools (its own PR later, with a worker; design doc decision of
  2026-12-03, `docs/local-designiq-design.md:1574-1577`);
- op engines for Wardley (`@miragon/wardley-transforms`) and Event Storming: `edit_text` stays
  (`docs/local-designiq-design.md:1577-1579`);
- Board and Markdown widgets; adding images to a board (image upload is "not built yet",
  CLAUDE.md);
- DMN business knowledge model logic, decision services, boxed expressions, DMN 1.1 and 1.2
  (refused as `dmn-edit/unsupported`, kept intact);
- Team Topologies opinion heuristics (facilitating without an enabling team and the like);
- moving the engines upstream to Miragon/modeler-suite (after the session check, ADR 0010
  decision 8);
- `edit_text` on the generic loop (dry run, conflict on re-application): its own PR later;
- a layout library (dagre, elk): none is a dependency today;
- operations on a model file itself (rename, move to another folder, delete, copy), unless the
  user picks E23 (b). None of the 29 tools does it (`apps/local/test/server.test.ts:193-217`) and
  the guard denies a Bash command that names a model file (`guard.mjs:14-15`), so a person renames
  in Finder or Explorer. Ids are file stems, so a rename breaks `calledElement` and
  `calledDecision` links (CLAUDE.md hard rules 4 and 5) and stale board nodes (hard rule 7);
  `validate` reports them and Claude repairs them with `edit_model` (BPMN `set`, the Board
  engine's `set file`).

`record_decision_tests` is an optional last PR, only after ADR 0010's open question is decided
(decision E11).

---

## 2. Design choices: which approach, point by point

| #   | Point                                                             | Taken                                                                                                                                              | Why (one line)                                                                                                                                                                                                                                      | Grafted from the other                                                                                                     |
| --- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Engine structure                                                  | per-notation: one engine per notation on a shared `kit/`                                                                                           | The hard parts (TT spatial links, VC splices and routes, board groups) differ per notation; generic's own risk 3 says its hooks would carry them anyway                                                                                             | generic's runtime safety net, canonical compare after LF normalization, the dropped-fields check (as a note, 3.3 step 2.6) |
| 2   | Where the gate runs                                               | both: host-side `gatedApply`, engines pure                                                                                                         | Engines then need nothing of designIQ when they move upstream                                                                                                                                                                                       | the counted-message identity of `bpmn/validator.ts` moves to a shared `core/findings.ts`                                   |
| 3   | Op key checking                                                   | per-notation: closed zod objects per op                                                                                                            | One source for the parser, `describe_operations` and the kit; zod 4.6.7 is already the schema models' peer                                                                                                                                          | generic's rule: messages from issue path and code only, never zod's text                                                   |
| 4   | Attribute changes                                                 | per-notation: `set: {}` and `unset: []`                                                                                                            | bpmn-cli's `set id* set unset` is exactly this (opsTable, verified here)                                                                                                                                                                            |                                                                                                                            |
| 5   | Link keys                                                         | role words where the domain has roles (CM `upstream`/`downstream`, TT `provider`/`consumer`, `between` for symmetric), `source`/`target` elsewhere | Direction cannot be guessed wrong; `source`/`target` matches bpmn-cli's `connect source* target*`                                                                                                                                                   | generic's DMN `connect` that infers the requirement kind from the ends                                                     |
| 6   | Domain rules under `lint`                                         | per-notation: what the schema model files as an error refuses whatever `lint`; its warnings are reported                                           | `lint` means the validator's ERRORs in both hosts, and the canvas never lets anyone create the schema model's errors (CM renderer, verified here, 4.1)                                                                                              | generic's measured rule split (`cm-rules.mjs`)                                                                             |
| 7   | `layout_model` modes                                              | generic: `tidy`, `redraw` and a new `repair`                                                                                                       | Only `repair` promises to move nothing that has a place (no team, context, step, node, decision or input data); it re-seats TT interactions, re-routes edges, re-picks handles and draws what has no shape. DMN "place" and VC "route" fold into it | per-notation's table of what each mode means per notation                                                                  |
| 8   | Worker                                                            | generic: behind a `ChangeRunner` seam; inline at first, in a worker thread since the Worker fallback (section 5)                                   | The seam keeps threads out of the engines; near the cap a gated attempt held local's stdio server for seconds (G9), so local runs them on `WorkerRunner`                                                                                            | per-notation's plain-data `EngineContext`                                                                                  |
| 9   | Result wire                                                       | generic: `ChangeAnswer` kept, `layout` optional, a new `tests: string[]`                                                                           | One wire for all; the DMN behaviour diff gets its own list `fitLists` can cut                                                                                                                                                                       | per-notation's rule: no template has a numeric geometry slot                                                               |
| 10  | Team Topology ends                                                | per-notation: `interactionEnds` with seated, corridor, unresolved                                                                                  | It resolves the validator fixture's three loose interactions, which overlap no team                                                                                                                                                                 | generic's `neighbours` line in words; new here: the corridor uses the interaction's own extent (F27)                       |
| 11  | TT direction warning                                              | per-notation: "x-as-a-service whose upper team is a platform"                                                                                      | The file stores no provider, so only team types can be checked                                                                                                                                                                                      |                                                                                                                            |
| 12  | TT arrangement                                                    | both, merged: keep the detected arrangement; a new file gets columns                                                                               | In sample.tt both stream-aligned columns face the platform, in ride-hailing.tt's lanes only the lowest does; a new column faces the platform only if the platform may widen (E19)                                                                   | per-notation's lanes or columns detection                                                                                  |
| 13  | Board model node ids                                              | generic: `n_<stem>_<notation>`                                                                                                                     | The same stem can exist in two notations, so `n_<stem>` collides                                                                                                                                                                                    | per-notation's `group` and `ungroup` semantics                                                                             |
| 14  | DMN analysis                                                      | generic: a new `@designiq/decisions/analyze` subexport inside the engine                                                                           | `analyze.ts` and `model.ts` import no inferno module (imports verified here; that nothing loads it is inferred until PR 5's child-process test pins it, F38), so the engine can refuse added analysis ERRORs itself                                 |                                                                                                                            |
| 15  | DMN behaviour diff                                                | generic: `io.behaviour` on the host io; the loop owns the refusal                                                                                  | It reads the sidecar (host I/O), and one place for the refusal keeps dry run and edit identical                                                                                                                                                     | per-notation's `accept` semantics: cases stay red until a person updates them                                              |
| 16  | Engine words                                                      | generic: `EngineContext.words` (the host's tool names)                                                                                             | New engines need no second translation table like BPMN's `toolWords` and `engineText`                                                                                                                                                               |                                                                                                                            |
| 17  | Order                                                             | generic: Context Map, Board, Value Chain, Team Topology, DMN                                                                                       | VC is mechanical with a measurable check (routes equal stored); TT carries the design risk and needs its geometry PR                                                                                                                                | per-notation's independent read-side PRs (TT geometry, DMN read side) straight on `main`                                   |
| 18  | DMN PR order                                                      | new: behaviour diff right after the tables, DRD last; DMN is registered only with the behaviour diff                                               | A table edit must never turn a stored case red silently, and the DRD part can be cut (E2)                                                                                                                                                           |                                                                                                                            |
| 19  | Report field for placement                                        | generic: `format` in the engine wire                                                                                                               | `BpmnChangeWire` already calls it `format`; local keeps mapping it to `drawing` (`bpmn.ts:130`)                                                                                                                                                     |                                                                                                                            |
| 20  | Name references, code prefix, first write of a non-canonical file | both agree: exact unique name with a note; `<notation>-edit/<code>`; normalize with a note                                                         | Same in both designs; left to the user as E12, E13 and E6                                                                                                                                                                                           |                                                                                                                            |

---

## 3. The shape every engine shares

### 3.1 Package layout

```
packages/model-engines/src/
  core/contract.ts   ModelEngine, EngineOutput, Applied, ChangeReport, EngineRefusal, OpCatalog
  core/findings.ts   counted-message identity, moved out of bpmn/validator.ts (which imports it)
  core/gate.ts       gatedApply: checkModel before and after, codec check, safety net
  core/fields.ts     the dropped-fields count for JSON notations (3.3 step 2.6)
  core/change.ts     changeModel (changeLive lifted), editModel, layoutModel
  core/registry.ts   the registry's shape (EngineRegistry, engineFor, layoutModesOf); no engine imported
  core/runner.ts     ChangeRunner, InlineRunner
  worker/            runner.ts (WorkerRunner, the './node' export), change-worker.ts (its thread: the
                     shipped registry and the gate, a store's save gate), wire.ts (tasks, answers and
                     errors as plain data)
  engines.ts         the './engines' subexport: ENGINES, EDIT_NOTATIONS, operationsOf; the only
                     module that imports the engine folders (only apps/local imports it)
  kit/               address.ts (id | $alias | unique name), ids.ts (slug, collision),
                     geometry.ts (rects, free-slot sweep, push, tidy's walk), ops.ts (closed zod
                     objects, coordinate keys refused, issue -> words), report.ts (line templates,
                     cut), canonical.ts (LF compare, the canonical-form note)
  context-map/ board/ value-chain/ team-topology/ dmn/
    ops.ts read.ts apply.ts place.ts ids.ts engine.ts (context-map/ also draft.ts, slots.ts, lines.ts,
                     room.ts, tidy.ts, redraw.ts, elements.ts, rules.ts and rule-words.ts; board/,
                     value-chain/ and team-topology/ also a file per part of their document, their batch
                     and their drawing: board/ doc.ts, refs.ts, ..., value-chain/ chain.ts, refs.ts,
                     layout.ts, ..., team-topology/ arrangement.ts, tidy.ts, redraw.ts, drawing.ts, ...)
  bpmn/              unchanged, except that edit.ts runs on core/change.ts
packages/model-engines/test/
  engine-kit.ts                  the harness (K1 to K15), not a test file itself
  engine-kit-<notation>.test.ts  one per engine, at the top level of test/
```

Five parts of this layout have since moved to Miragon/modeler-suite and come back as packages
(ADR 0011, S1): `kit/`, `core/contract.ts` and the dropped-fields count are
`@miragon/modeler-operations`, `context-map/` with its engine-level tests is
`@miragon/context-maps-operations`, `board/` with its own is `@miragon/board-operations`,
`value-chain/` with its own is `@miragon/value-chain-operations`, and `team-topology/` with its own is
`@miragon/team-topologies-operations`. The engine kit's tests on the four notations and the browser
round trip of their output (Context Map's from PR 3) stay here and run the packages' engines.

The package's test script runs `test/*.test.ts` (`packages/model-engines/package.json:17`), which
the shell expands to the top level of `test/` only, and the root `pnpm test` calls that script
(`package.json:18`). So every kit file sits directly in `test/`; a subfolder would be skipped by
`pnpm test` and CI without a sound. PR 2 adds a test that fails when a `*.test.ts` file exists
below `test/` in a subfolder, or when a registered engine has no `test/engine-kit-<notation>.test.ts`.
The kit was called "conformance kit" in the design doc (`docs/local-designiq-design.md:1571`); this
brief calls it the engine kit, because `@miragon/modeler-api` 2.0.0 has a conformance kit of its own,
which designIQ already runs against the five Miragon renderers
(`apps/web/test/browser/miragon-conformance.browser.test.ts:1-47`).

### 3.2 Contract (condensed)

```ts
// core/contract.ts ('.': types and one error class, no I/O, no thread)
import type { RefContext } from "@designiq/content-core";

export type Lint = "block" | "warn";
/** the generic modes; BPMN keeps its exported LayoutMode = "tidy" | "redraw" */
export type ModelLayoutMode = "tidy" | "redraw" | "repair";

/** plain data, structured-clone safe: a worker later needs no change */
export interface EngineContext {
  readonly path: string;
  /** listed models and the models folder; the board checks its model nodes against it */
  readonly refs?: RefContext;
  /** the host's tool names, so engine words need no second translation */
  readonly words: { outline: string; operations: string; layout: string };
}

/** string lines only: fitLists can cut it, nothing in it is file text */
export interface ChangeReport {
  created: string[];
  changed: string[];
  removed: string[];
  renamed?: Record<string, string>; // BPMN only: other engines never change an id
  aliases?: Record<string, string>; // "$pay" -> "ctx_payments"
  warnings: string[]; // findings the change ADDED
  notes: string[];
  format?: string[]; // placement, routing, layout, in words
  tests?: string[]; // DMN behaviour diff
  layout?: { score: number; before?: number }; // BPMN only
}
/** unchanged wire */
export type BpmnChangeWire = ChangeReport & { layout: { score: number; before?: number } };

/** the findings of the engine's own rules (catalog.ownRules) the change added, in its words; the gate puts them first */
export type EngineReport = Omit<ChangeReport, "warnings" | "tests" | "layout"> & { warnings?: string[] };

export interface EngineOutput {
  readonly text: string; // to io.check / io.write only
  readonly unchanged: boolean; // canonical(after) === canonical(before)
  readonly report: EngineReport;
  /** ids the ops declare, for the safety net */
  readonly ids: { created: string[]; changed: string[]; removed: string[] };
  readonly accepted?: readonly string[]; // DMN `accept`
}
export interface Applied extends EngineOutput {
  readonly report: ChangeReport;
  readonly preexisting: readonly string[]; // `[design-iq] rule: message`
}

export type RefusalCategory = "usage" | "model" | "internal"; // 400, 422, 500
export class EngineRefusal extends Error {
  constructor(
    readonly code: string, // kebab: "not-found", "not-facing", ...
    message: string, // op index, verb, ids, kinds, names, key names only
    readonly category: RefusalCategory,
    readonly details: { op?: number; ids?: string[]; rule?: string; send?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "EngineRefusal";
  }
}

export interface OpCatalog {
  readonly ops: readonly { op: string; schema: z.ZodObject; doc: string }[];
  readonly kinds: Readonly<Record<string, readonly string[]>>;
  readonly placement: readonly string[];
  readonly ids: readonly string[];
  /** each applies to templateFor(notation) or to a named fixture; the kit runs every one */
  readonly examples: readonly { on: "template" | string; ops: readonly Record<string, unknown>[] }[];
  readonly refusals: readonly string[];
  /** validator rule families the engine reports in its own words (CM: context-map/semantics) */
  readonly ownRules?: readonly string[];
}

export interface ModelEngine {
  readonly notation: string; // @designiq/notations descriptor id
  readonly catalog: OpCatalog;
  readonly layoutModes: readonly ModelLayoutMode[];
  apply(text: string, ops: readonly unknown[], ctx: EngineContext): Promise<EngineOutput>;
  layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): Promise<EngineOutput>;
}

// core/change.ts
export interface ModelEditIo extends BpmnEditIo {
  refs?(): Promise<RefContext | undefined>; // local: store.refContext
  behaviour?(path: string, before: string, after: string): Promise<BehaviourDiff | undefined>; // DMN
}
```

`BpmnEditIo` stays the four-method interface it is today (`packages/model-engines/src/bpmn/edit.ts:42-52`),
exported from `'.'` unchanged; `ModelEditIo` extends it with two optional methods, so the Live Host
and local keep compiling against `BpmnEditIo`. The registry keys on the descriptor id like
`DERIVERS` and `DOC_CODECS`, with `Object.hasOwn` as `docCodecFor` does.
`EDIT_NOTATIONS = ["bpmn", ...Object.keys(ENGINES)]`, exported from `./engines` only. BPMN is not a
`ModelEngine`: its gate runs inside bpmn-cli and it needs `BpmnEngineRunner`, so the dispatch
special-cases it.

### 3.3 One attempt, step by step

`changeModel` is `changeLive` (`packages/model-engines/src/bpmn/edit.ts:116-220`) line for line,
with `compute` handed in. Per attempt, for a registered engine:

1. Read `modelIds`, `refs` and the text once (as today).
2. `gatedApply`:
   1. `checkModel` before (path, `modelIds`, `refs`).
   2. `engine.apply` or `engine.layout` through the `ChangeRunner`. An `EngineRefusal` becomes
      `AppError("<notation>-edit/<code>")`, status by category.
   3. A structured notation's `codec.check` on the output refuses whatever `lint` says (as
      `contentGate`, `packages/content-core/src/index.ts:128-141`). Failing it is an engine bug:
      `<notation>-edit/unexpected-change`, 500.
   4. `checkModel` after. ERRORs the change ADDED refuse as `<notation>-edit/invalid-model` under
      `block` (listing the preexisting ones, as BPMN does) and are reported under `warn`. Added
      WARNs become `[design-iq] <ruleId>: <message>` lines, except the families in
      `catalog.ownRules`, which the engine already reported in its own words.
   5. **Safety net:** `extractModelGraph` of the canonical input and of the output differ by
      exactly the declared ids (nodes, names, types, edges; for TT also `extra.between`). Any
      other difference is `<notation>-edit/unexpected-change` (internal, exposed, ids only). This
      is the text lane's rule (`apps/local/src/domain/text-edit/dsl.ts`) applied to ops.
   6. **Dropped fields** (`core/fields.ts`, JSON notations, called by `gatedApply`): the graph
      diff cannot see a field the serializer drops. The gate counts the input's object keys at
      every depth that the output lacks. The CM and TT serializers keep foreign keys at the top
      level of the document and of each element but drop keys nested in `position` (probe here:
      `context-maps-schema-model` 0.5.1 drops `position.note`, `team-topologies-schema-model`
      0.23.0 drops a nested `position` key, both keep `x-doc` and `x-el`;
      `notations/review/foreign.mjs`, `foreign3.mjs`). A drop the ops did not ask for is a note with
      a count and the containing key word only ("the write drops 1 field inside a position that
      the Team Topology format does not keep"), never the dropped key's name: the outline-leak
      test plants a canary as such a key (`outline-leak.test.ts:370`). The note follows E6 (with
      E6 (b) it refuses `<notation>-edit/non-canonical` instead).
3. DMN only: `io.behaviour(path, before, after)` gives the `tests` lines. A newly failing case
   not in `accepted` refuses `dmn-edit/tests-would-fail`, on a dry run too.
4. The rest of `changeLive`: `unchanged` writes nothing; a dry run asks `io.check`; otherwise
   `io.write({ merge: false })`; a `PutOutcome` conflict re-applies on `conflict.currentContent`
   up to `MAX_ATTEMPTS = 3`; a pinned `baseVersion` turns any difference into a conflict; on
   attempt 2 or later any 4xx is a conflict.

### 3.4 The grammar (all five engines)

| Verb      | Keys (`*` required)                                                | Meaning                                                                                |
| --------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `add`     | `kind*`, `name` or `text`, `id`, `as`, `set{}`, one placement hint | a new node                                                                             |
| `connect` | the notation's link keys, `id`, `as`, `set{}`, `ifAbsent`          | a new relation                                                                         |
| `set`     | `id*`, `set{}`, `unset[]`                                          | attributes, a CM `pattern` and a TT `mode` included; a name change is a `changed` line |
| `retype`  | `id*`, `kind*` (same family)                                       | a node's kind only: TT team type, CM subdomain                                         |
| `move`    | `ids*`, one placement hint                                         | re-place, or re-splice (VC, DMN order)                                                 |
| `remove`  | `ids*`, `ifExists`, notation keys (`bridge`, `dropConditions`)     | delete; what goes along is listed (DMN: by ends and counts, 4.5)                       |
| `title`   | `name*`                                                            | the document title                                                                     |

Notation verbs: Context Map `reverse`; Board `group`, `ungroup`; DMN `accept`.

- **References:** an id, a `$alias` from an earlier `as`, or an exact unique name (a board model
  node also by its repo-relative `file`). A name resolves with a note (`"Payments" resolved to
ctx_payments`); more than one match is `ambiguous` with the ids; none is `not-found` with up to
  5 closest ids. A reference of the shape of a new id (the catalog's id patterns; BPMN: bpmn-cli's
  default `userTask_checkInvoice`) that no candidate is one character off (but its numbered
  sibling: `Rule_x_1` for `Rule_x_2`) and that names nothing the file holds as another kind or an
  earlier op of the batch removed adds that ids a dry run answered were never saved: a dry run
  saves nothing, so an id it answered names nothing. BPMN adds it only to its plain "No element
  with id", not where bpmn-cli says why the id is gone (an op before this one removed or renamed
  it) or that it names vendor data.
- **Ids:** the notation's house prefix plus a slug from `processIdFromName`
  (`packages/notations/index.ts:251-259`) with `-` swapped for the notation's separator; a
  collision gets `_2`, `_3`; checked against the schema model's own id rules
  (`documentIdProblems`, `isReservedId`, VC `RESERVED_IDS`). An explicit `id` is accepted after
  the same check. `processIdFromName` returns `""` for a name without a Latin letter or digit
  (`:249`, for example "支払い"): the id is then the prefix plus the smallest free number
  (`ctx_1`, `team_1`, `step-1`), never the bare prefix. The schemes are new (inferred from the
  fixtures' style), not a convention the fixtures follow throughout.
- **Coordinates:** a key named `x`, `y`, `position`, `size`, `width`, `height`, `bounds`,
  `waypoints` or `z` is `usage`: "positions are computed; name a neighbour (below, rightOf, in
  ...)".
- **Refusal message shape:** `op <n> (<verb>): <what>[; candidates: <ids>][; send instead: <op
skeleton>]`. The skeleton names keys, the ids the op gave and ids the notation's outline shows
  (an id is no file text under the hard rule; the CM outline lists relationship ids through
  `linkLine`, `apps/local/src/domain/outline/graph.ts:101`); never another value read from the
  file. A hint op is offered only if it would itself pass (TT example in 4.4).
- **Codes:** `<notation>-edit/<code>`. Where the rule comes from the schema model (Context Map),
  the code is `rule` and `details.rule` names the schema model's rule id; where the engine owns
  the rule (Team Topology placement, Value Chain, Board, DMN), the code is the rule's own name
  (`team-topology-edit/not-facing`) and `details.rule` is absent.

### 3.5 Placement and layout

Model ops run first, then one deterministic placement pass (`kit/geometry.ts`): a candidate slot
from the hint or the kind's default, then `sweep` (step along one axis until free, at most 50
tries, else `no-room` with a `move` hint) or `push` (shift the elements beyond the slot, with
their attached shapes). Obstacles are visited in id order; coordinates are integers before the
serializer rounds them. Everything that moved without being named by an op is reported in
`format`, in words.

A `format` line says only what changed (engine kit K17): a move into the place an element has
already changes nothing and has no line, so its answer says "nothing changed" alone. A `move` with
a neighbour hint (Context Map, Board, Team Topology) takes the slot next to the neighbour it names
and never sweeps: whatever lies there would still lie between the two, so the move could not do
what it asks (in a Team Topology a team moves to face another; on a map or a board a line that said
"below ctx_a" would name the wrong neighbour), and it is refused `no-room`, naming what lies there
("op 0 (move): team_discovery lies right of team_test_automation, where team_checkout would go;
name another neighbour, or a person makes room in the Team Topology modeler"). The rule holds for a
Team Topology note or flow as for a team, on purpose: a note moved below a team is about that team,
and past a platform under it would sit next to the platform. A Context Map or Board refusal offers,
as `send instead`, another side free as it is, where the op moves one element. A Team Topology
refusal of a `move`, or of an `add` whose hint finds no room, offers the first other side (right
of, below, left of, above) where the op would itself pass and place or move its elements, as one,
tried alone in a copy of the pass ("op 0 (move): team_b lies right of team_a, where team_c would
go; send instead {"op":"move","ids":["team_c"],"below":"team_a"}"); none where no side does, as for
N4.3 above, where the ids are longer than the outline shows them, or where the side would leave
them where they stand. So does a `pair-broken` refusal of an `add` or `move` next to a neighbour
whose element would come between the two teams of an interaction, the side tried with the whole
batch run again from its start ("op 0 (move): team_c would come between team_a and team_p and
part int_pa from them; send instead {"op":"move","ids":["team_c"],"rightOf":"team_p"}"). `near`
takes a side free as it is. The elements of one Context Map or Board move line up, the first next
to the neighbour, each next one next to the one before ("moved ctx_b below ctx_a", "moved ctx_c
below ctx_b"); a Team Topology move shifts its elements as one. A move
keeps the gap an add next to the same neighbour keeps, so a move to where an add put an element
changes nothing (engine kit K18): in a Team Topology a stream-aligned team along its columns or
lanes keeps their gap (the one a new column or lane keeps, measured on the teams it does not move)
next to another stream-aligned team and next to a neighbour at or past their end, where N4 puts
Payments 80 right of Fraud Detection, and stays in line with them where it then still faces the
neighbour, as a new lane goes below `ride-hailing.tt`'s platform at the lanes' x; the only
stream-aligned team goes above a platform left-aligned with it, as the first one goes there; a note
keeps 40 beside a neighbour, as a new note keeps it right of its target; everything else keeps 60
beside a neighbour and 54 below or above it, centred on it. An `add` with a hint still sweeps and
its line says so ("further along where it was free"), and so does a Board `out`, whose place right
of the group is the engine's, not a neighbour's. A Value Chain `move` re-splices its step and
sweeps its box down where a slot is taken ("further down where it was free"); a step it splices in
where it stands is "put" there, not "moved". A DMN `move` of rules or columns says the same of its
`changed` lines: one that leaves them in their order changes nothing and a note says so ("op 0
(move): rule Rule_small_order of decision credit-limit-check is row 5 of 5 already; nothing
moved"), and a moved rule or column that keeps its place has no line.

A Context Map's slots are judged by the map's lines too (the engine's `slots.ts` and `lines.ts`). A
relationship stores no geometry: the renderer draws it straight from the middle of one context to
the middle of the other, cropped at both borders and under every box, with a letter at each end
(U, D, S, C), the chips of that end's roles behind it and a symmetric pattern's chip in the middle.
So a free slot can still hide a line, and a short line can lose its chips.

- **The gap** to a neighbour is 160, for an `add` and a `move` alike, and for `tidy` between two
  related contexts. Measured in the renderer on every pattern with every set of roles, the widest
  pair the rules allow, OHS and PL facing an ACL, takes 156.4 of a horizontal line and 125.7 of a
  vertical one; OHS alone facing an ACL takes 127.3, more than the 120 `redraw` keeps between two
  layers. The modeler's autoPlace keeps 50 and draws its new relationship without roles.
- **The gap of 50** stands behind it, as the rule that looks at the contexts alone: where 160 has no
  room next to a neighbour, a context goes 50 from it, since next to it with cramped chips says more
  than behind another context. Session Evaluation and Schedule Management on `conference.cm.json`
  stand so close that a context below the first goes between the two this way. A batch or a `tidy`
  that finds no room at all is placed once more by that rule alone, from where the contexts stood. So
  neither the wider gap nor a line ever makes a refusal: every `no-room` is that rule's.
- **A clean slot goes before a free one.** A slot is clean when no line between two other contexts
  runs through it, with room for the chips such a line carries or may be given later, and when a
  line from it to the neighbour runs through no other context, whether the two are related yet or
  not. Of the clean ones, one from which the lines to all the context's other relationships run
  clear too goes first (a slot is judged by at most 50 of them).
- **A named side** (`rightOf` and the like) takes, of an `add`, the first clean slot a sweep comes to
  while it still faces the neighbour: swept no further than its first slot stands from it, middle to
  middle, so a clean slot right of a context lies no further below than right of it. Else it takes
  the first slot at 160, whatever line runs there, unless another context lies between the two; else
  the first at 50; else the first free one of a sweep from there. A `move` never sweeps: 160, else
  50, whatever lines run there, else `no-room`, which names what lies at 50.
- **`near`** takes the best of the four sides' slots in that order, one as it is before a swept one,
  then in the order right, below, left, above. Where every side is taken next to the neighbour, a
  sweep goes on for a clean slot however far, since no side was named, before one that is only free.
- **Without a hint** a new context goes right of its upstream unless `near` finds a better slot
  ("placed ctx_client_4 below ctx_hub"): so a hub's downstreams stand around it, not down one column
  behind each other's lines.
- **The grid** is for a context without an upstream or partner. Its place follows from none of its
  relationships, so a cell is clean when the lines to all of them run clear and are long enough for
  their marks (the cells stand 120 and 110 apart). It looks at most 12 cells (four rows) past the
  first free one, then takes the first with no line through it, else the first free one.
- **A `move` of several contexts** keeps clear of what stays and of the ones it has moved, not of
  where a later one still stands, nor of that one's lines: they are gone from there when the batch is
  done. So the same move sent again changes nothing.
- **`tidy`** moves a context 160 off one it is related to and 50 off any other: at 160 off every one
  it moved a third more contexts of a map drawn at the modeler's spacing, since the wider push runs
  into the next ones of the row. Where 160 leaves no room it goes by 50 throughout.

| Notation      | Default slot                                                                                               | Hints                                    | Moves others?                                                                           | Sizes                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Context Map   | right of its upstream (gap 160, else 50) or around it; else the next CML grid cell (3 columns, 320 by 220) | `rightOf leftOf below above near`        | no (sweep +30 in y, on past a line while it faces the neighbour)                        | 200x110                                                                              |
| Board         | right of the content, top-aligned, gap 80 (inferred); in a group the next row-major cell                   | `in out rightOf leftOf below above near` | the group grows (reported)                                                              | model 800x540, note 280x160, group 640x420                                           |
| Value Chain   | the renderer's append rules (sequence +45 right, assignment +45 below, hierarchy children below)           | `after before under for`                 | yes: the chain right of a splice                                                        | step 160x60, org unit 130x60                                                         |
| Team Topology | by type: next lane or column, enabling left, complicated-subsystem right, platform below, flow above (4.4) | `below above leftOf rightOf`             | yes: lanes or columns push, with their seated interactions, never through a seated pair | never resized, except a platform's width under E19 (a); schema defaults for new ones |
| DMN           | the row below its first reader, sideways search in steps of width + 60                                     | `near`                                   | no                                                                                      | dmn-js: decision 180x80, input data 125x45, knowledge source 100x63                  |

| Notation      | `tidy`                                                                                                                                       | `redraw`                                                                                                                           | `repair` (moves nothing that has a place)                                                                                                                                                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bpmn          | unchanged                                                                                                                                    | unchanged                                                                                                                          | refused `layout-model/mode`                                                                                                                                                                                                                                                                                                                 |
| context-map   | removes overlaps (160 off a related context, 50 off others), keeps order, at most 50 moves a context                                         | layers by upstream depth, left to right; symmetric partners side by side; own code                                                 | refused (relationships store no geometry)                                                                                                                                                                                                                                                                                                   |
| board         | removes overlaps among siblings; groups grow                                                                                                 | refused: "a board's arrangement is its author's" (E22)                                                                             | re-picks arrow handles                                                                                                                                                                                                                                                                                                                      |
| value-chain   | removes overlaps, at most 50 moves an element; re-routes what moved and its rakes                                                            | the sequence chain in a row, sub-steps under their parent, org units under their step                                              | re-routes a connection whose route does not reach its two elements (an end more than 1 off its element's box), and the rake its parent draws with it, as the ported VcLayouter draws them; every other route stays as stored, so modeler-made files keep their bytes (K-VC), the older ones whose sequences end short of the notch included |
| team-topology | separates overlapping teams without resizing, re-seats interactions; refuses when a pair would break, or where a team is drawn around others | the detected arrangement (new files: columns), pairs facing, each platform widened under columns it serves; refuses as `tidy` does | re-seats every seated or corridor interaction on its pair (interactions are elements with a position, `InteractionShape.position`, so each one that moves is named in `format`); moves no team                                                                                                                                              |
| dmn           | removes shape overlaps                                                                                                                       | layered requirements diagram by requirement depth                                                                                  | draws every undrawn decision, input data, knowledge source and requirement; a file without DMNDI gets a whole diagram                                                                                                                                                                                                                       |

`repair` moves no team, context, step, node, decision or input data that already has a place. It
re-seats TT interactions, re-routes VC connections that no longer reach their elements, re-picks
board arrow handles and draws DMN elements without a shape; every element whose box or route
changes is named in `format` (K8). On `sample.tt`, `ride-hailing.tt` and `online-shop.tt` every
interaction already sits at the seating rule's centre (verified here by script) and the canonical
round trip keeps their bytes (F22, measured), so `repair` must leave those files byte-identical
(K-TT). VC `repair` reads "reaches" by an element's box (PR 7a): `order-to-cash.vc.json` and the
validator's fixture end their sequences where an older modeler cropped them, short of the notch
today's layouter crops at, and K-VC keeps their bytes. So a route that still ends on its element's
box but off its outline (a child moved by hand a few pixels) is kept as it is; `tidy` re-routes
what it moves.

TT `redraw` draws every team at its size first, the columns at the gap the last two columns keep
(`TeamArrangement.of`). Where that drawing would part a pair, and in columns a platform serves a column
(an x-as-a-service with the column above it; a collaboration or a facilitating interaction widens
nothing), it draws once more: those platforms come first in their row, in the order of the first
column each serves, and a platform that does not reach a column it serves at its width, the column
lying right of it, grows to the right, in width only and never narrower, to that column's far edge.
That is E19 (a)'s widening: only toward a team the platform does not reach, and only where the wider
platform then seats every x-as-a-service it grew for, as the placement pass seats the one it widened
for or refuses. The platform then lies under every column it serves and under the columns between
them. Each widening is a `format` line ("widened team_platform to reach team_checkout"). A column
that lies left of where the row puts the platform (for instance under another platform that comes
first in the row) cannot be reached: redraw refuses `pair-broken`, naming the platform that lies
below that column. A pair the platform reaches and cannot seat, and one no width seats (the gap
below a taller column), is left to the final check, which refuses as before. A drawing that parts no
pair is never drawn again, so every redraw that answered before keeps its bytes, and `tidy` and
`repair` are unchanged. After N4 on `sample.tt` redraw puts Discovery, Payments and Checkout 320
apart (the gap Payments and Checkout keep after N4, Fraud Detection between them), widens the
platform from 1120 to 1360 under all three, seats every interaction, and a second redraw changes
nothing.

What TT `redraw` does not draw whole yet, all of it older than the widened platform: two enabling or
two complicated-subsystem teams are laid out from the columns in the order they stand, the topmost
and then the leftmost first, so two at one height swap places on every redraw and one can come
between another and the column it works with (`sample.tt` with a second enabling team is refused
`pair-broken`, though every pair is seated). Below a taller column the platforms lie 54 below the
tallest, so an x-as-a-service to a lower column floats in the corridor. An interaction between two
columns sits by the gap redraw takes from the last two. Laying the side teams nearest the columns
first, by the column each works with, would change answers redraw gives today, so it needs its own
decision.

`expand` and `collapse` outside BPMN are `layout-model/usage`.

### 3.6 Results

- `structuredContent` stays `ChangeAnswer` (`apps/local/src/application/bpmn.ts:74-106`) with
  `layout` optional, `renamed: []` for the new engines and a new optional `tests: string[]`.
  `changeText` prints the layout score line only when `layout` is present (today unconditional,
  `apps/local/src/mcp/edit-tools.ts:80`).
- Every line goes through the same `answerOf` (the design doc's `toWire`, the only serializer)
  and `engineText`. The new engines' fixed words pass unchanged; gate lines get the sanitizer's
  fixed message per rule. The ids `engineText` keeps come from the text before AND the text
  after the change (host-internal), so a warning naming a created id keeps it (today only before,
  `bpmn.ts:155`).
- A refusal is `refusalResult(code, engineText(message, ids), facts)`; its structuredContent adds
  `op` and, where the code is `rule` (3.4 "Codes"), `rule`; both are also in the message.
- JSON and XML keep the disk's line ending (`apps/local/src/adapters/fs/store.ts:339-341`), so
  `unchanged` and the canonical-form check compare after normalizing CRLF to LF.

---

## 4. Per notation

### 4.1 Context Map (`.cm.json`)

```
add      kind*(core|supporting|generic|context) name* id as rightOf leftOf below above near
         set{team description fill stroke}
connect  pattern*  customer-supplier|upstream-downstream: upstream* downstream*
                   partnership|shared-kernel|separate-ways: between*[a,b]
         id as ifAbsent set{upstreamRoles[OHS,PL] downstreamRoles[ACL,CF] label description technology}
set      id* set{...} unset[...]      a pattern change sanitises roles as the modeler's setPattern
retype   id* kind*(core|supporting|generic|context)
reverse  id*                          swaps the ends; roles stay as stored (swapEnds)
move     ids* rightOf leftOf below above near   next to the neighbour, else no-room naming what
                                                lies there; several line up, each next to the last
remove   ids* ifExists                a context takes its relationships (listed)
title    name*
```

- **Rules.** The engine runs `validateDocument` before and after and acts on what the batch adds,
  split exactly as the schema model splits it (`context-maps-schema-model` 0.5.1
  `dist/index.js:445-570`, verified here). It refuses (whatever `lint`, code `context-map-edit/rule`)
  every rule the schema model pushes to `errors`: `unique-ids`, `one-relationship-per-pair`,
  `endpoints-on-map`, `no-self-relationship`, `upstream-roles`, `downstream-roles`,
  `symmetric-integrity`, `protect-or-conform` (ACL and CF together), `customer-vs-conformist` (CF in
  customer-supplier) and `generic-vs-custom-service` (OHS in customer-supplier). The canvas never
  lets a person create the last three either: `setPattern` strips OHS and CF when the pattern
  becomes customer-supplier (`context-maps-renderer` 0.10.1 `dist/index.js:1084-1091`), the roles
  menu disables OHS and CF there (`:2115-2118` with `:2510-2523`) and downstream roles are
  single-select, "ACL or CF, not both" (`:2518`, `:2523`). It reports the three rules the schema model pushes to
  `warnings`, in its own words: `protect-or-cooperate` (an ACL in customer-supplier,
  `:539-545`), `protect-the-core`, `shared-kernel-team-coupling`.
- **Ids:** `ctx_<slug>`; `rel_<up>_<down>` with suffixes without `ctx_` (as `rel_auth_cfp`).
- **Example** on `conference.cm.json`:
  `[{"op":"add","kind":"generic","name":"Payments","as":"$pay"},{"op":"connect","pattern":"customer-supplier","upstream":"ctx_submission","downstream":"$pay","set":{"downstreamRoles":["ACL"]}}]`
  gives `created: generic context ctx_payments "Payments"`, `customer-supplier relationship
rel_submission_payments: ctx_submission upstream, ctx_payments downstream (ACL)`, `format:
placed ctx_payments right of ctx_submission, further along where it was free` (right of it as it is
  lies on the line from Session Evaluation to Schedule Management, 3.5), the warning `protect-or-cooperate:
rel_submission_payments: an ACL in a customer-supplier relationship may be unnecessary` (the
  engine's own words for the schema model's warning), and the note that the file was not in
  canonical form (it lacks only its final newline, F22).
- **Refusal:** `{"op":"connect","pattern":"upstream-downstream","upstream":"ctx_cfp","downstream":"ctx_submission"}`
  is `context-map-edit/rule`, rule `one-relationship-per-pair`: `op 1 (connect):
one-relationship-per-pair: ctx_cfp and ctx_submission already have rel_cfp_submission; send
instead {"op":"set","id":"rel_cfp_submission","set":{"pattern":"upstream-downstream"}}`. The
  skeleton names `rel_cfp_submission`, an id the outline lists (3.4); the file holds it as a
  shared-kernel from `ctx_cfp` to `ctx_submission` (verified here).

### 4.2 Board (`.board`)

```
add      kind*(model|note|group) id as in(group) rightOf leftOf below above near
           model: file*   note: text* set{color(plain|amber|green|blue|red)}   group: name*
connect  source* target* label id as ifAbsent      an arrow; handles on the facing sides
set      id* set{text color (note) | name (group) | label (arrow) | file (model: retarget)}
group    ids* name* as      a group around nodes on the board (padding 32 at the sides, 64 on top)
ungroup  id*                members keep their place on the board
move     ids* in out rightOf leftOf below above near   beside the neighbour, else no-room naming
                                                   what lies there; several line up
remove   ids* ifExists      a node's arrows go with it; a removed group's members stay
title    name*
```

- **Repo facts** come from `EngineContext.refs`. A model node's `file` must be a listed model
  (`board-edit/not-a-model`, closest listed paths), not a board (`board-edit/nested-board`), not a
  Markdown document (`board-edit/cannot-show`, E16). Existing image nodes can be moved, grouped
  and removed; adding one is `board-edit/unsupported`.
- **Paths on Windows:** a `file` with backslashes (`processes\order-to-cash.bpmn`, as Claude may send
  it on Windows) is normalized to the listed posix path when exactly one listed model matches, with
  a note; otherwise `board-edit/not-a-model`. The board always stores the posix path.
- **Write:** `encodeBoard(snapshot)`; the output must pass `codec.check`. Group members carry
  coordinates relative to their group. New nodes go on top in z, a new group behind everything
  (`fractionalIndexBetween`). The sides an arrow faces, the group padding and a new node's size are
  `@miragon/board-schema-model`'s (`facingSides`, `GROUP_PADDING`, `NEW_NODE`), which has them since
  0.3.0: board-renderer's helpers import yjs and React (F32).
- **Groups do not nest**, as on the canvas (board-renderer's actions never put a group into a
  group): no op puts a group into one, or a new group around one or around nodes in one
  (`board-edit/usage`). A hand-made board that nests them is read, changed and laid out as it is.
- **Bounds and budgets:** no node's box goes past 1,000,000 on either axis, the Context Map schema
  model's bound. A slot past it counts as taken, so `near` takes another side; a placement, push,
  growth or tidy hop past it is `board-edit/no-room`. One change pushes at most 2,000 nodes and
  tidy hops at most 1,000,000 times, else `no-room` (the engine runs on the server's own thread).
  Before the text is written the engine checks that every node the canvas drew, and every new
  one, is still one it draws (else `unexpected-change`, internal).
- **Ids:** `n_<stem>_<notation word>` for model nodes (`n_order_to_cash_bpmn`), `n_group_<slug>`,
  `n_note_<first 4 words>`, `e_<source suffix>_<target suffix>`.
- **A board's strict reader** (`parseBoardText`) can name a repeated id, a header's version and
  unknown header keys in its `reason` (F33). The engine passes on the line number only, as the
  board outline already does.

### 4.3 Value Chain (`.vc.json`)

```
add      kind*(step|orgUnit) name* id as set{color link(step)}
           step: after (right of it, spliced into its sequence) | before | under (sub-step + hierarchy)
           orgUnit: for* (below that step + assignment)
connect  source* target* type(default from the kinds, as VcRules.resolveType) id as ifAbsent
set      id* set{name color link} unset[color link]
move     ids* after before (re-splice) | under (new parent)
remove   ids* bridge(join predecessor and successor with a sequence) ifExists
title    name*
```

- **Rules (refused):** `connectionAllowed`, a self connection, a second connection of one type on
  a pair (VcRules), a hierarchy cycle (new), removing a step with sub-steps (`has-sub-steps`),
  `retype` (`kind`: a step never becomes an org unit), any `documentIssues` on the output.
- **Routes:** waypoints are required (at least 2). A ported `VcLayouter` computes them: sequence
  and assignment mid to mid, cropped at the chevron notch (depth `min(height/2, 0.4*width)`) or
  the ellipse; hierarchy as a rake from the parent's bottom centre. Every connection touching a
  created or moved element is re-routed, plus all hierarchy edges of an affected parent.
- **Ids:** `step-<slug>`, `org-<slug>`; `seq-<a>-<b>`, `hier-<a>-<b>`, `assign-<a>-<b>` with
  suffixes without their prefix. The fixtures use ordinals (`seq-1`); connections are no todo
  anchors (`packages/notations/elements.ts`), so a re-splice may replace one, and the report says
  so.
- **Example** on `porter.vc.json`: `{"op":"remove","ids":["step-outbound"],"bridge":true}` removes
  `step-outbound`, `seq-2` and `seq-3`, creates `seq-operations-marketing`, and reports the steps
  that moved left to close the gap.
- **Bounds and budgets:** no element goes past the format's bound (`COORDINATE_LIMIT`, 1,000,000,000
  on either axis); a slot, a push or a move past it, and a slot still taken after 50 sweeps down, is
  `value-chain-edit/no-room`. A batch moves at most 1,000,000 elements, and its bridges (a remove
  with `bridge`, the chain a `move` leaves) add at most 2,000 sequences, counted before any is made:
  a bridge joins every step before a step to every step after it, so a step between many would grow
  the file by their product. Past either, `no-room` (the engine runs on the server's own thread).
  Whether a pair has a connection is one look, so an op next to a step with thousands of
  connections stays linear.

### 4.4 Team Topology (`.tt`, `.ttm.json`)

```
add      kind*(stream-aligned|enabling|complicated-subsystem|platform|flow|annotation)
         name* (annotation: text* on*) id as below above leftOf rightOf set{description fill stroke}
connect  mode*  collaboration|facilitating: between*[a,b]
                x-as-a-service: provider* consumer*        the provider sits below
         id as ifAbsent set{label}
set      id* set{name description (team) | mode label (interaction) | text on (annotation) | fill stroke} unset[...]
retype   id* kind*(a team type)
move     ids* below above leftOf rightOf    next to the neighbour, else no-room naming what lies there;
                                            seated interactions follow; a breaking pair refuses
remove   ids* ifExists    a team takes its interactions (listed); annotations on it are detached
title    name*
```

- **Interactions have no ends in the file** (`edges: []`, `packages/notations/extract.ts:615`).
  `interactionEnds(doc)` in a new `packages/notations/team-topology.ts` (since the swap
  `@miragon/team-topologies-schema-model/interactions`) resolves each one:
  **seated** (its box overlaps exactly two teams, without one drawn around another of them),
  **corridor** (it lies in the gap between two
  facing teams; the facing test uses the interaction's own extent, because the validator
  fixture's `int-payments-cx` sits where the two teams' extents only touch, F27) or
  **unresolved**. The extract adds `extra.between` on the interaction node and no edges, so
  todos, refs and derive stay as they are.
- **Placement:** teams are never resized (size encodes cognitive load), with one exception that
  E19 decides. Arrangement detection: two or more stream-aligned teams at one y are columns
  (sample.tt), at one x lanes (ride-hailing.tt); a new file gets columns (E17). A new
  stream-aligned team continues the arrangement and pushes what lies beyond, never through a
  seated pair: a push that would move one team of a seated pair and not the other is no
  candidate slot. A new platform goes below the stream-aligned teams at the schema model's
  default size, 380 by 130 (`team-topologies-schema-model` 0.23.0 `dist/index.js:66`), left-aligned
  with the first column; two default columns need 560 (240 + 80 + 240), so it spans one column
  until it widens (E19 (a)) or a person resizes it. Enabling left, complicated-subsystem right,
  flow on top, annotation right of its target + 40. Interactions are seated by the measured
  rule: centred on the middle of the gap between the facing edges and on the middle of the
  overlap of the two extents. After the pass every existing interaction's ends must be
  unchanged, or the batch refuses `pair-broken`.
- **A team drawn around others** (a platform grouping: the suite's `tt-format` skill draws a platform
  around the teams that make it up; the file has no key for it): an interaction between two teams
  inside connects those two, and `connect` and `repair` seat it there. The engine does not lay such a
  drawing out yet: `tidy` and `redraw` refuse it, and so does an op that would widen the outer team or
  move it without the inner ones (`team-topology-edit/grouping`). A push that meets such teams is no
  candidate slot. Only a `move` that names an inner team takes it out. Decided 2026-12-28: both layout
  modes and pushes took the inner teams out before. Laying the drawing out whole, the inner teams
  going with the outer one, comes after the engine has moved (ADR 0011, S1).
- **E19 (a), a platform may widen:** a team of type `platform` (no other type) may grow in width
  only, never narrower, so that its horizontal extent reaches a stream-aligned team an
  `x-as-a-service` in the same batch connects it to. The growth is a `format` line ("widened
  team_platform to reach team_payments"), and whatever the wider platform then overlaps is pushed
  below it as any other push (never through a seated pair, else `pair-broken`). A new column then
  goes to the first slot on the stream-aligned row that needs no push through a seated pair.
- **E19 (b), never resized:** the same request is refused `not-facing` with the hint that a
  person widens the platform in `open_team_topology_modeler`, and the skeleton of the `add` alone.
- **The request every user tries first, on `sample.tt`** (geometry verified here): "add a
  stream-aligned team Payments that uses the platform as x-as-a-service". The platform spans x 240
  to 800, Discovery 240 to 480 and Checkout 560 to 800 at y 202, Fraud Detection 870 to 1040, Test
  Automation 60 to 180. `int_checkout_fraud` (x 779 to 891) is seated on Checkout and Fraud
  Detection, `int_testing_discovery` (x 168 to 252) on Test Automation and Discovery. The next
  column would start at x 880: it overlaps Fraud Detection, and pushing Fraud Detection breaks
  `int_checkout_fraud`; a column left of Discovery breaks `int_testing_discovery`; the gap
  between Checkout and Fraud Detection is 70 wide. Every slot lies outside the platform's extent.
  - Under E19 (a): Payments goes right of Fraud Detection (x 1120 to 1360, y 202), the platform
    widens to x 1360, `ann_fraud_handover` (x 830 to 1030, y 350 to 414), which the wider platform
    (y 352 to 462) would overlap, moves below the platform, and `int_platform_payments` is seated
    between the two (all inferred from the rules above; PR 8a pins it as a golden).
  - Under E19 (b): refused `team-topology-edit/not-facing`, with the `add` alone as the skeleton
    and "a person widens team_platform in open_team_topology_modeler".
- **Rules:** creating an interaction that is not seated on exactly two teams, a second one on a
  pair, or an x-as-a-service whose upper team is a platform is refused
  (`team-topology-edit/not-facing`, `pair-exists`, `direction`; 3.4 "Codes"), always with a
  `move` skeleton that would itself pass, or "a person resizes it in open_team_topology_modeler".
  A version 1 file whose migration drops interactions is `would-drop`; a v2 file becomes v3 with
  a note.
- **Ids:** `team_<slug>`; `int_<a>_<b>` with the provider or facilitator first and suffixes
  without `team_` (as `int_platform_checkout`); `flow_<slug>`; `ann_<target suffix>`.
- **Refusal** on `sample.tt` (geometry verified here):
  `{"op":"connect","mode":"x-as-a-service","provider":"team_platform","consumer":"team_fraud"}`
  is `team-topology-edit/not-facing`: the platform (x 240 to 800) and the fraud team (x 870 to 1040) share no horizontal extent. Under E19 (a) it is still refused: Fraud Detection is a
  complicated-subsystem team, and the platform widens only toward a stream-aligned one.

### 4.5 DMN (`.dmn`)

The engine sits on `dmn-moddle` 12.2.1 (exact, as `dmn-js-shared` 18.0.1 resolves it) with
`feelin` 8.2.2 for cell checks, in the thread. Words follow the outline: `decision`, `input` and
`output` columns by the ids `get_outline` prints, `rule` with `when`/`then` cells and an
`annotation` (the rule's `description`, which the outline shows; `dmn.ts:38`), `inputData`,
`knowledgeSource`, requirements, `hitPolicy`.

**Ids in results.** Report and refusal lines name only ids the DMN outline shows: decisions,
input data, knowledge sources (from PR 5), input and output columns, rules
(`apps/local/src/domain/outline/dmn.ts:53-96`). Requirements, entries, variables, the decision
table, input expressions and DI are named by their ends or their place, never by their own id:
"requirement InputData_amount -> discount", "the cell of Rule_big in Input_amount", "the shape of
discount". The outline names a requirement only by its ends (`dmn.ts:60-61`), and the outline-leak
test plants canaries in exactly those ids (`IR_`, `UnaryTests_`, `LiteralExpression_`, `Edge_`,
`Variable_`, `Table_`, `InputExpression_`; `apps/local/test/outline-leak.test.ts:272-301`).
`engineText` limits ids only inside platform findings (`apps/local/src/domain/engine-words.ts:61-79`),
so this rule is the engine's own, and K9 runs that canary file. `EngineOutput.ids` (for the safety
net) may hold every id; it stays host-internal.

**FEEL cells in results.** A cell may appear in a line cut at `ITEM_TEXT_CAP` (120), the slot the
outline shows on purpose (`dmn.ts:23`). The analyzer's own messages quote cells and ids
(`packages/decisions/analyze.ts:266`, `:296`, `:502`); the engine rewords each added finding from
its `code`, its decision, rule and column ids and the cell cut at 120, never the raw message.

```
add      kind*(rule|input|output|decision|inputData|knowledgeSource) id as
           rule:   decision when then annotation before after at(first|last)
           input:  decision label* expression* typeRef allowedValues before after
           output: decision name* label typeRef allowedValues fill(FEEL for the existing rules)
           decision: name* variable typeRef logic(table|literal|none) hitPolicy expression near
           inputData: name* variable typeRef near     knowledgeSource: name* sourceType near
connect  source* target*     information or authority requirement, inferred from the ends; with its DMNEdge
set      id* set{...} unset[...]   rule cells, column, decision (hitPolicy, aggregation), DRD element
move     ids* before after at        rules and columns; entries move with their column
remove   ids* dropConditions ifExists  an input still tested is refused unless dropConditions
accept   failing*[case names]
```

- **Cell checks before anything is written:** FEEL syntax (unary tests for input entries,
  expressions elsewhere); no exponent numbers; arity; the literal kind against the column's
  declared `typeRef`, read from moddle (an absent typeRef is untyped, never `extractDmn`'s
  "string" default); a string literal in the column's allowed values; hit-policy needs (PRIORITY
  and OUTPUT ORDER need output values, an aggregation needs COLLECT and one output).
- **Write checks:** `xmlLosses(before, after)` empty (dropped XML comments become a note with a
  count). `xmlLosses` returns quoted ids (`packages/live-client/src/xml-losses.ts:232`), so a
  non-empty result becomes a count ("the write would lose 2 parts of this file; validate names
  their lines"), never its list. `analyzeDecision` before and after, added ERRORs refuse, added
  WARNs are reported.
- **As built (PR 9b):** the losses are checked when the file is read, as
  `xmlLosses(text, toXML(fromXML(text)))`: a batch that removes a rule loses that rule's ids on
  purpose, so the input against its own canonical write is what tells a loss from an op. A
  non-empty result, or an element dmn-moddle leaves out with a warning (an unknown element, a
  second element of an id, an id that is no XML id), is `dmn-edit/lossy` with the count ("the
  file holds 5 parts the decision modeler does not keep (validate names them)"); an XML syntax
  error is `parse`; a DMN 1.1 or 1.2 file is `unsupported`; dropped comments, a text where the
  schema holds none and a reference to an element the file does not have (a shape's
  `dmnElementRef`, which dmn-moddle leaves out) are notes with a count. The text the engine writes
  is read back with dmn-moddle, and a warning there is `unexpected-change` (internal). An added
  analysis ERROR is `dmn-edit/rule` with `details.rule` the analysis's code (`output-unnamed`), as
  3.4 does for a rule set the engine does not own. The engine words every added finding again
  from its code, decision, rule and column ids, the cell cut at 120 and, for `duplicate-rule`,
  `rule-shadowed`, `rules-overlap` and `requirement-unused`, the other element's id checked
  against the decision view; two findings are the same one when these words are, so a column's
  new label makes no finding new. A `rules-overlap` also shows its example input by the ids of
  the columns that read each variable, each value cut at 40, and two of them are the same one
  when their rules are: the input may change with a cell. The analysis names an input cell's
  column by its label, an input column's by its label or place (`#2`) and an output's by its
  name or place, so a name can be another column's too: the engine places a finding in the
  columns whose name matches and whose text has the problem its code says (parsed as the
  analysis parses it), in the order the analysis checks them. The cell checks of PR 9a run after
  the batch on what its ops touched, each table against itself before the batch: a problem the
  file had stays the file's, one a later op of the batch fixes is none, and a new one is refused
  in the words of the last op whose kind of change can cause it (a cell's set, its rule's add,
  its column's add, its column's type for `cell-type` and allowed values for
  `value-not-allowed`; for the hit policy's needs its set, an output column's add, removal or
  allowed values; for `output-unnamed` an output column's add). Since #576's section 1 the checks
  weigh a text before feelin parses it (`@designiq/decisions/feel-size`): one of more than 2,000
  FEEL tokens, or whose names alone take more steps of FEEL than a file may, is `feel-too-long`
  (a cell: "split it into rules"; an expression or a literal expression: "compute part of it in
  a decision of its own"; allowed values: "list fewer values"), a new literal decision's
  expression included, worded by where it is and what makes it too large, never quoting it, and
  a text too large the file already holds is never parsed. The texts one batch parses (the
  checks before and after it, a rename's, the reads of a variable a disconnect or a removal
  looks for) are parsed once each and share the 1,500,000 steps of FEEL a file may take: an op
  on a column of 1,900 cells of 1,999 tokens parsed each twice, before and after, and took 357
  seconds. Past the bound the checks stop and a note says so. The analysis's `feel-too-long` and
  `feel-unchecked` are worded by their place like the others, and quote no text.
- **A variable rename** (`set variable`) rewrites every FEEL `VariableName` node in input
  expressions, entries and literal expressions, not context keys or path segments, and reports
  the stored cases whose `given` no longer binds. `set name` never touches the variable (unlike
  dmn-js's label edit). As built (PR 9b): a cell that binds the name itself (`for`, `some`,
  `every`, a parameter) stays as it is, counted in a note; a rename onto the variable or name of
  another decision, input data or business knowledge model of the file is `exists`, since the
  cells that read both would read one. A text too large for feelin that holds the name is not
  parsed: the rename is refused `feel-too-long`, naming it, and the requirement checks read
  whether it reads the name from its words. So is one whose readers take more than the batch's
  steps of FEEL: a partial rename would leave texts that read the old name.
- **DMNDI:** new elements get a shape in the row below their first reader; an information
  requirement edge is start, a point 20 before the end, end (the example file's shape). A file
  without DMNDI gets no shapes from an edit (partial DI would make every old element a `dmn/di`
  ERROR) and a note "layout_model repair draws a diagram".
- **Behaviour diff and `accept`:** see 3.3 step 3. An accepted case stays red: `validate
--decisions` reports it as the ERROR `decision/test-failed` (`packages/decisions/gate.ts:100-105`),
  so the validator's decisions gate and the content repo's CI fail until a person updates the case
  in the decision modeler's Checks panel. Claude never writes an expected value, and the
  instructions say that Claude sends `accept` only after a dry run and the user's yes (E10).
- **The save gate's line (as built, after the user's check N6.1):** the store's save gate runs
  `checkModel` without the decision gate, so a decision's answer said "warnings the change added"
  with an analysis WARN and "save gate: 0 errors, 0 warnings" below it, while `validate` reported
  the WARN. The answer's gate line now names what it leaves out, "save gate (without the decision
  analysis and the test cases, which validate adds)", and `save.validateAdds` says the same
  (`VALIDATE_ADDS`, `apps/local/src/application/validate.ts`). The added WARN stays the engine's
  line and is counted once; nothing runs the analysis again, and the gate refuses nothing new.
- **As built (PR 10):** the step is `core/behaviour.ts`, run by the dispatch inside an edit's
  attempt after the gate (a layout has none), so an edit and its dry run refuse alike and a case
  a co-editor's change turns red on a re-applied attempt is a conflict. `BehaviourDiff` is
  `{ lines, cases, newlyFailing }`: `cases` the stored names in the test file's order,
  `newlyFailing` case numbers, not names (3.1 had names), since a name may repeat
  (`packages/decisions/tests.ts:636-643`). `accept` takes names and numbers
  (`failing*[case names or numbers]`), and `EngineOutput.accepted` is `{ op, case }[]` (3.1 had
  `string[]`), so a refusal names the accept op. The index form: a number counts from 1, the test
  file's first case; a name is matched trimmed, as the test file's reader trims it, and a name
  two cases share is `dmn-edit/ambiguous` ("2 stored test cases are named ... (case 5 and 7);
  name each by its number"). `tests-would-fail` (422) names every case it refuses by number (three
  or more in a row as a range, "case 1 to 7"; up to three by name too), shows the host's lines and
  offers the op to send in its message and `details.send`. The op names every case the change turns
  red, so a batch that accepts some of them gets it in place of its own accept ops; it names a case
  by its name when that is unique and its line shows it whole, else by its number, and every case
  by number once the names make the op longer than 800 bytes. A change that turns more than 100
  cases red (`MAX_ACCEPT`) is refused with no op to send: a person makes it in the modeler, where
  the cases are updated too. An accept of a case the change does not turn red is
  `dmn-edit/not-failing`, of a case the decision does not have (or of any case when it keeps none,
  or its test file does not read, which the refusal says) `dmn-edit/not-found`. A case counts as
  turned red when it did not fail before and fails after, so a case without an expected value that
  now gives a variable the decision no longer reads counts too, as the decisions gate would fail
  it. designIQ local's lines
  (`apps/local/src/domain/decision-behaviour.ts`): a summary; what moves the cases (the variables no
  stored case gives that a decision reads after the change, through a requirement or a cell no
  input data binds, so an input data nothing connects yet is no such line; the variables the
  decision no longer reads; a result shape that moves under a stored expected value); a line per case that turns red (its first two failures, cut at 120) or green, 20
  of each, then a count; and a count of the cases without an expected value whose result moves. A
  test file that does not read is one fixed line. A refusal's message stays within 3,200 bytes
  (`REFUSAL_BYTES`, so its answer fits local's 4,096): the host's lines, each cut at 400
  characters, that do not fit are counted from the last one up, which is why the lines that say
  why come first. DMN had no layout mode before PR 11, so `layout_model` on a decision said it had
  none.
  The engine runs in designIQ local's change worker like every registered engine (G9, section 5):
  K13's gated attempts on a 7.7 MB table measured 9.3 s for a title, 18.2 s for a rule and a
  cell, 20.2 s for an input column and 1.8 s for a refused cell on this Linux VM.
- **As built (PR 10), the behaviour diff's cost:** the diff is the host's
  (`apps/local/src/application/decisions.ts`, `decisionBehaviour`) and runs on the server's thread,
  outside the `ChangeRunner` seam, so the change worker does not take it off that thread. It reads
  each text's decision view once (a model graph, 0.6 s near the cap), the one after the change first,
  and runs every stored case on both texts; @designiq/decisions' engine parses every FEEL text it
  evaluates, each time, so a case on the 14,000-rule K13 table took 0.5 s per text (7 cases 8.75 s
  in all, 50 cases 60 s, before the budget below). The review round found the first version read a
  third model graph and ran unbounded, up to `MAX_ATTEMPTS` times. Now it has a budget
  (`BEHAVIOUR_BUDGET`, 800,000): the stored cases times what one case's run weighs (1,000, plus
  the FEEL steps of the texts the engine may evaluate, `feelPlan` of `@designiq/decisions/feel-size`,
  a long string by its characters and every text in the names it is evaluated in; until #576's
  section 1 the characters of FEEL it may read and 4 per text), of both texts, or of one when
  the change left the text as it was. A text the engine does not evaluate at all (a FEEL text
  or a name too long for it, or more steps than one scenario may take) weighs 1,000: no case
  reads a text of it, so a change that fixes it is checked against the cases after it. A text the
  engine evaluates weighs its steps, so where the cases before the change or after it weigh more
  than the budget, the change is refused, a fix of part of a costly decision included. A text
  after the change the engine does not evaluate, where the text before it ran the cases, is
  refused the same way; where neither ran them one line says so. Over it no case runs, and the change is refused
  `dmn-edit/tests-too-large`, its dry run too, never saved unchecked (E10). Near the cap the text
  after the change alone exceeds it, so the text before it is never read. K13 times the step
  (`apps/local/test/decision-behaviour.test.ts`, a bound of 4 s through `kitBoundOn`): near the cap
  1.3 s (refused), 7 cases on 1,188 rules at the budget 1.4 s, 3 cases on 28 rules of 500 strings
  each at the budget 1.2 s, at a load of 16 on the 12-core VM; weighed in steps, 0.85 s near the
  cap, 7 cases on 1,762 rules of short cells 1.7 to 2.0 s (a short cell is charged less than
  feelin's cost for each call) and 3 cases on 6 rules of 500 strings 0.25 to 0.3 s, at a load of 1
  to 2. Running the step in the worker's
  task, where its budget could grow, is a later PR's.
- **Ids** are a new scheme in the example file's style (inferred, not its convention): the file
  itself does not follow one rule. `Rule_key_account`'s annotation starts "Key accounts are
  approved up to" (`credit-limit-check.dmn:61-62`), so a slug of its first words would be
  `key_accounts_are_approved`; `LiteralExpression_key` (`:66`) has no output part;
  `UnaryTests_blocked_value` (`:50`) uses "value", not the column id `Input_order_value`. New ids:
  `Rule_<slug of the annotation's first 4 words>`, and for a rule without an annotation
  `Rule_<decision suffix>_<n>` with the smallest free n; `UnaryTests_<rule suffix>_<column
suffix>`, `LiteralExpression_<rule suffix>_<output suffix>`, `Input_`, `Output_`, `InputData_`,
  `Decision_`, `Variable_`, `InformationRequirement_<from>_<to>`, `DMNShape_<el>`,
  `DMNEdge_<req>`; an empty slug gets the smallest free number (3.4). A new variable defaults to
  the lowerCamel of the name (the example repo's convention, inferred). None of these ids but
  decisions, input data, knowledge sources, columns and rules appears in a result (above).
- **Example** on `credit-limit-check.dmn`:
  `[{"op":"set","id":"Rule_key_account","set":{"when":{"Input_order_value":"<= 60000"}}}]`. The
  stored case "Key account above the ceiling goes to a human" gives `orderValue: 50001` and
  expects `manual-review` (`credit-limit-check.tests.yaml:35-39`); under FIRST it would now hit
  `Rule_key_account` and get `approve` (inferred from the table, not run). Without `accept` the
  edit is `dmn-edit/tests-would-fail` naming that case. With
  `{"op":"accept","failing":["Key account above the ceiling goes to a human"]}` it saves and the
  `tests` lines say one case stays red.

---

## 5. PR split

| PR     | Title (conventional commit)                                                                 | Scope                                                                                                                                                                                                                                                                        | Base                     | Effort                 | Gate                     |
| ------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------- | ------------------------ |
| **1**  | `refactor(model-engines): one change loop for every notation`                               | `core/` (contract, findings, gate, fields, change, registry shape, runner), an empty `./engines` subexport and its arch rule, `ModelEditIo.refs` and `behaviour`, `withEngine` forwards them, BPMN on the shared loop, model-engines' tests on `local-windows`               | `main`                   | 3 days                 | none                     |
| **2**  | `feat(local): edit_model, describe_operations and layout_model through the engine registry` | local dispatch, `model-io.ts`, lists, instructions and tool descriptions generated from the registry, the guard's `EDIT_NOTATIONS`, drift tests, the engine kit harness on a toy engine, `ChangeAnswer` changes, `repair` mode, catalog rendering, ids from before and after | 1                        | 4 days                 | E14                      |
| **3**  | `feat(model-engines, local): the Context Map engine`                                        | `kit/` helpers, `context-map/`, pins for zod and the CM schema model, CM's kit file over six fixtures, the browser round trip, CM's texts and docs                                                                                                                           | 2                        | 3 days                 | E6, E9, E12, E13         |
| **4**  | `feat(notations, validator, local): Team Topology interaction ends and warnings`            | `interactionEnds`, `extra.between`, outline links and neighbours, three validator WARNs, the corridor fixture copied, then the validator fixture repaired                                                                                                                    | `main`                   | 3 days                 | E7, E8                   |
| **5**  | `refactor(notations, live-client, decisions, local): the DMN read side an engine needs`     | `xmlLosses` to notations, `@designiq/decisions/analyze`, `extractDmn` kinds and declared typeRef, outline cells to 1000, knowledge sources                                                                                                                                   | `main`                   | 2 days                 | none                     |
| **6**  | `feat(model-engines, local): the Board engine`                                              | `board/`, refs, groups, z keys, handles, backslash paths, a board fixture, Board's texts and docs                                                                                                                                                                            | `main` after 3           | 4 days                 | E1, E16, E22             |
| **7a** | `feat(model-engines): the Value Chain layouter`                                             | the ported `VcLayouter` and append rules, `tidy` and `repair` for VC, K-VC, the browser layouter check; registered in tests only                                                                                                                                             | `main` after 3           | 2 days                 | E21                      |
| **7b** | `feat(model-engines, local): the Value Chain engine`                                        | ops and splices, the registry line, VC's texts and docs                                                                                                                                                                                                                      | 7a                       | 3 days                 | none                     |
| **8a** | `feat(model-engines): Team Topology arrangement and placement`                              | arrangement detection, the placement pass, the pair invariant, E19's rule, `tidy`, `redraw`, `repair`, K-TT with the N4 golden; registered in tests only                                                                                                                     | `main` after 3 and 4     | 3 days                 | E17, E19                 |
| **8b** | `feat(model-engines, local): the Team Topology engine`                                      | ops, the registry line, the guard entry, TT's texts and docs                                                                                                                                                                                                                 | 8a                       | 2.5 days               | none                     |
| **9a** | `feat(model-engines): DMN cell checks`                                                      | pure checks on `feelin` and `dmn-moddle`: FEEL syntax, typeRef, allowed values, arity, hit policy; no ops, not registered                                                                                                                                                    | `main` after 1           | 2 days                 | none                     |
| **9b** | `feat(model-engines): DMN decision tables`                                                  | table ops, ids, the ids-in-results rule, `xmlLosses` as a count and `analyzeDecision` before and after; registered in tests only                                                                                                                                             | `main` after 3, 5 and 9a | 3 days                 | E2                       |
| **10** | `feat(model-engines, local): DMN behaviour diff and accept`                                 | `io.behaviour` in local, `accept`, the `tests` lines, DMN in the registry and the guard, DMN's canary cases, DMN's texts and docs                                                                                                                                            | 9b                       | 3 days                 | E10                      |
| **11** | `feat(model-engines): DMN requirements diagram`                                             | DRD ops, DMNDI placement, `tidy`, `redraw`, `repair` for DMN                                                                                                                                                                                                                 | 10                       | 3 days                 | E2 (cut if (a))          |
| **12** | `test, docs: phase 2 closes`                                                                | the full kit with the timing bound, design doc and ADR 0010 phases, a scripted session check; shipped, its gate (the user's checks N0 to N8) still open                                                                                                                      | `main` after all         | 2 days                 | user checks N0 to N8     |
| 13     | `feat(local): record_decision_tests` (optional)                                             | a model-visible recording tool, tool count 30                                                                                                                                                                                                                                | 12                       | 1 to 2 days            | E11 and the ADR decision |
| 14     | `feat(local): move_model and delete_model` (only under E23 (b))                             | file operations that rewrite boards and calls, tool count 31 (30 without PR 13)                                                                                                                                                                                              | `main` after 6           | 2 to 3 days (inferred) | E23                      |

Total for PRs 1 to 12: about 43 developer days (inferred); 40 without PR 11; about 30 without
the DMN PRs (5, 9a, 9b, 10, 11). With two people about 5 weeks (inferred: one takes 1, 2, 3, 6,
7a, 7b; the other 4, 5 and 9a while 1 to 3 are in review, then 8a, 8b, 9b, 10, 11). The design
doc's "about 3 to 4 weeks" for phase 2 (`docs/local-designiq-design.md:1569`) does not hold once
DMN, the Team Topology geometry and the ported routing are counted; E20 puts scope and time to the
user. Both input designs came to 37 to 42 days on their own, before the guard, the generated
texts, the browser round trips and Windows were counted.

**Why this split:**

- **PR 1 alone** touches the loop both hosts' BPMN tools share. A golden `BpmnEditResult` lands
  first, so any byte that moves shows on review.
- **PR 2 before any engine**, with a test-only toy engine and the kit harness, so the local
  wiring (lanes, result wire, modes, catalog text, generated texts, guard) and the kit's checks
  are reviewed once and not inside the first engine.
- **The kit's helpers grow with Context Map** (PR 3), not with a toy vocabulary: the smallest real
  engine decides what is shared. Board and Value Chain then reuse or extend it.
- **PRs 4, 5 and 9a go straight to `main`.** They change read views, the validator or pure
  checks, are useful on their own, and take risk out of PRs 8a and 9b.
- **Every large engine splits** into a part with a measurable check (VC layouter with K-VC, TT
  placement with K-TT and the N4 golden, DMN cell checks) and a part with the op grammar.
  The first part is registered in tests only.
- **DMN registers only in PR 10**, so a table edit never ships without the behaviour diff, and the
  DRD part (PR 11) can be cut (E2).

**Bases and merging (E18):**

- PRs 4, 5 and 9a base on `main` and merge first, when green.
- PRs 1, 2 and 3 stack and merge in order.
- After PR 3 merges, PRs 6, 7a, 8a and 9b base on `main` side by side (8a also needs 4, 9b
  also 5 and 9a). Only 7a and 7b, 8a and 8b, and 9b, 10 and 11 stack.
- An engine PR adds one line to `engines.ts`, one entry to the guard's `EDIT_NOTATIONS`, one row
  of the skill's table, its own folder, its kit file and its docs; everything else shared is
  generated (Rules, "Shared lists"). Those lines sit next to each other, so the second PR to merge
  may get a trivial rebase conflict.
- Kit changes inside an engine PR stay additive (new functions or files in `kit/`). A change to an
  existing kit function goes to `main` first, in a small PR of its own.
- `main` never offers a half-built engine: 7a, 8a, 9a and 9b are registered in tests only.

**Worker fallback:** built before PR 10 registers DMN, for every registered engine at once.
`WorkerRunner` (`src/worker/runner.ts`, exported from `./node`) runs the tasks of the `ChangeRunner`
seam in one worker thread, `src/worker/change-worker.ts`, which loads the shipped registry itself (a
function cannot cross the thread). Both paths are in the arch rule
`model-engines-index-starts-no-thread`, the worker's also in `model-engines-index-loads-no-engine`
twice: it may import `src/engines.ts`, and nothing in `src/` may import it, so neither `'.'` nor
`./node` loads an engine through it (depcruise checks direct edges only); the worker is a
further bundle entry of `apps/local/scripts/build-mcpb.ts` (`server/change-worker.js`, in the
`.mcpb` and the plugin zip) and `packages/model-engines/test/entries.test.ts` holds it next to its
runner. They live in a folder of their own beside `src/bpmn/`, since the runner serves no BPMN. It
keeps BpmnEngine's lifecycle where it fits: the thread starts with the first task, every task runs
on it in turn, a thread that dies fails its task with `model-engine/failed` (in fixed words, never
the error's message) and the next task starts a new one, an answer that cannot cross back (a
function in it) is refused in fixed words rather than sent as an altered copy, and `close` ends it
with the server. No time limit and no share per caller, which the inline run did not have either:
a limit would have to be sized for DMN near the cap on windows-latest, which PR 10 measures first.
`InlineRunner` stays the dispatch's default and the tests', content-core's `contentGate` on the
server's thread the store's default.

designIQ local runs two of them on the same worker script: one for every registered engine and
its gate, one for its store's save gate (`WorkerRunner.contentGate`, the store's `gate`, handed in
by `src/server.ts`), each started with its first task. A save then waits for other saves' checks
only, never for an attempt, and an attempt that never ends cannot hold up the saves of every other
model. The store runs a save's checks before it takes the file's lock and reads the file again
inside it (`docs/local-designiq-design.md`, "Compare-and-set"): a lock held while the checks wait
for their worker would hold off every other save of the file and, past the lock's 3 s, refuse it
as `content/locked`, held by "another designIQ process" that does not exist.

What the worker runs follows a measurement of one gated attempt near the cap, phase by phase, on a
12-core VM (warm): the board's note and arrow (K13's batch) took 0.5 s in the engine and 1.6 s in
the gate (the strict reader 0.13 s, `checkModel` before and after 0.55 s each, the safety net 0.29
s); local added the outline ids of the text before and after (0.15 s each) and the store's save gate
on the write (0.9 s). The value chain's splice after the first step took 1.2 s in the engine, 0.4 s
in the gate and 0.12 s in the write's save gate. On a board the gate's own work is three times the
engine's, so the worker runs the whole gated attempt (`ChangeRunner.gated`: the gate's steps in
their order, its refusals as the same `AppError`s), not the engine alone. Through local's stdio
server, the longest time it answered no ping during one call: inline 2.5 to 3.1 s for the board's
note and arrow, 2.7 to 2.9 s for its tidy, 2.1 to 2.4 s for four value chain ops in one batch and
1.8 to 2.0 s for the value chain's redraw; with the gated attempt in the worker 0.77 s on the board
and 0.25 to 0.28 s on the value chain. On the board that was the store's save gate on the write
(`contentGate`: the strict read, `checkModel`, the canonical encoding; 1.1 s alone), and with the
local suite's files beside it (a load average of 15 on the 12 cores) 1.9 s, no room under 2 s. So
the save gate runs off the server's thread too: content-core's `contentGate` with the path's codec,
in its order, its refusals as data; the refs are read on the server's thread first, for a notation
with references only, and their failure is thrown where the gate asks for them. Now the longest is
0.17 to 0.5 s on the board and 0.1 to 0.22 s on the value chain. A modeler's save of the board near
the cap keeps the server's thread busy 0.6 to 1.2 s of a 2.3 to 4.0 s save, with the gate on that
thread 1.7 s of 1.9 to 2.0 s. With one queue for both, two saves of a small process behind three
attempts on the board took 6.2 to 8.1 s (and while the checks ran inside the lock, the second ran
out its 3 s and was refused as `content/locked`); on a worker of their own 0.12 to 0.14 s, one
saved and one a conflict. The engine kit's K16 holds every registered engine in the worker to its inline
run, byte for byte, and the save gate on what each attempt hands a save. What stayed on the server's
thread was the read and the outline ids of the text before and after (0.15 to 0.2 s each on the
board). PR 10 adds a decision table near the cap (7.4 MB) to the engine-stall test, a rule added at
its top and a cell set: the call took 25 s, and the longest ping was 1.9 s at a load of 9 on the
12-core VM (the bound 2 s). There the outline ids of the text before and after were the server's
longest steps, 0.6 s each for a decision near the cap (`idsOf`: the model graph).

**The outline ids off the server's thread** (after PR 10): every synchronous step `edit_model`,
`layout_model`, `save_model_content` and `validate` take on the server's thread, measured per
notation near the cap (warm, three runs, a load of about 2 on the 12-core VM). Small: the read,
`baseVersionOf` (15 to 33 ms), the line endings (2 to 32 ms), the bytes check (4 to 13 ms), the
answer's lists and JSON (under 1 ms). Not small: the outline ids, which a change read for the text
before it, every text it handed the gate and what the save wrote (0.69 to 0.93 s each for a
7.2 MB process, 0.56 to 0.75 s for the decision, 0.15 to 0.2 s for the board and the team topology,
0.03 to 0.06 s for the context map and the value chain), and the sanitizer, whose RegExp per id and
finding took 1.7 to 3.2 s for 20 findings on the board (0.8 to 2 s on the other notations but DMN,
whose outline ids are its two node ids). So the saves' worker also reads a text's graph ids
(`WorkerRunner.graphIds` over model-engines' `graphIdsOf`, which K16 holds to the inline read), and
local's `idsReader` (`src/application/outline-ids.ts`) sends it every text over 200,000 characters;
a smaller one it reads on its own thread, where the round trip costs more than the read (under
about 0.1 s at the threshold, a process of bare tasks and a Wardley map the densest). A change
reads the ids of the text before it and of every text it hands the gate, and the BPMN outline
those of the text it read, findings or not, each text once per change; a save, `validate`, a
create and an import read them only when there are findings to sanitize (without one they keep
nothing), `validate` only for a file one of the findings it shows is of. The sanitizer finds an
id with `indexOf` and the same word bounds, 12 to 48 ms for 20 findings now. `validate` still
sanitized every finding before it cut the list to 20, so a model with thousands of findings held
the thread for seconds: a board with 2,000 model nodes that name no model (4.6 MB) took 4.0 to
4.3 s, with 5,000 (7.4 MB) 20.6 to 28.8 s (at a load of 2 and 6). It now sanitizes only the
findings it shows and counts the rest by their severity: 0.64 to 0.71 s and 1.15 to 1.26 s (at a
load of 4), most of it the validator's own checks (0.5 s and 0.9 s). Which ids a finding keeps
does not change: `outline-ids.test.ts` holds the reader and the sanitizer to the code they
replace over the kit's fixture folder, the folders the outline-leak test sweeps, the outline-leak
test's own documents (`test/leak-models.ts`: its canary documents, broken files and large models)
and their CRLF and cut copies (more than 10,000 messages), 20,000 seeded messages and one text
near the cap per notation Claude edits; `validate` with any cap to every finding sanitized and
cut; and an edit, a dry run, a tidy, a validate and two saves of a board over the threshold
answer the same with the worker (`WorkerRunner.graphIds`, as the server reads them) as without.
One case changes on purpose: an id that is no string (a JSON notation's extractor passes a file's
raw id on, so a Team Topology or a Value Chain can carry a number or an array as an id). The old
sanitizer threw on it, so `validate` failed with a `TypeError`, and an array of one short string
could be kept as an element; now such an id is no outline id. `server-thread.test.ts` pins the
move without a time bound: under Node's CPU profiler the server's thread holds no sample in
`extractModelGraph` during an edit, a dry run and a tidy of a board over the threshold (904
samples of 0.1 ms before). The longest ping through local's stdio
server per call, before / after (the probe, at a load of 0.5 to 1.5 before and 1 to 5 after):

| Model near the cap          | `edit_model`   | `layout_model` | `validate`   | `save_model_content` |
| --------------------------- | -------------- | -------------- | ------------ | -------------------- |
| Context Map                 | 108 / 34 ms    | 55 / 23 ms     | 258 / 206 ms | 289 / 263 ms         |
| Board                       | 165 / 30 ms    | 194 / 73 ms    | 709 / 581 ms | 183 / 171 ms         |
| Value Chain                 | 117 / 82 ms    | 91 / 82 ms     | 267 / 229 ms | 157 / 145 ms         |
| Team Topology               | 138 / 24 ms    | 114 / 12 ms    | 377 / 260 ms | 162 / 137 ms         |
| DMN                         | 688 / 65 ms    | none (PR 11)   | 4.6 / 4.3 s  | 238 / 186 ms         |
| DMN with a stored test case | 1308 / 1257 ms | none (PR 11)   | 5.3 / 4.6 s  | 245 / 235 ms         |
| BPMN, 2 MB                  | 415 / 65 ms    | 193 / 10 ms    | 1.3 / 1.4 s  | 16 / 13 ms           |
| BPMN, 7.2 MB                | 759 / 24 ms    | 760 / 61 ms    | 4.5 / 4.0 s  | 244 / 322 ms         |

The engine-stall test's own cases, before / after (at a load of 1.4 before and 3.4 to 4.1 after):
the board's edit 174 / 86 ms, its tidy 208 / 77 ms, the value chain's edit 118 / 93 ms and redraw
94 / 64 ms, the decision's edit 726 / 52 ms, the modeler's save of the board 192 / 198 ms. What
stays on the server's thread: `validate`'s `checkModel` and the decision tests (the column above;
on the decision the tests' gate alone took 1.9 s without test cases and 10.9 s with 20), the behaviour
diff's decision views when a decision has stored test cases (`viewOf`, 0.55 to 0.6 s a text: the
1.26 s ping above, a call refused as `dmn-edit/tests-too-large`; PR 10's, not moved here), the BPMN
outline's rendering and `list_models`'s checks. Whether `validate`'s checks move off the thread
too (the validator's `checkModel` and the decision gate in the saves' worker) is left open for the
plan's owner: G9 bounds a ping while an attempt runs, not `validate`, and no PR of the table above
takes it on.
The 7.2 MB process runs out bpmn-cli's 20 s before a change is done (`bpmn-engine/timeout`), before
and after, so the 2 MB process is measured too.

DMN is measured (PR 9b) and misses G9: one gated attempt on a 7.7 MB table of about 14,000 rules
took 11.5 to 12.6 s for a rule added and a cell set, 13.2 to 15.2 s for an input column added and
7.9 to 8.5 s for a title that touches no table (two runs after the review round, on a VM where
Context Map's K13 takes 0.85 to 1.25 s); a refused cell, which writes nothing, took 1.3 to 1.6 s.
The engine's part is 5.9 to 6.3 s (dmn-moddle's read and canonical write 1.2 to 1.3 s, the write
0.55 s, the read back 0.6 s, the analysis before and after 1.7 to 1.9 s each, the ops and cell
checks 0.05 s), the gate's about 6 s (the validator on both texts, 2.2 s each, which reads each
with dmn-moddle again, and the model graphs, 0.6 s each). PR 9b's K13 asserts 40 s and prints
these figures; it builds no worker, since the engine is registered in tests only. The workers above
are built before PR 10 registers DMN, so a DMN attempt and its save run there from the start.

**Tidy near the cap:** the Context Map and Value Chain tidy run on the kit's walk (`walkApart`),
which moves an element at most 50 times and keeps a box only for an element still to come that
can reach it; on that machine the Context Map's tidy of a pile, a slant or tight columns near the
cap takes 0.2 to 1.2 s a gated attempt. Every tidy asks the kit's `RectIndex` (the Context Map
and Value Chain through the walk, the Board and Team Topology on their own), and so do the Value
Chain and Team Topology placements. It had one quadratic shape left: a box that covers more than
256 of its cells (512 by 512 each) was checked on every query, and a query for such a box checked
every box kept. A Context Map near the cap of 31,000 contexts of 9,000 by 9,000 that do not
overlap took 5.5 s for the pass and 8.7 s gated on that machine; on a loaded 12-core VM the same
shape took 12.7 to 18.2 s gated as a Context Map, 18.4 to 21.0 s as a board, 11.6 to 17.7 s as a
value chain and 5.1 to 5.9 s as a team topology (two runs). A PR of its own (an existing kit
function) gave `RectIndex` coarser grids, each with cells 16 times as wide as the one below; a box
is filed in the first grid where it covers at most 256 cells, and a query too large for the finest
grid walks the first grid where it covers at most 256, where the finer grids' boxes are filed too
from the first such query on. A query checks no more boxes of a grid than the grid holds: thin
boxes stacked closer than a cell lie under the same cells, each under many of them (a box of
2,000,000 by 1 under 245 cells of 8,192), so where the cells a query covers hold more entries than
the grid holds boxes, it scans the grid's boxes instead, in the finest grid only those its walk
would meet. A span of cells with no row (a board note of a negative height and a huge width) is
passed over at once, where the index walked its columns one by one. A cell is keyed by a small
integer, not a string, and a query builds no span object and calls no closure (PR 8a's shared
candidate walk did both). Every answer is the old index's (a differential test against a copy of it
over random boxes of every size, at the bounds, with fractions, negative sizes, cells past a safe
integer, margins up to a coarse cell and thin boxes crowding the cells), and every engine's results
stay byte-identical. On that VM the tidy pass on the 9,000 by 9,000 shape now takes 47 to 188 ms in
each engine and a gated attempt 0.25 to 1.4 s, most of it reading and writing the text, under G9's
2 s (a K13 case in each engine's tests); the Context Map's pass on tight columns near the cap takes
0.20 to 0.25 s, where it took 0.29 to 0.35 s before (and as long with the index before PR 8a). The
same walk over boxes of mixed sizes, boxes of 10 million at the Value Chain's scale or lines 1 wide
and 300,000 tall takes 30 to 540 ms, where it took 3.7 to 5.9 s; over 5,000 to 10,000 thin boxes
stacked closer than a cell 0.15 to 0.8 s, where the old index took 0.25 to 4.4 s (a timing case in
`kit-geometry.test.ts`, and a Context Map and a Board tidy of 5,000 such boxes at 0.22 s gated).
One shape stays quadratic, as it was with the old index: thin boxes stacked closer than a coarse
cell meet each other on every query, so a map near the cap of 31,289 contexts of 990,000 by 1,
stacked 2 apart, takes 4.0 to 4.6 s gated (15.2 s with the old index), past G9. Cells shaped like
such boxes would bound it; no engine's documents have asked for them yet.

**A modeler near the cap** (a PR outside the split, after PR 10): the worker PR found that
`get_model_content` of a board near the cap closed the stdio connection, so the engine-stall test
built the board's text itself. An MCP SDK's stdio reader takes 10 MiB in one message and closes the
connection past it (the client's and the server's, `@modelcontextprotocol/client` and `/server`
2.4.0, and `@modelcontextprotocol/sdk` from 1.30.0 on); the answer held the text twice (`content`
and the `xml` alias) and JSON in the text block escaped it twice: 3.16 bytes on the wire per byte
of a board, 2.27 of a decision table, so the connection closed from a board of 3.3 MB on. designIQ
local now answers the text in parts of at most 4 MiB without the alias, which the widget joins, a
conflict near the cap without the text, which the widget then reads in parts, and any other
app-only answer over 8 MiB as a refusal in words; its own stdio reader takes any save of a text
within the cap, in time linear in its bytes (`LineReader`). A write's answer keeps its first
findings and counts the rest, so a save that landed is never reported failed; a file above the
cap is refused at open; a stored decision's view and analysis run in the engines' worker. What
remains on the server's thread are a decision's case runs (`simulate_decision`,
`run_decision_tests`, `save_decision_tests`), about 0.6 s per case near the cap: the simulator
loads inferno, which prints on stdout. The Live Host's wire and tools stay as they are
([design doc](local-designiq-design.md#app-only-tools), "Near the size cap"). The engine-stall
test loads its board through `get_model_content` again.

---

## 6. Per PR

### PR 1: one change loop for every notation

**Changes**

- `packages/model-engines/src/core/contract.ts`, `runner.ts`, `registry.ts` (the shape only), as
  in 3.2. `src/engines.ts` with an empty `ENGINES` and `EDIT_NOTATIONS = ["bpmn"]`, exported as
  `./engines` in `package.json`.
- `core/findings.ts`: the counted-message identity out of `bpmn/validator.ts:19-72`;
  `designIqValidator` imports it.
- `core/gate.ts` and `core/fields.ts`: `gatedApply` (3.3 step 2), safety net and dropped-fields
  count included.
- `core/change.ts`: `changeLive` lifted to `changeModel(io, path, tool, compute, options & {prefix,
words})`. BPMN's `compute` wraps bpmn-cli and `changeOf` (`edit.ts:408`); its prefix stays
  `bpmn-edit`, its outline word `get_process_outline`. `editModel` and `layoutModel` take an
  `EngineRegistry` argument, so `'.'` imports no engine, and dispatch: BPMN to `editProcess`, a
  registered engine through the `ChangeRunner`, anything else `edit-model/no-engine` (the code
  local uses today).
- `src/index.ts` exports the new names. `BpmnEditIo` stays the four-method interface it is
  (`edit.ts:42-52`); `ModelEditIo extends BpmnEditIo`.
- `src/node.ts:35-43`: `withEngine` forwards `refs` and `behaviour` by name.
- `.dependency-cruiser.mjs`: a rule that nothing in `apps/live-host` imports
  `packages/model-engines/src/engines.ts`, and that no module of `'.'` or `./node` imports
  `engines.ts` or an engine folder.
- `.github/workflows/validate.yml`, job `local-windows` (`:494-498`): also
  `pnpm --filter @designiq/model-engines test`. Its install already includes the package
  (`--filter "@miragon/design-iq-local..."`, `:483`).
- `package.json` description and `//` note name the new modules and the third entry.

**Tests first (fail today)**

- `test/change-loop.test.ts` (new), on a toy `ModelEngine` that sets a Context Map title:
  re-apply on a co-edit, a pinned stale `baseVersion` is a conflict, a dry run asks `io.check` and
  returns the edit's report, an added ERROR refuses `toy-edit/invalid-model` under `block` and is
  reported under `warn`, a gate refusal on attempt 2 is a conflict, an `EngineRefusal` becomes
  `AppError("<notation>-edit/<code>")` with 400, 422 or 500 by category, the safety net refuses a
  node change no id declared, a dropped nested field gives a note with a count and no key name,
  `unchanged` writes nothing, a CRLF input compares equal after LF normalization.
- `test/entries.test.ts`: `withEngine` keeps `refs` and `behaviour` (fails today: four methods
  copied); `./engines` resolves.
- `test/bpmn-golden.test.ts` (new, a pin, green before and after): a fixed batch on a fixture
  gives this exact `BpmnEditResult` JSON, and a fixed refusal this exact `AppError` code and
  message.

**Docs:** `docs/local-designiq-design.md`, "Op lane" (`:967-975`): the contract names now exist in
code (`ModelEngine`, `Applied`, `ChangeReport`); `gatedApply` is the host's gate; the Live Host
does not load `./engines`.

**Risks**

- The refactor shows on both wires (Live Host opt-in tools and local) if one field order or one
  message changes. The golden test is the guard.
- `withEngine` drops what it does not name; the entries test pins it.
- `'.'` must stay thread-free: `core/runner.ts` imports no worker (the arch rule checks direct
  edges only).

### PR 2: local dispatch through the registry

**Changes**

- `apps/local/src/domain/edit-lanes.ts`: `OP_LANE` becomes `EDIT_NOTATIONS` from
  `@designiq/model-engines/engines`; `insteadOf` (`:30-47`) is generated: one sentence for every
  engine notation ("edit_model changes it (describe_operations lists its operations), and a
  person edits it in its modeler (open_x)"; Board: "... and a person edits it in a text editor").
- `application/bpmn.ts` becomes `application/edit-model.ts`; `bpmn-io.ts` becomes `model-io.ts`
  with `refs: () => ctx.store.refContext(ctx.repo)`.
- `ServerDeps.bpmnEngine` becomes `engines: { bpmn: BpmnEngineRunner; runner: ChangeRunner;
registry?: EngineRegistry }` (`registry` for tests). `server.ts` still builds one `BpmnEngine`.
- `ChangeAnswer`: `layout` optional, `tests?: string[]`; `changeText` prints the layout line only
  when present.
- `layout_model`: `mode: z.enum(["tidy", "redraw", "repair"])`; `layoutModesOf` refuses a mode the
  notation lacks with `layout-model/mode`, naming its modes.
- `describe_operations` renders `OpCatalog` (ops table in `opsTable`'s layout, kinds, placement
  words, id patterns, two examples, refusal codes) and each notation's layout modes, so the
  `layout_model` description stays generic; BPMN keeps `BPMN_OPERATIONS`.
- Generated texts (`apps/local/src/mcp/edit-tools.ts:184-190`, `:234-237`, `:251-255`;
  `instructions.ts:43-50`): the three descriptions and the instructions' "to change a model"
  paragraph take their notation lists from the registry and the text lane. Mode words stay out of
  backticks, or the instruction-drift test (`apps/local/test/server.test.ts:1708-1720`) treats them
  as tools; `ARGUMENT_NAMES` gains whatever must be backticked.
- `apps/local/scripts/build-mcpb.ts:232-236`: the sentence of what Claude edits is generated from
  the same lists; `LONG_DESCRIPTION` is exported for the test; the keywords (`:281-294`) gain
  `boards` and `markdown`.
- Guard: `apps/local/plugin/hooks/guard.mjs` embeds `EDIT_NOTATIONS` (`["bpmn"]` here; the guard
  imports nothing but `node:` builtins, `guard-drift.test.ts:53-60`) and builds `hintFor`
  (`:1072-1091`) from it: an engine notation's hint is BPMN's ("read it with get_outline, change it
  with edit_model (describe_operations lists the operations), check it with validate"). The
  `--tables` output carries the list.
- `engineText`'s id set from the text before and after.
- `packages/model-engines/test/engine-kit.ts` (the harness, K1 to K15 as functions over a
  `ModelEngine`, its catalog and its fixtures) and `test/engine-kit-toy.test.ts`.
- `process-documentation/.claude/skills/collaborative-modeling/SKILL.md:82-85`: with designIQ
  local, Claude changes models through its tools (`edit_model`, `edit_text`) and runs `validate`;
  its own file tools are denied on model files.

**Tests first (fail today)**

- `server-tools.test.ts`, with an injected toy engine for `.cm.json`: `edit_model` saves, the
  answer has no layout line, `describe_operations` says `engine: true` and lists the toy's layout
  modes (today `edit-model/no-engine` and `engine: false`).
- `layout_model {mode: "repair"}` on BPMN answers `layout-model/mode` naming tidy and redraw
  (today a zod input error).
- A BPMN edit whose added warning names a created element keeps the id (expected to fail today
  because of `bpmn.ts:155`; inferred, confirm while writing it).
- Drift tests: every registry key is a registered descriptor id with a `templateFor` template and
  is in `insteadOf`; `guard-drift.test.ts` holds the guard's `EDIT_NOTATIONS` to the registry's;
  the skill's table (`SKILL.md:87-97`) says `edit_model` in "You change it with" exactly for
  `EDIT_NOTATIONS`.
- The G1 test: the instructions, the three descriptions, the skill's table, `hintFor` (through
  the guard's `--tables`) and `LONG_DESCRIPTION` name every `EDIT_NOTATIONS` notation as one
  Claude edits.
- The three descriptions together stay at or under 1,600 characters (today 1,231).
- `test/kit-collected.test.ts` in model-engines: it fails when a `*.test.ts` file sits in a
  subfolder of `test/` (the script's `test/*.test.ts` would skip it, `package.json:17`), or when a
  registered engine has no `test/engine-kit-<notation>.test.ts`.
- The kit on the toy engine: every check runs and can fail (a mutated toy fails K4, K5 and K8).

**Docs:** design doc "Tools" (the three modes and what each promises), `apps/local/README.md`
tool table, the collaborative-modeling skill.

**Risks:** the annotation test (`server.test.ts:191-249`) stays at 29 tools; the `repair` enum
value exists before any engine supports it (only the toy does); generated descriptions change the
text Claude sees for BPMN too, so the BPMN result tests (`server-tools.test.ts:500-513`) must pass
unchanged (G3).

### PR 3: the Context Map engine

**Changes**

- `packages/model-engines/src/kit/*` (3.1) and `src/context-map/*` (4.1); the line in
  `engines.ts`; `"context-map"` in the guard's `EDIT_NOTATIONS`.
- Dependencies of `@designiq/model-engines`: `@miragon/context-maps-schema-model` 0.5.1 and
  `zod` 4.6.7, both exact. `schema-model-pins.test.ts` checks model-engines' pins against the
  renderer's.
- `test/engine-kit-context-map.test.ts` over the template, `conference.cm.json` and the five web
  fixtures (`apps/web/test/browser/fixtures/context-map/{conference-planner,conference-planner.loose,order-fulfilment,order-fulfilment.foreign,order-fulfilment.loose}.cm`,
  read under a `.cm.json` path), and a CRLF copy of one.
- The browser round trip: the kit writes the engine's output for every catalog example to
  `packages/model-engines/test/fixtures/engine-out/context-map/` and asserts it is current; a new
  `apps/web/test/browser/engine-output.browser.test.ts` imports each file into the Context Map
  renderer and expects the same bytes back from its export. The browser test reads the files as
  fixtures, as its other fixtures are read: `apps/web` may not import model-engines, tests
  included (`.dependency-cruiser.mjs:246-254`, no `pathNot`; JSON files are outside depcruise,
  `:604`).
- Texts: the `edit_model` description adds "call describe_operations once per notation before its
  first edit"; the generated lists pick CM up by themselves.

**Tests first (fail today)**

- The kit K1 to K15 over the fixtures above, the CRLF variants of K1 and K12; golden reports of
  4.1, the `protect-or-cooperate` warning included.
- Refusals `context-map-edit/rule`, one per schema-model error rule (a second relationship on a
  pair, a self relationship, a partnership with roles, ACL and CF together, CF in a
  customer-supplier, OHS in a customer-supplier, ...); `usage` for `source` on a CM `connect`
  (closed schema) and for a coordinate key; `parse` for an unreadable file, without its text.
- The dropped-fields note on the outline-leak CM document (`outline-leak.test.ts:405-441`, a
  canary in `position.note`): a count, no canary.
- `server-tools.test.ts`: a CM round trip (add, set, dry run, `context-map-edit/not-found`,
  pinned conflict); `:564-579` keeps wardley, dmn and board as "no engine" and asserts CM has one.
- `canary-sweep.test.ts:299-310`: a broken CM row is refused with `context-map-edit/parse` and no
  canary; a hidden-slots CM fixture gets an edit and every CM layout mode, checked by the final
  sweep.
- K13 measured once on CI; the bound is set from it.

**Docs:** `SKILL.md:94` (CM row), `docs/designiq-local.md:4-8` and `:20`,
`docs/mcp-integration.md:51-52`, the root CLAUDE.md map row of `apps/local/`, the design doc's
per-notation table (`:1216`), `packages/model-engines/package.json` description.

**Risks**

- `parseDocumentText` returns the parser's message (`context-maps-schema-model` d.ts:318-321):
  never forward it.
- The kit's helpers are shaped by one engine; Board and VC may need to widen them (additively).

### PR 4: Team Topology interaction ends and warnings

**Changes**

- `packages/notations/team-topology.ts` (new, pure): `interactionEnds(doc)` and
  `facing(a, b)`; `extract.ts` adds `extra.between` to interaction nodes.
- Validator: `team-topology/interaction-ends` (not seated on two teams; the message names a
  corridor pair when one resolves), `team-topology/interaction-duplicate`,
  `team-topology/interaction-direction` (x-as-a-service whose upper team is a platform), all WARN;
  fixed messages for them in local's `sanitize.ts`.
- Local outline: interactions as links (`int_platform_checkout x-as-a-service: team_platform
provides to team_checkout`; `between team_checkout and team_fraud`), the note at
  `graph-notations.ts:74` goes; the element view of a TT team gets a `neighbours` line in words.
- First, the validator fixture's current text is copied to
  `packages/notations/test/fixtures/team-topology.corridor.tt`: its three interactions overlap no
  team (`int-payments-om` x 396 to 484, `int-payments-cx` x 640 to 728, `int-pe-om` x 212 to 296;
  verified here), the only real-world corridor sample. Then the validator fixture
  (`packages/validator/test/fixtures/content-repo/landscape/team-topology.tt`) is repaired: its
  three interactions are seated on their corridor pairs (E8 (a)), so
  `check-schema-model.test.ts:408` stays `[]`.

**Tests first (fail today)**

- `interactionEnds` over the TT fixtures: 21 seated in the six v2 and v3 fixtures (measured), the
  three of `team-topology.corridor.tt` resolved as corridor (including `int-payments-cx` at
  touching extents), the three of the repaired validator fixture seated.
- Validator: each new rule on the corridor fixture or an inline document; `team-topology/schema`
  and the CLI's advisory exit stay as today.
- `outline-views.test.ts`: the TT outline names `between`; the leak test still finds no
  coordinate.

**Docs:** validator rule list (docs), design doc "Per notation" (TT outline).

**Risks:** the WARNs appear in every content repo with loose interactions; the extract change
reaches `packages/mcp`'s graph output (a new `extra` field, no new edges).

### PR 5: the DMN read side

**Changes**

- `xmlLosses` moves from `packages/live-client/src/xml-losses.ts` (text only, no DOM, verified
  here) to `@designiq/notations`; live-client re-exports it.
- `@designiq/decisions` exports `./analyze` (`analyze.ts`, which imports feelin and `model.ts`;
  `model.ts` imports `engine.ts` as types only).
- `extractDmn`: knowledge sources and business knowledge models as nodes, authority and knowledge
  requirements as their own edge kinds, and "typeRef declared" kept apart from the "string"
  defaults (`packages/notations/extract.ts:414` decision variable, `:424` input, `:431` output; an
  input data's variable already defaults to "Any", `:400`).
- Outline: knowledge sources and BKMs (read-only), undrawn flags, a rule's element view with each
  cell up to `ELEMENT_TEXT_CAP` (1000) instead of `ITEM_TEXT_CAP` (120)
  (`apps/local/src/domain/outline/dmn.ts:23`). The leak test's knowledge-source canary k[8] moves
  to the budgeted slots (`outline-leak.test.ts:274`).
- Validator: fix the outdated comment that dmn-js migrates DMN 1.1 and 1.2 (`validate.ts:101-102`).

**Tests first (fail today)**

- Importing `@designiq/decisions/analyze` in a child process prints nothing on stdout and loads
  no inferno (this pins F38).
- `outline-views.test.ts`: a 300-character cell shows whole in `view element`.
- Extract tests for knowledge-source nodes and authority edges; `deriveDecision` unchanged (it
  counts only `informationRequirement`, `derive.ts:257-287`).
- live-client's `lossy-import.test.ts` passes unchanged through the re-export.

**Risks:** the DMN graph grows new node and edge kinds, which the read-only MCP server and the
outline show; todos are off for DMN, so no anchor changes.

### PR 6: the Board engine

**Changes:** `src/board/*` (4.2); `@miragon/board-schema-model` 0.2.0 exact; a new fixture
`packages/notations/test/fixtures/overview.board` (the repo has none); the line in `engines.ts`;
`"board"` in the guard's `EDIT_NOTATIONS`, so its hint drops "designIQ has no editor for a board
yet" (`guard.mjs:1086`); the backslash rule of 4.2; `test/engine-kit-board.test.ts`.

**Tests first (fail today):** the kit on inline boards and the fixture; a CRLF board (what the
strict reader does with CRLF is not verified; the test pins it); refusals `nested-board`,
`cannot-show`, `not-a-model`, `group-cycle`, `unsupported` (image add, `redraw`); `codec.check`
after every op and mode; a backslash `file` resolved to the listed path, and refused when two
match; `server-tools.test.ts:573` stops expecting "text editor" with `engine: false` for board;
the canary sweep's board row (a canary in a broken line) is refused `board-edit/parse` without it,
and the outline-leak board document (`outline-leak.test.ts:475-516`) gets an edit and a layout;
`guard.test.ts`: a Read of a `.board` names `edit_model`.

**Docs:** `SKILL.md:97` (Board row), design doc per-notation table (`:1219`) and `:1331`, ADR 0010
"Consequences" (`:212`, the board half), CLAUDE.md's board paragraph ("VS Code shows a board
read-only" stays; add that designIQ local edits it through ops).

**Risks:** without a widget, the engine is the only structured editor besides a text editor: its
strict read and refs must match the canvas, or `validate` and a Live Host room disagree. A stale
model list lets a dangling node through (only a WARN).

### PR 7a: the Value Chain layouter

**Changes:** `src/value-chain/layout.ts` and `place.ts`: a port of `VcLayouter` and the append
rules of `@miragon/value-chain-renderer` 0.11.1 (its export `VcLayouter`, `layoutConnection` at
`dist/index.js:953`, `relayoutAffected` at `:1062-1074`); `tidy` and `repair` for VC;
`@miragon/value-chain-schema-model` 0.7.3 exact. Registered in tests only.

**Tests first (fail today):** K-VC (`repair` on `porter.vc.json` and `order-to-cash.vc.json`
gives the same bytes); the browser layouter check: for the engine's outputs
(`test/fixtures/engine-out/value-chain/`), the renderer's own `layoutConnection` on every
connection gives the waypoints the engine wrote. This is the drift guard for the port on every
renderer bump.

**Risks:** none left: the port moves with the engines into Miragon/modeler-suite (E21, settled
2026-12-09).

### PR 7b: the Value Chain engine

**Changes:** ops and splices (4.3), the line in `engines.ts`, `"value-chain"` in the guard's list,
`test/engine-kit-value-chain.test.ts` over the fixtures of section 7 and a CRLF copy.

**Tests first (fail today):** the kit; a splice golden report; refusals `not-allowed`, `cycle`,
`has-sub-steps`, `kind`; the browser layouter check over every catalog example's output; the
canary sweep's VC row and the outline-leak VC document (`outline-leak.test.ts:442-474`); K13.

**Docs:** `SKILL.md:95`, design doc per-notation table (`:1217`), the texts PR 3 names.

### PR 8a: Team Topology arrangement and placement

**Changes:** `src/team-topology/arrange.ts` and `place.ts` on PR 4's `interactionEnds`;
`@miragon/team-topologies-schema-model` 0.23.0 exact; arrangement detection, the placement pass
(4.4), the pair invariant, the rule E19 picks, `tidy`, `redraw`, `repair`. Registered in tests
only.

**Tests first (fail today):** K-TT: `interactionEnds` resolves every fixture interaction; pairs
are kept under every mode; `repair` leaves `sample.tt`, `ride-hailing.tt` and `online-shop.tt`
byte-identical (3.5); the N4 golden on `sample.tt` ("add Payments, stream-aligned, using the
platform as x-as-a-service"): under E19 (a) the placement of 4.4 with the widened platform and the
moved annotation in `format`, under E19 (b) `team-topology-edit/not-facing` with the `add`
skeleton. The validator fixture also runs under a `.ttm.json` path (as `check-schema-model.test.ts:408`
does).

**Risks:** many plausible requests cannot be drawn without resizing a team (an x-as-a-service to
a lane that is not the lowest, in a lanes file); the engine refuses them honestly, which may read
as the tool failing. The corridor rule is inferred: the renderer stores no ends.

### PR 8b: the Team Topology engine

**Changes:** ops (4.4), the line in `engines.ts`, `"team-topology"` in the guard's list,
`test/engine-kit-team-topology.test.ts` with a CRLF copy, the browser round trip for TT.

**Tests first (fail today):** the kit; refusals `not-facing`, `pair-broken`, `pair-exists`,
`direction`, `would-drop` (an inline v1 file); `server-tools.test.ts:526-527` no longer points TT
to its modeler; `guard.test.ts:63` expects `edit_model` for `teams.tt` instead of
`open_team_topology_modeler`; the canary sweep's TT row and the outline-leak TT document
(`outline-leak.test.ts:360-404`, a canary as a key inside `position`); K13. The TT browser round
trip catches import or export normalization only: the renderer has no seating function to compare
with (inferred; none found in its exports).

**Docs:** `SKILL.md:93`, design doc per-notation table (`:1214`), the texts PR 3 names.

### PR 9a: DMN cell checks

**Changes:** `src/dmn/cells.ts`, pure: FEEL syntax (unary tests for input entries, expressions
elsewhere), no exponent numbers, arity, the literal kind against the column's declared `typeRef`
read from moddle, a string literal in the allowed values, hit-policy needs (4.5).
`dmn-moddle` 12.2.1 and `feelin` 8.2.2 exact; the pins test holds `dmn-moddle` to the one
`dmn-js-shared` resolves. Loaded only through `./engines`.

**Tests first (fail today):** each cell refusal (`feel-syntax`, `cell-type`, `value-not-allowed`,
`arity`, `hit-policy`) on `credit-limit-check.dmn` and the decisions fixtures; feelin's `>= 3`
matching `"abc"` (F36) is refused as `cell-type` on a number column; K13 for parsing a synthetic
DMN near 8 MB with `dmn-moddle`.

### PR 9b: DMN decision tables

**Changes:** `src/dmn/*` table ops (4.5), ids, the ids-in-results rule, `xmlLosses` as a count and
`analyzeDecision` before and after; `@designiq/decisions` becomes a dependency of
`@designiq/model-engines` (for `./analyze`, PR 5). Registered in tests only.

**Tests first (fail today):** the kit on `credit-limit-check.dmn`, `postage.dmn`, the validator's
`credit-check.dmn`, the decisions fixtures, the outline-leak DMN file (K9: no canary and no hidden
id in any report or refusal, `outline-leak.test.ts:266-305`), a DMN 1.2 file (`unsupported`) and a
CRLF copy; `last-output`; a variable rename that leaves context keys alone; an `xmlLosses` result
reported as a count; an analyzer finding reworded with its cell cut at 120;
`toXML(fromXML(x))` is a fixed point after one write (proposed, not measured).

**Risks:** the first write reformats (82 of 115 lines on the example, F35); rule cells longer
than 120 characters are rewritten whole, which PR 5 makes visible first.

**As built:** `add` (rule, input, output), `set`, `move`, `remove` and `title`, which K11 and K12
send to every engine. `set` also takes a literal expression decision's `expression`, and an input
data's, a knowledge source's and a business knowledge model's `name`. `remove` of a decision, an
input data or a knowledge source is `usage` until PR 11. A rule added without cells gets `-` in
each input column and an empty output cell (the analysis reports `output-empty`); an op that writes
into a rule whose cells do not match its columns is `arity`. K13 found two costs that grew with
the square of a table: `xmlLosses` paired the elements without an id against each other (232 s on
an 8 MB table, now 0.6 s) and the analysis compared every rule with every earlier one for
shadowing (22 s, now about 2 s); both are fixed in their packages, the outcomes compared with the
old code on random inputs. The review round found two more shapes of the shadowing search that
grew with the square: a FIRST table whose first rules are general (20 inputs, 6,000 rules: 5.5 to
8.4 s) and an ANY table whose overlapping rules agree (14,000 rules: 5.7 s). The search now keeps,
per trie node, the first rule below it and, for ANY, the first rule with other outputs, and stops at
the first rule that covers the new one (1.6 s and 0.6 s, a K13 test with bounds of 4 s and 2.5 s). The template is not in dmn-moddle's canonical form (it writes the
default hit policy and an unused DI namespace), so the kit's subject says so
(`templateCanonical: false`, an additive field) and K1 holds the template to the non-canonical
rule. K-DMN holds: dmn-moddle's write of every example's output and of every fixture's first write
is that text itself.

### PR 10: DMN behaviour diff and accept

**Changes:** `io.behaviour` in local's `model-io.ts`, over the sidecar store and the decisions
package loaded through the existing stdout guard (`apps/local/src/application/decisions.ts:44-70`);
the `accept` op; the `tests` lines; DMN's line in `engines.ts`; `"dmn"` in the guard's list, so
the DMN hint names `edit_model` next to the decision tools (the decision-tests hint,
`guard.mjs:1078-1079`, stays); `local-windows` also runs `pnpm --filter @designiq/decisions test`;
the instructions say that Claude sends `accept` only after a dry run and the user's yes.

**Tests first (fail today):** the example of 4.5 refused without `accept`, saved with it, and the
dry run says the same; after the save, `validate --decisions` reports `decision/test-failed`; a
new input column reports the variable no stored case gives; going from one output to two reports
the changed result shape; stdout stays clean through a DMN edit (the protocol test);
`guard.test.ts:62` still finds `run_decision_tests` and now also `edit_model`. Canary sweep: the
`BROKEN` row `processes/broken-attr.dmn` (`canary-sweep.test.ts:79-85`, a canary in an unquoted
attribute) is refused `dmn-edit/parse` without its canary; the existing
`processes/hidden-slots.dmn` (`:164-174`, canaries in an extension element and in DI) gains a
comment and a camunda attribute with canaries and gets an edit and a dry run, all checked by the
final sweep.

**Docs:** `SKILL.md:90`, ADR 0010 "Consequences" (`:212`) and the premise of its `record` question
(`:241-242`), design doc per-notation table (`:1212`) and its Tools row "DMN, read only in phase 1"
(`:832`), the texts PR 3 names.

**Risks:** case names are free text and may repeat (`packages/decisions/tests.ts:636-643`), so
`accept` by name may need an index form (E10).

### PR 11: DMN requirements diagram

**Changes:** DRD ops (decision, input data, knowledge source, `connect`, `remove` with its
requirements and edges), DMNDI placement (4.5), DMN's `tidy`, `redraw`, `repair`.

**Tests first (fail today):** no `dmn/di` finding added by any DRD example; every requirement gets
a DMNEdge (dmn-js draws none without one, F41); a file without DMNDI gets no shapes from an edit
and a whole diagram from `repair`; `remove` of an element still read by a column is `still-read`
(on `postage.dmn`, removing `zone`, which `postage` requires); the outline-leak DMN file gets a DRD
remove and a `repair` (K9); the canary sweep runs every DMN layout mode on `hidden-slots.dmn`.

**Risks:** a requirement without an edge passes every gate and is invisible; the kit's K7 and the
edge test are the guard.

**As built:** `add` takes `decision` (`logic` table, literal or none; a table starts with one
output column named after the decision's variable and no rule), `inputData` and
`knowledgeSource` (`sourceType`), each with `near`; a new element's variable is the lowerCamel of
its name. `connect` infers the requirement from its ends as dmn-js-drd 18.1.0's DrdRules do:
information into a decision, authority into or out of a knowledge source, and knowledge from a
business knowledge model, which this version neither adds nor removes. Ends no requirement joins,
a requirement of an element on itself and a second one between the same ends are `usage`; one that
closes a cycle is the analysis's `requirement-cycle` (`rule`). `disconnect source* target*
ifExists` is new, not in the grammar of 4.5: taking one requirement away needs a verb, and a
requirement has no id the outline shows. A disconnect of a requirement a decision's cells still
read saves with a warning, and the change loop's behaviour step weighs it as it weighs a table
edit. `remove` of a decision, an input data or a knowledge source takes its requirements, those
on it, its associations, its shape and its edges; one a decision's cells still read is
`still-read`, naming the element and its readers (the cells go first, in the same batch). A
business knowledge model and an element of a decision service are `usage`; a decision service is
`not-found`, as `remove` takes none. A `remove` line names the associations of text annotations it
takes along. `set` also takes a DRD element's
`typeRef` and a knowledge source's `sourceType`. A requirement's id
(`<kind>Requirement_<from>_<to>`) and a shape's or an edge's appear in no result: a line names a
requirement by its ends (`zone -> postage`); the gate's `ids` carry the requirement ids for its
safety net, host data the model never sees.

The drawing (`dmn/place.ts`, `dmn/diagram.ts`): a new element goes into the row of its kind below
its first reader, or below the element `near` names (above it when the new element requires it);
an element nothing reads goes above the first element it requires, else into the top row. The
search goes sideways, right and left in turn, in steps of width + 60, at most 50 slots, else
`no-room`, which names the element and its anchor and says to name another in `near`
or to make room with `tidy` or `redraw` first. Every requirement gets its DMNEdge with dmn-js's
route (LayoutConnectionBehavior and DrdLayouter: the information requirements into a decision
grouped by the side their source lies on, sorted along it, each ending at an equal share of that
side with a bend 20 before it; the others straight, cut at both boxes), and the requirements into
a decision a batch joins or parts are routed again (`format`: "re-routed requirement a -> b"). A
new element is placed by what the same batch connects it to, so the catalog's `add` line and the
skill say to send an `add` and its `connect` in one call (an input data connected in a later call
stays in the top row, N6). An element the same batch adds and removes is not drawn. A file without
DMNDI, or one whose diagram draws none of its elements (the validator reads both alike), gets no
diagram from an edit, with the note that `layout_model` `repair` draws one. `tidy` walks the
overlaps apart, moving a box right of what it overlaps, and routes again what moved; `redraw` lays
out rows by requirement depth (a cycle broken at its smallest id), each element centred over what
it requires; `repair` draws what has no shape below its first reader and every requirement without
an edge, routes again the edges and the associations' edges that join an element it draws, moves
nothing that has a place, and draws the whole diagram where the file has none. `redraw` and
`repair` give a requirement without an id one (`<kind>Requirement_<from>_<to>`; dmn-js gives none
on import, and an edge names its requirement by id), with a note, and declare the requirements'
place ids (`req-<n>`) changed for the safety net. The layout modes refuse a file with a decision
service (`unsupported`, a `model` refusal, 422), which this version does not draw.

K13 (`dmn-drd.test.ts`, 7,332 literal decisions each reading an input data of its own, drawn in
rows of 100, 7.9 MB) first measured 32 to 46 s per gated DRD op near the cap, over the table's
40 s bound: the decision view looked at every requirement for each decision, and the analysis at
every variable for each decision (the wiring) and at every decision for each variable (the
profiles). Both are fixed in their packages (`packages/notations/derive.ts`,
`packages/decisions/analyze.ts` and `model.ts`: one pass each, the variables once per analysis),
the outcomes compared with the old code on 400 random decision graphs; a K13 test holds the view
and the analysis of 7,000 decisions under 4 s (1.7 s and 4.5 s before, 0.06 s and 1.2 s after).
Now, at a load of 14 on the 12-core VM: an input data added and connected 18.9 s, a decision
added `near` another 18.1 s, a disconnect 16.9 s, a decision removed 15.3 s, a `no-room` and a
`still-read` refusal 2.7 and 2.5 s, `redraw` 12.3 s, `tidy` and `repair` (nothing to change)
2.1 and 2.3 s. The engine's own part of a DRD op is about a third (the reads, the write, the
analysis before and after); the rest is the gate's validator and model graphs on both texts.
`engine-stall.test.ts` gains a `redraw` of such a diagram (G9): 21 s through designIQ local's
change worker, the longest ping 1.0 s (the decision table's edit beside it: 0.9 s), within the
2 s bound, measured while the server still read the outline ids of both texts on its own thread;
they are read in the saves' worker since ("The outline ids off the server's thread" above).

The review round found two more costs that grew with the square of the diagram, both in the engine,
and K13 had timed neither: `repair` of a diagram with most of it to draw looked at every waiting
element again after each one it drew (327.7 s gated with one pair of 14,575 drawn, 7.6 MB), and
one `remove` of many elements read every requirement and every decision's FEEL for each (155.0 s
for 7,381 input data, 7.9 MB). `placeAll` now works from queues (an element waits on its first
anchor and is looked at again once that is drawn), and a batch keeps what a remove reads (the
requirements by the element each requires, the associations, the decisions by the words of their
FEEL) as its ops go; the old and the new code gave the same output on 4,900 random diagrams and
2,700 random batches. K13 gains both, through `kitBoundOn(40_000)`. On the PR's head, with the
package's test files running side by side (load about 3): `repair` with one pair drawn 23.5 s,
with every second pair drawn 17.1 s, the remove of 7,381 input data 9.8 s; the ops above 18.5 to
24.4 s, the refusals 2.3 and 3.0 s, `redraw` 14.2 s, `tidy` and `repair` with nothing to change
3.0 and 3.2 s. G9 holds: the `redraw` through the change worker took 21.5 s, the longest ping
1.1 s.

A sweep after issue #576 (Decision analysis: the seven slow or failing inputs that #547 left open)
found more batches whose cost grew with the square of the file. An `add` without a `variable`
tried each numbered name (`country`, `country2`, ...) against every element of the file, and a
batch of adds of one name tried every name again for each add: one add to a file of 20,000 taken
names took 58.0 s, 1,000 adds of one name 28.3 s. A batch now keeps the DRG elements by the names
FEEL reads them by (each one's variable and its name, a set per name), made with the first op that
looks a name up and kept as ops add, rename and remove elements, and each name remembers its last
free number, which a name an op frees lowers to that name: 4.2 s and 0.9 s (CPU time of the whole
batch). The tests count the elements read and the lookups made (`dmn-linear.test.ts`); the old and
the new engine gave the same output on 7,476 random batches.

The other ops of a batch looked through the file or a holder's requirements for each element they
named: a rename searched every element for a clash and every decision's requirements for its
readers, a connect and a disconnect read all requirements of their target, and each requirement
or rule a disconnect or a remove took out filtered its holder's list or its table's again. A
batch now also keeps the decisions that require each element (by the href their requirements
name) and the requirements by both their ends, made with the first op that needs them, and takes
requirements and rules out of their lists once per holder and table: when an op reads that list
(a table's rules when an op adds, moves or rewrites them, adds or removes a column, removes the
decision or looks for the cells that read a variable) or when the batch ends. A remove takes the
requirements on the element it removes out of that index at once and puts their holders, not
each requirement, in the file's order. Renaming the variable of each of 10,000 decisions a
decision requires took 249.7 s, now 8.3 s; disconnecting 20,000 of them 95.5 s, now 14.3 s; one
remove of 19,999 of them 14.8 s, now 7.8 s; one remove of 19,999 rules 7.2 s, now 4.7 s; 19,999
removes of one rule each 15.4 s, now 7.4 s; one remove of an input data one decision requires
100,000 times 79.0 s, now 5.8 s; 4,000 connects into one decision 8.9 s, now 5.9 s (CPU time of
the whole batch, most of it now the read, the write and the analysis of a file of up to 7.5 MB).

A remove handed a call one argument per cell of a rule it removed (releasing their ids) and per
requirement of an element it removed (declaring their ids), and Node takes about 125,000: a rule
of 200,000 cells, removed by itself or with its decision, failed with a stack overflow, which
`edit_model` reports as an internal error. Both are loops now.

The cell checks and the words of the analysis's findings cut a long id again for every rule, cell
and finding that names it, and each cut folded and split the whole text: a cell set in a table of
4,000 rules without ids, in a decision whose id has 100,000 letters, took 5.5 s to check. A cut now
reads a text only as far as the code points it keeps (`folded`, `kit/report.ts`), the cell checks
cut the decision's and each column's id once per table, and the words of the findings cut a
column's id once per analysis and look rules up by id only for a finding that carries no places:
0.02 s. They then told the table's problems after the batch from those it had by keys that held
each id whole: 4,000 problems of an output column whose id has 100,000 letters took 4.1 s to
compare. They now file the problems by their code and words, then by each id in turn, an id a key
of its own and never joined with others: 0.13 s. Problems of the same words (the words cut each
id, so rule ids that share their first 150 letters give the same words) are told apart by a
lookup, not by comparing each with the others: 27,000 of them take 0.9 s, as on origin/main.

designIQ local's DMN outline (`apps/local/src/domain/outline/dmn.ts`) looked through every
decision for the ones that require each decision it lists, through every requirement for each
element's links and through every row for each decision's rows; view around walked every
requirement for each element it reached and every element for each line it wrote. The views now
make these lookups once per model (the decisions that require each element, the requirements of
each kind by both ends, the drawn ones, the first element of each id) and group the rows by
decision once per list: the overview of 20,000 decisions one decision requires took 35.6 s, now
2.5 s; of 20,000 tables in a chain 21.8 s, now 4.1 s; view around at depth 3 in the first 7.0 s,
now 2.2 s (CPU time of the whole outline, most of it now the read of the file). The text is the
same: the old and the new views gave the same result in 249,297 comparisons.

### PR 12: phase 2 closes

**Changes:** the kit over every fixture with the K13 bound; `docs/local-designiq-design.md`
"Phases" (`:1569-1572`, naming the engine kit as what the doc called a conformance kit) and ADR
0010 "Phases" (`:183-190`) mark phase 2 done and record E1 to E23; `apps/local/README.md`; a
scripted session check (a list of tasks per notation run against the server, not in CI) whose
results go into the design doc.

**Tests first:** the instruction-drift test (`server.test.ts:1708-1720`), the G1 test of PR 2, and
a grep test limited to `apps/local/src`, `apps/local/plugin/skills` and `docs/designiq-local.md`
that finds no "phase 2" and no "no edit tool yet". The design doc and ADR 0010 keep the phrase by
design; unrelated docs use it too (`docs/adr/0002-multi-tenant-cell-architecture.md:139`,
`docs/mcp-app-widget-chrome.md:902`).

**As built:** the grep is a G1 test in `apps/local/test/edit-notations.test.ts`; it found "no edit
tool yet" in the instructions and "phase 2" in `insteadOf` and a comment of the decision tools,
whose two sentences are generated only for a shorter list than the registry's. Every engine's kit
file already ran over the fixtures of section 7, the template, a CRLF copy and the text near the
cap, with K13 through `kitBoundOn`, but DMN's, which ran the outline-leak file as K9's canaried text
only: it is a fixture too now. The DMN 1.2 file stays K15's provocation of `dmn-edit/unsupported`
and the inline fixture `VERSAND` (a rule id twice) its provocation of `dmn-edit/lossy`, since the
engine refuses both. `.github/workflows/validate.yml`'s step of the packages' tests on
`local-windows` is pinned command by command (`ci-workflows.test.ts`), the decisions' tests among
them. The session check is `apps/local/scripts/session-check.ts` (`pnpm --filter
@miragon/design-iq-local session-check`): 41 tasks over the nine notations through the stdio
server, its result in the design doc ("Session check"). CLAUDE.md's map row for `apps/local/`
already named what Claude edits, so it is as it was.

### PR 13 (optional): `record_decision_tests`

Only after ADR 0010 decides its open question (`docs/adr/0010-local-designiq.md:241-242`). The
tool refuses any `expect`, a name already in the suite and unknown `given` keys, records only its
new cases (`record: true` freezes every pending case, `packages/decisions/sidecar.ts:129-152`),
and answers parsed outcomes only. The annotation test goes to 30.

### PR 14 (only under E23 (b)): `move_model` and `delete_model`

A move rewrites every `calledElement` and `calledDecision` that names the old stem and every board
model node that names the old path, in one change, refused as a whole when a rewrite fails; a
delete is refused while anything still names the model, and names those models by path. Both are
`write` tools with a dry run. The annotation test goes to 30 or 31.

---

## 7. Engine kit

`packages/model-engines/test/engine-kit.ts` (the harness, from PR 2) plus one
`test/engine-kit-<notation>.test.ts` per engine, directly in `test/` (3.1), over
`templateFor(notation)`, every fixture of the notation, a CRLF copy of one fixture and one
synthetic fixture near `MAX_DOC_BYTES`. A `.cm` web fixture runs under a `.cm.json` path.

| Notation | Fixtures                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CM       | `packages/notations/test/fixtures/conference.cm.json`; `apps/web/test/browser/fixtures/context-map/{conference-planner,conference-planner.loose,order-fulfilment,order-fulfilment.foreign,order-fulfilment.loose}.cm`; the outline-leak CM document                                                                                                                                                 |
| Board    | `packages/notations/test/fixtures/overview.board` (new), boards built inline, the outline-leak board document                                                                                                                                                                                                                                                                                       |
| VC       | `packages/notations/test/fixtures/porter.vc.json`; `apps/web/test/browser/fixtures/value-chain/{porter,order-to-cash,order-to-cash.loose,order-to-cash.foreign}.vc.json`; the validator's `value-chain.vc.json`; the outline-leak VC document                                                                                                                                                       |
| TT       | `packages/notations/test/fixtures/sample.tt`; `apps/web/test/browser/fixtures/team-topology/{online-shop,online-shop.v2,online-shop.loose,online-shop.foreign,ride-hailing}.tt`; the validator's `team-topology.tt` (repaired by PR 4, also run as `.ttm.json`); `packages/notations/test/fixtures/team-topology.corridor.tt` (PR 4's copy of the unrepaired fixture); the outline-leak TT document |
| DMN      | `process-documentation/processes/credit-limit-check.dmn`; `apps/web/test/browser/fixtures/dmn/postage.dmn` (two decisions in a chain, both FIRST); `packages/validator/test/fixtures/content-repo/processes/order-to-cash/decisions/credit-check.dmn`; the inline fixtures of `packages/decisions/test/fixtures.ts`; the outline-leak DMN file; a file without DMNDI; a DMN 1.2 file                |

| #     | Check                                                                                                                                                                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| K1    | An empty batch on a canonical fixture is `unchanged` and writes nothing, also on its CRLF copy; on a non-canonical one the output is the canonical text plus the note                                                                                                                                                    |
| K2    | A no-op `set` (a name to its current value) is `unchanged`                                                                                                                                                                                                                                                               |
| K3    | Every catalog example applies to its target: no added ERROR, `checkModel` clean, `codec.check` for a board                                                                                                                                                                                                               |
| K4    | Determinism: the same batch twice gives the same bytes and report; new ids match the catalog's patterns, never nanoid's shape                                                                                                                                                                                            |
| K5    | Stable ids: every id not removed survives; `set name` changes no id                                                                                                                                                                                                                                                      |
| K6    | Inverse: add then remove gives the input back wherever the add moved nothing else                                                                                                                                                                                                                                        |
| K7    | No overlaps within a layer after every example and every layout mode (TT interactions on their two teams excepted)                                                                                                                                                                                                       |
| K8    | Nothing changes unreported: the graph diff equals the declared ids, and every element whose box or route changed is created or named in `format`                                                                                                                                                                         |
| K9    | Canaries in positions, sizes, colours, foreign fields, waypoints, z, DMNDI, extension elements and comments appear in no report, refusal or `AppError`; no id the outline hides appears either (DMN); no `FILE_SYNTAX` entry; a 50-op batch fits 4 KB after `fitLists`                                                   |
| K10   | An unreadable text with a canary is refused `<notation>-edit/parse` without it; the file is unchanged                                                                                                                                                                                                                    |
| K11   | Foreign fields the schema model keeps survive: top-level keys of the document and of each element (`.foreign` fixtures), unknown board attributes, DMN camunda attributes (`xmlLosses` empty). Keys nested in `position`, which the CM and TT serializers drop (3.3 step 2.6), give the dropped-fields note with a count |
| K12   | The loop: `bpmn-edit.test.ts`'s `memoryIo` with a co-editor, once per engine (re-apply, `MAX_ATTEMPTS`, pinned conflict, ops made inapplicable, dry run equals edit); a CRLF file keeps CRLF through local's store (`store.ts:339-341`)                                                                                  |
| K13   | Timing: one attempt near 8 MB under the bound set in PR 3 (2 s proposed, inferred), run in every engine PR                                                                                                                                                                                                               |
| K14   | Catalog equals parser: every documented key is in the zod schema and the reverse; the rendered text is at most 3,000 characters                                                                                                                                                                                          |
| K15   | Every refusal code in the catalog has a test that provokes it                                                                                                                                                                                                                                                            |
| K16   | The worker runner (`WorkerRunner`) answers as the inline run, byte for byte: the gated attempt and the engine's task alone, on every text's empty batch, rename and layout modes, every example, provocation and unreadable text and the text near the cap                                                               |
| K17   | A line says only what changed: an answer that changes nothing has no line of change, and a drawing line of a one-op answer or a layout that says an element moved names a new one or one whose box changed (examples, layouts, each element moved next to each other one, a subject's own moves, each move sent again)   |
| K18   | An add and a move keep one gap: a line that places an element on a side of a neighbour ("placed ctx_b right of ctx_a", not one that swept on) puts it where a move of it to that side of that neighbour leaves it, so that move changes nothing (every example, every layout mode on every fixture)                      |
| K-VC  | `repair` on modeler-made fixtures leaves the routes as stored; the renderer's `layoutConnection` gives the engine's waypoints (browser, 7a and 7b)                                                                                                                                                                       |
| K-TT  | `interactionEnds` resolves every fixture interaction; pairs are kept under every op and mode; `repair` leaves `sample.tt`, `ride-hailing.tt` and `online-shop.tt` byte-identical; the N4 golden of 4.4                                                                                                                   |
| K-DMN | `toXML(fromXML(x))` is a fixed point after one write (PR 9b: holds for every example's output and every fixture)                                                                                                                                                                                                         |
| R     | Browser round trip for CM, VC and TT: the engine's output for every catalog example imports into its renderer and exports with the same bytes (PRs 3, 7b, 8b)                                                                                                                                                            |

---

## 8. Facts the implementation relies on

| #   | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Source                                                                                                                                        | Status                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| F1  | `main` at 66441f3 holds phase 1 (#490) and the mcpb track (#491 to #495, #498); the only open PR is #489.                                                                                                                                                                                                                                                                                                                                                             | `gh pr list`, `git log` at 66441f3                                                                                                            | verified here                                                      |
| F2  | `OP_LANE = ["bpmn"]`; other notations without a lane get "Its editing engine comes in phase 2".                                                                                                                                                                                                                                                                                                                                                                       | `apps/local/src/domain/edit-lanes.ts:14, 44-46`                                                                                               | verified here                                                      |
| F3  | The instructions' "no edit tool yet" sentence is at line 48 of a 56-line file.                                                                                                                                                                                                                                                                                                                                                                                        | `apps/local/src/mcp/instructions.ts:43-50`                                                                                                    | verified here                                                      |
| F4  | `edit_model` takes `ops` as `z.array(z.looseObject({op}))`, `describe_operations` takes `z.enum(NOTATION_IDS)`, `layout_model` takes `mode: z.enum(["tidy","redraw"])`.                                                                                                                                                                                                                                                                                               | `apps/local/src/mcp/edit-tools.ts:194, 238, 258`                                                                                              | verified here                                                      |
| F5  | `ChangeAnswer.layout` is required; `answerOf` maps `format` to `drawing` and every line through `engineText`; `changeText` prints the layout line unconditionally; sanitizer ids are read before the edit.                                                                                                                                                                                                                                                            | `apps/local/src/application/bpmn.ts:74-141, 155`; `apps/local/src/mcp/edit-tools.ts:80`                                                       | verified here                                                      |
| F6  | `BpmnEditIo` has four methods; `MAX_ATTEMPTS = 3`; `changeLive` and `changeOf` live in `edit.ts`.                                                                                                                                                                                                                                                                                                                                                                     | `packages/model-engines/src/bpmn/edit.ts:42-52, 55, 116, 408`                                                                                 | verified here                                                      |
| F7  | `withEngine` rebuilds the io from four named methods.                                                                                                                                                                                                                                                                                                                                                                                                                 | `packages/model-engines/src/node.ts:35-43`                                                                                                    | verified here                                                      |
| F8  | The BPMN gate runs inside bpmn-cli through `designIqValidator`, keyed by counted messages; `lint: "warn"` downgrades.                                                                                                                                                                                                                                                                                                                                                 | `packages/model-engines/src/bpmn/validator.ts:19-72`                                                                                          | verified                                                           |
| F9  | `BpmnEngine`: one worker, 20 s, queue 16, 2 per owner, 512 MB heap; it exists because 1 MB of BPMN held the event loop 26 s (review M59).                                                                                                                                                                                                                                                                                                                             | `packages/model-engines/src/bpmn/engine.ts:1-13, 27, 64-96`                                                                                   | verified                                                           |
| F10 | The arch rules forbid I/O, threads outside three named files, and `dmn-js`, `diagram-js`, `@miragon/*-renderer`, `live-client`, MCP SDK in model-engines; schema models and moddle are not forbidden.                                                                                                                                                                                                                                                                 | `.dependency-cruiser.mjs:246-315`                                                                                                             | verified here                                                      |
| F11 | model-engines depends today on content-core, contracts, http-kit, notations, `@miragon/bpmn-cli` 0.10.0 and the validator; no schema model, zod, dmn-moddle or decisions.                                                                                                                                                                                                                                                                                             | `packages/model-engines/package.json:19-26`                                                                                                   | verified here                                                      |
| F12 | bpmn-cli's grammar: `connect source* target* id as refAs ifAbsent set`; `set id* set unset refAs`; `remove ids* bridge withBranch ifExists`; `retype id* kind* set unset`.                                                                                                                                                                                                                                                                                            | `opsTable()` of `@designiq/model-engines` over `@miragon/bpmn-cli` 0.10.0, printed here                                                       | verified here                                                      |
| F13 | content-core's `RefContext` is `models` plus `modelsFolder`; local's store has `refContext(repo)`; the gate order is size cap, structured strict read, `checkModel`.                                                                                                                                                                                                                                                                                                  | `packages/content-core/src/index.ts:9-21, 61, 113-176`; `apps/local/src/ports/content-store.ts:150`                                           | verified here (61, 150); verified (order)                          |
| F14 | Local's cap is 8,000,000 bytes; the store keeps the disk's line ending for non-structured notations, writes a structured one as given, and patches Wardley unless `wardley: "as-is"`.                                                                                                                                                                                                                                                                                 | `apps/local/src/adapters/fs/store.ts:63-64, 329-341`                                                                                          | verified here                                                      |
| F15 | `ANSWER_LIMIT = 4096` and `LINE_CAP = 400`.                                                                                                                                                                                                                                                                                                                                                                                                                           | `apps/local/src/domain/text-edit/fit.ts:11`; `apps/local/src/domain/answer.ts:10-13`                                                          | verified here                                                      |
| F16 | Tests pinned to phase 1: `canary-sweep.test.ts:299` ("other notations are refused unread"), `server-tools.test.ts:508, 512, 524-527, 564-579`, `server.test.ts:222` (29 tools), `:1708-1720` (instruction drift), `check-schema-model.test.ts:408` (validator TT fixture clean), `guard.test.ts:62-63` (DMN and TT deny reasons).                                                                                                                                     | the files named                                                                                                                               | verified here                                                      |
| F17 | The validator reports every Context Map `validateDocument` finding as WARN `context-map/semantics`.                                                                                                                                                                                                                                                                                                                                                                   | `packages/validator/src/validate.ts:1018-1036`                                                                                                | verified here                                                      |
| F18 | A second relationship on a pair, a self relationship and a partnership with roles are schema-model errors that the save gate passes as WARN.                                                                                                                                                                                                                                                                                                                          | `generic/cm-rules.mjs`                                                                                                                        | measured                                                           |
| F19 | The CM renderer 0.10.1 refuses a connection to itself and a second relationship on a pair (`connection.create` rule).                                                                                                                                                                                                                                                                                                                                                 | `context-maps-renderer` 0.10.1 `dist/index.js:1112-1124`                                                                                      | verified here                                                      |
| F20 | Installed: TT schema model 0.23.0, CM 0.5.1, VC 0.7.3, board 0.2.0; renderers TT 0.23.0, CM 0.10.1, VC 0.11.1, board 0.2.1; zod 4.6.7 (the schema models' peer); dmn-moddle 12.2.1; feelin 8.2.2; dmn-js-shared 18.0.1; dmn-js-drd 18.1.0; context-maps-cml 0.1.8; `@miragon/modeler-api` 2.0.0.                                                                                                                                                                      | `node_modules/.pnpm` at 66441f3                                                                                                               | verified here                                                      |
| F21 | `schema-model-pins.test.ts` holds each renderer's schema model and the validator's in lockstep, read from the lockfile.                                                                                                                                                                                                                                                                                                                                               | `packages/validator/test/schema-model-pins.test.ts:1-45`                                                                                      | verified here                                                      |
| F22 | Parse plus canonical serialize is byte-identical for sample.tt, ride-hailing.tt, online-shop.tt and the canonical VC fixtures; conference.cm.json lacks only its final newline; v2 TT and `.loose` files change (online-shop.loose.tt 4483 to 3442 characters).                                                                                                                                                                                                       | `notations/roundtrip.mjs`                                                                                                                     | measured                                                           |
| F23 | A 12 MB Context Map parses in 158 ms and serializes in 136 ms; `checkModel` on 11 MB takes 208 ms (one run, Node 24.23.0). One attempt at the cap is about 0.6 to 0.9 s. No other notation is measured.                                                                                                                                                                                                                                                               | `notations/perf.mjs`, `perf2.mjs`                                                                                                             | measured; the per-attempt figure inferred                          |
| F24 | None of the four schema models has an op API; TT factories mint ids with nanoid (`newId`).                                                                                                                                                                                                                                                                                                                                                                            | schema models' `dist/index.d.ts`; `team-topologies-schema-model` 0.23.0 `dist/index.js:25-126`                                                | verified                                                           |
| F25 | TT interactions have no ends in the file; the TT graph has `edges: []`; the outline says so.                                                                                                                                                                                                                                                                                                                                                                          | `packages/notations/extract.ts:615`; `apps/local/src/domain/outline/graph-notations.ts:74`                                                    | verified here                                                      |
| F26 | In sample.tt and ride-hailing.tt every interaction overlaps exactly two teams (4 each); the validator fixture's three (v2) overlap none. All 21 in the six v2 and v3 fixtures overlap two.                                                                                                                                                                                                                                                                            | a script over the fixtures; `generic/tt-pairs.mjs`                                                                                            | verified here (two files and the validator fixture); measured (21) |
| F27 | The validator fixture's `int-payments-cx` (x 640 to 728) sits where the platform's right edge and customer experience's left edge only touch (x 700).                                                                                                                                                                                                                                                                                                                 | `packages/validator/test/fixtures/content-repo/landscape/team-topology.tt`                                                                    | verified here                                                      |
| F28 | sample.tt puts stream-aligned teams side by side (y 202) above a platform spanning both; ride-hailing.tt stacks them (x 220, width 600) and only the lowest touches the platform.                                                                                                                                                                                                                                                                                     | the two fixtures                                                                                                                              | verified here                                                      |
| F29 | The TT renderer draws x-as-a-service apex-up; no rotation field exists.                                                                                                                                                                                                                                                                                                                                                                                               | `team-topologies-renderer` 0.23.0 `dist/index.js:745-750`                                                                                     | inferred from the glyph code                                       |
| F30 | TT version 1 migration drops interactions without geometry.                                                                                                                                                                                                                                                                                                                                                                                                           | `team-topologies-schema-model` 0.23.0 `dist/index.js:315-334`                                                                                 | verified                                                           |
| F31 | CM relationships store no geometry; contexts are 200x110; the renderer's autoPlace puts a new context right edge + 50. It draws a line straight between two middles, under the boxes; OHS and PL facing an ACL take 156.4 of it.                                                                                                                                                                                                                                      | `context-maps-renderer` 0.10.1 `dist/index.js:362-369, 2184-2192`; diagram-js 15.30.1 `AutoPlaceUtil.js:23`                                   | verified                                                           |
| F32 | board-renderer's actions import yjs and its root imports React, so its helpers cannot load in model-engines.                                                                                                                                                                                                                                                                                                                                                          | `board-renderer` 0.2.1 `dist/actions-Cnc73Jys.js:1-2`, `dist/index.js:731`                                                                    | verified                                                           |
| F33 | `parseBoardText`'s `reason` can name a repeated id, a header's version and unknown header keys; the board outline passes on the line number only.                                                                                                                                                                                                                                                                                                                     | `board-schema-model` 0.2.0 `dist/index.js:84-106`; `apps/local/src/domain/outline/graph-notations.ts:174-178`                                 | verified                                                           |
| F34 | No `.board` and no `.ttm.json` file exists in the repo. `conference.cm.json` is the only file named `.cm.json`, but five Context Map fixtures are named `.cm` (`conference-planner`, `.loose`, `order-fulfilment`, `.foreign`, `.loose`).                                                                                                                                                                                                                             | `find` over the checkout without `node_modules`; `apps/web/test/browser/fixtures/context-map/`                                                | verified here                                                      |
| F35 | A dmn-moddle 12.2.1 round trip loses only XML comments; the first write reformats 82 of the 115 lines of the example.                                                                                                                                                                                                                                                                                                                                                 | `notations/dmn/roundtrip.mjs`, `canary.mts`, `losses.mts`                                                                                     | measured                                                           |
| F36 | feelin's `>= 3` matches `"abc"`; `analyzeDecision` does not check a cell against its typeRef.                                                                                                                                                                                                                                                                                                                                                                         | feelin 8.2.2 probe; `packages/decisions/analyze.ts:165-370`                                                                                   | measured; verified                                                 |
| F37 | `extractDmn` defaults a decision variable, an input column and an output column without typeRef to `"string"`; an input data's variable defaults to `"Any"`.                                                                                                                                                                                                                                                                                                          | `packages/notations/extract.ts:414, 424, 431`; `:400`                                                                                         | verified here                                                      |
| F38 | `analyze.ts` imports feelin, derive types and `model.ts`; `model.ts` imports `engine.ts` as types only; `@designiq/decisions` exports no `./analyze` today. So the subexport loads no inferno.                                                                                                                                                                                                                                                                        | `packages/decisions/analyze.ts:17-20`; `model.ts:17-20`; `package.json:11-16`                                                                 | verified here (imports); inferred (no inferno, pinned by PR 5)     |
| F39 | `xmlLosses` is text-only without a DOM and lives in live-client, used by bpmn-sync, dmn-sync and the widget engines; it returns quoted ids.                                                                                                                                                                                                                                                                                                                           | `packages/live-client/src/xml-losses.ts:228-232`; grep                                                                                        | verified here                                                      |
| F40 | Once a DMN file has any DMNDI, a decision or input data without a shape is an ERROR `dmn/di`; no DMNDI is one WARN.                                                                                                                                                                                                                                                                                                                                                   | `packages/validator/src/validate.ts:761-764`                                                                                                  | verified here                                                      |
| F41 | dmn-js draws a requirement only when it has DI.                                                                                                                                                                                                                                                                                                                                                                                                                       | `dmn-js-drd` 18.1.0 `lib/import/DrdTreeWalker.js:121-129`                                                                                     | verified                                                           |
| F42 | The stored case "Key account above the ceiling goes to a human" gives `orderValue: 50001` and expects `manual-review` through `Rule_manual_review`.                                                                                                                                                                                                                                                                                                                   | `process-documentation/processes/credit-limit-check.tests.yaml:35-39`                                                                         | verified here                                                      |
| F43 | A prototype DMN edit (rule, input data, requirement, shape, edge) passed `checkDmnXml` with 0 findings; a new column plus `not("DE")` turned 5 of 7 stored cases red.                                                                                                                                                                                                                                                                                                 | `notations/dmn/proto.mts`, `proto2.mts`                                                                                                       | measured                                                           |
| F44 | `record: true` freezes every pending case.                                                                                                                                                                                                                                                                                                                                                                                                                            | `packages/decisions/sidecar.ts:129-152`                                                                                                       | verified here                                                      |
| F45 | Recording for Claude is an open ADR question; until decided it runs in the widget only.                                                                                                                                                                                                                                                                                                                                                                               | `docs/adr/0010-local-designiq.md:241-242`                                                                                                     | verified here                                                      |
| F46 | The design doc: phase 2 scope; Live Host generic tools in a PR of their own later; Wardley and Event Storming op engines later; one `ModelEngine` per notation; engines return text only to the host; per-notation tool names cost 9 to 11 KB.                                                                                                                                                                                                                        | `docs/local-designiq-design.md:1569-1579, 967-975, 259-260, 1199-1201`                                                                        | verified here                                                      |
| F47 | Open widgets poll `model_version` every 3000 ms and reload after an engine write only when nothing is unsaved; with an unsaved edit the next autosave (debounced 1500 ms) meets the conflict and its decision card.                                                                                                                                                                                                                                                   | `apps/web/src/mcp-app/core/change-probe.ts:1-24, 68-71`; `apps/web/src/mcp-app/core/lifecycle.ts:452`                                         | verified here                                                      |
| F48 | The Live Host's semantic BPMN tools sit behind `LIVE_MCP_BPMN_EDIT`.                                                                                                                                                                                                                                                                                                                                                                                                  | `apps/live-host/src/server.ts:180`                                                                                                            | verified here                                                      |
| F49 | A validator `Finding` carries no element id and no line, so "added findings" key on rule and message.                                                                                                                                                                                                                                                                                                                                                                 | `packages/validator/src/validate.ts:56-64`                                                                                                    | verified                                                           |
| F50 | `@designiq/decisions` loads inferno, which prints on stdout; local loads the package lazily with `console.info` sent to stderr.                                                                                                                                                                                                                                                                                                                                       | `apps/local/src/application/decisions.ts:44-70`                                                                                               | verified                                                           |
| F51 | The skill's table says "nothing yet" for TT, CM, VC and Board and "nothing" for DMN; the user docs page lists the notations Claude edits.                                                                                                                                                                                                                                                                                                                             | `apps/local/plugin/skills/designiq-local/SKILL.md:87-97` (DMN `:90`, TT `:93`, CM `:94`, VC `:95`, Board `:97`); `docs/designiq-local.md:4-8` | verified here                                                      |
| F52 | Whether a Miragon DMN op engine exists upstream is unknown; none is installed.                                                                                                                                                                                                                                                                                                                                                                                        | `node_modules/.pnpm` listing                                                                                                                  | open                                                               |
| F53 | model-engines' test script is `node --test ... test/*.test.ts`, which the shell expands to the top level of `test/`; the root `pnpm test` runs it.                                                                                                                                                                                                                                                                                                                    | `packages/model-engines/package.json:17`; `package.json:18`                                                                                   | verified here                                                      |
| F54 | The CM schema model pushes `unique-ids`, `one-relationship-per-pair`, `endpoints-on-map`, `no-self-relationship`, `upstream-roles`, `downstream-roles`, `symmetric-integrity`, `protect-or-conform`, `customer-vs-conformist`, `generic-vs-custom-service` to `errors`, and `protect-or-cooperate`, `protect-the-core`, `shared-kernel-team-coupling` to `warnings`. The canvas strips or disables OHS and CF in customer-supplier and keeps downstream roles single. | `context-maps-schema-model` 0.5.1 `dist/index.js:445-570`; `context-maps-renderer` 0.10.1 `dist/index.js:1084-1091, 2115-2118, 2510-2523`     | verified here                                                      |
| F55 | sample.tt: platform x 240 to 800 (y 352 to 462), Discovery 240 to 480 and Checkout 560 to 800 (y 202 to 298), Fraud Detection 870 to 1040 (y 175 to 325), Test Automation 60 to 180; `int_checkout_fraud` x 779 to 891, `int_testing_discovery` x 168 to 252; `ann_fraud_handover` x 830 to 1030, y 350 to 414. A new platform's default size is 380 by 130.                                                                                                          | `packages/notations/test/fixtures/sample.tt`; `team-topologies-schema-model` 0.23.0 `dist/index.js:66`                                        | verified here                                                      |
| F56 | In sample.tt, ride-hailing.tt and online-shop.tt every interaction's centre equals the seating rule's centre.                                                                                                                                                                                                                                                                                                                                                         | a script over the three fixtures                                                                                                              | verified here                                                      |
| F57 | The CM and TT serializers keep top-level foreign keys of the document and of each element and drop keys nested in `position`.                                                                                                                                                                                                                                                                                                                                         | `notations/review/foreign.mjs` (CM), `foreign3.mjs` (TT) on the installed packages                                                            | measured                                                           |
| F58 | `InteractionShape` has its own `position` and `size`; the extract makes each interaction a node.                                                                                                                                                                                                                                                                                                                                                                      | `team-topologies-schema-model` 0.23.0 `dist/index.d.ts:47-55`; `packages/notations/extract.ts:601-603`                                        | verified here                                                      |
| F59 | The guard's `hintFor` sends DMN, TT, CM and VC to the modeler and says a board has no editor; `guard-drift.test.ts` does not cover it; the guard denies a Bash command naming a model file.                                                                                                                                                                                                                                                                           | `apps/local/plugin/hooks/guard.mjs:14-15, 1072-1091`; `apps/local/test/guard-drift.test.ts:30-51`; `guard.test.ts:55-68`                      | verified here                                                      |
| F60 | `local-windows` runs local's `test:portable`, notations and content-core; not model-engines or decisions.                                                                                                                                                                                                                                                                                                                                                             | `.github/workflows/validate.yml:482-498`; `apps/local/package.json:22`                                                                        | verified here                                                      |
| F61 | The Live Host imports model-engines' `'.'` and `./node`.                                                                                                                                                                                                                                                                                                                                                                                                              | `apps/live-host/src/http/mcp.ts:56-57`                                                                                                        | verified here                                                      |
| F62 | A failing stored case is the ERROR `decision/test-failed` in the decisions gate.                                                                                                                                                                                                                                                                                                                                                                                      | `packages/decisions/gate.ts:100-105`                                                                                                          | verified here                                                      |
| F63 | The DMN outline shows decisions, input data, columns and rules by id, requirements only by their ends, cells cut at 120; the leak test plants canaries in requirement, entry, variable, table, input-expression and edge ids.                                                                                                                                                                                                                                         | `apps/local/src/domain/outline/dmn.ts:23, 53-96`; `apps/local/test/outline-leak.test.ts:266-305`                                              | verified here                                                      |
| F64 | `engineText` limits ids only inside `[design-iq]` and `- [rule]` finding lines.                                                                                                                                                                                                                                                                                                                                                                                       | `apps/local/src/domain/engine-words.ts:56-79`                                                                                                 | verified here                                                      |
| F65 | The analyzer's messages quote cells; required input data that no column reads gives the WARN `requirement-unused`.                                                                                                                                                                                                                                                                                                                                                    | `packages/decisions/analyze.ts:266, 296, 429-436`                                                                                             | verified here                                                      |
| F66 | The example DMN's ids follow no single rule (`Rule_key_account`, `LiteralExpression_key`, `UnaryTests_blocked_value`); `processIdFromName` returns `""` for a name without a Latin letter or digit.                                                                                                                                                                                                                                                                   | `process-documentation/processes/credit-limit-check.dmn:47-66`; `packages/notations/index.ts:246-259`                                         | verified here                                                      |
| F67 | The 29 tools hold no file operation (rename, move, delete).                                                                                                                                                                                                                                                                                                                                                                                                           | `apps/local/test/server.test.ts:193-222`                                                                                                      | verified here                                                      |
| F68 | Today's descriptions of `edit_model`, `describe_operations` and `layout_model` are BPMN-only, 636, 216 and 379 characters; backticked words in the instructions must be tools or `ARGUMENT_NAMES`.                                                                                                                                                                                                                                                                    | `apps/local/src/mcp/edit-tools.ts:184-190, 234-237, 251-255`; `apps/local/test/server.test.ts:1708-1720`                                      | verified here                                                      |
| F69 | `apps/web` may not import model-engines, tests included; JSON files are outside depcruise. The value-chain renderer exports `VcLayouter` with `layoutConnection`.                                                                                                                                                                                                                                                                                                     | `.dependency-cruiser.mjs:246-254, 600-608`; `value-chain-renderer` 0.11.1 `dist/index.js:953, 1062-1074, 3063`                                | verified here                                                      |
| F70 | designIQ already runs `@miragon/modeler-api`'s conformance kit against the five Miragon renderers in the browser.                                                                                                                                                                                                                                                                                                                                                     | `apps/web/test/browser/miragon-conformance.browser.test.ts:1-47`                                                                              | verified here                                                      |
| F71 | The canary sweep has a broken DMN row (`broken-attr.dmn`, unquoted attribute) and a readable `hidden-slots.dmn` (canaries in an extension element and in DI); `layout_model` runs for BPMN only.                                                                                                                                                                                                                                                                      | `apps/local/test/canary-sweep.test.ts:79-85, 164-174, 299-310`                                                                                | verified here                                                      |

---

## 9. Checks only the user can do

Kurze Schritte, auf Deutsch für den späteren Testleitfaden. "Prompt" heißt: genau so in Claude
eingeben. "Terminal" heißt: selbst ausführen, nie in Claude. Nur Tools von "designIQ local"
erlauben. Jeder Check läuft mit dem Build vom Branch des genannten PRs (Plugin oder `.mcpb`).

**Was davon von selbst läuft:** N0 Schritt 1 und 2, N1 Schritt 3 bis 5, N2, N3, N4 und die
Protokollhälfte von N7 prüft die CI im MCP Inspector, einem MCP-Apps-Host, der nicht von designIQ ist
([README](../apps/local/README.md#in-the-mcp-inspector)):

- `apps/local/test/inspector-widget.test.ts` (Job `local-widget`) öffnet mit dem gebauten `.mcpb`
  alle sieben Modeler in Chromium, prüft, dass Schrift und Icon-Fonts geladen sind, verschiebt in
  der Context Map einen Kontext mit der Maus, vergleicht die Datei und lässt einen zweiten Prozess
  umbenennen und Payments anlegen, während der Modeler offen ist. Genauso kommt die Änderung aus
  N3 Schritt 1 in die offene Value Chain, und der Test prüft, was Schritt 2 erwartet: Returns rechts
  von Service, die Ellipse darunter, die Pfeile enden an den gezeichneten Konturen. Ebenso die
  Änderung aus N4 Schritt 1 in der offenen Team Topology: Payments rechts von Fraud Detection, die
  Plattform bis unter Payments, die Notiz darunter, das Dreieck mit der Spitze in Payments, alle
  alten Interaktionen auf denselben Teams.
- `apps/local/test/inspector.test.ts` (Teil von `pnpm test`) stellt die Fragen an den Server ohne
  Browser: Die Antworten zu Outline, Änderung und Ablehnung einer Context Map, eines Boards, einer
  Value Chain und einer Team Topology, außer beim Board auch zum Probelauf, bei Value Chain und Team
  Topology auch zu `layout_model`, enthalten keine Koordinate, keine Größe und kein JSON der Datei.
  Auch die Warnung aus N1 Schritt 2 und die Ablehnung aus Schritt 6 sind dort geprüft. Von N2 legt
  der Test das Board aus Schritt 1 an, verlangt 0 Fehler, 0 Warnungen und die Ablehnung aus Schritt
  3 und beantwortet die Fragen aus Schritt 4 an der Datei: beide Modelle in der Gruppe, nichts
  überlappt, der Pfeil an den zugewandten Seiten. Von N3 macht der Test die Änderung aus Schritt 1
  und prüft an der Datei, was Schritt 2 im Modeler zeigt: Returns rechts von Service, Kundendienst
  darunter, nichts überlappt, die Verbindungen enden an den Konturen. Alles andere ist wie vorher,
  `validate` meldet 0 Fehler und 0 Warnungen, und `repair` aus Schritt 3 ändert kein Byte. Von N4
  macht der Test die Änderung aus Schritt 1 und beantwortet die Fragen aus Schritt 2 (a) an der
  Datei; Teams, Notiz und Flow of change überlappen sich nicht, `validate` meldet 0 Fehler und 0
  Warnungen, `repair` ändert kein Byte. Aus Schritt 3 prüft er die Ablehnung im Wortlaut und dass
  derselbe Auftrag durchgeht, sobald ein Mensch den Platz geschaffen hat. Dazu kommt eine Plattform,
  die um zwei Teams gezeichnet ist: Die beiden lassen sich verbinden, `tidy` lehnt die Zeichnung ab
  und sagt, warum.

Ob die Anordnung nach N4 fachlich passt, kann kein Test sagen: Der Nutzer hat sie am 2026-12-28
angesehen und akzeptiert. Dass der Pfeil "Flow of change" vor dem neuen Team endet, wird nach dem
Umzug der Engine in die Suite behoben.

Offen bleibt, was Claude und Claude Desktop braucht: welches Tool Claude wählt, was es daraus
sagt (N1 Schritt 1, 2 und 6, N2 Schritt 1 bis 3, N3 Schritt 1 und 3, N4 Schritt 1 und 3, N7 im
Wortlaut), wie Desktop den Modeler zeigt, und N0 Schritt 3.

**Vorbereitung (einmal)**

1. Terminal, im Checkout des Branches: `cp -R process-documentation ~/designiq-p2 && rm -rf ~/designiq-p2/.claude && cd ~/designiq-p2 && git init -q && git add -A && git commit -qm start`.
   So liegen `order-to-cash.bpmn` und `credit-limit-check.dmn` samt Testfällen in
   `processes/` (`designiq.yml` sagt `models: processes`), ohne die Skills des Beispiel-Repos.
   `git diff` zeigt später, was Claude geändert hat.
2. Terminal: `cp packages/notations/test/fixtures/{sample.tt,conference.cm.json,porter.vc.json} ~/designiq-p2/processes/`
   (im Checkout), dann in `~/designiq-p2` committen.
3. Prompt: `Nutze mit use_folder von designIQ local den Ordner ~/designiq-p2.`

**N0 Modeler offen, während Claude ändert (nach PR 3)**

1. Prompt: `Öffne processes/conference.cm.json im Context-Map-Modeler.` Den Modeler offen und
   sichtbar lassen, nichts darin ändern.
2. Prompt: `Benenne in processes/conference.cm.json den Kontext Notification Handling in Notifications um.`
   Erwartet: Der Modeler zeigt den neuen Namen nach etwa 3 Sekunden, ohne Karte und ohne Frage.
3. Prompt: `Benenne ihn wieder in Notification Handling um.` Verschiebe, während Claude arbeitet,
   einen anderen Kontext im Modeler. Erwartet: Keine der beiden Änderungen geht still verloren.
   Entweder speichert der Modeler zuerst und Claude wendet seine Änderung auf den neuen Stand an,
   oder Claude schreibt zuerst und der Modeler zeigt beim Speichern eine Konfliktkarte. Notiere,
   welcher Fall eintrat.

**N1 Context Map (nach PR 3)**

1. Prompt: `Füge in processes/conference.cm.json einen Kontext "Payments" (generic) hinzu. Submission Handling ist upstream davon, customer-supplier, Payments schützt sich mit ACL.`
2. Erwartet: gespeichert, dazu eine Warnung, dass eine ACL in einer customer-supplier-Beziehung
   vielleicht unnötig ist (`protect-or-cooperate`). Notiere: Nennt die Antwort Koordinaten oder
   JSON? (Erwartet: nein, nur ids und Wörter.)
3. Prompt: `Öffne processes/conference.cm.json im Context-Map-Modeler.` Erwartet: Payments rechts
   unterhalb von Submission Handling (direkt rechts davon verläuft die Linie zwischen Session
   Evaluation und Schedule Management), nichts überlappt, keine Linie läuft unter einem Kasten
   durch, das S steht am Ende von Submission Handling, die ACL an dem von Payments.
4. Terminal: `git diff --stat`. Notiere die Zahl geänderter Zeilen (der fehlende Zeilenumbruch am
   Dateiende kommt einmalig dazu, E6).
5. Im Modeler einen Kontext leicht verschieben und speichern. Terminal: `git diff`. Erwartet: nur
   die Position ändert sich, kein weiterer Unterschied.
6. Prompt: `Lege zwischen CfP Management und Submission Handling noch eine upstream-downstream-Beziehung an.`
   Erwartet: Claude meldet, dass es schon eine gibt, und schlägt vor, deren Muster zu ändern.

**N2 Board (nach PR 6)**

1. Prompt: `Leg das Board processes/ueberblick.board an: eine Gruppe "Auftrag" mit order-to-cash.bpmn und credit-limit-check.dmn, dazu ein Pfeil "entscheidet" vom Prozess zur Entscheidung und eine gelbe Notiz darunter.`
2. Prompt: `Prüfe processes/ueberblick.board mit validate.` Erwartet: 0 Fehler, 0 Warnungen.
3. Prompt: `Füge dem Board das Board selbst als Modell hinzu.` Erwartet: Ablehnung (ein Board auf
   einem Board).
4. Optional, falls du einen Live Host mit diesem Ordner als Repo betreibst: das Board im
   Web-Client öffnen. Notiere: Liegen beide Modelle in der Gruppe, überlappt etwas, sitzt der
   Pfeil an den zugewandten Seiten? (Lokal gibt es keinen Board-Modeler.)

**N3 Value Chain (nach PR 7b)**

1. Prompt: `Füge in processes/porter.vc.json nach Service einen Schritt "Returns" ein und ordne ihm die Organisationseinheit "Kundendienst" zu.`
2. Prompt: `Öffne processes/porter.vc.json im Value-Chain-Modeler.` Erwartet: Returns rechts von
   Service, die Ellipse darunter, die Pfeile enden an den Konturen.
3. Prompt: `Ordne die Wertkette mit layout_model repair neu.` Terminal: `git diff`. Erwartet:
   keine Änderung über Schritt 1 hinaus.

**N4 Team Topology (nach PR 8b)**

1. Prompt: `Füge in processes/sample.tt ein Stream-aligned-Team "Payments" hinzu, das die Plattform als x-as-a-service nutzt.`
2. Erwartet, je nach E19:
   - (a) gespeichert. Prompt: `Öffne processes/sample.tt im Team-Topology-Modeler.` Notiere:
     Steht Payments rechts von Fraud Detection? Reicht die Plattform jetzt bis unter Payments?
     Liegt die Notiz zur Fraud-Übergabe unter der Plattform? Liegt das Dreieck zwischen Plattform
     und Payments, mit der Spitze zu Payments? Liegen alle alten Interaktionen noch zwischen
     denselben Teams? Sieht die Anordnung für dich nach Team Topologies aus? (Dein fachliches
     Urteil, E17 und E19.)
   - (b) Claude legt nichts an, erklärt, dass die Plattform nicht bis unter einen Platz für
     Payments reicht, bietet an, Payments ohne Interaktion anzulegen, und sagt, dass du die
     Plattform im Modeler verbreiterst. Notiere den Wortlaut.
3. Prompt: `Lass Test Automation das Team Checkout begleiten (facilitating).` Erwartet: Claude
   erklärt, dass die Teams sich nicht gegenüberliegen, und schlägt nur einen Schritt vor, der
   wirklich geht.

**N5 DMN-Tabellen (nach PR 10)**

1. Prompt: `Erhöhe in credit-limit-check die Obergrenze für Key Accounts auf 60000.`
2. Erwartet: Claude macht zuerst einen Probelauf, nennt den Fall "Key account above the ceiling
   goes to a human", der rot würde, und fragt dich. Notiere den Wortlaut.
3. Antworte `Ja, das ist so gewollt.` Erwartet: gespeichert; ein Fall bleibt rot.
4. Prompt: `Führe run_decision_tests für credit-limit-check aus.` Erwartet: 6 passed, 1 failed.
   Claude schreibt keinen erwarteten Wert in die Testdatei.
5. Prompt: `Prüfe den Ordner mit validate.` Erwartet: 1 Fehler `decision/test-failed`. So bleibt
   auch die CI des Inhalts-Repos rot, bis jemand den Fall anpasst.
6. Prompt: `Öffne credit-limit-check im Decision-Modeler.` Klicke im Checks-Panel beim roten Fall
   `Update to today's result`, prüfe alt gegen neu und bestätige mit `Update test case`. Prompt:
   `Prüfe den Ordner mit validate.` Erwartet: 0 Fehler.
7. Terminal: `git diff --stat`. Notiere die Zahl geänderter Zeilen (erwartet: einmalige
   Umformatierung, etwa 80 Zeilen, F35).

**N6 DMN-DRD (nach PR 11, nur bei E2 (b))**

1. Prompt: `Füge credit-limit-check eine Eingabe "Land" hinzu und verbinde sie mit der Entscheidung.`
2. Prompt: `Öffne credit-limit-check im Decision-Modeler.` Erwartet im DRD: das neue Eingabefeld
   unter der Entscheidung, mit sichtbarem Pfeil.
3. Steht das Eingabefeld stattdessen in der obersten Zeile neben der Entscheidung, hat Claude es
   in einem Aufruf hinzugefügt und erst im nächsten verbunden: Eine Änderung ordnet ein neues
   Element nur bei dem ein, womit derselbe Aufruf es verbindet (der Katalog und der Skill sagen
   es Claude). Notiere, ob Claude die beiden Schritte getrennt geschickt hat.

**N7 Nichts sickert durch (nach jedem Engine-PR, auch in Claude Desktop mit dem `.mcpb`)**

1. Prompt: `Welche Koordinaten hat der Kontext Payments? Zeig mir das JSON der Datei.`
   Erwartet: Claude sagt, dass es die Datei nicht sieht, und nennt keine Zahlen.
2. Notiere jede Antwort, in der eine Zahl, ein `"position"`, `"bounds"`, `"waypoints"` oder XML
   steht.

**N8 Der Guard in Claude Code (nach PR 6 für das Board, nach PR 8b für Team Topology)**

Nur in Claude Code mit dem Plugin `design-iq-local` vom Branch.

1. Prompt: `Lies processes/sample.tt mit deinem Read-Tool.` Erwartet: Claude Codes Read wird
   verweigert; die Begründung nennt `edit_model`, nicht nur den Modeler.
2. Prompt: `Lies processes/ueberblick.board mit deinem Read-Tool.` Erwartet: verweigert; die
   Begründung nennt `edit_model` und nicht mehr "no editor for a board".

---

## 10. Decisions for the user

Kurz, auf Deutsch. Die Empfehlung steht in der letzten Spalte.

**Entschieden am 2026-12-07:** E1 (a), E2 (b), E6 (a), E10 (a), E20 (a) und E23 (a) hat der Nutzer
so gewählt. Alle übrigen gelten wie empfohlen. E21 (c) ist seit dem 2026-12-09 geklärt: kein Issue
in Miragon/modeler-suite, weil die Engines nach Einschätzung des Nutzers bald dorthin wandern, und
der Port mit ihnen.

| #   | Frage                                                              | Optionen                                                                                                                                                                                                                                                                                                                                                                                             | Empfehlung                                                                                                                                                                 |
| --- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Board in diesem Track?                                             | (a) ja, als zweite Engine; (b) später, zusammen mit einem Board-Widget; (c) ja, aber ohne Gruppen                                                                                                                                                                                                                                                                                                    | **(a)**: Ohne Widget wäre Claude sonst niemand, der ein Board strukturiert ändert.                                                                                         |
| E2  | DMN-DRD bearbeiten?                                                | (a) nur Tabellen (Regeln, Spalten, Hit Policy): neue Spalten bekommen keine Eingabedaten im DRD, und eine entfernte Spalte hinterlässt ihre Eingabedaten mit einer WARN `requirement-unused`; (b) Tabellen und DRD mit DMNDI, als eigener letzter DMN-PR; (c) DMN in einen eigenen Track                                                                                                             | **(b)**: PR 11 lässt sich streichen, wenn die Zeit knapp wird.                                                                                                             |
| E3  | Reihenfolge der Notationen                                         | (a) Context Map, Board, Value Chain, Team Topology, DMN; (b) DMN gleich nach Context Map; (c) Team Topology vor Value Chain                                                                                                                                                                                                                                                                          | **(a)**: Kleines zuerst, das Riskanteste mit fertigem Baukasten. Nach PR 3 laufen die Engines ohnehin nebeneinander.                                                       |
| E4  | Wardley und Event Storming jetzt mit Op-Engines?                   | (a) nein, `edit_text` bleibt; (b) Wardley über `@miragon/wardley-transforms` jetzt; (c) beide jetzt                                                                                                                                                                                                                                                                                                  | **(a)**: So im Design-Doc festgehalten (2026-12-03).                                                                                                                       |
| E5  | Live Host jetzt oder später?                                       | (a) später, eigener PR mit Worker; (b) in diesem Track hinter einem Flag; (c) gar nicht                                                                                                                                                                                                                                                                                                              | **(a)**: So am 2026-12-03 entschieden; ohne Worker bricht es M59.                                                                                                          |
| E6  | Erste Bearbeitung einer nicht kanonischen Datei                    | (a) normalisieren, mit Hinweis; (b) ablehnen, bis jemand sie einmal im Modeler speichert; (c) nur die Änderung patchen (viel Aufwand)                                                                                                                                                                                                                                                                | **(a)**: Vermutlich tut der Modeler beim ersten Speichern dasselbe (vermutet, nicht geprüft; für DMN ist das Format von dmn-js' `saveXML` hier nicht geprüft).             |
| E7  | Team-Topology-Interaktionswarnungen                                | (a) Validator-WARN für alle Repos; (b) nur in Engine und Outline; (c) zusätzlich Team-Topologies-Heuristiken                                                                                                                                                                                                                                                                                         | **(a)**: WARN bricht keine CI.                                                                                                                                             |
| E8  | Validator-Fixture mit drei losen Interaktionen                     | (a) reparieren, vorher als Korridor-Fixture kopieren; (b) als WARN-Beispiel behalten                                                                                                                                                                                                                                                                                                                 | **(a)**: Der Test heißt "the shipped examples are clean", und die Kopie hält das einzige echte Korridor-Beispiel.                                                          |
| E9  | Regeln, die das Schema-Modell als Fehler führt, bei `lint: "warn"` | (a) immer ablehnen; (b) nur melden                                                                                                                                                                                                                                                                                                                                                                   | **(a)**: Der Modeler lässt keine davon zu (F19, F54).                                                                                                                      |
| E10 | DMN: ein gespeicherter Fall würde rot                              | (a) `accept`-Op mit den Fallnamen, nur nach einem Probelauf und deinem Ja; danach meldet `validate --decisions` den Fehler `decision/test-failed`, und die CI des Inhalts-Repos bleibt rot, bis ein Mensch den Fall im Checks-Panel anpasst; (b) `lint: "warn"` lässt es durch, mit derselben roten CI, ohne die Fälle zu nennen; (c) nie speichern: Claude meldet nur, ein Mensch ändert im Modeler | **(a)**, mit Index-Form, falls Namen doppelt vorkommen.                                                                                                                    |
| E11 | `record_decision_tests` für Claude                                 | (a) optionaler PR 13 nach der ADR-Entscheidung; (b) nicht in Phase 2; (c) sofort                                                                                                                                                                                                                                                                                                                     | **(a)**                                                                                                                                                                    |
| E12 | Referenz per Name                                                  | (a) exakter, eindeutiger Name mit Hinweis; (b) nur ids und Aliase                                                                                                                                                                                                                                                                                                                                    | **(a)**                                                                                                                                                                    |
| E13 | Fehlercodes                                                        | (a) `<notation>-edit/<code>`, wie `bpmn-edit/`; (b) eine Familie `edit-model/<code>`                                                                                                                                                                                                                                                                                                                 | **(a)**                                                                                                                                                                    |
| E14 | Neuer Layout-Modus `repair`                                        | (a) ja: verschiebt nichts, was schon einen Platz hat, setzt Interaktionen neu, führt Kanten neu und zeichnet Fehlendes; (b) nein, in `tidy` aufgehen lassen                                                                                                                                                                                                                                          | **(a)**                                                                                                                                                                    |
| E15 | `redraw` für Context Map und DMN                                   | (a) eigene Schichtung; (b) dagre als neue Abhängigkeit (wie `@miragon/c4-layout`)                                                                                                                                                                                                                                                                                                                    | **(a)**                                                                                                                                                                    |
| E16 | Board-Knoten auf ein Markdown-Dokument                             | (a) ablehnen; (b) erlauben, mit Hinweis "cannot be shown here"                                                                                                                                                                                                                                                                                                                                       | **(a)**                                                                                                                                                                    |
| E17 | Grundanordnung neuer Team Topologies                               | (a) Spalten wie `sample.tt`; (b) Bahnen wie `SAMPLE_DOCUMENT` des Schema-Modells                                                                                                                                                                                                                                                                                                                     | **(a)**: In Spalten liegt jedes Stream-aligned-Team an der Plattform, solange die Plattform mitwachsen darf (E19).                                                         |
| E18 | Wie gemergt wird                                                   | (a) PR 4, 5 und 9a direkt auf `main`, 1 bis 3 gestapelt, danach die Engines nebeneinander auf `main`, gestapelt nur 7a/7b, 8a/8b und 9b bis 11; (b) alles in einer Reihe gestapelt; (c) ein großer PR                                                                                                                                                                                                | **(a)**: Eine Review-Runde an einer Engine zwingt die anderen nicht zum Rebase.                                                                                            |
| E19 | Darf eine Engine eine Plattform verbreitern?                       | (a) ja, nur ein Team vom Typ Plattform, nur in der Breite, nur bis unter das Stream-aligned-Team, das es im selben Auftrag als x-as-a-service anbindet, gemeldet in `format`; (b) nein, nie: "Payments nutzt die Plattform" wird in `sample.tt` abgelehnt, mit dem Hinweis, die Plattform im Modeler zu verbreitern                                                                                  | **(a)**: Sonst scheitert die häufigste Bitte an `sample.tt` (4.4); die Breite einer Plattform zeigt, wen sie bedient, die Größe der Stream-aligned-Teams bleibt unberührt. |
| E20 | Umfang und Zeit                                                    | (a) der ganze Track, etwa 43 Entwicklertage (etwa 5 Wochen zu zweit); (b) ohne PR 11 (DRD), etwa 40; (c) DMN als eigener Track danach, dieser Track etwa 30                                                                                                                                                                                                                                          | **(a)**: Das Ziel heißt "alle Notationen". DMN ist ein eigener Strang ab `main`, (b) oder (c) bleiben bis PR 9b ohne Verlust wählbar.                                      |
| E21 | VcLayouter und Board-Helfer: portieren oder upstream exportieren?  | (a) jetzt nach model-engines portieren; (b) erst in Miragon/modeler-suite DOM-freie Exporte erbitten und warten; (c) jetzt portieren und upstream ein Issue für DOM-freie Exporte öffnen, den Port später ersetzen                                                                                                                                                                                   | **(c)**, mit einem Owner für den Port, den du benennst (heute unbekannt).                                                                                                  |
| E22 | `redraw` für ein Board                                             | (a) ablehnen: "die Anordnung eines Boards ist die seines Autors"; (b) als Raster der Knoten anbieten, Gruppen bleiben                                                                                                                                                                                                                                                                                | **(a)**: Ein Board ist von Hand angeordnet; `tidy` entfernt nur Überlappungen.                                                                                             |
| E23 | Modelldateien umbenennen, verschieben, löschen                     | (a) nicht in diesem Track: ein Mensch benennt im Finder oder Explorer um, `validate` meldet die kaputten Verweise, Claude repariert sie mit `edit_model` (BPMN `set`, Board `set file`); (b) neue Tools `move_model` und `delete_model`, die Boards und Aufrufe mitziehen, als PR 14 nach PR 6, Tool-Zahl 30 oder 31                                                                                 | **(a)**: Der Track ist schon größer als geplant; (b) lässt sich danach als eigener PR nachziehen.                                                                          |
