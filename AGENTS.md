# designIQ — agent guide

**designIQ** is collaborative modeling and architecture with AI: a Git-native workspace where
teams model processes (BPMN), decisions (DMN), Wardley Maps, Team Topologies, Event Storming
boards, Context Maps, Value Chains and Markdown documents (their diagrams as `mermaid` fences),
and boards that bring several of these models onto one canvas, together, live. Every model is
a file in a content repo, a release is a pull request, and AI
clients read, check and edit the same live models through MCP. It is a **pnpm monorepo**.
For any question about a model, the model files are the source of truth (here: the example
content under `process-documentation/`)
— **ground every answer in the models.**

## Notations

Registered in `packages/notations/index.ts` (id = the `notation` argument of the generic tools):

| Notation       | id               | Extensions         |
| -------------- | ---------------- | ------------------ |
| BPMN 2.0       | `bpmn`           | `.bpmn`            |
| DMN            | `dmn`            | `.dmn`             |
| Wardley Map    | `wardley`        | `.owm`, `.wmap`    |
| Team Topology  | `team-topology`  | `.tt`, `.ttm.json` |
| Event Storming | `event-storming` | `.storm`           |
| Context Map    | `context-map`    | `.cm.json`         |
| Value Chain    | `value-chain`    | `.vc.json`         |
| Markdown       | `markdown`       | `.md`              |
| Board          | `board`          | `.board`           |

