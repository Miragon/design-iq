# designIQ local

A stdio MCP server on the content repository you have open: every notation designIQ knows,
the MCP-App modelers in Claude Desktop, outlines, semantic edits, validation and the import of a
model file from elsewhere on the computer (`import_model`, by the path the user copied), without
login, git or live sync. The model files never reach the model whole. The decisions are
[ADR 0010](../../docs/adr/0010-local-designiq.md); the details (tools, write path, widget key,
guard hook, folder detection, CI tests) are [the design notes](../../docs/local-designiq-design.md).

The name its users see is **Miragon Design** (`SERVER_TITLE` in `src/domain/names.ts`): the
server's `serverInfo.title` in both kinds, the `.mcpb` manifest's `display_name` in Claude Desktop
and the plugin's `displayName`. The ids stay `designiq-local` (the server, so the tool names) and
`design-iq-local` (the extension, the plugin and the package).

## Status

Phases 1 and 2 are built: the server in both kinds (`--kind plugin` for Claude Code, `--kind mcpb`
for Claude Desktop), the Claude Code plugin `design-iq-local` in `plugin/` with its guard hook, the
`.mcpb`, and an edit tool for every notation ([per notation](#per-notation)). The checks N0 to N8
of [phase 2's plan](../../docs/local-designiq-phase-2.md#9-checks-only-the-user-can-do) are not all
done: what of them needs neither Claude nor Claude Desktop runs in
[the MCP Inspector](#in-the-mcp-inspector) by itself (N0 to N4 and N7 so far), what only Claude shows
in a headless Claude Code session.

The `.mcpb` is a release asset: every designIQ release after 5.20.0 carries `miragon-design.mcpb`
(5.19.0 and 5.20.0 `design-iq-local.mcpb`), its `.sha256` and a build provenance attestation,
under names without a version, so
`https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb` stays one
link (`.github/workflows/release-please.yml`, jobs `mcpb` and `mcpb-release`). Its users read
[designIQ local in Claude Desktop](../../docs/designiq-local.md). It is unsigned (signing does not
work in Claude Desktop yet) and checks for no updates. Its manifest lists macOS, Windows and Linux;
on Windows it is a preview: CI runs the tools' tests there (`local-windows`, below), which is all
Windows is claimed for until that job has run green, and the modelers are not checked yet (the
checks W1 to W6 of the [Windows notes](../../docs/local-designiq-design.md#windows) are pending).
CI builds it twice and runs its smoke test on Node 24 and 20 (`local-mcpb`), opens that `.mcpb`'s
seven modelers in the MCP Inspector (`local-widget`), runs this suite on
macOS (`local-macos`), and runs `test:portable` with the smoke test on that `.mcpb` on Windows,
with the tests of the notations, content-core, the model engines and the decisions
(`local-windows`); all four jobs are advisory, not yet required checks. The design's
[pending checks](../../docs/local-designiq-design.md#pending-checks) (the real Claude Desktop and
Claude Code runs) are still open, and the package is not on npm (see [npm](#npm)).

## Per notation

Every notation gets `list_models`, `get_outline`, `validate` and `create_model`. Claude changes a
model of every notation, never through its file's text:

| Notation       | Claude changes it with                                                                                                                                                                                           | `layout_model`       | A person edits it in                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------- |
| BPMN           | `edit_model`, through bpmn-cli (ADR 0009)                                                                                                                                                                        | tidy, redraw         | `open_modeler`                            |
| DMN            | `edit_model`: the decision tables (rules, columns, hit policy) and the requirements diagram (decisions, input data, knowledge sources, their requirements); a change runs the stored test cases before and after | tidy, redraw, repair | `open_decision_modeler`, its cases too    |
| Context Map    | `edit_model`: contexts and relationships, a pattern's rules refused whatever `lint` says                                                                                                                         | tidy, redraw         | `open_context_map_modeler`                |
| Board          | `edit_model`: model nodes by a listed path, notes, groups, arrows                                                                                                                                                | tidy, repair         | a text editor, checked only by `validate` |
| Team Topology  | `edit_model`: teams, interactions seated on their two teams, flows, annotations                                                                                                                                  | tidy, redraw, repair | `open_team_topology_modeler`              |
| Value Chain    | `edit_model`: steps spliced into their sequence, org units, connections                                                                                                                                          | tidy, redraw, repair | `open_value_chain_modeler`                |
| Wardley Map    | `edit_text`: one exact replacement, its find from `get_outline`                                                                                                                                                  | none                 | `open_wardley_modeler`                    |
| Event Storming | `edit_text`                                                                                                                                                                                                      | none                 | `open_event_storming_modeler`             |
| Markdown       | `edit_text`, or Claude Code's own Edit                                                                                                                                                                           | none                 | any editor                                |

`describe_operations` answers a notation's operations before Claude's first edit of it: for an
engine its catalog (operations and keys, kinds, placement words, id patterns, two examples,
refusal codes, layout modes), for the text lane what to use instead. `edit_model` names elements
by id, `$alias` or unique name and neighbours, never coordinates, applies a batch as one change,
takes `dryRun`, refuses a change that adds a validation error unless `lint` is `"warn"`, and
answers what it created, changed, removed and placed, never the file. `layout_model`'s `tidy`
removes overlaps, `redraw` draws the diagram anew and `repair` moves nothing that has a place; a
board has no `redraw` (its arrangement is its author's), a Context Map no `repair`. A DMN change
that turns a stored test case red is refused, its dry run too, until the batch names the case in
`accept` after the user's yes; the case then stays red until a person updates it in the modeler.
The engines are `@designiq/model-engines` (its `./engines` registry, which only this app loads,
and the engine kit every engine passes), built on the kit `@miragon/modeler-operations`; Context
Map's comes from `@miragon/context-maps-operations`, the Board's from `@miragon/board-operations`,
Value Chain's from `@miragon/value-chain-operations` and Team Topology's from
`@miragon/team-topologies-operations`, and so do their outlines. The
[design notes](../../docs/local-designiq-design.md#op-lane) have the details.

## Layout

The backend layering of ADR 0003 applies (`pnpm arch`): `domain/` is pure, `application/` holds
the use-cases with injected ports, `adapters/fs/` touches the disk, `mcp/` registers the tools,
and `src/server.ts` is the only place that reads arguments and the environment.

| Path                          | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server.ts`               | Composition root: `--kind mcpb\|plugin` (default plugin), `--root`, `--widgets`, `--key-dir`, `--engine-worker`, `rotate-key`, `DESIGNIQ_ROOT`, `CLAUDE_PROJECT_DIR`, `DESIGNIQ_DEBUG`, the places' `USERPROFILE`, `LOCALAPPDATA`, `XDG_STATE_HOME` and `DESIGNIQ_STATE_DIR`; the stdio transport; the BPMN engine and two change workers (engines and their gate; the save gate and outline ids): threads started on first use and ended on exit; the log to stderr only |
| `src/mcp/`                    | Tool and resource registration, result shapes, the error policy, the server instructions                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/domain/folder.ts`        | Folder detection (rules a to e, the `$HOME` ceiling, candidates) and the start answer                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/domain/places.ts`        | Where the designIQ workspace, the state file of the recent folders and the folder of the modelers' records beside it lie, per platform                                                                                                                                                                                                                                                                                                                                    |
| `src/domain/modelers.ts`      | A modeler's record (schema version 2, paths and times only, of any notation a modeler opens): a new id from ten random bytes, the record an open writes, a move through `nextHistory` of `@designiq/contracts/modeler`, what a record's text reads as (version 1 too; a bad root, notation or path is corrupt, a higher version a newer designIQ's), the caps, the pruning's bounds, a path or folder with a line break on one line (`oneLine`), Recent (`recentPaths`)   |
| `src/domain/agent-record.ts`  | What the agent's record says and for how long; `application/agent-presence.ts` follows the agent's calls with it, `adapters/fs/agent-records.ts` writes the file ([Agent records](../../docs/local-designiq-design.md#agent-records))                                                                                                                                                                                                                                     |
| `src/domain/outline/`         | `outline(input): OutlineResult` for every notation but BPMN, and `fitBudget` (contract: `types.ts`)                                                                                                                                                                                                                                                                                                                                                                       |
| `src/domain/text-edit/`       | `applyTextEdit(input): TextEditResult` for Wardley, Event Storming and Markdown (contract: `types.ts`)                                                                                                                                                                                                                                                                                                                                                                    |
| `src/domain/edit-lanes.ts`    | Which tool changes a model of which notation: `edit_model` for BPMN and every registered engine's (`EDIT_NOTATIONS`), `edit_text` for the text lane, a person for the rest; what to use instead, in the words every generated text uses                                                                                                                                                                                                                                   |
| `src/domain/engine-words.ts`  | The BPMN engine's words in local tool names and without quoted source; a registered engine's own words, with a listed platform finding's fixed message                                                                                                                                                                                                                                                                                                                    |
| `src/domain/sanitize.ts`      | Parser diagnostics without quoted source                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/domain/import-rules.ts`  | What a source file of `import_model` may be (a notation's extension or `.xml`, an absolute path in no private place, UTF-8), the names a default target tries                                                                                                                                                                                                                                                                                                             |
| `src/domain/model-list.ts`    | The caps of the model lists: `list_models` (200 models, 40,000 characters of rows and the answer's own strings, 2,000 of the folders the rest lies in) and `widget_list_models` (500 models, 100,000 bytes; `widget_list_folder` within them), one folder's contents, the `folder` and `after` gates, what narrows a list and the tree's query rule                                                                                                                       |
| `src/domain/content-parts.ts` | What crosses the stdio connection near the size cap: `get_model_content` in parts of at most 4 MiB on the wire (`partEnd`, the text escaped twice), every app-only answer within 8 MiB, the request a save of a text within the cap may take (`requestMaxBytes`, the server's stdio reader)                                                                                                                                                                               |
| `src/domain/build.ts`         | Which build `whereami` names: the commit a bundle was built from (the stamp the `.mcpb` build writes: seven hex digits, `-dirty`, `unknown`), or that the server runs from source                                                                                                                                                                                                                                                                                         |
| `src/application/`            | The use-cases behind the tools: open, read, save, outline, edit, validate, create, import, decisions                                                                                                                                                                                                                                                                                                                                                                      |
| `src/ports/`                  | What the use-cases and the tools hold the adapters to: the content store, the decision reader, the source of an import, the repository set-up, the recent folders and the modelers' records (`modelers.ts`: mint, read, move, the newest, a count; no method throws)                                                                                                                                                                                                      |
| `src/adapters/fs/`            | The write path on disk (path gate, bytes kept, lock, compare-and-set, replace), the widget key file, the recent folders (`recents.ts`), the modelers' records (`modelers.ts`: one file per modeler id, written through a temp file and a rename, read fresh, pruned on each mint) and the source of an import (`import-source.ts`: a stat, and a read that never blocks and reads only the file the stat saw)                                                             |
| `src/adapters/stdio/`         | stdin as whole lines for the SDK's stdio transport (`line-reader.ts`), so the read of a large request costs as much as its bytes, not their square                                                                                                                                                                                                                                                                                                                        |
| `api/`                        | The contract the modelers copy to show a local agent (`design-iq-agents.ts`) and its test cases (`design-iq-agents.cases.json`). Within version 1 it only gains fields: a modeler runs the copy it has                                                                                                                                                                                                                                                                    |
| `plugin/`                     | The Claude Code plugin `design-iq-local`: `.mcp.json`, the guard hook (`hooks/guard.mjs`), the skill                                                                                                                                                                                                                                                                                                                                                                      |
| `scripts/build-mcpb.ts`       | The `.mcpb` build (`pnpm build:mcpb`): an esbuild bundle of `src/server.ts` for Node 20 with the BPMN worker as its own entry, the modeler widget (`mcp-app-local.html`) from `apps/web/dist`, which stops the build at its budget, the icon, the manifest (its long description and keywords from `scripts/manifest-text.ts`), the commit it is built from (for `whereami`), its packages' licence notices (`scripts/notices.ts`), the reproducible pack                 |
| `scripts/icon.ts`, `assets/`  | The `.mcpb`'s icon: `apps/web/public/favicon.svg` rasterized at 512, 64, 128 and 256 pixels (`pnpm build:icon` writes `assets/*.png`), until the brand owners provide a designIQ icon                                                                                                                                                                                                                                                                                     |
| `scripts/session-check.ts`    | The scripted session check (`pnpm session-check`): 41 tasks of a user's session over the nine notations through the stdio server, on a copy of the example content, with times; no test script or CI job runs it                                                                                                                                                                                                                                                          |
| `scripts/inspect.ts`          | designIQ local in the MCP Inspector's web client, for a person (`pnpm inspect`); `test/inspector.ts` holds how it runs under the Inspector, for this script and the two tests ([below](#in-the-mcp-inspector))                                                                                                                                                                                                                                                            |
| `scripts/build-plugin-zip.ts` | The plugin zip (`pnpm build:plugin-zip`): `plugin/` with the `.mcpb`'s server bundled and started with `node`, for tests before npm; `scripts/build-files.ts` holds what both builds share                                                                                                                                                                                                                                                                                |

## Run it from the monorepo

```sh
pnpm --filter @designiq/web build   # the modeler widget the server serves
node apps/local/src/server.ts --kind mcpb --root process-documentation
```

Run from source, the mcpb kind takes the modeler widget, `mcp-app-local.html`, from
`apps/web/dist` (or `--widgets <dir>`) and
keeps the widget key in `apps/local/src/.designiq-widget-key` (or `--key-dir <dir>`), which git
ignores; `node apps/local/src/server.ts rotate-key` replaces it. A server that is running then
refuses its modelers until it restarts and serves the new key. `DESIGNIQ_DEBUG=1` adds the
stack of an unexpected error to the log. `--engine-worker <file>` points the BPMN engine at its
worker module when it does not sit next to `@designiq/model-engines` (a bundle).

## In the MCP Inspector

The [MCP Inspector](https://github.com/modelcontextprotocol/inspector) is the MCP project's own
client: it lists the tools with a form for each, shows the messages of the connection, and
renders MCP Apps, so the modelers too, in a host that is not designIQ's.

```sh
pnpm --filter @designiq/web build                            # the modeler widget, once
pnpm --filter @miragon/design-iq-local inspect               # a throwaway folder with a model per notation
pnpm --filter @miragon/design-iq-local inspect ~/my-models   # your folder: what you change is saved there
pnpm --filter @miragon/design-iq-local inspect --bundle      # the built .mcpb instead of the source
```

It prints the address to open. There, connect `designiq-local` with its switch; a modeler opens
in the Apps tab: "Open Context Map modeler", the path of a model
(`processes/conference.cm.json` in the throwaway folder), "Open App". The Inspector listens on
127.0.0.1 alone, and Ctrl+C, also while it starts, ends it and the server and removes what both
wrote. Neither reads nor writes `~/.mcp-inspector`, the keychain or the state of the designIQ
local you use (`test/inspector.ts`).

Two tests use it without a person:

| Test                                       | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Where it runs                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspector.test.ts`, the Inspector's CLI   | The handshake; every input schema; the modeler's resource behind the tools that open one and behind no other; an outline, a dry run, an edit and two refusals on a Context Map; a board made from nothing with two models in a group, an arrow and a note, valid, read back and refused on itself (N2); a step and its org unit added to a value chain, in their places, the connections ending on their outlines, valid and left alone by `repair` (N3); a team that uses the platform added to a team topology, the platform widened under it and every interaction on its two teams, valid and left alone by `repair`, and a refused `connect` that passes once a person has made the room it asks for (N4); on a platform drawn around two teams, those two connected and `tidy` refused; no coordinate, size, waypoint or JSON of the file in any answer on the map, a board, a value chain or a team topology (N7) | `test`, on Linux and macOS. Not in `test:portable`: forty more starts of a client on the transport the other suites already run on Windows                                 |
| `inspector-widget.test.ts`, its web client | The seven modelers of the `.mcpb` in headless Chromium: each draws its file and has its typeface and icon font, although the host's CSP refuses the inlined ones; opening writes nothing; a context dragged with the mouse changes only its position; an edit another process makes shows in the open modeler, the new context where it belongs (N0, steps 1 and 2, and N1, steps 3 to 5), and so do a new step and its org unit in the open value chain, their arrows ending on the drawn outlines (N3, step 2), and a new team in the open team topology, over the widened platform, the triangle between them with its tip in the team (N4, step 2); no page error, and no refusal of the CSP but the two it names                                                                                                                                                                                                    | `local-widget`; elsewhere it skips without a built `.mcpb` or without the browser (`pnpm --filter @miragon/design-iq-local exec playwright install --only-shell chromium`) |

The second leaves a picture of every modeler in `apps/local/dist/inspector`; CI keeps them when it
fails. What neither shows: Claude Desktop, whose sandbox, sizes and approvals are its own, and a
model, so nothing about which tool Claude picks or what it says. The Inspector is stricter than
the MCP Apps spec's default in one point, which the widget has to live with there: it allows no
`data:` image, so the icons the widget carries as one stay empty (the decision service in the DMN
modeler's palette).

## The .mcpb for Claude Desktop

The desktop extension runs in Claude Desktop's own Node, so its users need no Node of their own.
Build it from the monorepo; it ships the modeler widget apps/web builds, so build that first:

```sh
pnpm --filter @designiq/web build
pnpm --filter @miragon/design-iq-local build:mcpb
```

This writes `apps/local/dist/miragon-design.mcpb` and `miragon-design.mcpb.sha256` next to it
(`dist/` is git-ignored; about 3.5 MB packed and 14 MB unpacked). Inside: `manifest.json`
(manifest 0.3, `node ${__dirname}/server/index.js --kind mcpb`, Node 20 or later, no settings;
the docs page as `homepage` and `documentation`, the repository's issues as `support`, a
`long_description` for users), the icon (`icon.png` and `icon-64.png`, `icon-128.png`,
`icon-256.png`), `server/index.js` (the server as one CommonJS file, with `NODE_ENV` set to
`production`), `server/engine-worker.js` (the BPMN engine's worker thread),
`server/change-worker.js` (the change worker: the registered engines and their gate in one thread,
the store's save gate and the outline ids of a large text in another), `server/package.json` and `server/widgets/` (`mcp-app-local.html`, one
widget with all seven modelers, since 2026-12-13). The manifest's tool list is what the built
server answers on `tools/list`, without the app-only tools. The build stops with a message when
`apps/web/dist` lacks the modeler widget or when the widget, its boot literal included, reaches
its budget of 4,000,000 bytes (`LOCAL_WIDGET.budget`), and warns when the widget sources changed
after it was built.
`pnpm build` does not run it.

The server carries the commit it was built from, and `whereami` names it in the line after the
version (`build: commit 1a2b3c4`, `server.build` in its structured content), so two builds of
one version can be told apart. The build asks git for it (`buildStamp` in
`scripts/build-files.ts`): the first seven hex digits of `HEAD`, with "with uncommitted changes
to tracked files" when `git status` finds a tracked file changed or staged, and "commit unknown
(no git checkout of designIQ at build time)" when git cannot name it (no git, no checkout of
this repository such as a tarball, or git refusing the folder), which does not stop the build;
its report names the commit. Run from source the server has no build commit, says
`build: from source (no build commit)` and runs no git: it runs on the user's content folder,
where git is no requirement.

Each server file ends with the licence notices of the npm packages it bundles, in one comment:
`scripts/notices.ts` puts each package's licence files (`LICENSE`, `NOTICE`) before the code of
its modules as a legal comment, which esbuild moves to the end of the file, so the code stays as
it is. The build stops when a file bundles a package without its notice, or one that ships no
licence file and is not named in `WITHOUT_LICENCE_FILE` there (a name there that is no longer
bundled, or whose package ships a licence file now, gets a warning). It also checks two notices
by their own lines: diagram-js's MIT notice, which `kit/manhattan.ts` of the kit
(`@miragon/modeler-operations`) carries for the routes it ports, in that file's own comment,
which the kit's build keeps and esbuild moves, as a package's legal comment, into the bundled
licence information (moddle's licence has the same copyright line), and path-intersection's MIT
licence and its `NOTICE` for the code it derives from Snap.svg (Apache-2.0). The plugin zip
ships the same server files, so it carries the same notices.

The pack is reproducible: sorted entries, mode 0644 and one time on every entry, the moment
`SOURCE_DATE_EPOCH` names (the release sets the tag commit's) or else 1980-01-01 00:00, so the
same sources at the same commit give the same `.mcpb`, byte for byte (a build with no git
checkout names no commit, so its bytes differ from a checkout's). mcpb's `validateManifest`
checks the manifest before the pack and its `unpackExtension` reads the file back after it.

The icon is the Miragon app icon the web app shows (`apps/web/public/favicon.svg`), rasterized by
`scripts/icon.ts` and committed in `assets/`; the brand owners are to replace it with a designIQ
icon. `pnpm --filter @miragon/design-iq-local build:icon` writes the PNGs anew, and
`test/icon.test.ts` fails when the SVG, a PNG or the renderer changes without them.

To install it, double-click the `.mcpb` file, which opens Claude Desktop's install dialog, or open
Settings > Extensions in Claude Desktop and install the file from there ([designIQ local in Claude
Desktop](../../docs/designiq-local.md) is the page for its users). Both show it as Miragon Design;
its id `design-iq-local` stays, so a new version replaces the installed one. No folder is asked at
install time: the server takes the folder of the session (MCP roots), or Claude asks you which
folder to use: a recent designIQ folder, the designIQ workspace `~/designIQ` (created with
`models: .` once you said yes), or another folder it passes with `use_folder`. When exactly one
recent folder exists and the chat names none, it is used without asking; every result names the
folder it acted on, and says when it is that one. The recent folders are kept as paths only, in a
state file outside the repositories (`~/Library/Application Support/designIQ/state.json` on macOS,
`%LOCALAPPDATA%\designIQ\state.json` on Windows), and beside it, in the folder `modelers`, one
small record per modeler an open call named (since 2026-12-11: its folder, the model it opened, the
model it shows and the ones before, paths and times only). While Claude works on a model, one file in
`~/.designiq/agents` names it for the modelers that have it open and read it (since 2026-12-25). `whereami` shows what
the server sees. The widget key file appears next to `server/index.js` in the installed extension on
the first start; `node server/index.js rotate-key` there replaces it. The running extension refuses
its modelers from then on: quit and reopen Claude Desktop so it serves the new key (turning the
extension off and on in Settings > Extensions may keep the old process running).

A modeler moves on to another model without a new chat message: its menu starts with "Open…"
(the folder's models of every notation as a folder tree, one folder at a time through the
app-only `widget_list_folder`, at most 500 entries each, the models folder's answer headed since
2026-12-11 by Recent, the models this folder's modelers showed most recently, from their records'
visits; its filter asks `widget_list_models`
across notations with the typed words; a model of any of the seven notations opens in place, in
its notation's engine, since 2026-12-13, when one widget took all seven modelers (before, one of
another notation was handed to Claude as a `ui/message`); a Markdown document or a board says
"No modeler yet" and sends nothing) and "New <noun>…" (the noun of the model on screen; a name
and any of the seven notations in the open model's folder, through `widget_create_model`, which
writes `create_model`'s starter and never over a file, then opens it in place), and since
2026-12-11 "Back" (the model the modeler showed before, of any notation, the
newest of its record's `back` that `model_version` still finds, a refusal of the path counting
as gone, written as a `back` move through `widget_modeler_moved`). It saves the open model first and stays on it
when that save does not go through. It tells the model the path of the model it shows now, after
"Open…" and "New <noun>…" its folder too, each in backticks by the same rule or left out,
nothing of the file, through
`ui/update-model-context`, which Claude Desktop is reported not to pass on (claude-ai-mcp#826).
So Claude asks the model-visible `modeler_state` (since 2026-12-11, the `mcpb` kind's only), as
its instructions and the open result's Modeler line tell it: by the ids the open results name, or
the modelers whose model changed most recently, which model each modeler shows, from their records. A model that
holds only its starter shows an empty card until the first edit, and a model whose file was moved
or deleted outside the modeler shows a card that offers both ways on and saves nothing until the
file is back. Navigation sends no message to Claude; the one `ui/message` a modeler sends is
"Ask the assistant to fix it" on a model it cannot open, whose toast says the request is in the
chat. The widget side is items 9, 11 and 12 of the design's
[widget changes](../../docs/local-designiq-design.md#widget-changes).

Every model up to the size cap (8,000,000 bytes) opens in its modeler and saves back. An MCP
client's stdio reader takes 10 MiB in one message and closes the connection past it, and a model
near the cap took up to 3.2 times its bytes in one `get_model_content` answer: so the answer comes
in parts of at most 4 MiB, which the widget joins, a save's conflict near the cap comes without
the file's text, which the widget then reads in parts, and the server's own reader takes any save
of a text within the cap, joining a request's chunks once (`src/adapters/stdio/`). A save's answer
lists its first findings and counts the rest, so a save that landed is never reported failed; any
other answer over 8 MiB, such as a decision check on a table near the cap, is refused in words, and
a file above the cap is refused at open. A stored decision's view and analysis run in the engines'
worker thread; what still runs on the server's thread are the case runs of `simulate_decision`,
`run_decision_tests` and `save_decision_tests`, about 0.6 s per case near the cap
([Near the size cap](../../docs/local-designiq-design.md#app-only-tools)).

`test/mcpb-smoke.test.ts` runs the built bundle the way Claude Desktop does (unpacked, started
with the manifest's command line, driven over stdio) and skips when there is no bundle;
`DESIGNIQ_SMOKE_REQUIRED=1` (CI, the release) makes a missing bundle a failure, and one built
with a tracked file changed. It holds the manifest to the icon, the docs page and support, and the
bundle to its size budget: packed below 6,000,000 bytes, each `ui://` resource below 2,500,000,
and its `whereami` to the commit of the checkout it runs in (a bundle built at another commit,
one left in `dist/`, skips that check and says why, and fails it under the flag: build it anew).
`DESIGNIQ_SMOKE_NODE=<path to node>` runs it with another Node, such as Node 20.
`test/mcpb-pack.test.ts` holds the pack to its bytes, `test/build-commit.test.ts` the build commit,
`test/notices.test.ts` the licence notices and their check on two packages of its own.

## The plugin zip for tests

Until the package is on npm, the plugin's `.mcp.json` has nothing to start outside the monorepo
(see [npm](#npm)). For the real-host tests of phase 1, the plugin zip brings its server along: the
Claude Code plugin with the `.mcpb`'s server bundled. Build it after the `.mcpb`, whose server it
takes:

```sh
pnpm --filter @designiq/web build
pnpm --filter @miragon/design-iq-local build:mcpb
pnpm --filter @miragon/design-iq-local build:plugin-zip
```

This writes `apps/local/dist/design-iq-local-plugin.zip` and `design-iq-local-plugin.zip.sha256`
next to it (about 2.1 MB packed and 9.5 MB unpacked). It holds one folder, `design-iq-local/`:
`plugin/` (`.claude-plugin/plugin.json`, `.mcp.json`, `hooks/`, `skills/`) and `server/` with the
`.mcpb`'s `index.js`, `engine-worker.js`, `change-worker.js` and `package.json`, byte for byte
(so `whereami` names the `.mcpb`'s commit), without the widgets (the plugin kind serves none).
Only the lines that name the npx start differ from `plugin/`: the zip's `.mcp.json` starts
`node ${CLAUDE_PLUGIN_ROOT}/server/index.js --kind plugin` under the same server name, so the tools
keep their names, and `plugin.json` and the skill ask for Node 20 without npx. The build rewrites
those lines in its copies and stops when the source no longer holds one of them, when `dist/mcpb` is
missing, or when `apps/local/src` changed after it was built. The same sources give the same zip,
byte for byte.

To install it in Claude Desktop, open Customize > Plugins > Add > Upload plugin and choose the zip;
it shows up as Miragon Design. For Claude Code, unpack it and start
`claude --plugin-dir <unpacked>/design-iq-local`. Either way the server and the guard hook start
with `node`, so Node 20 or later has to be on the `PATH` (`node --version` shows it); without it
the server fails and the guard hook cannot run. It is a test build: the plugin reaches its users
through npm and the Miragon/skills marketplace once the package is published.

`test/plugin-zip-smoke.test.ts` unpacks the zip, starts its server the way the zip's `.mcp.json`
says on a copy of `process-documentation`, checks `tools/list`, `whereami` (the `.mcpb`'s commit,
with a note when it is not the checkout's), `list_models` and an `edit_model` on a Value Chain
(the bundled change worker), and runs the zip's guard hook on a Read of a `.bpmn`; it skips when
there is no zip.
`DESIGNIQ_SMOKE_NODE=<path to node>` puts another Node first on the `PATH`, such as Node 20.

## What the guard does not cover

The guard hook keeps Claude's own tools off model files where Claude Code runs it, and no
further. The design's [What nothing covers](../../docs/local-designiq-design.md#what-nothing-covers)
lists what it cannot see, and the plugin's skill repeats that list for Claude. One gap is Claude
Code's own: it checks an Edit's `old_string` before any PreToolUse hook runs, so an Edit on a
model file whose string is missing or occurs more than once is answered by Claude Code, not by
the guard. No text comes back, but the answer tells whether a string occurs and how often. The
searches that print names only (Grep's `files_with_matches`, `rg -l`, `grep -rl`, `git grep -l`)
stay allowed by design and answer the same question for a pattern.

## npm

Publishing `@miragon/design-iq-local` to npm is not part of this slice: the package stays
`"private": true` and `publish-npm.yml` does not name it yet. release-please already raises its
version and the plugin's with designIQ's, and the major in this README and the plugin's skill with
a major release. The `@6` in the plugin's `.mcp.json` is raised by hand: JSON has no place for <!-- x-release-please-major -->
release-please's marker, and `test/plugin.test.ts` fails until it names the package's major.
Until the package is published, that `.mcp.json` (`npx -y @miragon/design-iq-local@6 --kind plugin`) <!-- x-release-please-major -->
has nothing to start outside the monorepo; from a checkout, point a Claude Code MCP entry at
`node apps/local/src/server.ts --kind plugin` instead, or install [the plugin zip](#the-plugin-zip-for-tests).

## Tests

`pnpm --filter @miragon/design-iq-local test` runs them all with `node:test`; the root `pnpm test`
includes them. `test:portable` runs the suites that hold on Windows too (CI's `local-windows`),
without the plugin kind's guard and plugin suites, which parse POSIX shells, and without the two in
the MCP Inspector; the win32 branches
are tested on every platform with the platform and the path flavour injected
(`windows-paths.test.ts`, and the `win32` cases of the write path, lock, create, widget key,
recent folders and modelers' records), and `windows-fs.test.ts` runs on Windows only. The design's
[CI tests](../../docs/local-designiq-design.md#ci-tests) live here:

| CI test                                      | Where                                                                                                                                                                                                                                              |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The canary sweep                             | `canary-sweep.test.ts` (broken files, `import_model`, the modeler's list and create), `server.test.ts`, `server-tools.test.ts`, `widget-models.test.ts`, `list-cap.test.ts` (the capped lists), `outline-leak.test.ts`, `text-edit-canary.test.ts` |
| The leak test                                | `outline-leak.test.ts` (every view, the budgets, one large fixture per notation), the sweeps of `server-tools.test.ts`, `outline-ids.test.ts` (the ids a finding keeps), `mcp-session.test.ts` (the check: file syntax, a canary in part)          |
| The two-process race and the stale-lock test | `race.test.ts` (two servers, one of each kind), `write-path.test.ts` and `lock.test.ts` (forked processes)                                                                                                                                         |
| The two-conversation pin test                | `server.test.ts`                                                                                                                                                                                                                                   |
| The guard's fail-closed test and its latency | `guard-fail-closed.test.ts`, `guard-latency.test.ts`                                                                                                                                                                                               |
| G9: the server answers while an engine runs  | `engine-stall.test.ts` (pings while `edit_model` and `layout_model` change a board, a value chain, a decision table and a requirements diagram near the size cap), `server-thread.test.ts` (no model graph read on the server's thread)            |
| A modeler near the size cap                  | `modeler-near-cap.test.ts` (load and save through the SDK's client, conflicts, refusals, cut answers and pings near the cap, the sizes), `line-reader.test.ts`, `content-parts.test.ts`, `apps/web/test/widget-local.test.ts` (the read in parts)  |
| The instruction-drift test                   | `server.test.ts` (against each kind's `tools/list` and instructions, the plugin's skill and guard), `edit-notations.test.ts` (the notations Claude edits, named from the engine registry in every text), `guard-drift.test.ts`                     |
| The bridge test                              | `apps/web/test/widget-bridge.test.ts`, `apps/web/test/widget-switch.test.ts` (what a switch and a create tell the model)                                                                                                                           |
| The modelers' records                        | `modelers.test.ts` (the id, the record, the folder on disk, pruning, two forked contenders), `modeler-records.test.ts` (the open's id, two processes, the refused moves), `packages/contracts/test/modeler.test.ts` (`modelerIdOf`, `nextHistory`) |
| What Claude learns of a modeler              | `modeler-state-tool.test.ts` (`modeler_state`: by ids, the most recent ones, a move in the other process, the `mcpb` kind only)                                                                                                                    |
| The agent records                            | `agent-contract.test.ts` (the contract's cases), `agent-record.test.ts` (what shows, how long), `agent-records.test.ts` (the file), `agent-presence.test.ts` (over stdio), `packages/model-engines/test/bpmn-marks.test.ts`                        |
| A client and host that is not designIQ's     | `inspector.test.ts`, `inspector-widget.test.ts` ([in the MCP Inspector](#in-the-mcp-inspector))                                                                                                                                                    |
| Windows                                      | `test:portable` on `windows-latest` (`local-windows`), `windows-fs.test.ts` (a model held from PowerShell)                                                                                                                                         |

`pnpm --filter @miragon/design-iq-local session-check` runs the scripted session check: every task
of a user's session per notation (the outline, `describe_operations`, edits and a dry run, the
layout modes, a refusal, `validate`, a read-back) through the real stdio server, on a copy of
`process-documentation` with the kit's fixtures where it has no model, each answer checked for its
result, and each answer and each line on the server's stderr for a canary of the model files and
for file syntax. It prints a table of the tasks, results and times and exits 1 on a failure;
`--verbose` adds every answer. No test script or CI job runs it, since its
times depend on the machine; its last result is in the design's
[session check](../../docs/local-designiq-design.md#session-check).
