# @miragon/design-iq-mcp

designIQ's read-only MCP server: it exposes the models of a designIQ content repo to any MCP
client (Claude Code, Claude Desktop, IDEs, ...): processes (BPMN), decisions (DMN), Wardley
Maps, Team Topologies, Event Storming boards, Context Maps, Value Chains, Markdown documents
(their diagrams as `mermaid` fences) and boards, the canvases that show a repo's models next
to notes, images and arrows. A
content repo is a root `designiq.yml` naming its models folder (`models:`, legacy alias
`processes:`; the legacy file name `bpmiq.yml` is still read); a model IS a file with a
registered notation extension there (a process its `.bpmn`). Views are **derived from the
models** on the fly; BPMN gets the richest one — name, roles (BPMN lanes), steps, gateways,
flow, and sub-process calls. A board's view lists the models it shows (path, notation and id,
for `get_view` and `get_model`), its notes, images, groups and arrows, and `which_models_use`
names the boards that show a model (`shows`). Tools:
`list_models`, `list_processes`, `get_process`, `get_view`, `get_model`, `enumerate_paths`,
`find_cycles`, `who_owns`, `which_processes_use`, `which_models_use`. Read-only by
construction: the tools only ever read files, and all of them carry `readOnlyHint`.

This server runs against a **checkout** — the right tool for CI, offline use, and any agent
with the repo on disk. For live, writable access to the collaboratively edited state of a
running Live Host, use the Live Host's own `/mcp` endpoint instead — see
[docs/mcp-integration.md](https://github.com/Miragon/design-iq/blob/main/docs/mcp-integration.md).

## Usage

```sh
# stdio server against your content repo
npx @miragon/design-iq-mcp --root ./my-content-repo
```

Installed as a dependency, the same server is the `designiq-mcp-server` binary.

Or register it in an MCP client config (e.g. `.mcp.json`):

```json
{
  "mcpServers": {
    "designiq-content": {
      "command": "npx",
      "args": ["@miragon/design-iq-mcp", "--root", "./my-content-repo"]
    }
  }
}
```

The content root can also be set via `DESIGNIQ_CONTENT_ROOT`. A Streamable-HTTP entry point
ships as `@miragon/design-iq-mcp/http` (`PORT`, default 8080; the content root as above, by
`--root` or `DESIGNIQ_CONTENT_ROOT`). It binds `127.0.0.1` and then
answers only requests that name the loopback as their host, so a web page cannot reach it by
DNS rebinding. On another address (`MCP_HOST=0.0.0.0`) it starts only with `MCP_TOKEN`, which
clients send as `Authorization: Bearer <token>`, or with `MCP_PUBLIC=1` for content meant to be
public. With the todo tracker below it requires `MCP_TOKEN` wherever it listens.

## Todos (opt-in)

The designIQ platform files model-anchored work items ("todos") as issues in the content repo's
own tracker. The `list_todos` tool exposes the open ones (id, URL, title, parsed anchor,
assignees) with an optional per-process filter — but it only registers when BOTH env vars are
set (no credentials → the tool does not exist). Over HTTP the server then requires `MCP_TOKEN`:
the tool asks the tracker with this token for whoever calls it:

```sh
DESIGNIQ_TODOS_REPO=owner/name   # the tracker repo on GitHub
DESIGNIQ_TODOS_TOKEN=...         # a token with issues:read on that repo
```

`GITHUB_API_URL` overrides the REST base (default `https://api.github.com`).

The pre-rename names `BPM_CONTENT_ROOT`, `BPM_TODOS_REPO` and `BPM_TODOS_TOKEN` are still
accepted; when both names of a variable are set, the `DESIGNIQ_*` one wins.

## Part of designIQ

Source, content contract, and the example content repo live in
[Miragon/design-iq](https://github.com/Miragon/design-iq) — see
[docs/mcp-integration.md](https://github.com/Miragon/design-iq/blob/main/docs/mcp-integration.md)
for the full tool list and setup.

## License

MIT