Every notation gets live sync, the generic MCP model tools, validation and release-as-PR.
In the web client a notation's plugin (`apps/web/src/notations/registry.ts`) decides what a
model opens in: a visual modeler (BPMN, DMN, the Miragon renderers: Wardley Map, Team Topology,
Event Storming, Context Map, Value Chain; the board) or a rendered, live read view (Markdown,
`apps/web/src/notations/markdown/`, its `mermaid` fences drawn as diagrams); a text notation
without a plugin opens in Monaco alone. The Monaco source is one click away for every one of
them; a board's is read-only (the text it is saved as) and never split.
A board (`.board`) is a canvas of the repository's own files: models shown in place, each
edited by the editor of its own notation and saved in its own file, beside notes, images,
groups and arrows. It names a file by its repo-relative path and never holds what is in it. It
is the one STRUCTURED notation (`docShape: "structured"`): its live document is element-wise
(`ELEMENTS_KEY`/`META_KEY` of `@designiq/contracts/live`, no Y.Text), its file is JSON lines (a
header, then one line per element), and its codec (`@designiq/notations/codecs`) is
`@miragon/board-schema-model`'s, whose strict reader (`DocCodec.check`) keeps a text it would
not write back whole out of the live document: such a file is not opened, such a save refused.
The canvas is `@miragon/board-renderer` (React Flow on React) on the room's own `Y.Doc`;
`apps/web/src/notations/board/` is designIQ's host for it: every model node a live session of
that model's own room (`EditorContext.linkedFiles`, one more socket per open board,
`openLiveSessionGroup`) with the editor that model's own page mounts (BPMN, DMN and the five
Miragon renderers; a Markdown document or a board "cannot be shown here"), images read-only
from the repo image route, arrows from the references of the models on it. VS Code shows a
board read-only; designIQ local edits it through operations (`edit_model`: model nodes by path,
notes, groups, arrows; `layout_model` `tidy` and `repair`, no `redraw`). Not built yet: image
upload, todos on a board, a board on a board, Markdown on a board, a board widget, an example
board in `process-documentation/`.
A diagram-as-code is no notation of its own: it is a `mermaid` fence in a Markdown document,
next to the prose that explains it (`.mmd`/`.mermaid` files are plain repository files), and
the validator checks each fence's diagram type (a WARN, `mermaid/diagram-type`).
Todos (work items in the repo's issue tracker, anchored to a model and optionally its
elements) are filed on every notation but DMN and the board (the descriptor's `todos` flag).
BPMN and DMN have the deepest tooling (derived process and decision views, decision
simulation and tests) and the BPMN/DMN hard rules below.

## Map (pnpm workspace)

| Path                                    | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/live-host/`                       | The platform server (`@designiq/live-host`): Hocuspocus sync + REST API + web app on one port, plus `/mcp` (official MCP SDK) + REST content routes for AI clients (OIDC-JWT auth). Multi-repo, per-(user,repo) authz, release-as-PR. Cell mode: env-gated, see ADR 0002/0004; leave unset when self-hosting. Opt-in semantic BPMN edit tools: ADR 0009.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/`                             | The collaborative web client (`@designiq/web`): visual modelers (bpmn-js, dmn-js, the Miragon renderers, the board) and the rendered Markdown view (`mermaid` fences drawn as diagrams) + Monaco on a shared Y.Text, repo overview, the MCP-App widgets. The DMN editor carries the simulation add-on + a Checks panel (`@designiq/decisions`, in-browser).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/vscode/`                          | VS Code extension (`design-iq`, id `miragon-gmbh.design-iq`): open `designiq://` model docs synced through the Live Host, a board read-only as its JSON lines (`src/structured-room.ts`); editor sign-in via the host's login routes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/beluga/`                          | Beluga (`@designiq/beluga`), a prototype: an Electron app that hears a meeting on the facilitator's machine (microphone and system audio), transcribes it locally (sherpa-onnx, with a glossary) and appends the transcript to a text file an assistant reads along (`collaborative-modeling` skill); an agent on the same machine can drive it over MCP (127.0.0.1, with a key). No audio leaves the machine, and nothing in the platform imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/local/`                           | designIQ local (`@miragon/design-iq-local`, bin `designiq-local`, ADR 0010): a stdio MCP server on an open content repo, all nine notations: outlines, edits (`edit_model`: BPMN, DMN, Team Topologies, Context Maps, Value Chains, boards; `edit_text`: Wardley, Event Storming, Markdown), validation, DMN tools, without login, git or live sync. A model file's text never reaches the model whole. `--kind mcpb`: Claude Desktop extension (`pnpm --filter @miragon/design-iq-local build:mcpb` after the web build: one MCP-App widget with the seven modelers, app-only tools behind a widget key); `--kind plugin`: Claude Code plugin `design-iq-local` (`plugin/`, a guard hook keeping Claude's tools off model files). Not on npm yet.                                                                                                                                                                                                                                                                                  |
| `packages/mcp/`                         | Read-only MCP server (`@miragon/design-iq-mcp`, bin `designiq-mcp-server`) exposing a content repo's models of every notation (discovered from `designiq.yml`; process views derived from BPMN) to any MCP client — read-only, against a checkout; the live, writable MCP endpoint lives in `apps/live-host`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `packages/notations/`                   | Notation registry (`@designiq/notations`): one descriptor per notation (extensions, media kind, doc shape, editor language), plus a structured notation's codec (`./codecs`, the board's from `@miragon/board-schema-model`), the flow analyses over a model's graph (`./graph`: paths, cycles), a model path's lexical rules (`./paths`) and what an XML write would lose (`./xml-losses`, text only). The readings go to Miragon/modeler-suite in S1 (ADR 0011), on the reading kit of `@miragon/modeler-operations`: Context Map is read with `@miragon/context-maps-operations/reading`, a board with `@miragon/board-operations/reading`, handed designIQ's rule for a model's file (`./model-files`), a Value Chain with `@miragon/value-chain-operations/reading`, a Team Topology with `@miragon/team-topologies-operations/reading`. Adding a notation to the platform starts here: live-host, validator and web derive from it.                                                                                           |
| `packages/decisions/`                   | DMN simulation, analysis and test running (`@designiq/decisions`), **isomorphic**: the same module answers in Node (live-host `/mcp`, the validator's `--decisions` gate, `./gate`) and in the browser (the SPA's DMN Checks panel, the MCP-App widget). Owns `<decision>.tests.yaml` (`./sidecar` reads and saves it through a store the host injects). Nothing in it is Node-bound (`pnpm arch` enforces it); `./analyze` is the analysis alone, without the simulator's inferno, so it prints nothing on stdout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `packages/content-core/`                | The content write rules both servers share (`@designiq/content-core`, Node-only, ADR 0010): the version token (`baseVersionOf`), the save gate's content checks in their order (size cap, a structured notation's strict read, the platform validator) with refusals as data, and the atomic file replace (`./replace`). No git, Yjs or HTTP (`pnpm arch`), no console output (eslint).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `packages/model-engines/`               | The model engines both servers share (`@designiq/model-engines`, ADR 0010): BPMN on `@miragon/bpmn-cli` (ADR 0009) with its edit, layout and outline use-cases (content I/O and engine injected), the save gate as a validator inside the engine and the errors in tool words; the change loop every notation shares (`src/core/`), on the engine kit and engine contract of `@miragon/modeler-operations`, Context Map's engine from `@miragon/context-maps-operations`, the Board's from `@miragon/board-operations`, Value Chain's from `@miragon/value-chain-operations` and Team Topology's from `@miragon/team-topologies-operations` (ADR 0011, S1). `.` is DOM-free, starts no thread and imports no engine; `./node` runs the engines in worker threads (`BpmnEngine`, `WorkerRunner`); `./engines` is the engine registry, which only designIQ local imports (`pnpm arch` keeps it out of the Live Host). No I/O (`pnpm arch`), no console output (eslint); no other code imports bpmn-cli, only tests may (`pnpm arch`). |
| `packages/http-kit/`                    | Shared node:http primitives + `AppError`/`errorBody` for backend services (`@designiq/http-kit`, zero-dep). ADR 0003.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `packages/github-app/`                  | GitHub App plumbing (`@designiq/github-app`, zero-dep): appJwt/loadPrivateKey + appRest/mint/paginate — User-Agent per app.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `packages/contracts/`                   | Backend↔frontend wire types + the live-doc contract (`@designiq/contracts`: `CONTENT_KEY`, `roomName()`). Backends pin responses with `satisfies`; frontends re-export. Drift = tsc error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `packages/ui-kit/`                      | Shared shadcn primitives + `cn()` + the Miragon CI theme for the SPAs and widgets (`@designiq/ui-kit`): vendored `cd-tokens.generated.css` (never edit), aliases `tokens.css` + TS mirror `lib/tokens.ts` (drift/contrast test), Geist `fonts.css`, Tailwind mapping `theme.css`. Run the shadcn CLI HERE, not in the apps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `packages/api-client/`                  | `ApiError` + `api<T>()` + TanStack Query defaults for the SPAs (`@designiq/api-client`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `packages/live-client/`                 | The ONE live-session implementation (`@designiq/live-client`): `openLiveSession()`, `openLiveSessionGroup()` (one socket, many rooms), minimal-diff Y.Text writer, the structured lane, the canvas sync bridges (bpmn-sync, dmn-sync, miragon-sync). Consumers: web, vscode, guest-test, live-host (`./text`, `./structured`, `./presence`), nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `packages/validator/`                   | Platform validator (`@miragon/design-iq-validator`, bin `designiq-validate`): designiq.yml discovery (legacy bpmiq.yml still read) + BPMN/DMN structure, BPMNDI+DMNDI coverage, cross-model references (calls, decides, shows), a board's strict read, the schema or parse check of the rest: a module per notation (`src/notations/`, which import no other and not the folder's checks: `pnpm arch`), the folder's checks and the CLI above them. Runs on any checkout (`--root`); never runs content-repo code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `process-documentation/`                | Example content repo (`designiq.yml` + BPMN/DMN example models and an Event Storming board + the AI skills in `.claude/skills`) — the MCP/validator example AND the content-repo contract mirrored to `Miragon/process-documentation-starter`. The Live Host serves any repo with a root `designiq.yml` (legacy `bpmiq.yml` still read), nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/`                                 | Platform docs: `platform-concept.md`, `multi-repo-architecture.md`, `mcp-integration.md`, `on-prem/` (self-hosting), `extending/` (connectors, SSO), `adr/`, `upgrading-to-5.md` (the rename release). Also the VitePress site (`@designiq/docs`, pages in `.vitepress/config.ts`) on the Miragon docs kit (`@miragon/docs-starter`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `process-documentation/.claude/skills/` | The AI-first toolset (travels with the content repo).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### Inside `process-documentation/` (the example content repo)

The slim content contract: a root `designiq.yml` (legacy `bpmiq.yml` still read) names
the models folder (`models:`, legacy alias `processes:`); a model IS a file with a
registered notation extension there (id = file stem) — a process its `.bpmn`, a decision
its `.dmn`. There is NO `process.yaml`, landscape, glossary or portal — the process view
(name, roles from lanes, steps, flow, sub-process calls, decisions) and the decision view
(hit policy, columns, rules, DRD) are DERIVED from the models (`@designiq/notations/derive`).

| Path                     | What it is                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `designiq.yml`           | The contract: `models: processes` — names the model folder (legacy alias `processes:`) |
| `processes/*.bpmn`       | One process per file; `subprocesses/*.bpmn` linked via callActivity                    |
| `processes/*.dmn`        | One decision per file; called from a `businessRuleTask` via `calledDecision`           |
| `processes/*.tests.yaml` | The decision's test cases, next to it (`pnpm validate` runs them)                      |
| `processes/*.storm`      | An Event Storming board (`order-to-cash.storm`)                                        |
| `.claude/skills/`        | The AI toolset (below)                                                                 |

## Skills — prefer them over ad-hoc approaches

The example content repo's skills are the BPMN process skills and one skill for workshops
in any notation:

- **collaborative-modeling** — prepare, assist and wrap up a modeling workshop of any
  notation: a brief agreed with the facilitator, proposals, or modeling while the group
  talks when the brief allows it (with Beluga, a local transcriber it can drive)
- **process-navigator** — any question about existing processes (flow, roles, calls, impact)
- **capture-process** — interview a process owner to elicit a process from tacit knowledge
- **import-process** — turn legacy docs (Visio/Word/Confluence/images) into a draft `.bpmn`
- **new-process** — scaffold a new process `.bpmn` (complete BPMNDI, lanes, callActivity links)
- **process-review** — quality gate: runs the validator, then judgment checks
- **process-feedback** — file and triage discrepancy reports (`feedback/<id>/`)
- **export-process-skill** — package a process (`.bpmn` + derived view) as a portable skill

Skills live in `process-documentation/.claude/skills/` and operate on content there —
they travel with the content repo (mirrored to `Miragon/process-documentation-starter`).
They also install as the Claude Code plugin `design-iq@miragon-agent-skills`: Miragon's
marketplace (Miragon/skills) reads `process-documentation/.claude` on `main` as the
plugin's root, its manifest `.claude-plugin/plugin.json` there. The manifest's `version` is
designIQ's own, raised by release-please (`release-please-config.json`), so whatever lands
in that folder reaches everyone who installed the plugin with the next release. A skill
refers to its own files relative to its folder and runs the validator as
`npx @miragon/design-iq-validator@6`, never from this monorepo: the major of this release, <!-- x-release-please-major -->
which release-please raises with a major (the files are extra-files of release-please-config.json).

## Backend architecture (ADR 0003)

The backend is hexagonal: `domain/` (pure) · `ports/` (contracts) · `application/`
(use-cases; adapter impls only injected, never imported) · `adapters/<vendor>/` (github, git,
sqlite) · `http/` (router) · `server.ts` (the ONLY place reading env/constructing
adapters). A new connector (GitLab, Jira, …) = a new `adapters/<vendor>/` folder against the
existing ports. Boundaries are CI-enforced: `pnpm arch` (dependency-cruiser) — the PR that
moves a module deletes its grandfather exception in `.dependency-cruiser.mjs`.

## Design system (mandatory)

All UI work follows the Miragon product design system. The source of truth is the skill
`miragon-brand:modeler-tool-design` in Miragon/corporate-identity — it loads for UI work when
the plugin is installed; without it, read the guide:
https://raw.githubusercontent.com/Miragon/corporate-identity/main/plugins/miragon-brand/skills/modeler-tool-design/assets/modeler-design-system.md

- **Tokens are vendored, never forked:** `packages/ui-kit/src/cd-tokens.generated.css` —
  never edit it, re-copy it with the plugin's `brand-assets.mjs` (`.miragon/brand-assets.yaml`). App aliases (`--primary`, `--link`,
  `--border`, `--canvas-*` …) live in `packages/ui-kit/src/tokens.css`, mirrored in
  `lib/tokens.ts` for code that needs a real colour value (Monaco, renderer defaults, SVG
  attributes); `pnpm --filter @designiq/ui-kit test` fails on drift and on contrast below
  4.5:1 (text) / 3:1 (non-text). No hex in components — a new colour is an alias in BOTH files.
- **ONE light mode** — no dark theme, no scheme switch. Blue leads (buttons, focus,
  selection; interactive text is `--link`); green (`--brand`) is a fill or indicator, never
  text on white. Radius, shadows and motion come from the tokens (`theme.css`; md 12px).
- **Geist / Geist Mono** everywhere, canvas text included; **Lucide** is the only icon set
  (no emoji or unicode glyphs as icons, no sparkles/wand/robot for AI).
- The Miragon renderers (`@miragon/*-renderer`) bring their own CI styling — don't restyle
  them, nor the modeler shell's Keyboard shortcuts… dialog every Miragon notation opens
  (`showShortcutsDialog` of `@miragon/modeler-shell`, its look the shell's `shell.css`, loaded
  with each renderer). The board is the exception to the dialog: `@miragon/board-renderer`
  opens none and brings ONE sheet, `@miragon/board-renderer/assets/board.css` (React Flow's
  sheet, its CI tokens in the cascade layer `board-tokens`, which the page's unlayered tokens
  win over), loaded by the board's engine chunk. designIQ's rules for what it mounts into a
  board (a model editor's preview with its chrome hidden, a node's state line) live in
  `apps/web/src/notations/board/board.css`, opt-in by `data-embed="designiq"`, colours from
  the ui-kit aliases. The Live Host's own HTML pages (editor sign-in landing, `create-app`) cannot load
  the SPA sheet: they share the inline CI shell in `apps/live-host/src/http/brand-page.ts`.
- **brand-lint** (the miragon-brand PostToolUse hook, active via `.miragon/brand.json`) flags
  colours outside the CI palette in every edit, in CSS also a raw brand hex instead of its
  `--cd-*` token, and gradient text. In text it flags em dashes as connectors (a hard rule)
  and gives hints on AI patterns. It does NOT check fonts, icons, emoji or the AI look: those
  are review items (`miragon-brand:brand-review`). Its German-only copy rules are off: UI copy
  stays English. CI (`validate.yml`, job `brand`) runs its hard rules on `docs/` and `README.md`.

## Hard rules

1. A content repo is a root `designiq.yml` (legacy `bpmiq.yml` still read) naming its
   models folder (`models:`, legacy alias `processes:`); a model is a file with a
   registered notation extension there (id = file stem) — a process its `.bpmn`. After
   ANY model edit, run `pnpm validate` (or
   `node packages/validator/src/cli.ts --root <checkout> --decisions`) and fix errors first.
2. **BPMN:** files need a complete BPMNDI section (every flow node, lane, pool, edge), or the
   visual editor breaks. Keep semantics (`bpmn:*`) and layout (`bpmndi:*`) in sync.
3. **BPMN:** modeling conventions — tasks verb+object, events object+past participle, gateways as
   questions, lanes = team/role labels.
4. **BPMN:** a sub-process is a separate `.bpmn`; link it via `callActivity calledElement="<sub-id>"`
   (the sub-process's file stem). The validator warns on a dangling call.
5. **DMN:** a decision is a `.dmn` file in the same folder (id = file stem), linked from a
   `businessRuleTask` via `calledDecision`/`decisionRef` = that stem. Its test cases live
   next to it in `<stem>.tests.yaml` — after ANY decision edit, `pnpm validate` runs them.
   Never author an expected VALUE the business has not confirmed; record today's behaviour
   instead (`save_decision_tests` with `record`) so the next change becomes visible.
6. **BPMN:** when the user corrects a process ("that's not how we do it"), don't silently edit — file
   it via the `process-feedback` skill and triage.
7. **Board:** a `.board` shows a model by the repo-relative `file` of a model node and never
   holds its content: change a model in its own file. The validator reads a board as strictly
   as its canvas (`board/parse`, an ERROR that refuses the save) and warns on a model node that
   names a model that is gone (`refs/dangling`), moved (`refs/stale-path`) or a board
   (`board/nested-board`). A rename or move rewrites the boards that show the model.
8. This is a **pnpm** workspace: `pnpm install`, `pnpm --filter <pkg> …`. Never `npm`/`yarn`.
