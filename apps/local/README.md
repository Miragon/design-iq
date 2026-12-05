# designIQ local

A stdio MCP server on the content repository you have open: every notation designIQ knows,
the MCP-App modelers in Claude Desktop, outlines, semantic edits and validation, without login,
git or live sync. The model files never reach the model whole. The decisions are
[ADR 0010](../../docs/adr/0010-local-designiq.md); the details (tools, write path, widget key,
guard hook, folder detection, CI tests) are [the design notes](../../docs/local-designiq-design.md).

## Status

Phase 1 is built: the server in both kinds (`--kind plugin` for Claude Code, `--kind mcpb` for
Claude Desktop), the Claude Code plugin `design-iq-local` in `plugin/` with its guard hook, and
the `.mcpb`. It is not released: the design's [pending checks](../../docs/local-designiq-design.md#pending-checks)
(the real Claude Desktop and Claude Code runs) are still open, Windows is not claimed, and the
package is not on npm (see [npm](#npm)).

## Layout

The backend layering of ADR 0003 applies (`pnpm arch`): `domain/` is pure, `application/` holds
the use-cases with injected ports, `adapters/fs/` touches the disk, `mcp/` registers the tools,
and `src/server.ts` is the only place that reads arguments and the environment.

| Path                          | What it is                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server.ts`               | Composition root: `--kind mcpb\|plugin` (default plugin), `--root`, `--widgets`, `--key-dir`, `--engine-worker`, `rotate-key`, `DESIGNIQ_ROOT`, `CLAUDE_PROJECT_DIR`, `DESIGNIQ_DEBUG`, the places' `USERPROFILE`, `LOCALAPPDATA`, `XDG_STATE_HOME` and `DESIGNIQ_STATE_DIR`; the stdio transport; the BPMN engine (a worker started on first use, closed on exit); the log goes to stderr only |
| `src/mcp/`                    | Tool and resource registration, result shapes, the error policy, the server instructions                                                                                                                                                                                                                                                                                                        |
| `src/domain/folder.ts`        | Folder detection (rules a to e, the `$HOME` ceiling, candidates) and the start answer                                                                                                                                                                                                                                                                                                           |
| `src/domain/places.ts`        | Where the designIQ workspace and the state file of the recent folders lie, per platform                                                                                                                                                                                                                                                                                                         |
| `src/domain/outline/`         | `outline(input): OutlineResult` for every notation but BPMN, and `fitBudget` (contract: `types.ts`)                                                                                                                                                                                                                                                                                             |
| `src/domain/text-edit/`       | `applyTextEdit(input): TextEditResult` for Wardley, Event Storming and Markdown (contract: `types.ts`)                                                                                                                                                                                                                                                                                          |
| `src/domain/engine-words.ts`  | The BPMN engine's words in local tool names and without quoted source                                                                                                                                                                                                                                                                                                                           |
| `src/domain/sanitize.ts`      | Parser diagnostics without quoted source                                                                                                                                                                                                                                                                                                                                                        |
| `src/application/`            | The use-cases behind the tools: open, read, save, outline, edit, validate, create, decisions                                                                                                                                                                                                                                                                                                    |
| `src/adapters/fs/`            | The write path on disk (path gate, bytes kept, lock, compare-and-set, replace), the widget key file and the recent folders (`recents.ts`)                                                                                                                                                                                                                                                       |
| `plugin/`                     | The Claude Code plugin `design-iq-local`: `.mcp.json`, the guard hook (`hooks/guard.mjs`), the skill                                                                                                                                                                                                                                                                                            |
| `scripts/build-mcpb.ts`       | The `.mcpb` build (`pnpm build:mcpb`): an esbuild bundle of `src/server.ts` for Node 20 with the BPMN worker as its own entry, the seven widgets from `apps/web/dist`, the manifest, the pack                                                                                                                                                                                                   |
| `scripts/build-plugin-zip.ts` | The plugin zip (`pnpm build:plugin-zip`): `plugin/` with the `.mcpb`'s server bundled and started with `node`, for tests before npm; `scripts/build-files.ts` holds what both builds share                                                                                                                                                                                                      |

## Run it from the monorepo

```sh
pnpm --filter @designiq/web build   # the widgets the server serves
node apps/local/src/server.ts --kind mcpb --root process-documentation
```

Run from source, the mcpb kind takes the widgets from `apps/web/dist` (or `--widgets <dir>`) and
keeps the widget key in `apps/local/src/.designiq-widget-key` (or `--key-dir <dir>`), which git
ignores; `node apps/local/src/server.ts rotate-key` replaces it. A server that is running then
refuses its modelers until it restarts and serves the new key. `DESIGNIQ_DEBUG=1` adds the
stack of an unexpected error to the log. `--engine-worker <file>` points the BPMN engine at its
worker module when it does not sit next to `@designiq/model-engines` (a bundle).

## The .mcpb for Claude Desktop

The desktop extension runs in Claude Desktop's own Node, so its users need no Node of their own.
Build it from the monorepo; it ships the widgets apps/web builds, so build those first:

```sh
pnpm --filter @designiq/web build
pnpm --filter @miragon/design-iq-local build:mcpb
```

This writes `apps/local/dist/design-iq-local.mcpb` and `design-iq-local.mcpb.sha256` next to it
(`dist/` is git-ignored; about 4.5 MB packed and 16 MB unpacked). Inside: `manifest.json`
(manifest 0.3, `node ${__dirname}/server/index.js --kind mcpb`, Node 20 or later, no settings),
`server/index.js` (the server as one CommonJS file, with `NODE_ENV` set to `production`),
`server/engine-worker.js` (the BPMN engine's worker thread), `server/package.json` and
`server/widgets/` (the seven modelers). The manifest's tool list is what the built server answers
on `tools/list`, without the app-only tools. The build stops with a message when `apps/web/dist`
lacks a widget, and warns when the widget sources changed after it was built. `pnpm build` does not
run it.

To install it, double-click the `.mcpb` file, which opens Claude Desktop's install dialog, or open
Settings > Extensions in Claude Desktop and install the file from there. No folder is asked at
install time: the server takes the folder of the session (MCP roots), or Claude asks you which
folder to use: a recent designIQ folder, the designIQ workspace `~/designIQ` (created with
`models: .` once you said yes), or another folder it passes with `use_folder`. When exactly one
recent folder exists and the chat names none, it is used without asking; every result names the
folder it acted on, and says when it is that one. The recent folders are kept as paths only, in a
state file outside the repositories (`~/Library/Application Support/designIQ/state.json` on
macOS). `whereami` shows what the server
sees. The widget key file appears next to `server/index.js` in the installed extension on the
first start; `node server/index.js rotate-key` there replaces it. The running extension refuses its modelers
from then on: quit and reopen Claude Desktop so it serves the new key (turning the extension off and on in
Settings > Extensions may keep the old process running).

`test/mcpb-smoke.test.ts` runs the built bundle the way Claude Desktop does (unpacked, started
with the manifest's command line, driven over stdio) and skips when there is no bundle.
`DESIGNIQ_SMOKE_NODE=<path to node>` runs it with another Node, such as Node 20.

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
next to it (about 1.6 MB packed and 7 MB unpacked). It holds one folder, `design-iq-local/`:
`plugin/` (`.claude-plugin/plugin.json`, `.mcp.json`, `hooks/`, `skills/`) and `server/` with the
`.mcpb`'s `index.js`, `engine-worker.js` and `package.json`, byte for byte, without the widgets (the
plugin kind serves none). Only the lines that name the npx start differ from `plugin/`: the zip's
`.mcp.json` starts `node ${CLAUDE_PLUGIN_ROOT}/server/index.js --kind plugin` under the same server
name, so the tools keep their names, and `plugin.json` and the skill ask for Node 20 without npx.
The build rewrites those lines in its copies and stops when the source no longer holds one of them,
when `dist/mcpb` is missing, or when `apps/local/src` changed after it was built. The same sources
give the same zip, byte for byte.

To install it in Claude Desktop, open Customize > Plugins > Add > Upload plugin and choose the zip.
For Claude Code, unpack it and start `claude --plugin-dir <unpacked>/design-iq-local`. Either way
the server and the guard hook start with `node`, so Node 20 or later has to be on the `PATH`
(`node --version` shows it); without it the server fails and the guard hook cannot run. It is a
test build: the plugin reaches its users through npm and the Miragon/skills marketplace once the
package is published.

`test/plugin-zip-smoke.test.ts` unpacks the zip, starts its server the way the zip's `.mcp.json`
says on a copy of `process-documentation`, checks `tools/list`, `whereami` and `list_models`, and
runs the zip's guard hook on a Read of a `.bpmn`; it skips when there is no zip.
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
a major release. The `@5` in the plugin's `.mcp.json` is raised by hand: JSON has no place for <!-- x-release-please-major -->
release-please's marker, and `test/plugin.test.ts` fails until it names the package's major.
Until the package is published, that `.mcp.json` (`npx -y @miragon/design-iq-local@5 --kind plugin`) <!-- x-release-please-major -->
has nothing to start outside the monorepo; from a checkout, point a Claude Code MCP entry at
`node apps/local/src/server.ts --kind plugin` instead, or install [the plugin zip](#the-plugin-zip-for-tests).

## Tests

`pnpm --filter @miragon/design-iq-local test` runs them all with `node:test`; the root `pnpm test`
includes them. The design's [CI tests](../../docs/local-designiq-design.md#ci-tests) live here:

| CI test                                      | Where                                                                                                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| The canary sweep                             | `canary-sweep.test.ts` (broken files), `server.test.ts`, `server-tools.test.ts`, `outline-leak.test.ts`, `text-edit-canary.test.ts` |
| The leak test                                | `outline-leak.test.ts` (every view, the budgets, one large fixture per notation), the sweeps of `server-tools.test.ts`              |
| The two-process race and the stale-lock test | `race.test.ts` (two servers, one of each kind), `write-path.test.ts` and `lock.test.ts` (forked processes)                          |
| The two-conversation pin test                | `server.test.ts`                                                                                                                    |
| The guard's fail-closed test and its latency | `guard-fail-closed.test.ts`, `guard-latency.test.ts`                                                                                |
| The instruction-drift test                   | `server.test.ts` (against `tools/list`, the instructions, the plugin's skill and guard)                                             |
| The bridge test                              | `apps/web/test/widget-bridge.test.ts`                                                                                               |
