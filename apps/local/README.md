# designIQ local

A stdio MCP server on the content repository you have open: every notation designIQ knows,
the MCP-App modelers in Claude Desktop, outlines, semantic edits and validation, without login,
git or live sync. The model files never reach the model whole. The decisions are
[ADR 0010](../../docs/adr/0010-local-designiq.md); the details (tools, write path, widget key,
guard hook, folder detection, CI tests) are [the design notes](../../docs/local-designiq-design.md).

Status: phase 1 in progress.

## Layout

The backend layering of ADR 0003 applies (`pnpm arch`): `domain/` is pure, `application/` holds
the use-cases with injected ports, `adapters/fs/` touches the disk, `mcp/` registers the tools,
and `src/server.ts` is the only place that reads arguments and the environment.

| Path                         | What it is                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server.ts`              | Composition root: `--kind mcpb\|plugin` (default plugin), `--root`, `--widgets`, `--key-dir`, `--engine-worker`, `rotate-key`, `DESIGNIQ_ROOT`, `CLAUDE_PROJECT_DIR`, `DESIGNIQ_DEBUG`; the stdio transport; the BPMN engine (a worker started on first use, closed on exit); the log goes to stderr only |
| `src/mcp/`                   | Tool and resource registration, result shapes, the error policy, the server instructions                                                                                                                                                                                                                  |
| `src/domain/folder.ts`       | Folder detection (rules a to d, the `$HOME` ceiling, candidates)                                                                                                                                                                                                                                          |
| `src/domain/outline/`        | `outline(input): OutlineResult` for every notation but BPMN, and `fitBudget` (contract: `types.ts`)                                                                                                                                                                                                       |
| `src/domain/text-edit/`      | `applyTextEdit(input): TextEditResult` for Wardley, Event Storming and Markdown (contract: `types.ts`)                                                                                                                                                                                                    |
| `src/domain/engine-words.ts` | The BPMN engine's words in local tool names and without quoted source                                                                                                                                                                                                                                     |
| `src/domain/sanitize.ts`     | Parser diagnostics without quoted source                                                                                                                                                                                                                                                                  |
| `src/application/`           | The use-cases behind the tools: open, read, save, outline, edit, validate, create, decisions                                                                                                                                                                                                              |
| `src/adapters/fs/`           | The write path on disk (path gate, bytes kept, lock, compare-and-set, replace) and the widget key file                                                                                                                                                                                                    |
| `plugin/`                    | The Claude Code plugin `design-iq-local`: `.mcp.json`, the guard hook (`hooks/guard.mjs`), the skill                                                                                                                                                                                                      |
| `scripts/`                   | The `.mcpb` build (an esbuild bundle with the BPMN worker as its own entry and the seven widgets from `apps/web/dist`)                                                                                                                                                                                    |

## Run it from the monorepo

```sh
pnpm --filter @designiq/web build   # the widgets the server serves
node apps/local/src/server.ts --kind mcpb --root process-documentation
```

Run from source, the mcpb kind takes the widgets from `apps/web/dist` (or `--widgets <dir>`) and
keeps the widget key in `apps/local/src/.designiq-widget-key` (or `--key-dir <dir>`), which git
ignores; `node apps/local/src/server.ts rotate-key` replaces it. `DESIGNIQ_DEBUG=1` adds the
stack of an unexpected error to the log. `--engine-worker <file>` points the BPMN engine at its
worker module when it does not sit next to `@designiq/model-engines` (a bundle).
