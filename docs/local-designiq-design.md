# designIQ local: design details

- **Status:** accepted with [ADR 0010](adr/0010-local-designiq.md) (2026-12-04); the [pending
  checks](#pending-checks) are exit criteria of phase 1.
- **Scope:** the details behind ADR 0010. The ADR records the decisions and their reasons and
  links each to its section here. This document holds the evidence in full, the per-surface
  matrix, the folder rules, the normative write path, the tools and the per-notation table, the
  widget changes, the guard hook's rules, the CI tests, distribution and Windows, the pending
  checks in full and the sources.

Evidence is labelled throughout. **Verified**: run by us (spike self-tests, headless Claude Code)
or on the user's Mac, with date and surface. **Reported**: an official Anthropic page or a
GitHub issue (user reports unless noted; titles in [Sources](#sources)). **Pending**: a named step
of the spike 3 test plan that has not run yet. Dates of the user's Mac runs are the Mac's local
time (UTC+1). The design note and the design reports cited here are unpublished working drafts of
2026-12-03 that preceded ADR 0010 and this document, as is spike 1's skeptic test; the spike 3
test plan lives on the branch `spike/local-plugin`.

## The existing MCP servers

designIQ has two MCP servers today. Neither lets a person model in the folder they have open in
Claude without running a host:

- **The Live Host's `/mcp`** (ADR 0005): login, GitHub App, live rooms, release as a pull
  request and the seven MCP-App modeler widgets. There, `get_model_content` and
  `save_model_content` are ordinary model-visible tools that the server instructions name to
  agents; only `mint_ws_ticket` is app-only (`apps/live-host/src/http/mcp.ts`). An agent on the
  Live Host can read a model's full text. The Wardley design report (2026-12-03) said the Live
  Host's content tools were app-only; that was wrong.
- **`packages/mcp`** (`@miragon/design-iq-mcp` 5.18.0, bin `designiq-mcp-server`): read-only
  over a checkout, stdio and Streamable HTTP, root from `--root` or `DESIGNIQ_CONTENT_ROOT`
  (default: the bundled example), no upward search, no MCP roots, results as pretty-printed JSON
  graphs, no widgets. Its instructions say the server "never writes" and that the widgets "are
  on the designIQ Live Host, not here".

## Where MCP Apps render

A research pass (2026-12-03, checked against the official docs, the GitHub issues and the Claude
Code 2.1.335 binary) found that rendering depends on who owns the MCP connection and on the route
a call takes, not on the tab:

- Claude Desktop's own MCP client renders: a `.mcpb` desktop extension, a
  `claude_desktop_config.json` server, a claude.ai connector. Official: a config-file stdio MCP
  App renders inline in a Desktop chat ([MCP Apps getting started][doc-getting-started]); the
  [Desktop changelog][doc-changelog] v1.37937.0 (2026-08-25) lists "interactive MCP app widgets
  in the conversation" for the Code tab. The quickstart's "Claude Code calls the tool as text and
  doesn't render the UI" ([quickstart][doc-quickstart]) describes the CLI (`claude -p`).
- Servers that the embedded Claude Code CLI runs (plugin, `.mcp.json`, `claude mcp add`) need
  Desktop-side gates. The CLI declares `io.modelcontextprotocol/ui` only when its launcher sets
  `CLAUDE_CODE_MCP_APPS_HOST=1` (undocumented; the 2.1.335 binary never sets it) and renders
  nothing itself. Reported: plugin views never render ([claude-ai-mcp#274][cam274],
  [claude-code#112594][cc112594], both open), or the card mounts and every call from the view
  fails with "IPC not available" ([claude-code#106708][cc106708], open).
- Device-bridge routes (Cowork, chats with a folder attached, tool prefix
  `mcp__remote-devices__`) do not render local widgets, even from a `.mcpb`. Reported:
  [claude-ai-mcp#1133][cam1133], [ext-apps#825][ea825]. Since Desktop 4.23118.0 (macOS), plain
  new chats without a folder were reported to take the same bridge and lose their widgets
  ([claude-code#108122][cc108122]).
- No official page lists MCP App support per surface and server type.

## Spikes

| Spike | What it built                                                                                                    | Where it ran                                                                                                                                                                                                | Result                                                                                                                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | stdio server, textarea widget, app-only load and save, `.mcpb` with a required folder setting                    | self-test and ext-apps 2.0.4 basic-host; Desktop Chat on the user's Mac, 2026-12-03                                                                                                                         | widget rendered in the side panel, load, save and version check worked; Claude said the app blocks its own calls to the app-only tools. Two processes on one folder lost updates until a lock file was added.                       |
| 2     | Claude Code plugin with folder detection and `whereami`                                                          | headless Claude Code 2.1.335 (`claude -p`, Linux), runs r1 to r10, 2026-12-03; on the user's Mac, 2026-12-03, probably the Desktop Code tab (Claude in that session said so; `whereami` not run) and Cowork | tools load, app-only tools hidden from the model, folder found from the project directory; no widget on either Desktop surface; Claude's own Bash read a model file (r5)                                                            |
| 3     | `.mcpb` without a folder setting (server `designiq-desktop`), widget key, widget bound to its root, `use_folder` | self-test 262 passed, 0 failed on Node 20.20.2 and 24.23.0; basic-host wire trace 22 of 22; Desktop Code tab on the user's Mac, 2026-12-04                                                                  | widget rendered in a side pane; the app-only load (881 chars) and save worked with key and root; the folder came from MCP roots. The canary run, the plugin's `whereami` in the Code tab, and the Chat and Cowork runs are pending. |

The spikes are kept on the throwaway branch `spike/local-plugin` until the tests are done. The
spike widgets are a textarea. None of the real `apps/web` widgets has run against a local server
yet.

## Surfaces

One npm package, `@miragon/design-iq-local` (bin `designiq-local`), is the one server on every
surface, with the same model-visible tools but `modeler_state`, the `mcpb` kind's only
(2026-12-11). `--kind plugin|mcpb` changes the wording of the `open_*` hint, what `whereami`
reports, whether the app-only tools and `modeler_state` are registered and which server
instructions it sends (since 2026-12-11; [Registration and the kind](#registration-and-the-kind),
[Guard hook](#guard-hook)) and which write tools require `root` ([Folder
detection](#folder-detection)). It ships as two artifacts (interview, 2026-12-03):

- **The Claude Code plugin `design-iq-local`**: an `.mcp.json` that starts the server, the guard
  hook and a skill. It serves the terminal, the IDE and the Desktop Code tab, and Cowork's tools
  where its session runs on the computer. The folder comes from the project directory.
- **The Desktop extension "designIQ local" (`.mcpb`)**: the same server, bundled, with no
  `user_config`. The user rejected picking the folder at install time on 2026-12-03 (12:34 UTC:
  "beim installieren des plugins den ordner auszuwählen macht doch keinen sinn", choosing the
  folder when installing the plugin makes no sense). Desktop owns the connection, so the widgets
  render in Desktop's Chat and Code tab. The folder comes from MCP roots or `use_folder`.

The modeler is only an MCP-App widget (user decision, round 5, 2026-12-03). Per surface:

| Surface                   | Plugin `design-iq-local`                                                                                                                                                                                                                                                                                                 | Desktop extension (`.mcpb`)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code terminal, IDE | **Verified** 2026-12-03 for headless Claude Code 2.1.335 (`claude -p`, Linux, spike 2): tools load (deferred behind ToolSearch), folder from the launch directory and roots, app-only tools hidden from the model; no widget, the CLI renders nothing. The interactive terminal and the IDE extensions have not been run | not applicable: a `.mcpb` is a Claude Desktop extension                                                                                                                                                                                                                                                                                                                                                                                     |
| Desktop Code tab          | **Observed** 2026-12-03, probably in the Code tab (Claude in that session said so; `whereami` not run): tools load, folder found, no widget. **Reported**: [claude-code#112594][cc112594], [claude-code#106708][cc106708]. **Pending** A2: the surface, and does the embedded CLI declare `io.modelcontextprotocol/ui`   | **Verified** 2026-12-04 on the user's content repository: the Wardley widget rendered in a side pane, app-only load and save with key and root, folder by MCP roots (exactly the session folder), client declared `io.modelcontextprotocol/ui`, protocol 2025-11-25, server in Claude.app's Node 24.22.3. **Pending** A4 to A6: the canary run                                                                                              |
| Desktop Chat              | not loaded: local plugin servers are "Ignored" in Chat ([platform support][doc-platform])                                                                                                                                                                                                                                | **Verified** 2026-12-03 with spike 1 (a folder setting): widget, load, save, version check (Desktop version not recorded). **Pending** B: the run without a folder setting, the canary. **Reported**: no rendering in chats with a folder attached ([ext-apps#825][ea825]); config-file stdio servers stopped rendering in plain Chat on Desktop 4.23118.0, whose calls took the local-server bridge ([claude-code#108122][cc108122], open) |
| Cowork                    | **Observed** 2026-12-03 (folder attached): the server did not find the folder, Claude called `use_folder`, no widget; Claude still told the user to "edit it directly in the widget". **Reported**: [claude-ai-mcp#274][cam274]                                                                                          | **Pending** C. **Reported**: bridged local servers never render ([claude-ai-mcp#1133][cam1133], [ext-apps#825][ea825]); since 2026-10-06 new Pro, Max and Ultra Cowork tasks run in the cloud and reach local servers through the desktop app only ([support article][doc-cowork-web])                                                                                                                                                      |
| claude.ai web             | out of scope: only remote connectors reach it ([connectors overview][doc-connectors])                                                                                                                                                                                                                                    | out of scope                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Plugin widgets.** Plugin servers show no widget today: [claude-ai-mcp#274][cam274] (open since
2026-05-09, the consolidation issue) and [claude-code#112594][cc112594] (open, no maintainer
answer; its workaround is a separate `.mcpb`). Spike 2's Mac runs of 2026-12-03 (probably the
Code tab, and Cowork) match; A2 confirms the surface. If Anthropic changes this, the plugin alone
may serve the Code tab; step A2 shows whether the gate is on for the user's account.

**Cowork.** Cowork does not pass the attached folder to local servers ([Folder
detection](#folder-detection)), so Claude passes it through `use_folder`. The `open_*` hint stays
conditional ("if this app renders MCP Apps"), because Cowork declares the UI capability without
rendering.

**Both artifacts in the Code tab.** The plugin (for the hook) and the extension (for the widget)
both load there, and Claude sees two sets of the same model-visible tools, the extension's with
`modeler_state` besides (2026-12-11; a consequence of the split, not a decision the user made). Both write through the same lock and compare-and-set
([Write path](#write-path)), so it does not matter which one Claude uses for an edit. The
plugin's `open_*` hint sends the user to the desktop extension.

### Rejected routes

- **One plugin for everything.** Plugin servers show no widget today (above). If Anthropic
  changes this, the plugin alone may serve the Code tab.
- **Only the `.mcpb`.** A `.mcpb` carries no hooks, so Claude's own tools stay unguarded in the
  Code tab, and the terminal and IDE do not load desktop extensions.
- **A modeler in the browser on localhost.** The user rejected it on 2026-12-03 (round 5): the
  modeler is an MCP-App widget only. It would also open a port and a second write path beside the
  key.
- **A remote connector.** It renders on more surfaces, but it cannot reach the user's folder
  without a sync agent, which brings back what designIQ local removes: a hosted service, a login
  and files leaving the machine. That is the Live Host.

## Content contract

A content repository is a folder with a root `designiq.yml` (legacy `bpmiq.yml` still read,
`designiq.yml` wins) and the models folder it names. The user rejected "any folder" on
2026-12-03, which supersedes the design note's fallback to "the whole folder minus `.git` and
`node_modules`". The server searches upward from each candidate folder, like git ([Folder
detection](#folder-detection)).

- **Without a `designiq.yml`, every tool gives a start answer** and does nothing else: which
  folders it searched, then the next steps. For each folder the session named (`DESIGNIQ_ROOT`,
  `CLAUDE_PROJECT_DIR`, a root other than `/`, `$HOME` or a folder above it; not the working
  directory, which is `/` or the program folder for a desktop extension), it offers designIQ set
  up there with `init_content_repo` and `confirmed: true` once the user said yes; then
  `use_folder` or `root` for an existing designIQ folder (a path may start with `~/`). A `root` or
  `use_folder` path without a `designiq.yml` gets the same steps, the offer only when the session
  named that folder (where a yes in the chat counts, [Confirmation forms](#confirmation-forms)).
  Between the two it lists the recent designIQ folders (`use_folder`) and the designIQ workspace
  ([The designIQ workspace and recent folders](#the-designiq-workspace-and-recent-folders)). The
  `structuredContent` states the searched rules (`searched`), the offers (`setUp`), the workspace
  (`workspace`) and the recent folders (`recents`).
- **`init_content_repo(path, models?, confirmed?)`** writes a `designiq.yml` only after the user
  has confirmed it ([Confirmation forms](#confirmation-forms)): in designIQ's confirmation form
  where the client shows one, otherwise through `confirmed: true`, which its description reserves
  for after the user said yes in the chat. That flag is the model's promise, not the user's
  consent (outlines carry author-written names and notes into the context, so a cloned repository
  can steer the model), so the form is sent wherever the client declares forms, and a person's no
  there decides, for the later calls on the same folder too.
- `path` must be a folder the client or the launch named (a root, `DESIGNIQ_ROOT`,
  `CLAUDE_PROJECT_DIR`, the working directory), the designIQ workspace, or one the user confirmed
  in the form, never `$HOME`, a folder above it or a filesystem root ([Folder
  detection](#folder-detection)). A missing folder is refused, except the designIQ workspace,
  which is made after the user's yes ([The designIQ workspace and recent
  folders](#the-designiq-workspace-and-recent-folders)). `models` passes `modelsFolderRefusal`
  before anything is written. The file is created whole or not at all and never replaces an
  existing one (a synced temporary file hard-linked to its name, see the [path gate](#path-gate)), and
  `.gitignore` gains the lock and temporary-file patterns of the [write path](#write-path),
  appended so the bytes already there stay as they are. A `.gitignore` that cannot be written is
  skipped and the result says so: `designiq.yml` exists by then.
- **Discovery is the platform's own:** `resolveContentConfigFile`, `loadContentConfig`,
  `scanModels`, `discoverModels` and `modelsFolderRefusal` from `@designiq/notations/content`,
  as in the validator and the Live Host. A repository that validates in CI is one designIQ local
  opens. New is only the upward search and the roots layer (`findContentRoot` in `./content`).

### Confirmation forms

`init_content_repo` and a write outside the client's roots ask the user through MCP form
elicitation where the client declares it (a bare `elicitation: {}` counts, as the spec reads it).
Declaring is not showing:

- **Reported:** the Desktop Code tab and the VS Code extension declare forms and answer every one
  with `decline` after 7 ms to about 0.5 s, without showing anything ("Elicitation request
  received in print mode"; [claude-code#105334][cc105334], [claude-code#98256][cc98256]). Cowork
  answers `cancel` in about 50 ms or never, and its tool call ends after 180 s; a Claude Code
  cloud session ends a tool call after 60 s ([claude-ai-mcp#1085][cam1085]). Desktop's own
  client for local servers declares no elicitation ([claude-code#96043][cc96043]). The terminal
  CLI shows the form; people answered after 1.8 s, 5.3 s and 52 s in those reports.
- Before 2026-12-05, `init_content_repo` skipped `confirmed: true` as soon as the client declared
  forms and answered "The user did not agree; nothing was written.", so in those clients it could
  never succeed, and Claude told the user they had declined a form they never saw.

The rule (`src/domain/confirmation.ts`), for every answer designIQ gets to its form:

| Answer                                                  | Counts as                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `accept` with the box ticked                            | yes, however fast                                                                             |
| any other answer after 1.5 s or later                   | a person's no: nothing is written, `confirmed: true` or not, and the no holds for later calls |
| any other answer faster than 1.5 s                      | unseen: nobody could have read the form                                                       |
| no answer within 30 s                                   | unseen; the form is withdrawn (`notifications/cancelled`)                                     |
| an error answer (a JSON-RPC error, a protocol mismatch) | unseen                                                                                        |
| no form elicitation declared                            | unseen, without a form                                                                        |

- **Unseen falls back to the chat,** unless a person said no to the same question before (below).
  `init_content_repo` then needs `confirmed: true`, and only for a folder the client named, as for a
  client without forms; a write outside the roots then needs `root`. The answer says in plain words
  what happened ("designIQ could not ask the user itself: the client did not show designIQ's
  confirmation form: it answered "decline" after 8 ms, too fast for a person to have read it.") and
  what to do next (ask in the chat, call again with `confirmed: true`). A person's no says what the
  user did and that nothing was written: a `decline` tells Claude not to ask again unless the user
  brings it up; a `cancel` after 1.5 s (the user closed the form) and an `accept` with the box left
  unticked add that a new call shows the form again, and neither is called a decline. Every answer
  carries the outcome as `form` in its `structuredContent`, and a success says which yes counted
  (`confirmedBy: "form"` or `"chat"`).
- **A person's no holds.** designIQ keeps a person's no for the life of the process, per question
  (`init_content_repo` per folder, a write outside the roots per repository), until a yes in the
  form on the same question. A later call sends the form again: its yes counts, its no refuses,
  and when it goes unseen (dismissed at once, not answered) the chat's yes does not count: the
  refusal (`init/declined`, `folder/declined`) says the earlier no stands and carries it as
  `declinedBefore` beside `form`. For a write, an explicit `root` is the chat's yes: after a
  person's no to that repository, a write with `root` asks in the form again instead of going
  through. Before 2026-12-05 the no was forgotten after its call, so a steered model's repeated
  call with `confirmed: true` wrote once the person dismissed the repeated form within 1.5 s or
  left it unanswered, and a write with `root` went through without a form.
- **Why 1.5 s.** The host answers fastest observed were 7 to 500 ms, one about 0.4 s in a headless
  run; the fastest person 1.8 s. A person's quick no to a first form misread as unseen leaves the
  decision to the chat route, as in a client without forms; that route is the model's promise, so
  after a person's no to the same question it is closed (above). A host's answer misread as a
  person's is the dead end this rule removes, so the threshold leans high.
- **Why 30 s.** Long enough for a person in a terminal to read one sentence and a checkbox, short
  enough that the answer reaches Claude before a host ends the tool call (60 s in a Claude Code
  cloud session, 180 s in Cowork).
- **One unseen form per process.** After a form went unseen, the process sends that client no
  other: a Cowork user would otherwise wait 30 s on every call. The next confirmation goes the chat
  route at once. Not so once a person answered a form of this process: that client shows forms,
  so an unseen one there was dismissed at once or not answered, and the next is sent all the same.
- **Not decided here:** the multi-round-trip form of protocol 2026-07-28 (`InputRequiredResult`).
  The SDK refuses a push-style form on that revision; designIQ reads the refusal as an error, so
  the chat route applies. The Desktop Code tab negotiated 2025-11-25 with designIQ (2026-12-04).

## Server guarantees

Layer 1 of the hard rule: what the server guarantees, on every surface, tested in CI ([CI
tests](#ci-tests)).

- No model-visible tool result, `structuredContent`, error text or line of the server's own log
  carries file text, beyond the two bounded `get_outline` views the user decided on 2026-12-04
  (one Markdown section, paged at 8 KB; one Wardley or Event Storming element's own DSL line or
  lines; [Outline budget](#outline-budget)). Whole-file text leaves the server only in app-only
  results, and only for a caller holding the [widget key](#widget-key).
- The one MCP resource is the `ui://` widget HTML: no model files, no resource templates. If
  Desktop renders without it in `resources/list`, it is served on `resources/read` only (to be
  tested).
- **Errors.** An expected refusal carries the server's own words plus the caller's path. Anything
  else returns `<tool> failed (<errno>). See the server log.` and writes one prefixed line to
  stderr, never a stack. Schema errors do not echo arguments. Parser diagnostics keep the rule
  id, line, column and element ids, at most 20 findings, then "+N more", and lose any quoted
  source, because parsers quote their input: on Node 24.23.0, `JSON.parse` of a broken file
  answers `Unexpected token 'D', "{"a": DIQ-CANARY"... is not valid JSON` (run 2026-12-03), and
  the validator passes such messages on as `baseline/parse` (`packages/validator/src/check.ts`).
  A quote stays only where it holds a name the outline shows anyway. The element ids a finding
  keeps are the outline's (the model graph's ids). designIQ local reads them for a change's text
  before it and every text it hands the save gate, and for the text a BPMN outline read; a save,
  `validate`, a create and an import read them only when there are findings to sanitize. A text
  over 200,000 characters has them read in the save gate's worker thread, not on the server's own
  (near the cap reading them took that thread 0.15 to 0.9 s; `docs/local-designiq-phase-2.md`,
  G9).
- **Engines** return text only to the host (`Applied.text`). `toWire(ChangeReport)` is the only
  serializer of an edit result, and a dry run returns the same report as an edit.
- **`modeler_state`** (2026-12-11) answers paths, modeler ids, times and folders only, from the
  modelers' records: it reads no model file and resolves no folder, and an argument that is no
  modeler id is counted, never echoed ([Open hint](#open-hint)).
- **Verified:** spike 3's self-test (2026-12-03, Node 20.20.2 and 24.23.0) found a canary in none
  of 112 model-visible results, 85 error texts and 1166 stderr lines, and the file's own words in
  no model-visible result. Spike 1: no canary in 23 model-visible results and 46 error texts. In
  the basic-host wire trace the text crossed the wire only in app-only `get_model_content`
  results. The canary sat in a comment line of a file that parses; no broken file was swept.
- **Outside the server: the host's logs.** Claude Desktop keeps a log per local server
  (`~/Library/Logs/Claude/mcp-server-<name>.log`). Spike 3's test plan assumed it holds the whole
  traffic, so the file text of every app-only load and the widget HTML with its key. Older
  reports show full JSON messages there ([claude-ai-mcp#383][cam383], 2026-05-31), a newer one
  only method and id ([claude-code#108122][cc108122], 2026-11-07). On 2026-12-03, when no widget
  appeared, Claude (probably in the Code tab) ran commands to check the server log. Pending A4
  to A6 searches the canary and the key in that log and in Claude Code's own MCP logs; the
  [guard hook](#guard-hook) denies both.

### Structured content

Claude Code hands a tool's `structuredContent` to the model instead of its text
([quickstart][doc-quickstart]). A model-visible tool's `structuredContent` therefore repeats what
its text says (hint, path, notation, counts, `uiDeclared`, the client name and connection) and
nothing more. An app-only result
carries the file text in its text block only, without `structuredContent`: the widgets read the
first text block (`unwrapToolResult`) anyway, and Desktop is reported to strip
`structuredContent` on the way to a view ([ext-apps#696][ea696]). The spikes put the text in
both; the product drops the copy. Widgets never depend on `structuredContent` or result `_meta`
([claude-code#103809][cc103809], [claude-ai-mcp#1384][cam1384], [claude-code#99677][cc99677]).
On 2026-12-04 the Code tab did deliver both to the `.mcpb` widget; that is a bonus, not a
contract. The open result's modeler id ([Open hint](#open-hint), 2026-12-11) follows the same
rule. On a chat reload Claude is expected to replay the stored result without calling the tool
again, with only its content text replayed reliably (from reports and a simulated host; probes on
Claude Desktop are pending), so the id is read from the text first. Should Claude call the open
tool again instead, that open mints a new id and the modeler shows what Claude opened, as before.
`modelerIdOf`
(`@designiq/contracts/modeler`) takes every line of a text block that starts
`Modeler id: <id>.`, of a text block that is JSON only its `modelerId` and none of its lines (the
Code tab hands `structuredContent` on as the text), then `structuredContent.modelerId` and
`_meta["designiq/modeler"]`, each only when it is a whole id. One id found in any number of
places is the modeler's; two different ones count as none (a conflict), so nothing is restored
from a result that disagrees with itself, and a refused open (`isError`) names none. An id-shaped
token inside a path (`processes/mdl-AAAAAAAAAA.bpmn`) is no line of its own and never counts.

### Widget key

`_meta.ui.visibility: ["app"]` is enforced by the host alone; the server cannot tell a widget's
call from the model's (spike 1, 2026-12-03). The official ext-apps 2.0.4 basic-host forwards
every widget call unchecked and declares no UI capability, yet renders. Claude Code hides app-only
tools from the model ("No such tool available", spike 2 r2, 2026-12-03). So every app-only call
carries a key:

- 32 random bytes, kept in a file next to the server with mode 0600 (created so that two
  concurrent starts agree, per process when that folder is read-only; on Windows the file gets no
  mode, since `chmod` there only sets the read-only flag: the user profile's access rights guard
  it, and `whereami` says so), injected into the widget
  HTML when it is served, compared in constant time, never in a result, in `whereami` or in the
  server's log.
- It rotates when the package version changes and with `designiq-local rotate-key`. A running
  server keeps serving the key it started with (its widget HTML and `ui://` URIs carry it), so
  rotation revokes rather than replaces it there: once the key file holds another key, every
  app-only call is refused with a text that asks for a restart, and after the restart the server
  serves the new key and a widget is opened again. `rotate-key` says so. Both texts name the
  restart as quitting and reopening Claude Desktop: turning the extension off and on may keep the
  old process (inferred from [mcpb#304][mcpb304]: Desktop does not restart a local server when its
  settings are saved; a run that compares the server's pid before and after the toggle tells). Otherwise a key that leaked once (a transcript, a host log,
  a `ui://` read) stays valid for the life of the install, so the guard hook denies the key file.
- A call without the right key is refused with a text that tells the model to use `open_*` and
  never to read the file itself.
- **Verified:** spike 3 self-test steps 3 and 13 (2026-12-03); the user's Mac, Code tab,
  2026-12-04 (both calls marked "+key" succeeded).
- **Known gap:** the key sits in the `ui://` resource. Claude Code leaves `ui://` resources out
  of lists and `@` suggestions, but reading one by its URI still works ([Claude Code
  changelog][doc-cc-changelog] 2.1.281). A route that rebuilds the tools' `_meta`
  ([claude-ai-mcp#1069][cam1069], from a reading of the app bundle) could lose the `visibility`
  as well and show the app-only tools to the model; on the same bridge
  [claude-code#108122][cc108122] saw them left out instead. The guard hook denies reading
  designIQ's `ui://` resources in Claude Code. The Code-tab canary run (pending, A4 to A6)
  decides whether the key moves into a per-open nonce in the open result's `_meta`.
- **The modeler id is no key** (2026-12-11). The id an open result names ([Open hint](#open-hint))
  is no key and not that nonce: it shows in the transcript and the model reads it, it authorizes
  nothing (every app-only call that takes it checks the widget key first), and the record it names
  holds paths and times only. Whoever knows an id but not the key learns nothing from the server.

### Registration and the kind

**Registration is never gated on the declared UI capability.** A host may render without
declaring it (basic-host), and declaring does not prove rendering (Cowork and bridged routes
declare it and render nothing: [ext-apps#825][ea825], [claude-ai-mcp#1069][cam1069]). Only the
`open_*` hint depends on the declaration ([Open hint](#open-hint)). This supersedes the design
note's "register the app-only tools only when the client declares MCP Apps support".

**The app-only tools are gated on the kind**, the hint on the declaration, and every app-only call
on the widget key. `--kind mcpb` registers them, the `ui://` resource and the key. `--kind plugin`
registers none of them, as the interview decided ("plugin (text only)", 2026-12-03) and as spike 1
concluded: no host renders a plugin server's widget today ([Surfaces](#surfaces)), so
there the key would only add exposure, and the Claude Code route has no tool that returns file
text. Its `open_*` tools stay, with the plugin hint. When A2 or a later check shows a plugin
widget rendering with working calls, the plugin kind gets them too, with the key; a test build
turns them on for that check. Spike 3 registered them in both kinds. The model-visible
`modeler_state` (2026-12-11) is gated on the kind too: only the `mcpb` kind with its widget and
the modelers' records registers it and names it in its instructions, since only that kind shows a
modeler ([Open hint](#open-hint)).

## Guard hook

Layer 2 of the hard rule: Claude's own tools, best effort, where the plugin's hook runs. In spike
2 run r5 (2026-12-03, headless Claude Code 2.1.335, plugin loaded), asked for the first line of
`demo.owm`, Claude used its own Bash (`find … && head -n 1 …`) and printed the canary; the
plugin's tools never leaked it. The plugin therefore ships a PreToolUse guard hook
(`designiq-local guard`, decided 2026-12-03, strict). Spike 2 shipped no hook, so none of this has
run yet.

- **Model files.** It denies Read, Edit, Write, NotebookEdit and Grep in content mode on every
  registered model file in the models folder and on every `<stem>.tests.yaml` next to a `.dmn`,
  and points to the server tool. A Grep in content or count mode whose path is the repository,
  the models folder or a folder above them is denied as well, unless its glob or type leaves out
  the model extensions. A folder that lies in no content repository counts as above one when
  one sits up to three levels below it (a session at a monorepo's root, the server pointed there
  with `use_folder`). Glob stays allowed: it lists names, not text.
- **Bash.** It denies a Bash command that names a model file or the models folder, with a pointer
  to the server tools (interview round 4, 2026-12-03). The same rules cover `Monitor`, whose
  command runs in Bash's shell and streams every line it prints into the conversation, the
  command substitutions in a here-document whose delimiter is not quoted, code in a here-string
  or piped into a shell or an interpreter, a glob whose last segment ends in a wildcard (`*.*`,
  `*/*`), recursive searches however they are spelled (`grep -d recurse`, `ugrep`) and a `find`
  that runs a command on what it finds (`-exec`, a pipe into `xargs`), judged branch by branch of
  its expression.
- **Recursive readers.** A program that reads every file below a folder it is given is held to
  the models folder the way a recursive search is (host test of 2026-12-05: `diff -ruN <empty> .`
  printed every model's comments, `cp -r . X` and `git clone . X` reached them through the copy).
  With a source that is the models folder, the repository's root or a folder above a content
  repository, it is denied unless its own exclude options leave the models folder (or every model
  extension) out: `diff -r` (`-x`), `tar`, `bsdtar` and `gtar` making or adding to an archive
  (`--exclude`, `-C` followed), `zip -r` (`-x 'processes/*'`), `7z a` (`-xr!`), `pax -w`, `cpio -o`
  and `-p` and the other archivers fed by `find` (its `-prune`), `rsync` with `-r` or `-a` (its
  filter rules; a model file a merge rule names is denied, as any word that names one), `cp -r`,
  `scp -r`, `ditto`, `gzip`, `pigz`, `bzip2`, `xz`, `zstd` and `lz4` with `-r`, a `git clone` of a
  local path (`file://`, its `.git`), `git fetch`, `pull` and `push` between a content repository
  and a local folder, `git diff --no-index` and `git bundle create`. A copy or an archive of a
  content repository's `.git` is denied too: its objects hold every committed model. A copy is
  denied as well: read in the same command it does not exist when the hook runs, and a copy of the
  models outside the repository is guarded nowhere. `diff -rq` and a dry run of `rsync` print names
  only, plain `diff` of two folders compares only the files directly in them, and a glob that
  cannot reach as deep as the models folder's files (`*.md` at the root) names none of them, so
  these stay allowed, as do copies of folders that hold no content repository and clones of remote
  URLs. The guard reads the command as the programs and bash do:
  - Options: a long option's unambiguous prefix (`tar --cre`, `cp --rec`, `diff --recur`), and
    the options `TAR_OPTIONS`, `ZIPOPT`, `GZIP` and `PIGZ` put in front of the program's words
    (the session's, an `export` or assignment earlier in the command, those in front of the
    program).
  - Excludes as the program applies them: GNU `tar`'s `--exclude`, `--no-recursion` and matching
    options (`--anchored`, `--no-wildcards`, `--no-wildcards-match-slash`) count for the names
    after them only, and a trailing `/` matches nothing; `zip -x` matches the stored path of each
    file, its `*` within one folder level after `-ws`, as a name after `-nw`; `rsync` applies its
    filter rules in order and the first that matches decides (`!` and `clear` empty the list, an
    include that can name a model file lets one through, a rule that ends in `/` matches folders
    only, `-R` keeps the source's path).
  - Sources: `tar --add-file`, `7z -i`, a `zip -R` or `7z -r` pattern at every depth below its
    folder, `rsync -d` the top of a folder; a glob counts as far as its segments can name a folder
    on the way to the models folder.
  - The shell: `$PWD`, `~+` and `~-`, `$'...'`, the folder the shell is in (a subshell's `cd` ends
    with it, a failing `cd` leaves it where it was, `cd -`, `pushd`, `popd`), wrappers and their
    options (`sudo -u`, `env -C`, `env -S`, `timeout -s`, `setsid`, `busybox`), a shell's code
    (`bash -lc`, `sh -c --`, `. /dev/stdin`), the functions and aliases the command defines, and
    names an `echo`, a here-string, `/dev/fd/0` or a process substitution hands the reader or
    `xargs`.
  - `find`: a reader it hands folders (`-T -`, `xargs`, `-exec ... {}`, a shell's code that gets
    them) reads each whole, so the find has to print files only (`-type f`), as far as its
    `-maxdepth` and `-mindepth` reach.
  - Links: a reader that follows symbolic links (`zip`, `7z` and `diff -r` unless told not to,
    `tar -h`, `cp -L`, `rsync -L`, `-k` and `--copy-unsafe-links`, `pax -L`, `cpio -L`, `find -L`)
    is held to where a link below its folder leads; `ln -s` reads a relative target from the
    link's folder.

- **git.** It denies git subcommands that print patches or blobs (`diff`, `show`, `log -p`,
  `stash show -p`, `blame`, `grep`, `cat-file -p` and `--batch`, `fast-export`, `add -p`) unless
  they carry `--stat`, `--name-only` or `--name-status` or a pathspec that leaves out the models
  folder, and points to `git diff --stat` plus `get_outline` and `validate`: Claude runs `git diff`
  routinely to write commit messages. Run from a folder above a content repository, git is held
  to the content repositories its working tree holds below (one with a `.git` of its own is
  another repository and left out). An alias given with `-c alias.NAME=...` runs what it names,
  and `--git-dir`, `--work-tree`, `GIT_DIR` and `GIT_WORK_TREE` name the repository git reads.
- **The validator** (its bin `designiq-validate`, also when started through `npx`) stays allowed only
  with `--sanitize`, which prints each finding as its severity, file, line and rule id without
  its message, since a parser's message can quote the source ([Server
  guarantees](#server-guarantees)); summaries and exit codes stay, and its output for people
  without the flag is unchanged.
- **Markdown** is the exception: Edit is allowed; Write over an existing `.md` and a Read without
  a range of a file over 16 KB are denied. The 16 KB come from the design report, not from the
  user, and are provisional. Whether a ranged Read satisfies Claude Code's Edit, which requires a
  prior Read, so that "Edit allowed, unbounded Read of a large file denied" works, is open.
- **Key and logs.** It denies reading designIQ's `ui://` resources by URI, and Read, Grep and
  Bash on the widget key file and on the host log folders (`~/Library/Logs/Claude`,
  `%APPDATA%\Claude\logs`, Claude Code's own MCP logs).
- **Subagents and names.** It runs in subagents too. Its matchers use the full plugin tool names
  (`mcp__plugin_design-iq-local_designiq-local__…`): a matcher on the bare server key never fires
  for a plugin server ([Claude Code MCP docs][doc-cc-mcp]).
- **It fails closed.** Claude Code runs the tool anyway when a hook crashes, times out or exits
  non-zero with any code but 2. So the guard is a small script inside the plugin, not a second
  `npx` start: no network, only `stat` calls to find a `designiq.yml`. Outside a content
  repository it allows at once; inside one, any internal error denies (exit 2). It lives under
  `hooks/`, not in a top-level `bin/`, which makes Chat and Cowork refuse the whole plugin
  ([platform support][doc-platform]). CI forces an internal error and holds the guard to a
  latency budget ([CI tests](#ci-tests)), since an account-installed plugin runs it before every
  tool call in every session. Without Node on `PATH` the hook cannot start at all, which Claude
  Code also treats as non-blocking; the skill names that.

**The server's instructions** carry the rule to every client that passes them on, also where no
hook runs: "Never read, grep, cat or diff model files with your own tools; use `get_outline`,
`validate`, `edit_text` or `edit_model`." Spike 3's instructions already said "Never read or print
a model file yourself." The instruction-drift test checks the sentence. Since 2026-12-11 they are
one text per kind: the `plugin` kind's (`INSTRUCTIONS`), which shows no modeler, stays as it was;
the `mcpb` kind's (`INSTRUCTIONS_WITH_MODELERS`) says that the open result names the modeler's id
when designIQ could record it and adds a paragraph: the user can open other models in a modeler
and a reloaded chat's modeler shows the model it showed last, so before Claude reads, changes or
discusses the model the user has open, it calls `modeler_state` with this conversation's ids. An
open result that names no id (a path or folder a modeler does not keep, a record that could not
be written) sends Claude to the path and folder it names, not to the list without ids, which
Claude asks only when this conversation opened no model; when more than one modeler could be
meant there, it asks the user which, unless the user named the model, and it never takes another
conversation's modeler for one this conversation opened ([Open hint](#open-hint); 2026-12-12:
the age a row gives is no measure of use, see below).

### What nothing covers

The plugin's skill repeats this list for Claude, and the README of `apps/local` points here:

- Bash that reaches a file through a glob, a variable, a script or a language runtime.
- A path a command makes and reads in the same command, which does not exist when the hook
  looks: a clone of a remote URL, a link (`ln -s`), a move (`mv`), an archive unpacked, a
  `git worktree add` or `git checkout-index --prefix`. A copy of a local content repository
  is denied for that reason ([Guard hook](#guard-hook), recursive readers); these are not.
- Names an archiver or a copier reads from a list file or from a program other than `find`
  (`git ls-files | cpio -o`, `tar -T list.txt`, `rsync --files-from=list.txt`, `7z a x.7z @list.txt`
  or `-i@list.txt`).
- Programs that read or copy a whole folder beyond those the guard knows, such as `jar`,
  `rclone`, `mkisofs`, `npm pack` or `docker build`, and a `git clone` of a bare repository,
  which has no `designiq.yml` to find.
- A content repository more than three folder levels below the folder a search, a `find` or a
  recursive reader is given, where the guard stops looking ([Guard hook](#guard-hook)), and a
  symbolic link that deep below the folder of a reader that follows links. A search that follows
  links (`grep -R`, `rg -L`) is not held to where they lead.
- What the shell brings from outside the command: functions and aliases from the user's profile
  (Claude Code runs Bash with a snapshot of them), variables set there that a reader takes options
  from (`TAR_OPTIONS`, `ZIPOPT`), git aliases from a config file or `--config-env`, and a git remote
  an earlier command added that names a local folder. The guard knows those the command itself
  defines and the variables of the process that runs the hook.
- Claude Code's own checks of a tool's input, which run before the guard and every other
  PreToolUse hook (Claude Code 2.1.336, host test of 2026-12-05). An Edit whose `old_string` is
  missing from a model file gets "String to replace not found in file.", one that occurs more
  than once gets "Found N matches of the string to replace…", and one that occurs once reaches
  the guard, which denies it. No file text comes back, but each such Edit tells Claude whether a
  string occurs in the file and how often, so deliberate probing could learn a file's text a
  guess at a time. NotebookEdit on a model file is refused by Claude Code itself ("must be a
  Jupyter notebook"), which tells nothing about the text.
- Searches that print names only, allowed by design: Grep in `files_with_matches` mode (its
  default), `rg -l`, `grep -rl` and `git grep -l`. No file text comes back, but each tells whether
  a regular expression matches a model file, so they are the same oracle as the Edit check: probing
  could learn a file's text a guess at a time. The skill tells Claude not to use them on model
  text; `get_outline` with view `find` searches ids, names and types.
- A file the user `@`-mentions (their own choice), and the selection in an open model file that
  an IDE integration sends along.
- Text Claude Code replays itself: its Edit results and its notices that a file changed, for a
  Markdown file that a widget or the server changed.
- A filesystem extension installed in Claude Desktop (Filesystem, Desktop Commander).
- Claude Desktop's Chat outside the unified experience, where plugin hooks are "Ignored"
  ([platform support][doc-platform]), and the file tools the app brings itself: in spike 1's Chat
  run (2026-12-03) Claude "listed files on your computer" and searched three folders.
- Cowork's own file tools: plugin hooks load in Cowork ([platform support][doc-platform]), but
  whether they fire on those tools is unverified (Claude "Listed files on your computer" in the
  Cowork run of 2026-12-03). With the `.mcpb` alone, Cowork's file tools read any file of the
  attached folder and nothing enforces the rule there.
- A Code tab with the `.mcpb` but without the plugin, where no hook is installed.
- The host's logs, wherever the hook does not run ([Server guarantees](#server-guarantees)).

## Folder detection

Spikes 2 and 3 settle the detection order. The first rule that finds at least one content
repository decides. Exactly one is used; several give a candidate list, Claude asks the user and
passes the choice.

| Rule | Source                                                                                                                                            | Verified                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a    | `DESIGNIQ_ROOT` (a development override)                                                                                                          | self-test                                                                                                                                                                                                |
| b    | `CLAUDE_PROJECT_DIR`, the launch folder (not the git root)                                                                                        | 2026-12-03, headless 2.1.335: launched in a subfolder, the upward search found the repository (r3); none anywhere gave the clear message (r4)                                                            |
| c    | MCP `roots/list` (4 s timeout; refreshed on `notifications/roots/list_changed`, polled per call without `listChanged`)                            | 2026-12-03, `--add-dir` (r8); 2026-12-04, Desktop Code tab with the `.mcpb`: exactly the session folder; a second root `…/Claude/claude-code-spare` appeared for about 7 s and did not change the choice |
| d    | the working directory, unless it is the desktop app's fixed start folder in the `mcpb` kind ([below](#the-designiq-workspace-and-recent-folders)) | `/` for a desktop extension on macOS (2026-12-04; official since Desktop v18.19841.1, 2026-12-01, [changelog][doc-changelog]); not searched from the fixed start folder since 2026-12-06                 |
| e    | the only recent designIQ folder, in the `mcpb` kind only, when nothing named a folder ([below](#the-designiq-workspace-and-recent-folders))       | self-test; decided 2026-12-05                                                                                                                                                                            |

Spike 2 had a rule e of its own, a scan of Cowork's VM mounts. It is not carried over: local
servers moved out of the VM onto the host ([engineering blog][doc-contain], 2026-05-25), and the
Cowork run of 2026-12-03 never hit it. Step C can bring it back under another letter; e now names
the only recent folder.

- **Roots are a convenience, not proof.** Desktop's shared local-server pool takes its roots from
  a Code session, every linked conversation inherits them, and the desktop chat client itself
  "does not support MCP Roots" ([claude-ai-mcp#1388][cam1388], filed 2026-12-03). Cowork does not
  pass attached folders to local servers ([claude-code#78665][cc78665], closed not planned;
  [claude-code#41549][cc41549], closed not planned).
- **The search has a ceiling.** The upward search stops below `$HOME` (below the filesystem root
  outside `$HOME`), and a content root equal to `$HOME`, a folder above it or a filesystem root is
  refused, so a stray `designiq.yml` there cannot turn a whole tree into the repository. The
  2026-12-04 run showed a transient root `…/Application Support/Claude/claude-code-spare`, whose
  upward search would otherwise pass through `$HOME`.
- **A `designiq.yml` it cannot check stops the search** (2026-12-13). A stat that fails otherwise
  than with `ENOENT` or `ENOTDIR` (`EACCES`, `EPERM`, `EIO`, `EMFILE`, `EBUSY`: a denial, a disk
  error, too many files open, a file another program holds) says nothing about whether the
  folder holds one, so the search stops there instead of climbing past it to a parent folder's.
  A `root` or `use_folder` path is refused as `folder/unreadable` ("`root`: designIQ could not
  read `<folder>/designiq.yml` just now (EIO); try again."; a denial says designIQ "is not
  allowed to read" it, as for a modeler's folder), rules a, b and d note "could not
  read designiq.yml at `<folder>` (EIO)" and find nothing, and a pinned or detected folder is
  refused in the same words and kept, never dropped for another. A detected folder is detected
  anew only when detection is due anyway (after `list_changed`, and on every call for a client
  without `listChanged`), so a root such a client offers in its place is used. Before, a content repository
  nested in another read as without one for that moment: reads came from the parent repository,
  and `create_model` wrote into it.
- **Detection stops there too** (2026-12-13). A rule that meets a `designiq.yml` it cannot check
  decides as one that found a repository would, but no folder is used: a call without `root` is
  refused as `folder/unreadable` ("designIQ could not read `<folder>/designiq.yml` just now
  (EIO); try again. Rule c (MCP roots) found that folder, so designIQ uses no other folder in its
  place."), and `whereami` says "detection: none chosen, rule c could not read designiq.yml at
  `<folder>` (EIO)". Rule c stops at such a root even when another root holds a repository, and
  rule e counts such a recent folder as one more recent folder: beside another one the user
  picks, alone it stops there. Each call detects again, so the folder is used once it reads.
  Before, such a folder read as without a `designiq.yml`: `DESIGNIQ_ROOT` that could not be read
  fell through to the working directory's repository, a client root to the other root, a recent
  folder to the only other one, and a write without `root` landed there for the life of the
  process.
- **A path may start with `~`.** `root`, `use_folder` and `init_content_repo` read `~`, `$HOME`,
  `${HOME}` and `%USERPROFILE%` (in any case), alone or before a separator, as the server's home
  folder (2026-12-05; before, `~` was refused although the server knows `$HOME`); a backslash
  separates on Windows only. A pair of quotes around the whole path goes, as Explorer's "Copy as
  path" puts them there. `~someone` stays unexpanded and is refused as not
  absolute, and so is a path that starts with any other variable (`${XDG_DATA_HOME}/x`). The ceiling
  is unchanged: `~` itself is the home folder and never a content root.
- **An optional `root` argument wins.** Every folder-bound tool takes `root`, an absolute path.
  Claude in a Code session passes its session folder; the server searches upward from it. Order:
  `root`, then the `use_folder` pin, then detection. A `root` that names no usable folder (not
  absolute, missing, no `designiq.yml` there or above) is refused, never dropped for the pin or
  detection; only a blank one counts as none. Before 2026-12-05 a `root` holding `${` anywhere
  counted as none (the check meant for a host's unsubstituted value), and the call, writes included,
  acted on the folder in use. With several candidates and no `root`, the tool answers with the
  candidate list. When the client offers roots and the chosen repository lies outside all of them,
  the result says so, and a write there needs the user's yes in designIQ's confirmation form or
  `root` passed explicitly; after a person's no in that form, `root` does not override it
  ([Confirmation forms](#confirmation-forms)).
- **`use_folder(path)`** takes an absolute path or the path of
  `designiq.yml` itself, searches upward and refuses a folder without a `designiq.yml`. Its pin
  survives roots changes. One extension process may serve several conversations (pending B checks
  it), so the pin is per process; the `root` argument is per call. A pin set in one conversation
  must not steer another's writes: in the `mcpb` kind, `edit_text`, `edit_model`, `create_model`
  and `init_content_repo` require `root` as soon as the process has a pin (the refusal says a
  folder was pinned with `use_folder`, possibly by another conversation), or when the folder the
  call resolves to is not the only root the process used so far (so the first write after a roots
  change is refused too), and every model-visible result names the root it acted on. A pin or a
  `root` is held against the client's roots asked afresh, as detection is, so whether a write
  lies outside them does not depend on a detection having run before. A self-test runs two
  simulated conversations, sets a pin in one and checks that a write without `root` in the other
  is refused.
- **Every result names its folder.** A model-visible result of a tool that works on a folder
  names the root it acted on, refusals inside the folder included, and its `structuredContent`
  has `root`. `list_models`, `validate` and `create_model` name it in their first line;
  `get_outline` has a line `Folder: <root>` after its header and version lines, counted in the
  [outline budget](#outline-budget); the edits, `layout_model`, the open tools and a refusal
  end with that line; the DMN tools put `root` into their JSON. For a folder rule e chose, the
  line adds the words
  ``(the only recent designIQ folder, as none was named; pass `root` for another)``, the first
  three tools add the line too, and `structuredContent` and the DMN JSON carry `via: "e"`.
  Before 2026-12-05 the outlines, the edits and the DMN tools named no folder, so an edit in a
  folder rule e chose said only the model's path. Since 2026-12-11 the line and the
  outside-roots note show a root that holds a control character or a line or paragraph
  separator as a JSON string, those separators and the control characters JSON leaves as they
  are escaped too, so the line stays one line ([Open hint](#open-hint)).
- **An open modeler stays with its folder.** A save goes to the root the widget loaded from; a
  roots change or another conversation's `use_folder` cannot redirect it ([Widget
  changes](#widget-changes); spike 3 self-test step 14: identical bytes in two folders, the save
  landed in the right one).
- **Startup does only `stat` calls** and stays silent without a `designiq.yml`. An
  account-installed plugin appears in every Claude Code session ([platform support][doc-platform]),
  so its server starts in every project.
- **`whereami`** is a diagnostics tool: client name and declared capabilities, roots history,
  chosen rule, runtime, and which build runs: the commit a bundle was built from
  (`build: commit 1a2b3c4`, `server.build`), which the build stamps into it
  ([Distribution](#distribution)), or `build: from source (no build commit)`; the server never
  runs git. It shows paths and environment variable names, never file text or the key. In the
  `mcpb` kind it names the root of the current call and only the count of other roots this
  process used, since those may belong to another conversation. The recent folders it lists by
  path, as the start answer does ([below](#the-designiq-workspace-and-recent-folders)).

### The designIQ workspace and recent folders

A desktop chat names no folder: the extension starts in `/` (Claude's program folder on Windows)
and gets no roots. In the `mcpb` kind a working directory that is a filesystem root, lies under
`%SystemRoot%`, under the folder of the app's executable (`process.execPath`) or under Claude's
program folder `%LOCALAPPDATA%\AnthropicClaude` (`<home>\AppData\Local` where `LOCALAPPDATA` is
unset) is the desktop app's fixed start folder: `whereami` says so (`working directory: <path> (the
desktop app's fixed start folder)`, `cwdFixedStart` in its structured content), and it is no folder
the session named, so a yes in the chat never sets designIQ up there, and rule d does not search
upward from it (below). Claude's program folder counts by its place (2026-12-06), not only by the
executable: with "Use built-in Node.js for MCP" off (Settings > Extensions > Advanced settings)
Desktop runs the extension on the system `node.exe`, whose folder is not Claude's, and a start in
Claude's program folder then counted as a folder of the user's. Whether Desktop starts the system
Node there is not verified; the place counts either way. So the start answer offers two more places (2026-12-05,
`src/domain/places.ts`), after the folders the session named:

- **The designIQ workspace** is `~/designIQ` (`%USERPROFILE%\designIQ` on Windows). The start
  answer offers it with `init_content_repo`, its path and `confirmed: true` once the user said
  yes, or with `use_folder` once it holds a `designiq.yml`. Nothing is created before that yes,
  and a `root` or `use_folder` that names it before it exists gets the same offer. It is the one
  folder `init_content_repo` makes, only after that yes and only its last segment, in the home
  folder as the disk spells it, so no link on the way leads it elsewhere; a yes in the chat counts
  for it as for a folder the session named. Its `designiq.yml` says `models: .` (decided
  2026-12-05), so a file dropped into the folder is a model at once; moving it to the starter's
  layout later needs a move. Every other folder keeps the default `processes`. It never lies
  in a folder OneDrive or iCloud Drive syncs, nor below Documents, Desktop or Downloads, where
  macOS asks for permission and OneDrive's Known Folder Move takes over: where the home folder
  lies in one of them, the answer says why and offers no workspace. The same holds for where
  `~/designIQ` leads on disk, so a link into one of them is not offered either, and a yes in the
  chat counts for the workspace itself, never for a folder below it (before 2026-12-05 a link to a
  broad folder such as `~/projects` made every folder there one the session named).
- **The recent folders** are the content repositories designIQ local used, newest first, at most
  eight, kept in a state file outside every repository:
  - `~/Library/Application Support/designIQ/state.json` on macOS;
  - `%LOCALAPPDATA%\designIQ\state.json` on Windows;
  - `${XDG_STATE_HOME:-~/.local/state}/designiq/state.json` on Linux;
  - `$DESIGNIQ_STATE_DIR/state.json` before all of them (tests).

  Every call that resolves a folder (through `root`, the pin, a rule or `init_content_repo`)
  remembers it, once per folder and process, and the start answer lists them for `use_folder`.
  A folder `init_content_repo` made also counts as one this process used (the `mcpb` write
  rules), and the next call detects again, since a new `designiq.yml` can change what the rules
  find.

- **Rule d skips the fixed start folder** (2026-12-06), in the `mcpb` kind only: it makes no
  `stat` call there or above, and `whereami`'s rule line and the start answer's searched rules
  say so:
  `d working directory: working directory=<path> -> skipped: the desktop app's fixed start folder`.
  From the executable's folder on Windows, under `%LOCALAPPDATA%\AnthropicClaude`, the
  search went up through `AppData`, and from `C:\Windows\System32` through `C:\Windows`, so a
  stray `designiq.yml` there decided the folder (before 2026-12-06 it did). Rule e or the start
  answer decides instead, and rule e does not bring that folder back (below). The plugin kind, and the `mcpb` kind started in any other folder, search
  from the working directory as before.
- **Rule e** uses the only recent folder without asking, in the `mcpb` kind only (decided
  2026-12-05): when rules a to d found nothing (a rule d skipped in the fixed start folder finds
  nothing), the client offered no root (it declares none, or
  answers an empty list), `DESIGNIQ_ROOT` (or `--root`) and `CLAUDE_PROJECT_DIR` are unset and
  exactly one recent folder still holds a `designiq.yml`. A folder the launch names without a
  `designiq.yml` is offered for set-up instead. A recent folder at or above the fixed start folder
  does not count (2026-12-06): it got there when rule d still searched from that folder, a stray
  `designiq.yml` in `AppData`, and rule e would have kept choosing it after the fix. Rule e's input
  names how many it left out
  (`0 recent folders with a designiq.yml (1 more at or above the desktop app's fixed start folder, left out)`),
  and the start answer still lists such a folder for the user to pick. So a later desktop chat works in the workspace without a question. It is a
  detection rule: `root` and the `use_folder` pin win over it, the `mcpb` write rules hold as for
  every rule, every result names its folder and says that none was named
  ([above](#folder-detection)), and `whereami` says `via e`. Several recent folders
  decide nothing; the start answer lists them. Its choice lasts while the folder is the only
  one: when the process adds another recent folder (a `root`, a pin, `init_content_repo`), the
  next call detects again, so after `init_content_repo` made the workspace, a write without
  `root` gets the start answer instead of landing in the earlier folder (before 2026-12-05 it did,
  unless `whereami` had run in between). The plugin kind never applies it: a Claude Code session
  has its project folder, which the start answer offers first.
- **Data at rest.** The state file holds paths and the time of last use, never a file's text:
  `{version: 1, folders: [{path, lastUsed}]}` (a `lastUsed` that is no ISO time is written back
  empty, so a rewrite carries no other text forward), mode 0600 in a folder of mode 0700 on POSIX,
  written through a temporary file renamed over it (on Windows a rename another program refuses
  is tried again for about 1.6 s). A folder whose `designiq.yml` is gone is
  dropped by a `stat`; a corrupt file (not JSON, or not this shape) reads as empty with one log
  line, and the next write replaces it. A file designIQ could not read (a denied or busy read),
  one larger than it writes and one a newer designIQ wrote (a higher `version`, say from a plugin
  updated beside an `.mcpb` that is not) read as empty as well, and nothing is written over them,
  so the list never shrinks to the one folder written next (before 2026-12-05 it did, and rule e
  could then pick that folder). One file serves both kinds; two processes may race, and the last
  writer wins. It stays when the extension is removed, as the models do.
- **The modelers' records** (2026-12-11, `src/domain/modelers.ts`, `src/adapters/fs/modelers.ts`)
  lie beside the state file, in the `mcpb` kind only, since only it shows a modeler:
  - `~/Library/Application Support/designIQ/modelers/` on macOS;
  - `%LOCALAPPDATA%\designIQ\modelers\` on Windows;
  - `${XDG_STATE_HOME:-~/.local/state}/designiq/modelers/` on Linux;
  - `$DESIGNIQ_STATE_DIR/modelers/` before all of them (tests).

  Not beside the widget key next to the server, whose folder belongs to one install of the
  extension: like the recent folders, the records stay across an update. One file per
  modeler, `<id>.json`, which the open call that names the id writes before it answers
  ([Open hint](#open-hint)) and the modeler's `widget_modeler_moved` moves
  ([App-only tools](#app-only-tools)). Schema version 2 (2026-12-13), paths and times only, never
  a file's text:
  `{version: 2, modeler, root, notation, opened, openedAt, shows, reportedAt, back, visits}`:
  the folder's absolute path as the open resolved it (so the host's other process, which may
  never have used that folder, reads from it), the model the open named, its notation and when,
  the model the modeler showed last, when it last said so (`null` before its first word), the
  models its Back returns to and the models it showed (`visits`, which Open…'s Recent reads), both
  newest first and at most twenty. Paths are repo-relative, "/"-separated, a model's path of any
  notation a modeler opens (`anyModelerPath`: one modeler opens all seven in place, [Widget
  changes](#widget-changes) 12, so a record opened with a process may show a decision; a Markdown
  document or a board is dropped) and kept by the rule of the Modeler line (at most 1,000 UTF-16
  units, no control character or line separator, no backslash, no `..` or empty segment), and a
  root is absolute and at most 4,096 characters, without such a character. Version 1, which a
  designIQ before the one widget wrote (every path of the record's notation), still reads; every
  write is version 2, which such an older designIQ reads as a newer designIQ's record and leaves
  alone, so its modeler opens what Claude opened.
  - **Write:** a temp file `.<id>.json.<uuid>.tmp` beside it (`wx`, mode 0600), renamed over it,
    in a folder created with mode 0700; on Windows no modes, and a rename another program refuses
    is tried again for about 1.6 s. Synchronous, so the open call's answer leaves the record on
    disk. No lock: the open call writes a record once, its modeler moves it after that, and the
    last writer wins. A write that fails is one log line per process
    (`modeler records in <dir> not written (<code>); modelers remember nothing until they can be`),
    and the open then names no id. The history moves by `nextHistory`
    (`@designiq/contracts/modeler`), a browser's Back without Forward: an open of another model
    puts the one shown first in `back`, Back to a model drops it and the newer entries, a first
    landing puts nothing there, and the model shown is never in `back`. A first landing on the
    model the record shows, once the modeler said what it shows, is no move and writes nothing
    (2026-12-12): a remount of an old chat changes neither the record's times nor its mtime, so
    it does not become the newest modeler for `modeler_state`. Pruning then ages a record by its
    last move, not its last view.
  - **Read:** fresh on every call, never cached. A missing record is unknown, and so is a corrupt
    one (not JSON, not this shape, another id inside; a bad root, notation, `opened` or `shows`),
    with one log line per process. One larger than 256 KiB (42 paths of 1,000 units at up to 3
    bytes each fit well below it), one designIQ cannot read and one a newer designIQ wrote (a
    higher `version`) are unknown too and never written over: a move of an unknown modeler is
    refused. A read that fails only for a moment (on Windows another program holding the record,
    tried again for about 1.6 s first; too many files open) is no move either, but the modeler's
    own calls refuse it in other words than an unknown modeler, so the modeler keeps its id. A bad
    entry of `back` or `visits` is dropped. designIQ never makes a record for an id it did not
    mint.
  - **Pruning**, on every mint: a record not changed for 90 days goes, and above 200 records the
    oldest by mtime go, but never one changed within the hour: each is stat'ed again right before
    its removal, which spares a record the other process just renamed into place. A temp file
    older than an hour goes too. Only `mdl-<ten characters>.json` and the temp files' names are
    touched, and an error is swallowed.

  It stays when the extension is removed, as the state file does. Open…'s Recent (2026-12-11)
  keeps no file of its own: `widget_list_folder` derives it from the records' `visits` on each
  call, so there is no second file, no list two processes write in turn, and nothing more to
  remove.

- **`whereami`** shows `designIQ workspace: <path>` (exists, with or without `designiq.yml`; not
  created; or not offered and why) and `recent folders: N (state file <path>): <paths>`, by path
  in both kinds (decided 2026-12-05), and in the `mcpb` kind `modeler records: <folder> (N)`, the
  modelers' folder and how many records it holds (`modelers: {dir, count}`, `null` in the `plugin`
  kind; 2026-12-11), never what a record says. In both kinds it names the folder of the agent
  records and how the last write ended (`agentRecords: {dir, lastWrite}`; 2026-12-25). The recent
  folders are the user's own list across conversations, and every start answer offers them by path;
  a count in `whereami` beside a start answer that names them protected nothing. Which of them this
  `mcpb` process serves now stays a count (`other folders this process used`), since that says what
  another conversation may be working on.

### Agent records

Since 2026-12-25 ([#611 feat(local): local agents as presence peers in every
modeler](https://github.com/Miragon/design-iq/issues/611)) every process, of both kinds, says in one
small file which model files its agent works on, so that a modeler with the same file open can show
the agent beside the people. Each modeler reads the files itself, without designIQ's own extension:
first the BPMN Modeler (VS Code, JetBrains, desktop app), then the modeler suite's editors for VS
Code. Neither reader is built yet (2026-12-25), and the modelers in the chat do not read them.

- **The contract** is `apps/local/api/design-iq-agents.ts`: the record's form, the folder, and the
  rules that turn records into peers. A modeler copies it unchanged, with its test cases
  (`design-iq-agents.cases.json`); `agent-contract.test.ts` runs them here. The writer's half below
  can change without a modeler.
- **The folder** is `~/.designiq/agents` on every system, or `$DESIGNIQ_STATE_DIR/agents`: one place
  a program outside designIQ finds without knowing where each system keeps its state. One file per
  process, `<id>.json`, `id` being `agent-` and 16 random hex digits:
  `{version: 1, id, user, files: [{root, path, selection, expiresAt}]}`. Folder and model paths, the
  client's name, element ids and times, never a model's text. At most 20 files, and 50 ids per file.
- **What counts:** a model-visible call that names one model file. A call on none
  (`list_models`, `validate` of the folder) does not, nor does anything a person does in a modeler:
  its app-only calls take their repository from `widgetRepo`, which reports nothing.
- **How long it shows:** 60 s after a call on the file. A dry run that would change something, and
  that the save gate would take, shows until the agent saves a change to the file, makes another dry
  run on it, withdraws it, or its session ends, and at most an hour. designIQ cannot see the
  person's answer in the chat, so the dry run's answer (`ifDropped`) and the instructions tell the
  agent to call `withdraw_dry_run` after a no.
- **What it marks** (BPMN; other notations show the agent without marks): a saved change what it
  created, then what it changed; a dry run what it would change, by the id the file has now, and
  what it would remove. A change to the drawing only marks what it drew anew, pools and lanes last;
  in a batch that changes the model too, a coloured or placed element comes after that, and a layout
  of the whole diagram marks nothing more. Only what the file draws, so no process, message or event
  definition, and no lane that only lost a member. A read, a refused change and one that changes
  nothing keep the marks (`packages/model-engines/src/bpmn/marks.ts`, handed out beside the change's
  result by `ChangeOptions.onMarks`).
- **Write:** beside the call, never before its answer: async, one write at a time, the newest record
  wins. A temp file `.<id>.json.<uuid>.tmp` (`wx`, mode 0600), renamed over the record, in a folder
  created with mode 0700; on Windows no modes, and a rename another program refuses is tried again
  without blocking. A write that fails is one log line per process, and `whereami` says so.
- **The end:** no entry says it shows for more than 60 s ahead, and one that shows longer is written
  again every 30 s, so the record of a killed process runs out by itself. A session that ends (the
  client closes, SIGINT, SIGTERM, SIGHUP, an uncaught error) removes its file at once. The first
  write of a process removes records and temp files not changed for ten minutes, of the names
  designIQ gives them and no others. A modeler never deletes one.

## Write path

This is normative for every writer of a model (widget saves, `edit_text`, `edit_model`,
`create_model`). `init_content_repo` writes only a root `designiq.yml`, created as a new file is
([Content contract](#content-contract)), and appends to `.gitignore`; for the designIQ workspace
it makes the folder first.

### Path gate

A path is relative to the repository. NUL, absolute and drive-letter paths, `..`, hidden and
`node_modules` segments are refused. A create also refuses, on every platform so that a repository
stays portable, a name Windows cannot hold (`path/not-portable`, with the path, the segment and
the rule as facts): the characters `< > : " | ? *` and control characters, a name that ends in a
dot or a space, and the device names `CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to
`LPT9`, `COM¹` to `COM³` and `LPT¹` to `LPT³` (Microsoft's naming rules: Windows reads the
superscript digits as digits) and the console's `CONIN$` and `CONOUT$` (Git for Windows keeps them
out of a checkout too), in any case and with any extension. Reading and writing a file that exists is unchanged.
Paths are compared by the platform's own rules: on Windows without regard to letter case, with
either separator (`@designiq/notations/paths` takes the path flavour; the Live Host's calls are
unchanged). It needs a registered model extension (longest suffix first)
and must lie inside the models folder both as written and after the native `realpath`, so a
symlink cannot escape. A path whose case or Unicode normalization differs from the directory
entry is refused, so one file never gets two lock names on a case-insensitive or normalizing file
system, and so is a file with more than one hard link, which `rename` would split. The target must
be an existing regular file, except for `create_model`, which resolves the deepest existing
parent, checks that it lies inside the models folder and creates the file whole or not at all:
the text goes into a synced temporary file beside it, which is hard-linked to the new name (the
link fails when anything is there), so a failed write or a crash never leaves an empty file that
would refuse the retry. A file system without hard links gets the name opened with `O_EXCL`, and
a failed write there removes the file again; on Windows FAT and exFAT refuse a hard link with
`EISDIR`, which counts the same. On Windows the temporary file's removal is tried again for up to
1 s, since a virus scan that holds it would leave the new file with a second link, which the next
save would refuse. A second link that is still there (a scan held it longer, a crash came in
between) is designIQ's own: the next write removes temporary files of that name pattern beside the
model that are the same file (device and inode) before it counts the links, so the model stays
saveable; any other second link is still refused. When the deepest existing entry on a create's
way is a link (a symlink, on Windows also a junction) whose target is gone, out of reach (in a
folder this user may not search, `EACCES` or `EPERM`) or a loop of links, or leads through a file,
the create is refused as `path/symlink`, naming the link by its repo-relative path
(facts `path` and `link`), never with the system's error, which would carry an absolute path and
an errno; a link to a file there is `path/not-a-folder`, as a file is, and a link that leads
nowhere at the name itself is `path/exists`. A read or a write through such a link finds no file
(`path/not-found`). When that entry is an ordinary folder this user may not search or write to
(its mode or owner: `EACCES` or `EPERM`), the create is refused as `path/no-access`, naming the
folder by its repo-relative path (facts `path` and `folder`), with another path or the folder's
permissions as the way on (a decision's test file, whose path its `.dmn` gives, offers only the
permissions); Windows checks a folder's ACL only on the write itself, so a write it refuses that
way gets the same refusal, which there names Controlled folder access (Windows Security) beside
the permissions, as a lock's `content/locked-out` does. A create also refuses
a path with the notation and the file stem of another model file anywhere in the models folder
(`path/same-name`, its facts the `path` and the `other`): stems are unique per notation, and
the second file would either drop the model the user has out of every listing or never show in
one itself. Messages echo only the caller's path, and the other model's, the link's or the folder's, all repo-relative. The models folder must stay inside the repository
(`modelsFolderRefusal`). A `designiq.yml` with a UTF-8 or UTF-16LE byte order mark (as Windows
tools write it) is read.

The gate guards against mistakes and against the server's own tools, not against a process that
can already write the folder (a folder swapped for a symlink between check and rename is out of
scope). Verified: spike 3 self-test steps 4 and 17 (traversal, backslash, absolute, hidden,
symlink, folder and missing paths; the legacy file and precedence) and the BOM cases in spike 1's
skeptic test, section G (2026-12-03). Drive-letter, NUL and `node_modules` paths are implemented
in spike 3 but not tested; case, normalization and hard links are new. A link that leads nowhere
on a create's way is tested through the gate and through `create_model` and `import_model` on the
stdio server, with junctions for the folder links so the cases run on Windows too
(`apps/local/test/path-gate.test.ts`, `apps/local/test/server.test.ts`); a link whose target this
user may not search (`EACCES`) and an ordinary folder it may not search or write to, on POSIX
only, where file modes keep a user out (not root).

### Bytes are kept

A file that does not round-trip bytes to UTF-8 to bytes (Windows-1252, Latin-1, broken UTF-8) is
refused, since a save would rewrite bytes nobody edited. BOM and CRLF survive an unedited save. A
read-only file is refused, because `rename` would bypass the flag; the file mode survives (on
POSIX; Windows keeps none); a symlink inside the models folder stays a symlink. A file keeps its
own line ending and BOM (decision D8, 2026-12-05): bpmn-js, dmn-js and the DSL exports write LF
without a BOM, so a save of a text notation whose text has no CRLF gets the file's dominant line
ending, and one without a BOM the file's BOM; a text that brings either keeps that choice, and a
board is written as given. A JSON notation (Team Topology, Context Map, Value Chain) keeps its line
ending but gets no BOM back: JSON with a BOM does not parse, so the validator reported the saved
file as broken, and the save that drops it repairs the file. `edit_text` reads `find` and `replace` in the file's dominant line
ending, so a multi-line `find` written with `\n` matches a CRLF file and the lines it adds are
CRLF (`test/line-endings.test.ts`).

### Lock

`.<16 hex of sha256(name)>.designiq-lock` next to the real file, a fixed length so that a long
model name cannot fail with `ENAMETOOLONG`, created with `O_EXCL` (two paths to one file share
it), holding the pid, the process start time and the host name. A saver waits up to 3 s, then
refuses: "`<path>` is being saved by another designIQ process; try again." Every round of that
wait checks the deadline and yields, so a lock that cannot be removed ends in the refusal, never
in a busy loop. A lock is stale when its pid is gone on the same host, or when it is older than
10 s; the holder refreshes it while it works. A folder or a symlink at the lock path
(a cloned repository can hold one) is no lock of designIQ's: it is never opened or taken over,
and the save is refused at once. Nothing lstat finds at the path of a lock or a takeover marker is
opened for a create: `O_EXCL` refuses a dangling symlink on POSIX, but Windows' create follows it
and makes the file it names, wherever that is (found by the first run on `windows-latest`). A stale lock is taken over atomically, so that a second waiter cannot take
over the fresh one: spike 3's bare unlink and retry let two waiters that both saw a stale lock
hold it at once. A test breaks one stale lock with two processes. On Windows a create of the lock
that the system refuses with `EPERM`, `EACCES` or `EBUSY` (a lock file being deleted, a scan that
holds it) counts as held, and the wait goes on until its deadline. When every create was refused
that way and no lock file is there at the deadline, no designIQ process held the name: Windows
refuses designIQ new files in that folder (Controlled folder access, the folder's permissions).
The refusal says so, `content/locked-out`: "`<path>` cannot be saved: Windows refused to create a
file in its folder (`<errno>`), so designIQ could not take the file's lock. Controlled folder
access (Windows Security) or the folder's permissions can do that; allow the app there or use
another folder, then save again." Its facts are the path and the error code. A scan may also hold
the lock file when its holder releases it: on Windows the removal of a lock and of a takeover
marker is tried again for up to 1 s, so a lock this process released does not stay behind and hold
off its own next save until it is stale.

Temporary files are the ones `@designiq/content-core/replace` writes, `.designiq-<uuid>.tmp`
(`replaceTempName`): a fixed length, so a long file name cannot fail with `ENAMETOOLONG`, and
`isReplaceTemp` knows them, so a Live Host on the same repository hides and removes them too.
`init_content_repo` puts `.*.designiq-lock` and `.designiq-*.tmp` in `.gitignore` (the skill names them for an existing
repository), so what a crash leaves behind does not end up in `git add .`. Cloud-synced folders
(iCloud Drive, Dropbox), whose clients copy such files, are untested.

### Compare-and-set

The [save gate](#save-gate) runs before the lock: designIQ local runs it in a worker thread, where
a save's checks may wait for other work first, and a lock held meanwhile would hold off every
other save of the file, which past the lock's 3 s is refused as held by "another designIQ process"
that does not exist. Inside the lock the file is read again: when its bytes changed since the
checks, a save whose `baseVersion` is not theirs is a conflict, and one whose `baseVersion` they
are (the file changed back) is checked again on them, inside the lock. Then: compare the file's
sha256 with the caller's `baseVersion`; write a temporary file in the same folder (`O_EXCL`, the
target's mode), fsync it, hash the target again and rename
(`replaceFile`, whose fsync and second hash are phase-1 options, off for the Live Host). The
new version is the hash of the bytes written, never re-read after the rename. Versions are spelled
as the Live Host's `baseVersionOf` (sha256, base64url), so the widgets compare them unchanged.

Verified: two server processes saving on one base version, 400 rounds: without the lock 310 lost
updates (spike 1); with it, none. Spike 3, one `mcpb`-kind and one `plugin`-kind process, on Node
20.20.2 and 24.23.0: 400 of 400 rounds with exactly one winner, no lost update, the winner's
version equal to the disk. Against an editor, which takes no lock, the window is the gap between
the last hash and the rename.

On Windows a rename onto a file another program holds (an editor, Explorer's preview, a virus
scan, a sync client) fails with `EPERM`, `EACCES` or `EBUSY` for a moment. Local's store sets
`replaceFile`'s `renameRetry`, on win32 only: the rename is tried again after 25, 50, 100, 200, 400
and 800 ms (about 1.6 s), the second hash before each try, and then refused as `content/busy`:
"`<path>` is open in another program, which keeps Windows from replacing it; close it or wait a
moment, then save again." Its facts are the path, the attempts, the error code and the time
waited; a widget gets the same text. A holder that opened the file without sharing reading refuses
the second hash as well (`EBUSY`): that counts as a refused try, and no rename follows a hash that
did not pass. The read of the file inside the lock waits the same way and ends in the same
refusal. Without the option, the Live Host's call sequence is unchanged.

### Save gate

- **Order**, as in the Live Host: size cap; the codec's strict check (a board is refused whatever
  `lint` says); `checkModel` with the `discoverModels` context, whose ERRORs refuse unless `lint`
  is `"warn"`. The widgets save with `"warn"`, as they do today; AI edits default to `"block"`.
- **A refusal** names the path and lists the findings sanitized (`gateRefusal`); its facts carry
  the same, `path` and `diagnostics`, so a model-visible refusal's `structuredContent` states them
  too. A widget gets the validator's own words (`widgetMessage`).
- **A Wardley save stores `patchDSL(disk, parseDSL(text))`,** from the widget and from the text
  lane alike: the canvas exports canonical DSL, and a move plus a rename on a hand-written map
  otherwise changes 10 lines instead of 3 (measured 2026-12-03).
- **A stale widget save** gets the conflict result and the widgets' existing "Load their version"
  card. A server-side line merge (`mergeTexts` from `@designiq/live-client/text`, as the Live
  Host's `putContent` does, never for a board) is a follow-up.

## Tools

**Model-visible, notation-generic:**

| Tool                                                                                                                                                                                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_models(notation?, folder?, after?)`                                                                                                                                            | path, notation, name, a one-line summary, finding counts, by path; at most 200, then "+N more", the folders the rest lies in and the `after` that continues the list ([Model lists](#model-lists))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `get_outline(path, view?)`                                                                                                                                                           | the model as compact text in one grammar: bpmn-cli's `show` lines for BPMN, a renderer over `extractModelGraph` and `deriveView` for the others, a compact grid for DMN, the section tree for Markdown (a new `markdownSections` scanner). Views: `element` (for Wardley and Event Storming also that element's own DSL line or lines, decided 2026-12-04), `around`/`depth`, `scope`, `find`, `rules` (DMN, a range), `section` (Markdown, the text of one section per call, paged at 8 KB, decided 2026-12-04). No geometry, except Wardley's evolution and visibility, which overview outlines spell `evo 0.62 vis 0.40`, not with the DSL's brackets: there they are the strategy; and the coordinates on an element's own DSL line in `view: "element"` (Wardley, Event Storming). Every result has a budget ([Outline budget](#outline-budget)) |
| `validate(path?)`                                                                                                                                                                    | `checkModel` plus the DMN tests (the validator's `--decisions`), sanitized and capped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `create_model(path, title)`                                                                                                                                                          | a new model from `TEMPLATES` (all nine notations)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `import_model(source, path?, withTests?)`                                                                                                                                            | a model file from anywhere on the computer, by the absolute path the user copied, into the models folder under a free name, never over a file; answers the outline, never the text ([Import](#import))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `edit_text(path, find, replace, baseVersion?)`                                                                                                                                       | the text lane for Wardley, Event Storming and Markdown (accepted 2026-12-03); [Text lane](#text-lane)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `edit_model(path, ops[], dryRun?, baseVersion?, lint?)`                                                                                                                              | the op lane for the structured notations, with `describe_operations(notation)` and, per engine, `layout_model`; [Op lane](#op-lane)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `withdraw_dry_run(path)`                                                                                                                                                             | drops the last dry run on a model the user said no to: modelers stop marking it (2026-12-25); the file is not touched ([Agent records](#agent-records))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `simulate_decision`, `analyze_decision`, `run_decision_tests`                                                                                                                        | DMN, read and try a decision (`edit_model` changes it from phase 2); [DMN in phase 1](#dmn-in-phase-1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `use_folder(path)`, `whereami()`, `init_content_repo(…)`                                                                                                                             | the folder ([Content contract](#content-contract), [Folder detection](#folder-detection))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `open_modeler`, `open_decision_modeler`, `open_wardley_modeler`, `open_team_topology_modeler`, `open_event_storming_modeler`, `open_context_map_modeler`, `open_value_chain_modeler` | one per notation a modeler opens, named by `mcpAppToolName`; all seven name the one modeler widget, which opens the model in its notation's engine (2026-12-13, [Widget changes](#widget-changes) 12); the result is one header line and a hint, never the text ([Open hint](#open-hint))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `modeler_state(ids?)`                                                                                                                                                                | the `mcpb` kind's only (2026-12-11): which model each modeler shows now, by the modeler ids the open results name, or without ids the five whose model changed most recently on this computer; paths, ids, times and folders only ([Open hint](#open-hint)); a folder that is gone is named as gone (2026-12-13)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

There is no `view: "source"` on any tool.

**Layout modes.** `layout_model(path, mode)` takes one of three modes, and each makes the same
promise in every notation that has it: `tidy` keeps the drawing and removes overlaps (BPMN's
also small gaps); `redraw` draws the whole diagram anew, so ids survive and positions do not; `repair`
moves no node that has a place: it only draws what has none and re-routes, re-seats or turns what
links nodes (a board's repair turns every arrow to the sides its ends face). A notation's engine
says which modes it has (BPMN: `tidy` and `redraw`; DMN, on its requirements diagram: all three);
`describe_operations` lists them with these promises (`LAYOUT_PROMISES` of
`@designiq/model-engines`), and a mode the notation does not have is refused as
`layout-model/mode`, naming the modes it has. The tool's description names the three
promises once, so an engine that lands changes no description but its list of notations.

**Annotations.** Every tool, the app-only ones included, has a `title` and explicit
`readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` (false: the user's own
disk, nothing outside), as a connector directory's review reads them. A tool that only reads is
`readOnlyHint: true`. A tool that writes a file is `destructiveHint: true`: `edit_text`,
`edit_model`, `layout_model`, `save_model_content` and `save_decision_tests` replace a model's
bytes, and `create_model`, `import_model` and `init_content_repo`, which never write over a file
(so they are also idempotent: the same file imported again is "already imported"), still write to
the user's disk, as the modeler's `widget_create_model` does (not marked idempotent: its repeat is
refused). `use_folder` writes no file but changes the
folder later calls use, so it is neither; nor is `widget_modeler_moved` (2026-12-11), which writes
no file of the user's, only designIQ's own record of what a modeler shows, and is idempotent (the
same move again leaves what the modeler shows and its Back as they are; only its times move). The
`open_*` tools stay read-only although they write a modeler's record before they answer ([Open
hint](#open-hint)): that is designIQ's own state, as every call that resolves a folder writes the
recent folders, read-only tools included, never a file of the user's. `modeler_state`
(2026-12-11) only reads those records, so it is a read. `test/server.test.ts` holds every
registered tool to this table.

### Model lists

`list_models` names at most 200 models (`LIST_MODELS_CAP` in `domain/model-list.ts`), the first
by path, and reads and validates only those. A typical row (a process in a subfolder, measured on
2026-12-06) is about 150 characters in the text and 200 in `structuredContent`, so 200 rows are
near 30,000 and 40,000 characters. Both stay below the 50,000 characters past which Claude Code
saves a tool's result to a file and hands Claude only the file's path, and below its default limit
of 25,000 tokens ([Claude Code MCP docs][doc-cc-mcp], checked 2026-12-06). A name and a summary
are cut to 120 characters each, but a path is as long as the disk allows, so the list also stops
before its rows would pass 40,000 characters as JSON (`LIST_MODELS_MAX_CHARS`; a row's text line
is always shorter). The answer's own strings count against the same 40,000, as JSON and as often as
the text or `structuredContent` repeats them: the root three times (the head line, the folder line
and the note on a root outside the client's), the repository's id, the models folder, the list's
`folder`, `after` and the reason the models folder is not read once each, and the last row's path
once more (it is `next`). The folders the "+N more" line names have 2,000 characters of their own
(`LIST_MORE_CHARS`), and the rest of an answer (its words, keys and counts) stays below 2,000, so
an answer of long paths stays below the 50,000 too. A list shows at least one model, though, so
that `after` always moves on: when those strings and its first row together pass about 46,000
characters (an `after` that long, or the long paths only Windows allows), the answer can pass the
50,000.

When it leaves models out, the head line says how many match and how many follow, and a line
after the rows says where the rest lies, how to continue and how to narrow the list:

```text
241 models in /work/shop (models folder "processes"); the first 200 by path:
- processes/a-000.owm (wardley) "Map 000": …
…
+41 more: 1 directly in the models folder, 10 in processes/sales, 30 in processes/support. Continue with after "processes/sales/s-049.owm" (the last path shown), or narrow the list with notation, or with folder (a folder inside the models folder, as these paths give it).
```

That line names at most 10 places (`LIST_MORE_FOLDERS`) and 2,000 characters of their folders:
the models directly in the list's folder first, then the folders one level below it, by path; the
others as "and N in M other folders" ("N in M folders" when the first folder's name alone is
longer). It offers `notation` only when the list holds every notation and its models are of more
than one, and `folder` only when a model left out lies in a folder below the list's folder: the
models of one notation directly in one folder are reached with `after` alone, and the line offers
nothing else.
`structuredContent` says `total`, `shown` and `more` on every answer, beside `modelsFolder` and the
`notation`, `folder` and `after` the list was narrowed to, and when models were left out `next`
(the `after` that lists them), `narrowWith` (`["notation", "folder"]`, or fewer), `moreIn`
(`[{folder, models, direct?}]`) and `moreElsewhere` (`{models, folders}`). The order by path, the
count of duplicates (of the whole models folder) and `refused` stay as they were.

`after` continues a list: the models after it by path, in the order the list has (the code point
order of the paths), so the last path a list showed lists the next ones, and every model is
reached however many lie in one folder. Any text is a place in that order, a path no model has
too; an empty one (`path/required`) and one with a control character (`path/invalid`, not echoed)
are refused before anything is read. `total` stays the count of every match, and the head line
says how many follow the place: "241 models in /work/shop (models folder "processes"); 41 of them
after processes/sales/s-049.owm:". A list that leaves models out shows at least one, so `after`
always moves on.

`folder` is repo-relative, as the paths in the answer are, and lies inside the models folder (or is
that folder); the list holds the models in it and in the folders below it, and a head line names
it ("60 models below processes/sales in …"). It is gated lexically, like a path, with the
[path gate](#path-gate)'s codes, before anything is read: empty (`path/required`), a control
character (`path/invalid`, not echoed), absolute, a Windows path included (`path/absolute`), a
backslash (`path/invalid`), `..` (`path/traversal`), a hidden, `.git` or `node_modules` segment or
an empty one (`path/hidden`), outside the models folder (`path/outside-models`, whose message
proposes the folder below the models folder and whose facts name it). A trailing `/` is dropped.
A refusal's facts carry the folder as given, and the folder line names the repository. A folder no
model lies in lists none.

### Outline budget

A `get_outline` result has a default budget (4 to 8 KB, fixed with the leak test), its version
line and the line naming its folder included: a summary first, then "+N more" with the view that
shows the rest (`element`, `find`, `rules` with a
range). Free text (BPMN names, BPMN documentation and text annotations, notes, rule annotations,
board notes, the label of a link with an id) is cut per item to about 120 characters, with a
pointer to `view: "element"`, in every view but `element`; a BPMN `find` hit included, whose label
the engine prints whole, and a property the BPMN engine shows on a node's line (a Zeebe job type,
a script, a form, an assignee). A Wardley or Event Storming link has no id, so no view opens it:
its label is cut at 120 characters in every view, an element's `view: "element"` included. A DMN
rule's FEEL cells are such text: its row cuts each at 120 characters, and `view: "element"` on the
rule shows each up to 1000, its cut note naming that bound and no other view (phase 2: an editing
engine rewrites a cell whole, so Claude sees it whole first). Every other part of a graph
outline's line (Wardley, Team Topology, Event Storming, Context Map, Value Chain, board) that a
file writes is cut at 120 characters in every view, `element` included: the id, the name (a
Wardley or Event Storming element's own DSL line in `view: "element"` shows it), what an element
sits on or in, a link's ends, the type and each free-text part of a detail, because a file the
schema model refuses can write any text where a kind word belongs (a Team Topology team's type, a
Value Chain element's or connection's type, a Context Map relationship's pattern, each of its
roles at 20 characters and its list of roles after eight, a board node's type). A detail built
from such parts is shown whole, so a long one of short parts keeps its last facts. An outline that
cut a text ends in a cut note that names what `view: "element"` shows further, never "more" of
every part, so it holds whichever part was cut: a graph outline's free text and a link's label up
to 1000 characters (a Wardley Map's or Event Storming board's note promises free text only and
says that no view shows more of a link's label), a DMN rule's cells and text, a BPMN element's
name, text or property on lines up to 1000 characters. A BPMN outline that cut only a vendor
attribute's name, which every view cuts, and a BPMN `view: "element"` that cut a line at 1000
characters say that no view shows more.
A DMN outline also reads the knowledge sources and business knowledge models with their knowledge
and authority requirements, names a requirement by its ends only, flags what the diagram does not
draw ("not drawn") and says once when a file has no diagram at all.

The budget exists because the user's rule is about volume as well as syntax, and derived text has
volume too: a Wardley outline is 189 % of the file's size, and a DMN table with hundreds of rules
gives tens of KB (design reports, 2026-12-03).

**Bounded file text, decided by the user on 2026-12-04:**

- **Markdown sections.** `view: "section"` shows the text of one Markdown section per call, paged
  at 8 KB. Each call is bounded; a model that pages through every section reads the whole
  document.
- **One element's DSL line.** `view: "element"` shows, for Wardley and Event Storming, that
  element's own DSL line or lines (for example `component Tea [0.63, 0.81]`, or
  `event Order Placed [620, 300]` with its canvas position), never the whole file, and they count
  toward the outline budget. This is where `edit_text` gets an exact `find` string without
  guessing. Overview outlines keep the `evo`/`vis` spelling.

The [CI tests](#ci-tests) exempt exactly these two views, and in them only the requested section
or line, from the leak test and the canary sweep.

### Text lane

`edit_text` replaces one exact, unique match. An ambiguous `find` is refused with the count and
the ids of the elements or sections it matched, no text. A `find` that matches nothing is refused
with the count 0 and the section or element scope it searched, never a nearest match; the success
report holds the derived changes only, not the lines before and after. Over repeated calls these
answers can confirm guessed text; that is not 1:1 flow and is accepted. Exact `find` strings come
from `view: "element"` (Wardley, Event Storming) and `view: "section"` (Markdown).

- **Wardley and Event Storming.** The server diffs `extractModelGraph` before and after and
  reports every element, edge and label the edit added, removed or renamed. It refuses a loss
  outside the replaced lines (an arrow that pointed at a renamed label, a duplicate name that
  becomes "X 2") and a new parse diagnostic. Both DSLs bind an arrow or a link by name to the
  first element that has it, so an edge's identity is the kind and name of each end: an untouched
  arrow that a rename would move to another element of the same name (a read model, a Wardley
  pipeline) is a loss too, and so is a pipeline whose component the edit renamed or removed.
- **Parse diagnostics.** They are needed because the validator checks these two notations only
  for "extract does not throw", which in practice never fails, and the Event Storming graph comes
  from designIQ's lenient reader. So the validator gains `wardley/parse` and
  `event-storming/parse` warnings (`parseDSLWithDiagnostics`), and `event-storming-dsl` becomes a
  runtime dependency where the guard runs.
- **Markdown** has no extractor: a `find` must lie in one section, and the edit is refused when
  it changes the heading tree outside that section or breaks a fence.
- This supersedes the design note's "no whole-file text, Wardley and Event Storming only through
  ops" for these three notations.

### Op lane

One `ModelEngine` per notation, registered by notation id like `DERIVERS`. Ops name ids or unique
names and neighbours, never coordinates, and a `move` beside a neighbour puts what it moves next to
it or is refused, naming what lies there; new ids are readable and deterministic, never nanoid. The
contract is code in the kit, `@miragon/modeler-operations` (its `src/core/contract.ts`; ADR 0011,
S1), which `@designiq/model-engines` builds on: an engine's `apply` and
`layout` take the text and answer an `EngineOutput` (the new text, a `ChangeReport` of lines, the
ids its operations declare) or throw an `EngineRefusal`; the gate makes it `Applied`. The host
loop is `changeModel` (`src/core/change.ts`), which BPMN runs on too: hash, apply, refuse added
ERRORs (unless `lint: "warn"`), read back, compare-and-set, re-apply up to three times unless
`baseVersion` is pinned. Around a registered engine the host runs the gate, `gatedApply`
(`src/core/gate.ts`): checkModel before and after, a structured notation's strict reader, the
safety net (the model graph changes by exactly the declared ids) and, for a JSON notation, a note
when the write drops fields. `editModel` and `layoutModel` take the registry as an argument. The
registry is the package's `./engines` entry, which only designIQ local imports: the Live Host does
not load it (`pnpm arch`). BPMN is bpmn-cli as in ADR 0009 (exactly pinned 0.10.0, core only, in a
worker thread) and came with phase 1. The Team Topology, Context Map, Value Chain, Board and DMN
engines came with phase 2 ([Phases](#phases)).

For a registered engine, `describe_operations` answers its catalog as text (`catalogText`, the
kit's `src/core/catalog.ts`: the ops table, kinds, placement words, id patterns, two examples, the
refusal codes and the layout modes) in designIQ local's tool words; BPMN keeps its own text. A
registered engine's report lines and refusals reach the model in its own words, never through the
BPMN rewrites of `engine-words.ts` (only a platform finding the gate lists gets its rule's fixed
message), and a refusal's structuredContent adds its `op` and, for the code `rule`, its `rule`. Every
text that names the notations `edit_model` changes (the server instructions, the three op tool
descriptions, the `.mcpb`'s long description, the guard's deny hints) takes them from the registry
(`EDIT_NOTATIONS`), and `apps/local/test/edit-notations.test.ts` holds the plugin's skill to it.
Every engine passes the engine kit (`test/engine-kit.ts`, the checks K1 to K18 of the
[phase 2 plan](local-designiq-phase-2.md#7-engine-kit)) in its own
`test/engine-kit-<notation>.test.ts`; `test/kit-collected.test.ts` fails when one is missing or
when a test file sits where the test script does not look. The kit has two halves: the checks an
engine passes on its own are the kit's `./conformance` (`@miragon/modeler-operations/conformance`:
`CONFORMANCE`, which takes the engine through host hooks, `KitHost`, and the toy engine, which
the suite's own tests run them on directly), and `test/engine-kit.ts` runs them through
designIQ's host (the gate, the AppError, the change loop, the worker) with the checks only that
host has; `test/engine-kit-toy.test.ts` runs that host on the toy and
`test/engine-kit-direct.test.ts` the engine checks on the four Miragon engines directly.

### DMN in phase 1

Decided 2026-12-03: Claude reads (the compact grid), simulates, analyzes and runs the tests; a
person edits, in the widget. The tools have the Live Host's names and shapes without the `xml`
dry-run argument, which would invite the model to send XML. The model sees a test suite only as
parsed cases in `run_decision_tests` results, never as YAML.

A decision the engine does not evaluate (`@designiq/decisions/feel-size`: a FEEL text it would
evaluate of more than 2,000 tokens or whose names alone take more steps than a file may, an
input's expression or label or a name a text reads of more than 2,000 characters, or texts that
cost one scenario more than 1,500,000 steps of FEEL) is refused by `simulate_decision`
(`decision/not-evaluated`, its `reason` in the facts) and by `run_decision_tests`
(`decision-tests/not-run`), both as `Refused: <path>: ` and the engine's words, which name the
text by its ids and say what makes it too large, never quoting it. `validate` reports its cases as
`decision/tests-not-run`, an ERROR with a fixed sentence.

In phase 2 Claude also changes a decision with `edit_model` (docs/local-designiq-phase-2.md, 4.5).
Each edit runs the decision's stored test cases before and after the change; one that would turn
red refuses the edit and its dry run alike (`dmn-edit/tests-would-fail`), naming the case and the
`accept` op to send. Claude sends it only after the user's yes, by the case's name or, for a name
two cases share, by its number. The case then stays red, and `validate` reports it as
`decision/test-failed`, until a person updates it in the widget's Checks panel; Claude never
writes an expected value. An op that writes a cell, a column's expression or allowed values, or a
literal expression of more than 2,000 FEEL tokens (or whose names alone take more steps of FEEL
than a file may) is refused (`dmn-edit/feel-too-long`), naming where it is and what makes it too
large, never quoting it, and so is a variable rename that would have to read such a text:
neither the checks nor the engine read one (`@designiq/decisions/feel-size`). A text over it the
file already holds is never parsed, and an edit next to it is applied. The texts one batch
parses (its cell checks before and after the change, a rename's, a removal's) share the steps of
FEEL a file may take, each parsed once: past them the checks stop and a note says so, and a
rename is refused.

The save gate runs the platform validator without the decision gate, which `validate` adds (the
decision analysis and the test cases), and a decision's `edit_model` and `layout_model` answer
says so on the gate's line: "save gate (without the decision analysis and the test cases, which
validate adds): 0 errors, 0 warnings", its structuredContent in `save.validateAdds`. A warning of
the analysis that the change added stands under "warnings the change added", outside the gate's
count, and `validate` reports it as `decision/<code>`; nothing runs the analysis again for the
line. A warning the engine words itself is not the analysis': a `disconnect` whose requirement
the decision's cells still read stands under "warnings the change added" as well, and `validate`
reports nothing for it. Every other notation's save gate checks what `validate` checks, and its
line keeps its words.

The same `edit_model` changes the requirements diagram (PR 11): it adds decisions, input data and
knowledge sources, `connect` joins two of them with the requirement dmn-js would draw between
them, `disconnect` and `remove` take requirements away, and an element a decision's cells still
read is not removed (`dmn-edit/still-read`) until the cells that read it go in the same batch. The
engine draws what an edit adds in the file's DMNDI as dmn-js would (a row below the element's first
reader, dmn-js's sizes and its routes, every requirement with its edge), so an element's `add` and
its `connect` go in one call, and adds no diagram to a file that has none or whose diagram draws
nothing: `layout_model` with `repair` draws it whole. DMN's layout modes are `tidy`, `redraw` and
`repair`; `repair` also routes again the edges that join what it draws, and it and `redraw` give a
requirement without an id one, so its edge can be drawn. They refuse a file with a decision
service, which this version does not draw.

### Import

`import_model(source, path?, withTests?, root?)` brings a model file from anywhere on the computer
into the models folder, in both kinds (decided 2026-12-05, D6(a)). It is the answer to a model file
the user attached to the chat: the instructions and the plugin's skill tell Claude never to read
or paste such a file but to ask the user for its path (Finder: right-click, hold Option, "Copy … as
Pathname"; Explorer: hold Shift, right-click, "Copy as path") and call `import_model`. The file's
text goes from the source to the store and nowhere else. An attachment's own text has reached the
model with the user's message already: the instructions keep it out of tool calls and lead to the
path, but they cannot take it back, and in Claude Desktop no hook holds Claude to them (whether it
asks for the path is unchecked, see [Pending checks](#pending-checks)). So the user docs tell the
user not to attach a model file but to paste its path.

The source, in this order (`src/domain/import-rules.ts`, `src/application/import.ts`):

1. An absolute path, once its quotes are gone and `~`, `$HOME` or `%USERPROFILE%` is expanded
   (`import/not-absolute`).
2. In no private place (`import/private-place`, decided 2026-12-06): no folder or file on the path
   whose name starts with `.` (`~/.ssh/x.bpmn`, `~/.claude/CLAUDE.md`, `~/notes/.drafts/a.md`,
   `~/.notes.md`), and nothing below `<home>/Library` or `<home>/AppData`, the first folder below
   the home folder, in any letter case and on every platform, so the rule is tested everywhere. The
   cloud drives a Mac keeps there are no private place, as the user's own files live in them and
   Finder's "Copy … as Pathname" gives these paths: iCloud Drive
   (`~/Library/Mobile Documents/com~apple~CloudDocs`), an app's folder in it, which is the
   `Documents` folder of the app's container
   (`~/Library/Mobile Documents/iCloud~md~obsidian/Documents` for Obsidian,
   `com~apple~Pages/Documents` for Pages), and the File Provider's folders
   (`~/Library/CloudStorage`: OneDrive, Dropbox, Google Drive, Box); a hidden folder or file in them
   still is one, and so is the rest of an app's container, which Finder does not show. A Windows
   path is read as Windows reads it: `\\?\C:\` and `\\.\C:\` are `C:\`, a drive's admin share
   `\\host\C$` is `C:\`, and a name's trailing dots and spaces go (`AppData.`). A network path to
   another share names a folder whose path on its computer is not known, so its folders are matched
   with the home folder's own names below its drive, as far as the share's path shows them:
   `\\localhost\Users\me\AppData\x.md` and `\\desktop-1\me\AppData\x.md` lie in AppData for the home
   folder `C:\Users\me`. A short name (`APPDAT~1`) only the disk knows; the real path the look finds
   is asked as well. The user decides: no yes in the chat lifts the rule, the user copies the file
   to another folder first, and the refusal says so. It is asked of the path as given, compared with
   the home folder as given and by its real path, before the disk is asked anything about the
   source, then of the real path the look finds, before anything is read, so a symbolic link in
   Downloads that leads into `~/.ssh` is refused too (`privatePlace` in `import-rules.ts`). A hard
   link is no link that leads anywhere: it is a second name of the file in the other folder, as a
   copy there is, which is the user's step the refusal asks for, and no look at a path finds a
   file's other names; it comes in. A source the look does not find is asked where it would lie, by
   the real path of the nearest folder on its path that is there, before it is "not found": a
   missing file behind a link into a private place, or spelled with a Windows short name
   (`APPDAT~1`), gets the refusal a file there gets, so the answer never says whether a file is
   there. A decision's test file lies in the source's folder; the real path of its own is asked as
   well, and its refusal points to `withTests: false`. The refusal names the source and the place,
   never the file's text; its facts are `segment` and `hidden`, or `place` (`Library`, `AppData`),
   and `resolved` when it is the real path that lies there. `hidden` is `folder` for a hidden folder
   on the path, `name` for the source's own hidden name as given, which the path alone does not tell
   a file or a folder ("a hidden file or folder"), and `file` or `folder` for the hidden name the
   real path ends in, as the look found it. A place a path leads into ("leads into the hidden
   folder", "leads into ~/Library") is worded the same for a file and a folder in it.
3. Something there (`import/not-found`); a folder is refused with a pointer to `use_folder`
   (`import/folder`).
4. A registered notation's extension, in any letter case, or `.xml`, on the path as given and on
   the file a link leads to; anything else is refused unread, with or without `path`
   (`import/not-a-model`), so a key, a document or designIQ's own state can never be copied in. A
   `.xml` needs a `path` ending in `.bpmn` or `.dmn` (`import/xml-needs-path`,
   `import/xml-target`); a `path` of another notation than the source's is refused
   (`import/notation-mismatch`).
5. A regular file: a named pipe, a device or a socket is refused before anything is opened
   (`import/not-a-file`). The read never blocks: the file is opened with `O_NONBLOCK` where the
   platform has it, the open descriptor is checked to be a regular file, and at most the size cap
   and one byte are read from it. The cap is the save path's `MAX_DOC_BYTES` (`import/too-large`).
   The read is of the file that was checked: the look at the path takes the identity (device and
   inode) of the real path's own entry, a link there not followed, and a descriptor whose `fstat`
   names another file is refused (`import/changed`), so a file another process renames over the
   path, or a link it re-points, between the look and the read is never copied in.
6. Outside this repository's own models folder, compared by the real path and without letter case
   where the file system ignores it, and no model of it under another name: a file with more than
   one name (a hard link) is compared by its identity with the models the listing has
   (`path/already-here`). A file in another content repository
   is copied, with a note that `use_folder` works on it in place.
7. UTF-8 text: a UTF-16 byte order mark is refused with "save it as UTF-8" (`import/utf16`),
   bytes that are no UTF-8 and a NUL character too (`import/not-utf8`). A UTF-8 byte order mark
   and CRLF line ends are kept: the copy has the source's bytes. A board's copy is the exception:
   `store.create` writes the save gate's canonical text, as the board's reader writes every board
   (one line per element, keys in order, LF line ends), so a board with CRLF line ends, spaces or
   another key order comes in with other bytes (`normalized` in the answer), and "the same text"
   below means the same board in that form (`writtenText` in `import-rules.ts`).

The target is gated exactly as `create_model`'s (the models folder, the path gate, the names a
checkout on Windows cannot hold). Its name is checked before the disk is asked whether anything
lies at the target (`store.version` with `create`), because on Windows `a:b.bpmn` names a file on
drive A: and `con.bpmn` a device (found by the first run on `windows-latest`). An explicit `path`
that exists is refused (`path/exists`, its
facts say whether it holds the same text), and so is one that would give a second model of the
notation the same file name (`import/same-name`). Without `path` the target is
`<models>/<source name>`, the extension in the registry's spelling: the same text there is
"already imported" and nothing is written; otherwise the stem gets `-2` to `-99`, passing over a
name that another model of the notation has anywhere in the models folder, a test file a
decision would bring along and a name taken between the look and the create: a link that leads
nowhere, or the same file imported twice at once by a client's retry, which is then "already
imported". Past `-99` the import is refused (`import/no-free-name`). A `.dmn` brings its sibling
`<stem>.tests.yaml` along (`withTests`, default true), held to the same reading, renamed with the
model and written through `createTests`; one that cannot come refuses the import, with a pointer
to `withTests: false`.

The file is created with the save gate's lint `"warn"` (`store.create(..., { lint: "warn" })`): a
legacy file with validator ERRORs lands, and the answer reports them sanitized and says the
modeler may not open it until they are fixed; a board its strict reader refuses is still refused.

The answer: "Imported `<source>` as `<path>` in `<root>` (`<notation>`): N errors, M warnings",
the sanitized findings, the test file that came along, the note on another content repository,
the open hint per kind (the `mcpb` kind's modeler; in the `plugin` kind, the desktop extension),
the folder line when rule e chose the folder, and the outline within the [outline
budget](#outline-budget). `structuredContent` states every fact of the text (`source`, `path`,
`root`, `repo`, `notation`, `renamed`, `alreadyImported`, `normalized`, `taken`, `errors`, `warnings`,
`diagnostics`, `tests`, `otherRepo`, `via`, `open`, `outline`), and a refusal carries its facts.
Without a folder the answer is the start answer: the designIQ workspace is never made here. The
log names the source and the target, nothing else of the file. The canary sweep holds it to the
hard rule: canaries in a BPMN comment and its DI, in a Wardley note and an Event Storming name
past the per-item cut, in their comments, in a JSON notation that does not parse, in a refused
non-model source, in a refused UTF-16 source and in a model file refused in a private place
(`~/.claude/notes.md`, `~/Library/Preferences/x.bpmn`) never reach a model-visible result or the
log.

### Open hint

The result starts "Opened `<path>` (Wardley, N lines)." and then:

- in the `mcpb` kind with the UI capability declared, "The modeler shows beside the chat if this
  app renders MCP Apps. If the user sees no modeler, say so; never read or print the file
  yourself.";
- in the `mcpb` kind without it, that the modeler may not show;
- in the `mcpb` kind started without its modeler widget file (`no-widget`), "No modeler can show:
  this designIQ server was started without its modeler widget file. Tell the user; never read or
  print the file yourself.";
- in the `plugin` kind, which has no app-only tools ([Registration and the
  kind](#registration-and-the-kind)), that no modeler will show here and the user should open the
  model in Claude Desktop with the designIQ local desktop extension.

In the `mcpb` kind the hint is also worded by the connection, which the client's name in
`initialize` names (`whereami` shows it). Claude Desktop runs a tool over a connection named
`local-agent-mode-*` in its unified Chat and in Cowork, and since Desktop 4.23118.0 in a new chat
too; the `claude-ai` connection then only reads the `ui://` resource. Reports differ on what
shows there:

- in a new chat the modeler shows from the user's next message on, never in the first turn
  ([claude-code#108122][cc108122], 2026-11-10);
- in a unified Chat or Cowork session that runs in the cloud it did not show at all
  ([claude-ai-mcp#1133][cam1133]), while a Cowork session on the same computer showed it.

The client's name does not tell these apart, so no hint says that the modeler cannot show. For
`local-agent-mode-*` the "may show" hint adds that, by reports, a new chat shows it only after the
user's next message and some unified Chat or Cowork sessions not at all, and tells Claude to ask
the user for any message and call the tool again then, and only if it still does not show to
suggest the Code tab or an incognito chat (the workaround of claude-code#108122: a second call in
the same turn does not help). A client named `claude-ai` or any other gets the plain hint. Until
2026-12-05 the hint told Claude for `local-agent-mode-*` that the modeler does not show over this
connection, which a new chat disproved from its second turn on.

All of it is inferred from reports and is to be worded again once a run per surface (classic
chat, incognito chat, Code tab, unified Chat, Cowork) has recorded whether the modeler shows, in
which turn, and which client name `whereami` shows there. The result's `structuredContent` states
it: `client` (the name), `connection` (`local-agent-mode`, `claude-ai` or `other`), `modeler`
(the state) and `mayShowAfterNextMessage`, besides the hint itself.

It answers the 2026-12-03 runs, where Claude claimed an open modeler and improvised. Verified:
self-test; Claude relayed the declared hint on the user's Mac (2026-12-04).

**The modeler id** (2026-12-11). Where a modeler may show (`may-show` and `may-not-show`: the
`mcpb` kind with the modeler widget file, the UI capability declared or not), the open names the
modeler it mounts. The text ends with one more line, after the folder line and the outside-roots
note:

```text
Modeler id: mdl-7KQ2ZX4WPA. The user can open other models in this modeler, so before you work on the model they have open, call modeler_state with this id.
```

`structuredContent` repeats it as `modelerId` and `modelerLine`, and `_meta["designiq/modeler"]`
carries the id beside `_meta["designiq/repo"]`; the text still starts with "Opened". The id is
`mdl-` and ten upper-case base32 characters (A to Z, 2 to 7), 50 random bits, one letter case so
that its record's file name is one name on APFS and NTFS; `@designiq/contracts/modeler` holds its
shape, the line, the `_meta` keys and `modelerIdOf` for designIQ local's writer (in both of the
host's server processes) and the widget's reader ([Structured content](#structured-content)). Each open names a new modeler, the same model
opened again too. Before it answers, the open writes the modeler's record
([Data at rest](#the-designiq-workspace-and-recent-folders)): the host mounts the modeler only
after the result, maybe in its other server process. The open names no id, and answers as before,
when that record cannot be written (one log line per process), in the `plugin` and `no-widget`
states, for a path a modeler does not keep (a control character, a line or paragraph separator,
U+2028 or U+2029, a backslash, a `..` or empty segment, more than 1,000 UTF-16 units), and in a
folder whose path holds a control character or a line or paragraph separator. These checks only
keep the server from naming an id next to such a name; the name itself could still forge one. The
header prints the path and the folder line and the outside-roots note the root, so a file or a
folder named `x` + line break + `Modeler id: mdl-AAAAAAAAAA. y` would put a Modeler line into
the text, the only one there, which `modelerIdOf` would take for the server's. So such a path or
root shows in the text as a JSON string, its line and paragraph separators and the control
characters JSON leaves as they are (DEL, C1) escaped too (2026-12-11), and no line of the text
starts inside a name. For `modelerIdOf` a line starts only at the start of a text or after a line
feed or a carriage return, never after U+2028 or U+2029, which JavaScript's `^` with the `m`
flag reads as line breaks (2026-12-12): `structuredContent` keeps `path` and `root` as they are,
and JSON leaves those two separators in a string as they are but escapes a line feed and a
carriage return, so no string inside a text that holds JSON (whole, in an array, behind a prefix
or cut short) starts a line. Of a text block that is a JSON object it reads only its
`modelerId`. The client's name, which the `local-agent-mode-*` hint quotes, comes from the host
itself. The widget reads the id since 2026-12-11 with `modelerIdOf`, from the text its host
passes on (the part a reload is expected to replay reliably), `structuredContent` and `_meta` alike, and asks
for its record before it opens anything when the result comes in time; a result that comes after the
tool input opened alone is asked for afterwards ([Widget changes](#widget-changes) 10).

**`modeler_state`** (2026-12-11), model-visible, `mcpb` kind only. The note on the Modeler line
names it: the user can open other models in a modeler, and after a chat reload a modeler shows the
model it showed last ([Widget changes](#widget-changes) 10), so an open result in the conversation
may name another model than the modeler shows. The modeler's own note on a switch reaches the
model only where the host passes `ui/update-model-context` on, which Claude Desktop is reported
not to do ([claude-ai-mcp#826][cam826]), so Claude asks the server, which reads the record the
modeler's own calls moved, fresh, in whichever of the host's two server processes answers.

- Input `{ids?}`, at most 20 ids of at most 40 characters each (the schema refuses more). With
  ids, one line per id in the order given, each id once. Without ids, or with an empty list, the
  five records changed most recently on this computer (by their file's mtime), from any
  conversation, under the header "The designIQ modelers whose model changed most recently on this
  computer, newest first, from any conversation (ask about this conversation's own by their
  ids):". When
  there is none it says "designIQ keeps no record of a modeler on this computer: none was opened
  here in the last 90 days, or none could be recorded.", and when the folder holds records but
  none can be read, "designIQ keeps records of modelers on this computer, but none of them can be
  read." (2026-12-11).
- One line per modeler, with since when it shows its model ("just now", "N min ago" below an
  hour, "N h ago" below 48 hours, then "N days ago"), by its last move, else its open. That is
  no measure of use (2026-12-12): an edit or a save touches no record, and a remount's first
  landing on the model the record shows writes none, so merely opening an old chat does not
  make its modelers the newest. So the line says "Shown since", not "Last used":

  ```text
  mdl-7KQ2ZX4WPA (BPMN 2.0) shows processes/billing.bpmn; it was opened with processes/order-to-cash.bpmn, and the user opened the other model since. Shown since 3 min ago. Folder: /Users/ana/designIQ
  mdl-H3NV5QWX2B (DMN) shows processes/credit-limit-check.dmn; it was opened with processes/order-to-cash.bpmn (BPMN 2.0), and the user opened the other model since. Shown since 1 min ago. Folder: /Users/ana/designIQ
  mdl-Q4RT2ZZ7KM (DMN) shows processes/credit-limit-check.dmn, the model it was opened with. Shown since 2 h ago. Folder: /Users/ana/designIQ
  mdl-K2M4PQ6RST (BPMN 2.0) shows processes/order-to-cash.bpmn, the model it was opened with just now; it may still be loading it. Folder: /Users/ana/designIQ
  mdl-BB2KQ7XWAA (Wardley Map) was opened with maps/tea.owm 5 min ago and has not shown a model since: it may not show in this client, so ask the user what they see. Folder: /Users/ana/designIQ
  mdl-ZZZZZZZZZZ is not known on this computer: it was opened on another computer, its record was removed as old, or the record cannot be read. Ask the user which model they mean.
  1 of the ids given is not a modeler id; an id looks like mdl-7KQ2ZX4WPA.
  ```

  The label after the id is the notation of the model the modeler shows; when the user opened a
  model of another notation in it, the one it was opened with stands beside that model (2026-12-13,
  [Widget changes](#widget-changes) 12): Claude reads what the modeler shows, never what the open
  tool it called suggests. A modeler that has not said what it shows since its open shows the
  model it was opened with,
  if anything. Below two minutes after the open (`LOADING_MS`, 2026-12-11) its line says it may
  still be loading it: its first word comes only once the host has mounted it, it has asked for
  its record (up to 5 s) and loaded the model, while Claude asks right after the open, as the
  Modeler line tells it, and should then work on that model rather than ask the user. From two
  minutes on, the line says that it may not show in this client and to ask the user what they
  see. A modeler whose record cannot be read (corrupt, too large, unreadable, written by a newer
  designIQ) is not known either, and so is one whose record was pruned (unused for 90 days, or
  among the oldest above 200 records). An argument is taken as the open result printed it: a
  stray space around it, one pair of quotes or backticks and the Modeler line's period after it
  are let go (`modelerIdArg`, 2026-12-11). One that is no modeler id then is counted ("2 of the
  ids given are not modeler ids; …"), never echoed. Every answer ends "Read a model with
  get_outline, passing its path and, as root, the folder its line names; never read or print a
  model file yourself." (2026-12-11): a modeler may be of another folder than the one
  `get_outline` finds by itself (an open with `root`, another conversation's modeler), and a path
  alone would read the model of that name there.

- A modeler whose folder holds no content repository any more (2026-12-13): its line names the
  folder in place of its "Folder:" part as "Its folder /Users/ana/designIQ/models no longer holds
  a designIQ content repository (renamed, moved or its designiq.yml removed), so do not pass it as
  root; ask the user where the model is now.", and the closing note becomes "Read a model with
  get_outline, passing its path and, as root, the folder its line names, unless the line says
  that folder is gone; never read or print a model file yourself." A stat of the record's folder
  decides, as for `widget_modeler_state`: one that failed otherwise than with `ENOENT` or
  `ENOTDIR` says "designIQ could not check its folder `<folder>` just now." instead. Until then
  the line named such a folder as any other and the note said to pass it as root; `get_outline`
  with it searched upward and, for a content repository nested in another, read the parent's
  model of the same path. The record is kept as it is.

- An id's line names a newer modeler of the same model (2026-12-11): the newest one opened with
  the same model of the same folder after this one last moved, when it shows another model
  (`newerOf`, among the 50 records changed most recently). A host that calls the open again on a
  chat reload instead of replaying its result (probe Q2 and Q3, [Pending
  checks](#pending-checks)) mounts such a modeler in this one's place while the conversation keeps
  this one's id, whose record names what the gone modeler showed last. The line then adds, before
  its folder: "Since then, mdl-… was opened with the same model in the same folder (1 min ago) and
  shows processes/order-to-cash.bpmn: if a chat reload opened it in this one's place, the user
  sees that, so ask the user which model they see." A modeler opened before this one's last move
  is no reload of it, one that shows the same model leaves no doubt, and a call without ids lists
  each modeler on its own line.
- `structuredContent` repeats the text and each row:
  `{text, listed: "ids" | "recent", modelers: [row], unknown, invalid}`, each row
  `{id, known: true, notation, label, openedNotation?, openedLabel?, root, folder?, opened, shows, reported, shownSince, newer?}`,
  with `notation` and `label` those of the model it shows, `openedNotation` and `openedLabel`
  those of the model it was opened with when they differ (2026-12-13), `folder` `"gone"` or
  `"unreadable"` when the line says so (2026-12-13),
  `shownSince` an ISO time, `reported` whether the modeler has said what it shows since the open and
  `newer` the newer modeler the line names, `{id, shows, openedAt}`. `text` (2026-12-11) is the
  answer's text whole, as `get_outline`'s: a client that hands the model `structuredContent`
  instead of the text ([Structured content](#structured-content)) keeps the header, each line's
  caveat and advice and the closing note.
- It reads the records (`ports/modelers.ts`) and stats each listed record's folder for its
  `designiq.yml` (2026-12-13; before, nothing else): no folder is resolved, no model file read and
  no `FolderState` changed. Annotations of a read.
- It is registered only in the `mcpb` kind with its records and a widget file found
  (`ServerDeps.modelers`; that kind always has its records and its widget, but with no widget
  file found every open says no modeler can show and names no id, 2026-12-12), after the
  `open_*` tools, and only then do the server instructions name it ([Guard hook](#guard-hook)). The `plugin` kind shows no
  modeler, and a twin there would read Claude Desktop's records, of the same user on the same
  computer, as its own.
- Claude may still skip it. Without ids, another chat's modeler can be the newest one; the header
  says so, and the instructions tell Claude to ask the user which modeler is meant, unless the
  user named the model (2026-12-12).

### App-only tools

`visibility: ["app"]`, widget key required, `mcpb` kind only: `get_model_content`,
`save_model_content`, `model_version`, and for a decision `get_decision_tests` and
`save_decision_tests` (they carry the YAML). Every app-only tool names the one modeler widget's
resource (2026-12-13; before, the first served widget's, the two decision tools the DMN
widget's). They take the Live Host's names and wire shapes, so
the widgets read both servers alike: `get_model_content` returns `LocalContentWire {repo, path,
content, baseVersion, next?}`, the Live Host's `ContentWire` without its `xml` alias and near the
size cap in parts (below); `save_model_content` returns `{ok: true, path, baseVersion, warnings,
errors?, omitted?}` or `{ok: false, conflict: true, path, currentContent?, baseVersion, message}`.
Spike 3's `text`, `version` and `currentVersion` are not kept. No model-visible tool has these
names, and no description points the model to them.

**Near the size cap.** An MCP SDK's stdio reader takes at most 10 MiB in one message and closes
the connection past it (`ReadBuffer`, `STDIO_DEFAULT_MAX_BUFFER_SIZE`: in
`@modelcontextprotocol/client` and `/server` 2.4.0, which designIQ local pins, and in
`@modelcontextprotocol/sdk` from 1.30.0 on, which a host may run). An app-only answer is JSON in
the text block of the JSON-RPC message, so a model's text in it is escaped twice: a quote takes 4
bytes, a newline 3, a control character 7. With the text twice (`content` and the `xml` alias),
the answer took 3.16 bytes on the wire per byte of a board near the cap, 2.78 of a value chain,
2.41 of a BPMN process and 2.27 of a decision table (measured 2026-12-08 on the engine-stall
test's models); the connection closed from a board of 3.3 MB on, a decision table of 4.6 MB.
With the text once a board still took 1.58 bytes per byte, more than 10 MiB from 6.6 MB on, and
base64 would take 4/3 of the cap, also past it. So:

- `get_model_content` answers the text in parts of at most 4 MiB on the wire
  (`CONTENT_PART_MAX_BYTES`, `apps/local/src/domain/content-parts.ts`): `next` says where the
  next part starts, in UTF-16 code units, and the widget asks for it with `from` and the first
  part's root id as `repo`; a part never ends between the two halves of a surrogate pair. The
  widget joins the parts (`readInParts` of `@designiq/mcp-kit`, which `bridge.ts` and the tests
  use); a part of another `baseVersion` than the first's means the file changed in between, and
  the read starts over, at most three times. A board of 7.6 MB comes in three parts, about 0.4 s
  on the test VM. A text that fits is one part without `next`, and the Live Host never sends one,
  so its answers are read in one call as before.
- A conflict carries `currentContent` only when the answer fits one part (`LocalSaveConflictWire`);
  otherwise the widget's save reads the file's text in parts (`core/ports.ts`) and hands the
  conflict card that text with its version. The test suite's conflict leaves out its YAML near the
  cap; the decision widget reloads the suite on a conflict and never reads it.
- A write's answer is never refused, since the write has landed: `save_model_content` and
  `save_decision_tests` keep the first entries of their lists (findings; uncovered rules, cases
  and coverage) while the answer fits 8 MiB and count the rest (`keepWithin`; `omitted` on the
  save's answer, which the modeler's findings show as "N more are not listed."). A process of
  3.2 MB with 27,982 findings had taken 9.91 MB and was reported failed after its save; it now
  takes 8.39 MB. `widget_create_model` is a write too.
- Any other app-only answer over 8 MiB (`APP_ANSWER_MAX_BYTES`) is refused in words
  (`answer/too-large`, `tooLarge` of `mcp/results.ts`): a decision's test suite of several
  megabytes, whose answer holds its YAML and its parsed cases, and the decision tools
  (`analyze_decision`, `run_decision_tests`, `simulate_decision`) when their answer would not fit:
  an analysis of a table near the cap with 600-character ids took 11.51 MB and closed the
  connection; it is refused in words. Such an answer is measured from its payload before it is
  built (`payloadAnswerBytes`, on `jsonBytes` of `@designiq/mcp-kit/json-bytes`, which counts the
  UTF-8 bytes JSON.stringify would write, once and escaped once more), and the count stops once
  it passes the limit, so the refusal says "more than 8.39 MB". Building the answer to measure it
  held its payload once more in one string: an analysis of 301 MB of JSON (issue #576, 6) killed
  the server (`FATAL ERROR: Zone Allocation failed`), one past what a string holds was answered
  "internal error". A save's answer is fitted with the same count (`fitsOneMessage`).
- A file above the cap (written outside designIQ) is refused at open and at `get_model_content`
  (`content/too-large`, `aboveCap` of `application/models.ts`), never loaded in parts: no save
  could bring it back.
- The server's own stdio reader takes a request of six times the cap and a MiB
  (`requestMaxBytes`): a save's text escaped once, every byte at most six (a control character).
  A save near the cap took 1.05 to 1.20 bytes per byte (9.6 MB for a board at the cap); a value
  chain whose names quote took 11.3 MB at 99 % of the cap, past the SDK's default, which closed
  the connection. The SDK's reader joins every chunk to all that came before and searches the
  whole for a newline, so its cost grows with the square of a request's bytes: a request of 48 MB
  held the server for 17.96 s (the longest ping 17.65 s, at load 12). stdin now reaches the
  transport through `LineReader` (`adapters/stdio/line-reader.ts`), which splits each chunk on its
  newlines and joins a line's chunks once, so the transport sees whole lines: the same request
  takes 0.36 s, the longest ping 0.17 s. A line past the limit is passed on at once, and the
  SDK's reader closes the connection on it, as before.
- A stored decision's view and analysis (`analyze_decision`, and the view every decision tool
  reads) run in the engines' worker thread (`DecisionReader`, `WorkerRunner.decisionView` and
  `decisionAnalysis`): on a table of 7.37 MB the analysis takes 2.4 s and the longest ping 14 ms,
  where it had held the server for 2.5 s. What still runs on the server's thread are the case
  runs: `simulate_decision`, `run_decision_tests` and `save_decision_tests` evaluate each case
  with the simulator, about 0.6 s per case near the cap, and the simulator loads inferno, which
  prints on stdout, so it stays out of the worker; the DMN edit's behaviour diff (PR 10) stays
  on the thread under its own budget.

The plugin kind registers no app-only tool and serves no modeler, so only the `mcpb` kind is
concerned. `apps/local/test/modeler-near-cap.test.ts` loads and saves a board (no designIQ local
modeler opens one yet, but its JSON lines are the densest in quotes the same tools carry), a value
chain, a decision table and the quoting value chain near the cap through the SDK's client, holds
every answer to its budget and prints the sizes, and pings the server while the reader takes a
request of 48 MB and while the Checks card analyses a table near the cap (G9); the engine-stall
test loads its board the same way.

Three more are the modeler's own "Open…" and "New …" (B2, 2026-12-06; the tree 2026-12-09), on
the same terms: the key, the app-only error policy, the `mcpb` kind only. They carry no file text;
they are app-only because the model has its own tools for them (`list_models`, `create_model`).
Their wire types live beside the others in `@designiq/contracts/live-host`, so a Live Host can
implement them later.

- `widget_list_models {widgetKey, repo, root?, exactRoot?, notation?, query?}` answers
  `WidgetListModelsWire {repo, root, models: [{path, notation, name}], more}`: the models of
  exactly that notation in the models folder, or of every notation when the call names none (the
  filter of the "Open…" tree), from the scan `list_models` reads (sorted by path, one per notation
  and stem, so the same duplicates rule), each with its own name (`null` when it
  has none or the file does not read: the gate refuses it, or the disk denies the read, as for a
  file of another user or one another program holds on Windows). A file that does not read
  never fails the listing; `list_models` lists it the same way, with `not readable: <code>`.
  With a `query`, only the models whose path or name holds every word of it, in any letter case
  and either Unicode composition (NFC on both sides, since macOS often stores a name
  decomposed): the rule the tree filters the rows at hand by. The answer holds at most 500 models
  (`WIDGET_LIST_CAP`), the first by path, and fewer when its JSON would pass 100,000 bytes
  (`WIDGET_LIST_MAX_BYTES`, UTF-8): where code execution is on, Claude Desktop hands a widget a
  pointer to a file instead of a tool result above about 150,000 characters
  ([MCP Apps troubleshooting][doc-apps-troubleshooting], checked 2026-12-06), and a path is as
  long as the disk allows.
  `more` counts the models that match and are left out, 0 when none are; the tree's filter then
  asks again with its text ([Widget changes](#widget-changes) 9). Each row costs a read of its
  file for the name; a model left out is read only when its path alone does not decide the
  query. Neither the query nor a name reaches the log.
- `widget_list_folder {widgetKey, repo, root?, exactRoot?, folder?}` answers
  `WidgetFolderWire {repo, root, folder, folders: [{path, models}], models, moreFolders, more, recent?}`
  (`models` as `widget_list_models` gives them): one folder of the models folder for the "Open…"
  tree, the models folder itself when the call names none. From the same scan as
  `widget_list_models` (one per notation and stem, no hidden or `node_modules` folder, which the
  scan never enters): the folders directly in it that hold models, by path, each with the count of
  models in it and below it, of every notation, then its own models of every notation by path,
  each with its name as above. A `folder` is gated as `list_models`' `folder` argument
  (`listFolder`: repo-relative, inside the models folder, no `..`, no hidden or `node_modules`
  segment, no backslash, no control character); one without models, or one that is gone, answers
  empty. A folder that gate would refuse is no entry but counts in `moreFolders` of the folder
  that holds it, once however many models lie in it (a backslash or a control character, a tab
  too, in a folder's name on a POSIX disk, a name like `C:stuff` in a models folder `.`): the
  tree then says "Type to filter", and the filter, which asks `widget_list_models` whenever an
  answer left something out, finds its models. A folder entry counts every model below it, one
  in such a folder too. The caps are `widget_list_models`' (500 rows, folders and models together, the folders
  first, and 100,000 bytes); `moreFolders` and `more` count what is left out, and a model past the
  row cap is counted unread. The widget asks it once per folder it opens, never for a folder no
  answer named. Since 2026-12-11 the models folder's answer (no `folder`; the models folder named
  as a `folder` gets none) also carries `recent?: WidgetModelWire[]`, Open…'s Recent ([Widget
  changes](#widget-changes) 11): the visits of the 50 records of this folder changed most
  recently (`RECENT_RECORDS`; a record counts when its root is this folder's, `sameRoot`, without
  case on macOS and Windows, and another folder's newer records never crowd them out), newest
  first by the time of each visit, each path once (`recentPaths` in
  `src/domain/modelers.ts`, its first 20 looked for), then only the ones the listing holds, in its
  spelling (the exact one first, then without case on macOS and Windows, so a case-sensitive
  volume's twin in another case never stands in) and with their names, at most six (`RECENT_MAX`).
  Their rows count into the 100,000 bytes first, so the folder's own rows give way to them and
  are counted in `moreFolders` and `more`; none, and the answer has no `recent`. Each Open… reads the records
  newest first until it has 50 of this folder's, at worst every record kept (the pruning leaves
  200 besides those changed within the hour), usually about 1 KB each and at most 256 KiB.
- `widget_create_model {widgetKey, repo, root?, notation, path, title?}` writes the starter text
  `create_model` writes, of any notation a modeler opens (New… offers all seven, the notation on
  screen chosen at first), gated exactly as `create_model` (the models folder, the path gate,
  [names Windows cannot hold](#path-gate), `O_EXCL`, never over a file nor with another model's
  file name), and answers
  `WidgetCreateModelWire {repo, path, version, notation, root}`. A write needs the root id the
  widget loaded from, as `save_model_content` does. Its log line names the path and the root
  only, never the title.

A `notation` the call names must be one a modeler opens: Markdown and the board are refused, in
the list as in a create (where it is required). A create whose path has another notation's
extension is refused (`path/wrong-notation`), as a read is.

Two more read and move a modeler's record (2026-12-11), on the same terms (the key first, the
app-only error policy, bound to the modeler widget's resource), in the `mcpb` kind of a
server that keeps the records (`ServerDeps.modelers`; the server always does in that kind). Like
the three above they have no Live Host implementation, but unlike those, whose wire types a Live
Host may implement later, they have no Live Host counterpart by design: the Live Host keeps no
modeler's state. Their wire types are in `@designiq/contracts/live-host`, marked designIQ local
only. They carry paths, a folder and its root id, never a file's text. The widget calls them
since 2026-12-11 ([Widget changes](#widget-changes) 10): the state before its first load, the
move after each landing on another model.

- `widget_modeler_state {widgetKey, modeler}` (annotations of a read) answers
  `WidgetModelerStateWire`: `{modeler, known: false}` when this computer keeps no readable record
  of that id or one whose folder holds no `designiq.yml` any more
  (renamed, moved, unmounted; a stat, 2026-12-12), whose read of the folder the open result names
  the server then refuses ([Widget changes](#widget-changes) 2 and 10). Since 2026-12-13 only a
  stat that finds nothing (`ENOENT`, `ENOTDIR`, a file where the folder was) counts as that: one
  that fails otherwise (`EACCES`, `EPERM`, `EIO`, `EMFILE`, `EBUSY`: a denial, a disk error, too
  many files open, a file another program holds) is refused as "widget_modeler_state: designIQ
  could not check this modeler's folder just now." (`modeler/folder-unreadable`), which the
  widget takes for no answer, as `modeler/busy` below; before, such a folder read as gone, and
  every read and save there said so. Else
  `{modeler, known: true, root, repo, notation, opened, shows, back}`: the folder's absolute path
  as the open call resolved it, its root id (`rootIdOf`, so a late open result can compare it with
  the canvas's `ContentWire.repo`), the notation of the model the open named, that model, the
  model the modeler showed last and its Back, newest first, of any notation a modeler opens. It
  reads the record fresh and resolves no folder, so it changes no `FolderState`. Until 2026-12-13
  it took the widget's notation and answered a record of another notation as unknown; one widget
  opens every notation now, so the call names none, and its input schema drops a stray
  `notation`. After the key it refuses a text that is no modeler id, in the move's words (check 3
  below), and a record it cannot read just now
  (the paragraph above): "widget_modeler_state: designIQ could not read this modeler's record on
  this computer just now." (`modeler/busy`), so the widget takes it for no answer, not for an
  unknown modeler.
- `widget_modeler_moved {widgetKey, modeler, notation, repo, path, via}`, `notation` that of the
  engine that shows `path` (2026-12-13; before, the widget's one notation), `via` one of `shown`
  (its first landing), `open` (Open…, a switch, New…) or `back` (the menu's Back), moves the
  record by `nextHistory` and answers the record it wrote, as `widget_modeler_state` would. Its
  annotations are `use_folder`'s (`readOnlyHint` and `destructiveHint` false, idempotent): it
  writes no file of the user's. The checks, in order, each a refusal that writes nothing:
  1. the widget key (`widget/key-required`, `widget/key-rotated`, `widget/key-mismatch`);
  2. a notation a modeler opens (`notation/no-modeler`);
  3. a modeler id: "Refused: that is not a modeler id (mdl- and ten characters A to Z or 2 to 7)."
     (`modeler/invalid-id`), so no other text becomes a file name;
  4. a path of that notation (`path/wrong-notation`), so no engine moves the record to another
     notation's file;
  5. a path a modeler keeps: "Refused: a modeler keeps no path with a control character, a line
     or paragraph separator, a backslash, a leading slash or an empty or .. segment, nor one longer
     than 1,000 characters." (`modeler/path-not-kept`, every rule of `keepablePath`);
  6. a record this computer keeps: "widget_modeler_moved: this computer knows no modeler with that
     id." (`modeler/unknown`); a modeler whose record is gone, unreadable or of another computer is
     never given a new one. A record that cannot be read just now is `modeler/not-kept` (below)
     instead, so the widget keeps the id;
  7. the root id the widget loaded from, as for every write (`folder/repo-required`,
     `folder/unknown-repo`; since 2026-12-13 `folder/gone` for a folder the id names that is gone
     since, `folder/unreadable` for one that could not be checked just now, item 2);
  8. that folder is the record's, compared without case on macOS and Windows: "widget_modeler_moved:
     this modeler shows models of another folder." (`modeler/other-folder`); a modeler never
     changes folder;
  9. the model is a file there, through the path gate (`model_version`'s read): "widget_modeler_moved:
     <path> is no model file in this folder." (`modeler/no-file`).

  Until 2026-12-13 a record of another notation than the move's was refused too ("that modeler
  opens another notation.", `modeler/other-notation`); a modeler now moves to a model of any
  notation it opens, and the record keeps it (schema 2).

  A record that cannot be written after the checks, or that is gone or unreadable by then, is
  "widget_modeler_moved: designIQ could not keep what this modeler shows on this computer."
  (`modeler/not-kept`, a code of designIQ local's own). The server log names why only for the
  first failed write of a process, so the text sends nobody there.

**Not registered:** the todo tools, `mint_ws_ticket`, release and git tools.

### Tool names

Claude Code names a plugin tool `mcp__plugin_<plugin>_<server>__<tool>` and drops a tool whose
full name exceeds 128 characters ([Claude Code MCP docs][doc-cc-mcp]). With plugin
`design-iq-local` and server `designiq-local` the longest is
`mcp__plugin_design-iq-local_designiq-local__open_event_storming_modeler` (71). No dots in names
([claude-code#104045][cc104045]). Tools are deferred behind ToolSearch, so every description names
designIQ, the notation and "modeler". `modeler_state`, the `mcpb` kind's only (2026-12-11), leads
with "designIQ modelers:", which the install dialog's manifest leaves out.

On per-notation tool names: `edit_process`'s description alone is 3,846 characters; nine
notations at that density cost 9 to 11 KB of op tables, against about 9 KB for the generic set
(inferred; the drafted `edit_model` description is 2,080 characters).

## Per notation

Every notation gets `list_models`, `get_outline`, `validate` and `create_model` in phase 1. What
differs:

| Notation       | Outline                                                                             | Widget in phase 1                | Claude edits                                        | A person edits                                                 |
| -------------- | ----------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------- | -------------------------------------------------------------- |
| BPMN           | bpmn-cli `show` lines                                                               | `open_modeler` (bpmn-js)         | `edit_model` (bpmn-cli), phase 1                    | in the widget                                                  |
| DMN            | compact grid, `rules` ranges; simulate, analyze, run tests                          | `open_decision_modeler` (dmn-js) | `edit_model`, phase 2 (a red case needs `accept`)   | in the widget, its test suite too                              |
| Wardley        | elements with evolution and visibility; one element's DSL line in `view: "element"` | `open_wardley_modeler`           | `edit_text`, phase 1; an op engine later            | in the widget                                                  |
| Team Topology  | graph outline; interactions name their two teams in words, a team its neighbours    | `open_team_topology_modeler`     | `edit_model`, phase 2 (pairs kept, no resize)       | in the widget                                                  |
| Event Storming | graph outline; one element's DSL line in `view: "element"`                          | `open_event_storming_modeler`    | `edit_text`, phase 1; an op engine later            | in the widget                                                  |
| Context Map    | graph outline                                                                       | `open_context_map_modeler`       | `edit_model`, phase 2 (the first engine)            | in the widget                                                  |
| Value Chain    | graph outline                                                                       | `open_value_chain_modeler`       | `edit_model`, phase 2                               | in the widget                                                  |
| Markdown       | section tree, one section's text per call, paged at 8 KB                            | none                             | `edit_text` per section, phase 1; Claude's own Edit | in any editor                                                  |
| Board          | graph outline                                                                       | none                             | `edit_model`, phase 2 (no `redraw`)                 | no designIQ editor (a text editor, checked only by `validate`) |

A Team Topology file names no ends for an interaction: it is a shape placed between the teams it
relates. The outline reads them from where it sits
(`@miragon/team-topologies-schema-model/interactions`, the extract's `extra.between`): an
interaction is seated when it overlaps exactly two teams (a team drawn around another one it
overlaps, such as a platform around its own teams, counts as none), and in a corridor when it
overlaps none and lies in the gap between the nearest team on each side within its own extent; in a
gap on both axes, the narrower one counts, and two gaps of the same width name no
pair. Its line names them in words, or says it is not seated on two teams:
`interaction int_platform_checkout x-as-a-service: team_platform provides to team_checkout`,
`collaboration between team_checkout and team_fraud` (the lower team of a stacked x-as-a-service
provides, as the renderer draws the glyph apex up). `view: "element"` on a team lists its neighbours the same way
(`uses x-as-a-service from team_platform (int_platform_checkout)`), and `view: "around"` walks from
a team through its interactions to the teams beyond. No coordinate is shown; the validator's
interaction WARNs (`team-topology/interaction-ends`, `-duplicate`, `-direction`) reach the model
with fixed messages and the outline's ids.

Claude changes a Team Topology with `edit_model` (phase 2, `@miragon/team-topologies-operations`):
teams, interactions, flows and annotations by id, `$alias` or unique name, never by coordinates. A
new team goes where its type belongs (the next column or lane, enabling left, complicated-subsystem
right, platform below), a new interaction is seated on its two teams, and every interaction keeps
the pair it connects: a change that would part one, a second interaction on a pair or an
x-as-a-service whose provider is not below is refused (`team-topology-edit/pair-broken`,
`pair-exists`, `direction`, `not-facing`), with an op to send instead where one would pass. A team
drawn around others keeps them: a new lane or column goes past them, and a change that would widen
the outer team or move it without them is refused (`team-topology-edit/grouping`), and so are `tidy`
and `redraw` on such a drawing, which a person arranges in the widget until the engine lays it out
whole. Only a `move` that names an inner team takes it out. No team
is resized, except a platform that widens to reach a stream-aligned team an x-as-a-service of the
same batch connects it to; a change that needs a resize is a person's, in the widget. A `move` puts
its elements next to the neighbour it names or is refused (`team-topology-edit/no-room`), naming
what lies there, as that would still lie between the two, and offering the first other side where
the move would pass as an op to send instead (as does an `add` whose hint finds no room); a move
into the place a team has already (the place an add next to the same neighbour gives it: both keep
one slot) changes nothing and its answer says only that. A note or a flow moves by the same rule on
purpose: a note moved below a team is about that team, and past a platform under it would sit next
to the platform.

## Widget changes

The local server serves one single-file widget, `mcp-app-local.html` (`LOCAL_WIDGET` of
`@designiq/mcp-kit/widgets`), with the engines of all seven notations a modeler opens, copied from
`apps/web/dist` at build time (2026-12-13, item 12). From 2026-12-03 (interview round 4) until
then it served the seven single-notation widgets the Live Host serves (`mcp-app.html`,
`mcp-app-dmn.html`, `mcp-app-<id>.html` for the five Miragon notations). Changes, all in
`apps/web/src/mcp-app` and `packages/contracts`:

1. **Boot.** `WidgetBootWire` gains optional `widgetKey` and `local`. The server injects them
   through the existing `"__DESIGNIQ_BOOT__"` replacement, in place of spike 3's meta tag, and
   `bridge.ts` adds the key to every call when it is present. The local boot has no `publicUrl`,
   which hides "Open in designIQ". An unreplaced marker would fall back to the sandbox origin, a
   dead link.
2. **`repo` and the root binding.** Today `wireApp` refuses tool input without `repo` ("Missing
   tool input (repo)"), and `repo` keys the newest-widget claim, the menu subtitle and deep links.
   In local mode the widget accepts input without it and adopts `ContentWire.repo` from its first
   read: an id the server maps to the canonical root, accepted only for roots this process has
   used that still hold a `designiq.yml`. The open result's `_meta` carries it too, as a bonus,
   since some hosts drop result `_meta`. The first read passes the open call's `root` through when
   the model gave one. Every read names a notation, and the server refuses a path of another one
   (`path/wrong-notation`): an engine that loaded another notation's file would autosave its own
   export over it. Since 2026-12-13 that is the notation of the path read (`modelerNotationOf`),
   the engine that will show it (item 12): the tool input's path, a conflict's re-read the open
   model's; before, the widget's one notation. When the host passes on a refused open result, the
   widget drops the load it started from the tool input, shows the refusal and saves nothing.
   Since 2026-12-11 a modeler whose open result names a modeler id with a record on this computer
   (item 10) reads first from the record's folder: its first read names the record's absolute
   path and no root id, and `bindRepo` is skipped. Whichever of the host's two server processes
   answers adopts that folder, while a root id would name one only the process that opened it has
   used. It names it as `exactRoot` (below; `root` until the review of 2026-12-12): the state call
   found its `designiq.yml`, and a folder that lost it in between (a checkout, say) is refused
   rather than searched upward to a parent folder's model of the same path, for the record's
   model and for the fallback to the tool input alike. Without a record the order is the one
   above: the load, then the root id of the result's `_meta`, since 2026-12-13 only for a result
   that names no folder (below). Since 2026-12-12 that load names
   the folder the open result names: `structuredContent.root`, else the root of the text's last
   `Folder:` line (`folderOf`, `@designiq/contracts/modeler`), which a replay of the text alone
   keeps. Before, it named none, and the view's process, which had never used a folder the model's
   process found by itself or a `use_folder` pinned there, detected its own: with two recent
   folders it refused the read. The read names that folder as `exactRoot` (`LocalAppCallArgs`), in
   place of the model's `root`, which it is the resolution of: the server reads that very folder
   while it holds a `designiq.yml` and refuses it otherwise (`folder/gone`, "The folder `<folder>`
   this model was opened in does not exist any more (renamed, moved or unmounted)" or "holds no
   designiq.yml any more; open the model again."), never searching upward as it does for `root`.
   A stat of that folder or its `designiq.yml` that fails otherwise than with `ENOENT` or `ENOTDIR`
   is no gone folder: a read by `exactRoot` or by a root id is refused as `folder/unreadable`
   ("designIQ could not read the folder `<folder>` just now (`<code>`); try again.", 2026-12-13),
   and Try again reads it again. The words say what helps: a denial (`EACCES`, `EPERM`, a macOS
   privacy setting say) says designIQ "is not allowed to read" the folder and names where the user
   allows it on a Mac, an error that passes (`EIO`, `EMFILE`, `ENFILE`, `EBUSY`, `EAGAIN`) asks for
   a retry as above, and any other (`ELOOP`, `ENAMETOOLONG`, `ESTALE`) asks to check that folder
   first (`unreadableWords`). Every later call names the root id, which maps back only to the
   folder this process read from, never searched upward, so no save, test suite, new model or
   move lands in a parent repository. Since 2026-12-13 one whose folder is gone since is refused
   in the words above (`folder/gone`, with the folder's path); before, it said "The modeler's
   folder `<id>` is not one this designIQ server has open now" (`folder/unknown-repo`), and an
   autosave retried that on its backoff without saying the folder was gone. An id of a root the
   process never used keeps that refusal.
   A folder renamed, moved, unmounted or without its `designiq.yml` since the open so opens a card,
   never a parent folder's model of the same name or one of the view process's own folder, which
   autosave would write over (2026-12-12). Open… asks by it too until a read named the root id. A
   tool input that opened alone before its result came (item 10, 5 s) names no folder unless the
   model passed `root`; when that read failed or landed from another folder, the result that comes
   later reads the input again from its folder, since 2026-12-13 with the model's `root` too: the
   folder the result names is the one the open resolved that root to, and a lone read by it climbs
   to a parent folder's `designiq.yml` once that folder lost its own, where the parent's model of
   the same path would stay and autosave there. Since 2026-12-13 a result that names a folder binds
   no `_meta` root id beside it: the exact read's landing adopts the root id its own process names
   that folder by. The bound id named a folder the view's process had never used, so after a read
   refused as `folder/gone` Try again asked by it and got `folder/unknown-repo` ("is not one this
   designIQ server has open now"), a card of another kind, and kept getting it once the folder was
   back. Try again now reads the folder exactly again: the same card while the folder is gone, the
   model once it is back. A result whose `Folder:` line a host cut keeps the bind, its only word on
   the folder.
3. **No live attempt, no todo card.** The `local` flag skips `tryLive` and the todo card outright,
   instead of relying on `isMissingTool` recognising the host's error for an unregistered tool
   (untested through Desktop's bridge). The sync line reads as autosave by design; today's copy
   ("Live co-editing is not available in this chat client", "each save lands in the shared
   document") is wrong for a local file.
4. **A change probe.** The widget has no polling and no reload on focus today: an AI edit reaches
   an open widget only as a conflict on its next save, or on a manual Reload. In local mode it
   polls `model_version` while visible and reloads on focus when clean; when dirty, the conflict
   card decides.
5. **"Ask the assistant"** sends the path and a sanitized one-line error and names `validate` and
   `get_outline`. The Live Host's asks Claude to "fix the file" and names `get_model_content`, which
   in local mode would push Claude towards a file it must not read; it follows the same rules of the
   path and the error (`liveHostAskText`), with the repository beside the path. It quotes the path only as it is, by
   the one rule of a quoted path (item 9, `quotablePath` in `core/local.ts`), and between backticks as the
   context lines do, ``validate (path `<path>`)``: the rule refuses the backtick, so nothing in a name
   ends the quote, whereas a double quote, which a name may hold, would have ended a quote in
   double quotes and let a crafted folder name add an instruction. A path that rule refuses is not
   written at all: the prompt says that the exact path cannot be quoted here and that
   `list_models` finds it, since a cleaned path would name no file. Its noun is that of the
   failing model's notation (2026-12-13). Its toast says where the request is, never that it was
   sent (2026-12-13, `askToast` in `core/feedback.ts`, `sendAsk` in `core/local.ts`): a chat
   client may send the message, ask the user to allow it or leave it in the message box, and may
   answer before the user decided. Without `isError`: "Your request is in the chat" ("If it waits
   in the message box, send it from there. A caution above it comes from your chat client: the
   request names the file and what went wrong, never what the file holds."; the Live Host's
   without the second sentence). With `isError`: "Your chat client did not take the request". No
   answer (the SDK's 60 s, a lost connection): "Your chat client has not answered" ("The request
   may still reach the chat. If it does not, open the file in an editor on your computer and fix
   it there."; the Live Host's names designIQ instead of an editor). Until then a request
   taken showed nothing, a refusal said "Your client refused the prompt" and no answer "Could not
   ask the assistant" with the raw error. It is the one `ui/message` a local modeler sends (item 9).
6. **Save reports.** A widget tells the model only ``User saved `<path>` in the modeler widget.``
   plus at most an outline diff, 1 KB in all (a bridge test enforces it), and, after the user
   opened or created another model in it, which path and folder it shows now (item 9). A path in
   a context line goes between backticks by the one rule of a quoted path (item 9), whole or not at all: a
   path that rule refuses, or one the line has no room for, gives "User saved a model in the
   modeler widget. Its exact path cannot be quoted here.", since a cleaned or a cut path would
   name another file. Such a line reaches the model only where the host passes
   `ui/update-model-context` on (item 9); since 2026-12-11 Claude learns which model a modeler
   shows from `modeler_state` ([Open hint](#open-hint)), and these lines stay a bonus.
7. **State cards name no designIQ app and no connector.** A load failure points to the assistant
   instead of "Open in designIQ", and the "No model received" card and its status line (no tool
   input within 8 s, or none with a path) ask the user to have the assistant open the model again
   instead of naming a connector in claude.ai, which designIQ local is not
   (`core/feedback.ts`, 2026-12-05).
8. **Export as PNG and SVG in the BPMN and DMN modelers** (D7(a), 2026-12-05), as the five
   Miragon modelers have them: the engines (`engines/bpmn.ts`, `engines/dmn.ts`) mount the SPA
   editors' menu content (`notations/bpmn-io-menu.ts`) when the chrome hands them a menu host,
   with the Keyboard shortcuts… dialog. BPMN's picture is bpmn-js's `saveSVG`, DMN's the DRD
   viewer's; in a decision table or a literal expression the two exports show disabled with "Open
   the DRD to export an image" (`ModelerMenuItem.disabled()`). The file goes through the widget's
   one download path, the host's download capability, else the toast that says the client cannot
   save files from the widget. No "Save a copy…", and nothing is written into the folder.
9. **Other models in the modeler** (B2, 2026-12-06), local mode only (`widgetPlan` in
   `core/local.ts`); the Live Host's widgets keep their menu and cards. The menu starts with
   "Open…" and "New <noun>…" (no New in a viewer), and both open one panel
   (`models-panel.ts`); Back follows them (item 11, 2026-12-11). "Open…" shows the models of
   every notation in the folder as a tree
   (`core/tree.ts`, the WAI-ARIA tree view: one flat list of treeitems with level, set size and
   place, `aria-activedescendant` on the tree and on the filter field, a combobox whose popup is
   the tree, so a screen reader hears the row Enter in the field chooses and what it does;
   2026-12-09): the models folder's `widget_list_folder` answer first, then the folders down to the
   open model, which show open with it marked "Open now" and active; any other folder is asked for
   when it first opens ("Loading…" under it meanwhile; a failed one closes again and the callout
   says why). Since 2026-12-11 the group "Recent" heads the tree while the filter is blank, and
   then its first row is the active one, with the list scrolled to its top (item 11). A folder
   row shows how many models it holds; a
   model row its notation's Lucide icon (the SPA's `notation-icon.tsx`, held to it by a test) and
   its name, else its file stem, with the file name where two models of a folder share a name, the
   path on hover and the notation's noun for screen readers. A row says beforehand what choosing it
   does (2026-12-11, a `.models-tag` after its name, from `ModelAction` in `core/tree.ts`, since
   2026-12-13 `current`, `switch` or `none`): the open model "Open now", and a Markdown document or
   a board "No modeler yet" (until 2026-12-11 "No modeler here"); a model of any of the seven
   notations a modeler opens says nothing and opens in place, in its notation's engine (item 12;
   from 2026-12-11 until then one of another notation said "Opens through Claude" and was handed to
   Claude, below). A Markdown document and a board do nothing, by click or key: no message, no
   save. While one is the active row, the line under the tree says "No designIQ modeler opens it
   yet. To work on it, ask Claude in the chat."; that line is the description (`aria-describedby`)
   of every such row, active or not, and shows while one is active, none on any other row. A click on
   a row scrolls it into view as the keys do, so the line that shows takes no row out of view. The
   open model does nothing either; the keys pass over these rows like any
   row, so none traps the focus. ↓/↑ in the filter field go into the tree; in it
   ↓/↑, → (open a folder, then its first row), ← (close it, else go to its folder), Home, End, Enter
   and Space (choose) and type-ahead work, and Escape closes the panel. A folder whose answer left
   rows out (the server's 500, or a folder the tree cannot open, which `widget_list_folder` counts
   in `moreFolders`) ends in "Showing `<shown>` of `<total>`. Type to filter." The filter
   narrows the rows at hand at once with the server's word rule (every word in the path or the name)
   and, once the typing pauses (250 ms), asks `widget_list_models` without a notation and with its
   text as the `query`: the matches show under their folders, every folder open, with "Showing …
   Type to filter." when the answer left matches out. The first match a modeler opens, in the
   tree's order, is active (2026-12-13; before, the first of the widget's notation, else the first
   of another), and Enter in the field chooses it. It asks nothing
   when every folder is in and none left rows out. Meanwhile it says "Searching the models in this folder…" while no row
   matches, and it shows only the newest request's answer; a failed request is asked again when its
   text is typed again, a cleared filter shows the folders again without a request (with the row
   that was active there), and a text typed while the models folder loads counts once it arrives.
   The filter text goes to the server only, never into the context line below, and neither does
   anything of the folders the tree opened. A model of another notation a designIQ modeler opens
   opens in place as one of the notation on screen does (2026-12-13): the widget swaps its engine
   once the read landed (item 12), and nothing goes to Claude but the context line below. From
   2026-12-11 until then it was handed to Claude: the widget saved, then sent one `ui/message` as
   the user, ``Open `<path>` in its designIQ modeler.``, and waited up to 600 s for the host's
   answer (`HAND_OFF_TIMEOUT_MS`), since a chat client may hold such a message for the user's
   approval or leave it in the message box; New… of another notation created the file, then
   handed it on the same way (`createThenHandOff`). That code is gone, so navigation sends no
   message at all, and "Ask the assistant to fix it" (item 5) is the one `ui/message` left in
   local mode. One rule decides whether a path may be quoted (`quotablePath` in `core/local.ts`),
   for "Ask the assistant" and the context lines alike, so the user approves exactly the text the
   model reads and a quoted path names the file: refused are a control, format (a bidi override or
   isolate, a zero-width character), surrogate, private-use or unassigned character, a line or
   paragraph separator, a character a reader does not see (`Default_Ignorable_Code_Point`: a
   variation selector, of which 256 could carry hidden bytes, a Hangul filler, the combining
   grapheme joiner, a Mongolian or Khmer one) and a backtick, and a path longer than 1,000
   characters. Ordinary names go as they are: a ZWNJ or a ZWJ alone between two letters or marks
   (Persian, Sinhala, Malayalam), a ZWJ between two pictographs (an emoji sequence; a VS16 or a
   skin tone may stand before it), and a VS15 or VS16 right after a pictograph or in a keycap (`1`
   U+FE0F U+20E3). A loop over the code points decides, no backtracking expression. A toast shows
   a path with a space for each refused character but the backtick (`promptPath` in
   `core/local.ts`), the joiners and selectors the rule takes as they are, and cuts it at 300
   characters, never inside one. The line for a row no modeler opens says Claude (2026-12-11):
   only Claude Desktop's manifest starts the `mcpb` kind, whose modelers alone have Open…, while
   the state cards and "Ask the assistant", which the Live Host's widgets share, keep "the
   assistant". "New <noun>…", with the noun of the model on screen (2026-12-13), asks for a name
   and a notation (a select of the seven a designIQ modeler opens, in the SPA's words such as
   "BPMN process", the notation on screen chosen; the heading follows it) and shows the
   path it makes: the open model's folder, with its extension when it is of the chosen notation,
   else that notation's first; a refusal of `widget_create_model` shows the server's message and
   keeps the name. A name that is taken (the file exists, also when another create came
   first, or another model of the notation has the stem) is refused in the form's own words,
   such as "`<path>` exists already. Choose another name.", and so is a folder link on the way
   that leads nowhere ("`<link>` on the way to `<path>` is a link that leads to no folder. Choose
   another folder or name.") and a folder on the way designIQ may not open or write to
   ("`<folder>` on the way to `<path>` is a folder designIQ may not write to. Choose another
   folder."): they name no tool, since the user sees none. A switch or a create first runs `flushNow`: when the canvas does not end
   saved (a conflict, no connection, a refused save) the model stays open with the reason, so no
   unsaved work is dropped. A test case the DMN Checks card holds unsaved (its name field open,
   or its save out) keeps the decision open too, before any flush, which could not save it
   (`WidgetExtras.unsaved`). A create flushes once more after the server wrote the file, since the
   canvas beside the form stays live meanwhile; when that save does not go through, the new file
   exists, the model stays open and the panel says both. Then it runs `lifecycle.load` on the
   other path and root, a new model of another notation too, in that notation's engine
   (2026-12-13). A switch claims the model as a newly opened widget does, so an older
   modeler higher up in the chat can take a model from a newer one; a local modeler that was
   taken over therefore says "This model is open in another modeler" and sends the user to the
   modeler in this chat that opened it last, never to "the newest widget". The claim rides on a
   `BroadcastChannel`, which in Claude Desktop is expected to deliver nothing between views (from
   a simulated host, where each view ran in an opaque-origin sandbox of its own, 2026-12-11;
   probe Q1 on Claude Desktop is pending). Where it delivers nothing, no modeler takes a model
   from another, so two of them, restored after a reload (item 10) or not, can show one model
   at once, and only the version every save sends (compare-and-set) protects the file: the
   later save of a stale canvas gets the conflict card. The widget sends one
   context line (or "created" for "opened"),
   ``The user opened `<path>` in the designIQ modeler, in the folder `<root>`.``,
   within the save report's 1 KB, the path and the folder each between backticks by the one rule
   of a quoted path or not at all: a path it refuses or has no room for reads "a model" and "Its
   exact path cannot be quoted here." follows, and a folder it refuses or the line has no room
   for after the path is left out. Never the file, its name or its title
   (`core/models-actions.ts` composes it, `switchReport`
   in `bridge.ts` writes it; a canary test drives the composition on the real lifecycle). It reaches the model only where the host passes `ui/update-model-context` on, which
   Claude Desktop is reported not to do ([claude-ai-mcp#826][cam826]; not checked here yet). So
   the line stays a bonus: since 2026-12-11 Claude asks `modeler_state` which model a modeler
   shows, as the open result's Modeler line and the `mcpb` kind's instructions tell it ([Open
   hint](#open-hint)), and the user docs say that Claude asks designIQ and, with two modelers,
   asks the user which unless the model was named. Until then they asked the user to name the model.
   - **The empty card.** `WidgetEngine.isEmpty?()` says when a model holds only
     `create_model`'s starter: in BPMN one unnamed none start event without a flow, in DMN one
     decision table with no rule and no named column (`engines/empty.ts`), in the five Miragon
     renderers an empty element list and an exported text that holds only the title: their
     element surfaces leave out Wardley's notes and attitudes and Event Storming's notes and
     drawings, which still count. The lifecycle then shows a card with the noun and how this
     engine adds a first element (`chrome/empty-card.ts`). It blocks nothing, takes no focus, is
     spoken once, goes away with the first edit and gives way to the state cards ("No model
     received" among them).
   - **A file that is gone.** The change probe reads a `null` version as the file gone, now
     also after a failed save, and says it once per change. The widget then shows the
     "`<Name>` is gone" card with "Open another model" and "New <noun>…", holds every save
     (`lifecycle.fileGone`) and makes the canvas inert. An unsaved change stays behind the card,
     which says that opening another model discards it; when the file comes back under its path,
     the card goes and a pending change is saved.
   - **After a chat reload** a modeler shows the model it showed last (item 10). Until
     2026-12-11 it showed the model it was opened with, not the one it switched to.
10. **A modeler remembers what it shows** (2026-12-11), local mode only. On a chat reload Claude
    is expected to replay the stored open result without calling the tool again, and only its
    text reliably (from reports and a simulated host; probes on Claude Desktop are pending); the
    open's text ends with the modeler id ([The modeler id](#open-hint)), and designIQ keeps a
    record of it on this computer ([App-only tools](#app-only-tools)).
    - **The open gate** (`core/open-gate.ts`). The tool input no longer loads at once: the gate
      holds it beside the open result. A result with an id opens at once; a result without one
      (none, or ids that disagree, which restore nothing) opens once the input is there; an input
      alone waits 5 s (`RESULT_GRACE_MS`, which covers a first open's 4 s wait for the roots and a
      cold second process), then opens alone. The first input after an open that had none joins
      it, a re-delivered one is ignored, and a refused open opens nothing, then or later. The
      booting card "Starting the modeler…" shows meanwhile, and the no-input card (8 s) waits
      while the gate holds; once it settled with nothing loaded, the card shows at once if the 8 s
      have passed, else at 8 s.
    - **The restore** (`core/restore.ts`). With an id, the widget asks `widget_modeler_state`,
      raced against 5 s (`STATE_TIMEOUT_MS`, also the SDK's timeout of the call). It names no
      notation (2026-12-13): the record's models may be of any notation a modeler opens, and each
      loads in its own notation's engine, so a restore may swap the engine twice (the record's
      model, then, when that cannot be opened, the tool input of another notation). A known record
      reads from the record's folder (item 2): when the record shows the model Claude opened, the
      tool input loads (a DMN scenario stays); otherwise the model it showed last, and when that
      read fails or the file no longer imports (changed outside the modeler; 2026-12-12), the
      tool input, and once that settled a toast "Could not reopen `<file>`" ("This modeler showed
      it last, but it cannot be opened now. It shows `<file>`, the model Claude opened here.").
      When the tool input cannot be loaded either, the toast keeps its first sentence and the
      load's card says why (2026-12-11), as any load of the tool input that fails. A record
      whose folder holds no `designiq.yml` any more (renamed, moved, unmounted) is unknown
      (2026-12-12). An unknown id, ids that disagree, a state call refused, failed or out of
      time, or no id: the tool input, read from the folder the open result names, exactly, in
      place of Claude's `root` (`exactRoot`, item 2, 2026-12-12), and the `_meta` root id only for
      a result that names no folder (2026-12-13; before, after the load in any case). That
      folder is never searched upward: one renamed or without its `designiq.yml` is refused, and
      the card says the folder is gone, at the open, for an input that joins it and on a late
      result, whatever the state call answered. No read opens, and autosaves over, a parent
      folder's model of the same name, nor one of a folder the view's process detected. Earlier
      that day a record whose folder was gone opened the tool input as delivered, which in the
      view's process meant its own detection. A state call refused,
      failed or out of time says nothing about the record, so that
      mount still writes its landings to the id, and the record follows what it shows instead
      of keeping an earlier mount's model for the next reload and for Claude (2026-12-12). A
      result that comes after an input opened alone restores only a clean canvas the user
      has not moved in this mount, with no draft beside it either (the DMN Checks card's unsaved
      test case, which holds a switch too; 2026-12-11), and a clean canvas that shows the
      record's model already from its folder loads nothing but writes it as `shown`, so
      `modeler_state` does not say that modeler may not show in this client (2026-12-12);
      otherwise it adopts the id when the canvas reads from the record's folder, and writes the
      model shown as an `open`. When the user moved in this mount before, the models the mount
      showed are written first, oldest first, as the `open`s they were, so the record keeps this
      mount's steps ahead of its own and Back walks them as it would without a record
      (2026-12-11). A load still in
      flight then (the user's own switch) decides once it lands, so the user's move reaches the
      record (2026-12-11). Since 2026-12-13 a late result with a record waits until no load runs
      (the lifecycle's `settled`), as one without a record does, before it decides: before, it read
      the record's model over a Try again still reading, whose outcome was dropped without a word.
      A Try again that failed gets the restore; one that landed on the record's model from its
      folder is written as `shown` and not read again. Such a late result binds no `_meta` root id,
      as one without a record that names a folder binds none: the record names the folder, and a bind would read the
      user's model again from a root id the view's process may never have used (item 2), while
      a canvas that holds work stays as it is (decided 2026-12-11). A late result without a
      record (no id, ids that disagree, a state call refused, failed or out of time, unknown)
      first waits until no load runs (the user's Try again; the lifecycle's `settled`), then
      reads a lone input that loaded nothing (its read failed: several recent folders in the
      view's process, say) or landed from another folder (the view's process detected one of its
      own: a root id other than the result's `_meta` one; for a result without one, since
      2026-12-13, other than the root id the view's process names that folder by, which the
      app-only `model_version` answers for `exactRoot`, so a canvas already read from it is not
      read and imported a second time, and a folder it refuses counts as another; a load that
      starts while that check runs, a Reload say, is waited for, and the check holds for the
      same model or none it landed on) again from the
      folder it names, exactly, as the open plans it without a record (2026-12-12; until
      2026-12-13 it bound the root id after it). Only over a canvas that holds no work and that
      the user has not moved; until 2026-12-13 also only for an input without Claude's `root`,
      which kept a lone read that climbed to a parent folder's model (item 2). Otherwise it binds
      the root id of a result that names no folder alone, and never into the input of a Try again
      still reading. A result that names a folder binds none (2026-12-13, item 2). Once the user moved in this mount, or
      with a draft beside the model shown, it binds nothing either, as a late result with a
      record: the bind would read the model shown again by a root id the view's process may never
      have used, which puts a card in place of the user's choice, and its load would drop the
      draft (2026-12-12).
    - **The writes** (`core/modeler-memory.ts`, on the lifecycle's `onLanded`). Each names the
      notation of the path it writes (2026-12-13), the mount's earlier models a late result writes
      too. The first landing
      of a mount writes `shown`; a later one writes only when its path changed, as the move it
      was (the origin line and a switch `open`, Back `back`, item 11). Reload, Try again, the change
      probe and a `bindRepo` reload land on the same path and write nothing. An id a late result
      adopts after the mount landed is owed one write: the next landing goes out on the same path
      too, so a late restore whose read failed and fell back to the model shown before tells the
      record, which named the model it could not read (2026-12-11). An id whose state call had
      no answer is followed without a record: the first landing writes `shown`, a late result's
      the model the canvas shows (2026-12-12). Writes go out one at a time
      and a failed one is dropped; a refusal that the record is not this modeler's ("knows no
      modeler with that id", "shows models of another folder", read from its words since an
      app-only failure carries no code) stops the writes for this mount. Without an id the widget
      keeps the same history by `nextHistory` for itself, so the origin line works the same. The
      context line of a switch (`switchReport`) stays.
    - **The origin line** (`core/origin.ts`, `chrome/origin.ts`). While the canvas shows another
      model than the one Claude opened (the record's `opened`, else the tool input's path), after
      a reload or after the user's own switch, a button under the menu button says "Claude opened
      `<file>` here" (the path when the model shown has the same file name, the whole path in its
      title, a corner-up-left icon, the description "Opens it in this modeler." for screen
      readers), spoken once. Its click moves the focus to the menu button, checks the file
      (`model_version`), and switches as Open… does: a gone file says "`<file>` is gone" ("It was
      moved, renamed or deleted since Claude opened it here.") and hides the line for the rest of
      the mount, a switch the canvas holds back says "Stayed on `<file>`" with the reason, and a
      switch a newer load overtook says nothing, as Back does (2026-12-12). A state
      card hides it ([chrome](mcp-app-widget-chrome.md) §3 has its place and size).
    - **What it does not cover.** A record lives on the computer that minted it, until an open
      after 90 days without a change prunes it (no read checks its age), and only while the host
      replays the same text: a chat on another
      computer, a pruned record, or a host that calls the open again (a new id) shows the model
      Claude opened, as before. Two views of one result share an id, and the last move wins. An
      edit not saved at the reload is gone, as before. Unchecked: probe Q2, Q3 and Q7
      ([Pending checks](#pending-checks)).
11. **Navigation like an editor** (2026-12-11), local mode only: the menu's Back
    (`core/models-actions.ts` `back`, `core/menu-model.ts`), a browser's Back without Forward over
    the models the modeler showed before, Open…'s Recent, the models shown recently in the
    folder, and the folders of the menu's path, each of which opens Open… at that folder.
    - **The entry.** Always there in local mode, after "Open…" and "New <noun>…" (after "Open…" in
      a viewer), so the menu keeps its shape: "Back to `<stem>`" with Lucide `arrow-left` and the
      model's path as its title, for the newest model of the modeler's `back`, or a disabled "Back"
      with the hint "No earlier model in this modeler" while it is empty. Under a decision card a
      Back that has a model to go to is disabled with "Decide on the open question first", as
      Open… is; an empty Back keeps its own hint. A plain menu item (no
      dialog), reached by the type-ahead's "b"; choosing it closes the menu and leaves the focus on
      the menu button. No keyboard chord: the host and the canvas may own Alt+Left and Cmd+[. The
      menu follows the memory (`core/modeler-memory.ts`): the record's `back` once the open result
      named an id designIQ keeps (item 10), else the widget's own history by the same
      `nextHistory`, so Back works without a record too, for this mount. The Live Host's widgets
      have none.
    - **The stack.** An open of another model (Open…, New…, the origin line) puts the model left on
      top, a Back to a model drops it and every newer entry, the model shown is never in it, and it
      holds at most 20 (`BACK_MAX`, the oldest goes). A restored modeler adopts the record's stack,
      so Back goes on where it was after a chat reload; a chat on another computer, a pruned record
      or none starts empty.
    - **Choosing it.** First the switch's save (`settle` in `core/switch.ts`: `flushNow`, and a
      draft beside the canvas holds it too). When that leaves anything unsaved, Back checks nothing
      and says "Stayed on `<file>`" with the switch's reason (`unsavedReason`, or the DMN Checks
      card's for its unsaved test case). Then `model_version` of each
      model on the stack, newest first, in the folder the canvas reads from: a `null` (the file is
      gone) is passed over, and so is a refusal of the path (another spelling of its name on macOS
      or Windows, which ignore case, or a folder there now; the bridge's `ToolRefusal`,
      2026-12-11); no answer at all (no connection, a timeout) counts as there (the read says what
      is wrong), so one Back asks at most 20 times. The first model there opens through
      `switchModel`, in its notation's engine (2026-12-13: Back crosses notations as Open… does),
      its landing written as `back` (`widget_modeler_moved`), so the record drops it
      and the newer entries, the ones passed over among them, and the switch report tells Claude
      its path only, as the origin line's does (Open… and New… name the folder too). Passed over: "Back
      went to `<file>`" ("`<file>` is gone: it was moved, renamed or deleted.", for two both names,
      for more the first and a count). None left: "No earlier model to go back to" ("The models
      this modeler showed before were moved, renamed or deleted."); the model stays, nothing is
      written and the stack is kept, since a file may come back. When the server refused every
      check and answered none as gone, the refusal is of the folder or the key (a server process
      that no longer knows the root id, a rotated widget key), which says nothing of the files:
      "Back did not go" with the server's own words, and the model stays (2026-12-12). Back's own load says it is a
      `back` as it starts (`SwitchHost.load`), as every load the user starts says how it came, so
      a model the user opens while Back's read runs is written as the `open` it is and Back says
      nothing over it (2026-12-11). A model the user opens while Back saves or checks (Open…, the
      origin line) wins too: Back gives up without a word once another load started or the canvas
      no longer shows the model it left (2026-12-11). A Back whose load shows a card leaves no
      `back` behind, so Try again lands as an `open`; work made meanwhile that does not save keeps
      the model, with "Stayed on". A second click while a Back runs does nothing.
    - **Recent** (2026-12-11, `core/tree.ts`, `models-panel.ts`). Open… heads its tree with the
      group "Recent" (Lucide `rotate-ccw-clock`, which Lucide also calls `history`; aria-label
      "Recent, `<n>` models", title "Models shown recently in this folder on this computer"):
      the models folder's `widget_list_folder` answer names up to six (`recent`, from the
      records' `visits`, [App-only tools](#app-only-tools)), and the group shows at most five,
      newest first, never the model the canvas shows, and no group when none is left. Its rows
      are keyed `recent:<path>`, apart from the same model's row in the tree, carry their
      folder relative to the models folder beside the name (muted mono, as a twin's file name;
      none for a model directly in the models folder),
      and choose as the tree's rows do: each opens in place, in its notation's engine
      (2026-12-13; before, one of another notation said "Opens through Claude" and was handed to
      Claude). When the group has
      rows, its first row is active and the list starts at its top, so Enter in the filter
      field opens the model shown most recently but the open one; otherwise the open model is
      active as before. The group folds and unfolds as a folder does (→, ←, Enter, Space, a
      click), on the client alone, and is open again on the next Open…; Home reaches it,
      type-ahead finds it by its name, and the filter narrows its models with the rest but shows
      no group while it holds text. Recent counts the folder's modelers on this computer (the
      50 whose model changed most recently), other chats' too and every notation a modeler
      opens: the user's own, paths only. A
      model of another folder never counts, nor one that is gone or no longer in the listing,
      and a chat on another computer, or a folder no modeler showed yet, shows none.
    - **The path's folders** (2026-12-11, `core/menu-model.ts` `menuHeader` and `pathFolders`,
      `chrome/menu.ts`, `models-panel.ts` `showOpen(at)`). The menu's header shows the model's
      repo-relative path, and in local mode its folders are menu items: link-styled buttons in
      the path's mono (`--link`, underlined on hover and focus), each named "Show the folder
      `<path>`" with its repo-relative folder and `aria-haspopup="dialog"` as Open…, in a group
      "Path"; the "/" between them is hidden from screen readers and the file name is muted
      text. They sit above the commands in the menu's roving focus (Home reaches the first, ↑
      from the first command the last, the type-ahead finds them by their own names), but the
      menu still opens on its first command.
      Choosing one closes the menu and opens Open… at that folder (`ChromeActions.models.openAt`):
      the models folder's answer, then the folders down to that one, which show open, with it
      the active row and scrolled into view; Recent stays above the tree. The models folder
      itself, or a folder outside it (a model Claude opened there), opens the tree at its top:
      no folder opens, and the first row is active, Recent's first when it has one. A folder the
      answers do not list (`core/tree.ts` `listsFolder`: each folder down to it named in the
      answer above) opens the tree at its top too, once the folders down to it have answered,
      with a line in the tree's callout: "The tree lists no model in `<path>`." when its own
      answer is empty (`widget_list_folder` answers a folder that is gone since, or holds no
      model the listing names, empty and without a refusal), or "`<path>` is not among the
      folders shown. Type to filter." when an answer above holds more than it lists and left it
      out. A folder whose request failed keeps the callout "Could not list the models in
      `<path>`: …" instead. A row the user made active meanwhile, by a key, a click or the
      filter, stays active. Nothing reaches Claude: the tree asks the app-only
      `widget_list_folder`, as Open… does. The folders are offered while Open… is, so a
      superseded modeler shows its path as text, and under a decision card they are disabled
      with "Decide on the open question first". The Live Host's widgets keep the path as text.
    - **What it does not cover.** No Forward and no chord yet. Two views of one result share one
      record, so their moves interleave in one stack (item 10: the last move wins).

12. **One widget for every modeler** (2026-12-13), local mode only. `apps/web` builds an eighth
    single-file widget, `mcp-app-local.html` (`localWidgetConfig` in `vite.widget.config.ts`, the
    template `apps/web/mcp-app-local.html`, the entry `src/mcp-app/local-main.ts`), with the
    engines of all seven notations a modeler opens. designIQ local serves it alone, as one `ui://`
    resource that the seven open tools and every app-only tool name; the Live Host keeps its seven
    widgets as they were (their CSS byte for byte, 0 computed style differences, checked with
    `apps/web/test/widget-styles-chromium.ts` against the build before). It is what lets Open…,
    New…, Back and Recent open a model of another notation in place, without a message to Claude
    (item 9).
    - **Engines behind `import()`.** `local-kit.ts` (`LOCAL_SPECS`) maps each notation to its spec
      module (`specs/bpmn.ts`, `specs/dmn.ts`, `specs/miragon.ts`, which the Live Host's entries
      import statically). The single-file build inlines them all, but a module is evaluated only
      when a model of its notation loads first, so a BPMN model never evaluates dmn-js or a Miragon
      renderer; each sets `performance.mark("designiq:engine:<bpmn|dmn|miragon>")` when it is. The
      arch rule `local-widget-engines-load-lazily` turns a static import of a spec or an engine red
      (one would evaluate its engine at boot, with a green build), and
      `local-widget-carries-no-todos` keeps the todo card, its `ui/message` and the todo canvases
      out: designIQ local has no tracker.
    - **The engine follows the path.** `modelerNotationOf(path)` (`@designiq/mcp-kit/widgets`, the
      notation of its extension, within the seven) picks the engine for every load: the tool input,
      the record, an Open… row, Recent, Back, New… and the origin line. Nothing new goes over the
      wire, and every read names that notation, so the server's `path/wrong-notation` still keeps
      an engine from saving its export over another notation's file (item 2). The open tool's name
      decides nothing on the page.
    - **The swap** (`core/lifecycle.ts`, its optional deps `notationOf`, `prepare`, `nounOf` and
      `onUnmount`, which the Live Host's widgets pass none of). The status says "Loading <noun>…"
      with the incoming model's noun, and its engine module is prepared while the file is read.
      Once the read landed, the old engine goes and the new one mounts and imports. A read that
      fails, a refused path, a gone folder or an engine that cannot start ("The <label> modeler
      could not start", `LoadError` stage `engine`) keeps the old model on screen under its card,
      and nothing saves from the old canvas meanwhile. The card hides the menu with Open… and Back,
      so it offers Try again (or Ask the assistant to fix it) and "Open another model": the tree
      over the inert canvas in the card's place, as a gone file's card leads to, the model under
      the card in it too; a close without a choice brings the card back. A
      model of the notation on screen keeps its engine, as before. In headless Chromium a switch
      to another notation's small model took about 40 ms (median, 2026-12-13).
    - **The chrome follows the engine** (`WidgetChrome.setNotation`, [chrome](mcp-app-widget-chrome.md)
      §2.2): `#app[data-kind]` (bpmn, dmn, else miragon), the layout, the menu's header and its
      "New <noun>…", the empty and gone cards, the page title ("designIQ modeler", "designIQ
      decision modeler", "designIQ <label> modeler"), the Workshop chip (BPMN only), the Checks
      card (DMN only) and the legend (Team Topology, Context Map).
    - **CSS isolation as the SPA has it.** Every engine mounts into a `div.engine-host` of its own
      inside `#canvas` (`engines/host.ts`), bpmn-js and dmn-js into `#bpmn-io-canvas`, which
      `lib/bpmn-io-theme.css` names where it named `#canvas`; the build prefixes each renderer's
      sheet with its canvas class (`vendorCssScoping`, as `vite.config.ts` does for the SPA), and
      their `:root` tokens agree. Each notation computes the same style for every element under
      its host as its single widget does (the check below).
    - **Teardown in one order**: the extras (the Checks card, the legend, the Workshop chip), the
      composition's per-engine state, the engine, its host. Four leaks that one engine per page
      never showed were fixed first: dmn-js's decision tables left two `document` listeners per
      mount (`clear()` before `destroy()` now), a panel registered again kept a second keyboard
      handler, the legend's toggle and panel stayed, and the Checks card kept the last decision's
      findings. Ten rounds over the seven notations then grow no `document` or `window` listener,
      leave one element in `#canvas`, add no detached DOM node (5 before and after), and grow the
      heap's objects by 0.33 MB (2026-12-13; compiled code aside, which V8 adds as it tiers up).
    - **Size and speed** (2026-12-13, headless Chromium, the real server, the MCP Apps default
      CSP, a sandbox without the same origin): 3,582,012 bytes served (`LOCAL_WIDGET.budget`
      4,000,000; the DMN widget, the largest of the seven, is about 2.1 MB), DOMContentLoaded about
      395 ms against 195 ms, the first BPMN canvas 475 ms against 270 ms for `mcp-app.html` (+205
      ms, median of 9), a switch to another notation about 40 ms. By hand, not in CI:
      `apps/local/test/one-widget-chromium.ts` ([CI tests](#ci-tests)).
    - **What it does not cover.** The Live Host's widgets still open one notation each. Every view
      holds the whole bundle; a modeler opened again mounts it again. Unchecked: how long the
      first canvas takes in Claude Desktop ([Pending checks](#pending-checks)).

**Where a modeler opens** (2026-12-09) is the server's choice: the content of the `ui://`
resource's `resources/read` carries `_meta.ui.preferredDisplayMode: "fullscreen"`
(`apps/local/src/mcp/widgets.ts`), Claude's own extension, in neither the MCP Apps spec nor
ext-apps 2.0.4's types ([display modes][doc-display-modes], read 2026-12-09). Where the
conversation has Claude's side panel and it shows nothing else, Claude moves the view there once,
without a click, after the open call returned without an error; the view reports fullscreen there
and is compact below 600 px. A preference never opens full screen: the panel's title-bar buttons
do, and the widget's own button in the panel (Exit fullscreen) puts it back into the chat. Should
Claude mount the view anew for that move (unverified), the new mount finds the same modeler id in
the same result and shows the model the old one showed (item 10, 2026-12-11). The
listing, the URI's hash and the HTML stay as they were; the Live Host's widgets keep opening
inline. A probe on 2026-12-09 (the real server and HTML in Chromium, displayMode fullscreen) laid
out each of the seven widgets at 320, 400 and 560 px, without safe-area insets and with a left
inset of 24 px: in the side panel Claude reports an inset on the edge next to the conversation and
does not document its size. With that inset the document menu ran past the frame's right edge at
320 px; its width is now clamped between the insets as the popover's is (`chrome.css`, held by
`apps/web/test/browser/widget-side-panel.browser.test.ts`). With that fix no chrome, menu or panel
(Checks, Open…) leaves the frame and the page never scrolls sideways. Only the renderers' own
content does: a decision table wider than the frame in dmn-js's table container, and a Miragon
palette behind Tools, which the modeler shell lays out as one row that scrolls with its scrollbar
hidden below 760 px.

**Board and Markdown get no widget in phase 1.** The arch rules `widgets-carry-no-board` and
`widgets-draw-no-mermaid` forbid both in `apps/web/src/mcp-app`, and lifting them is a decision of
its own. A board would bring React, React Flow and yjs into the one widget (budget 4,000,000
bytes), and its model nodes mount the real editors several at once, where the widget mounts one
engine at a time; a read-only Markdown view with mermaid would add about 6 MB (inferred). Both
stay readable through `get_outline` and editable through `edit_text` (Markdown) or, from phase 2,
`edit_model` (board). Seven of nine notations have a modeler, all in the one widget (2026-12-13).
In phase 1 a board can be read, validated and created but not edited through designIQ local: it
has no widget and no engine, and the guard hook denies Claude's own tools on it. From phase 2
its engine (`@miragon/board-operations`, ADR 0011, S1) changes it: model nodes by a listed path,
notes, groups and arrows, `tidy` and `repair` but no `redraw`, since a board's arrangement is its
author's. A person still has no designIQ editor for a board here, only a text editor that
`validate` checks. A modeler's Open… lists a board or a Markdown document with "No modeler yet"
(2026-12-11), since a widget for either is the decision of its own above, still to be taken, and
says to ask Claude in the chat to work on it ([Widget changes](#widget-changes) 9).

## Code layout

**A new `apps/local`** (`@miragon/design-iq-local`, bin `designiq-local`; the design note's
`apps/local-mcp` is not used). `packages/mcp` stays as it is.

Growing `packages/mcp` would reuse its discovery and analyses and give existing
`designiq-mcp-server` users the widgets. It is rejected because:

- it breaks the package's published "read-only by construction" contract and its instructions;
- it adds write tools to its fly.io HTTP entry;
- it loads the validator, `@designiq/decisions`, bpmn-cli, ext-apps and several MB of widget HTML
  onto every CI and read-only user;
- it inverts the layering: a package would ship `apps/web` build output, where today an app
  composes packages with the web build;
- its root model (a bundled-example default, no upward search, no roots), its JSON graph results
  and its `list_todos` opt-in contradict the decisions of ADR 0010.

The cost of `apps/local` is a second stdio server that the docs must tell apart. Whether
`packages/mcp` later becomes a read-only mode of `designiq-local` is open.

**Not a separate repository** (the user leaned towards another app in this monorepo,
2026-12-03). The server reuses `@designiq/notations`, the validator, `@designiq/decisions`,
`@designiq/contracts` and the `apps/web` widget build, and follows designIQ's major and pins
(`wardley-dsl-pin.test.ts`); a separate repository would need all of them published and pinned
first.

**Moves before phase 1** (`no-app-to-app` forbids `apps/local` to import `apps/live-host`):

- **`packages/model-engines`** (new, DOM-free; decided 2026-12-03): the BPMN engine, moved from
  `apps/live-host/src/application/bpmn-edit.ts`, `bpmn-engine.ts` and `bpmn-engine-worker.ts` into
  `src/bpmn/`. The use-cases take the content I/O and the engine injected, and the `PutOutcome`
  and `SaveCheck` types from `@designiq/content-core`, so `.` starts no thread. The worker runner
  (`BpmnEngine`, which takes a `workerUrl` for a bundled worker entry) and the use-cases bound to
  one shared engine are the package's Node entry (`./node`). The engine registry is phase-1 work.
- **The content core** into `@designiq/content-core` (Node-only): the version token
  (`baseVersionOf`), the save gate's content checks in the order of the [write path](#write-path)
  (`sizeRefusal`, `contentGate`, `modelFindings`, refusals as data) and the atomic replace
  (`./replace`; `apps/local` adds fsync and a second hash before the rename as options). The path rules go into `@designiq/notations`: `./paths` (`modelPathRefusal`,
  `outsideModelsFolder`), `./content` (`modelFileRefusal`, `realInsideRefusal`) and
  `docCodecForPath` in `./codecs`. The lock, the compare-and-set on bytes and the checks that the
  bytes are kept have no Live Host counterpart and are phase-1 code in `apps/local`.
- **Decision tests with injected I/O** into `@designiq/decisions/sidecar`: the use-case of
  `get_decision_tests`, `run_decision_tests` and `save_decision_tests` (`storedTestsResult`,
  `runTestsFor`, `saveTestsFor`) runs through a `DecisionTestsStore` (`read`, `create`, `replace`
  on repo-relative paths) the host implements, so both servers answer in one wire shape. The Live
  Host's `decision-tests.ts` keeps its store over the live documents and its first-save write;
  `apps/local` implements one over the content core in phase 1.
- **The static half of `WIDGET_SPECS`** (notation, live, file, name, tool, title) into
  `@designiq/mcp-kit/widgets` (`MCP_APP_WIDGETS`), so both servers register the seven open tools
  from one list. Beside it since 2026-12-13: `MODELER_NOTATIONS` and `modelerNotationOf` (the
  notations a modeler opens, and a path's, for the server, the records and the widget alike) and
  `LOCAL_WIDGET` (designIQ local's one widget file and its budget, never in `WIDGET_FILES`, which
  the Live Host serves and counts its tools by).
- **`packages/mcp`'s pure path and cycle analyses** into `@designiq/notations` (`./graph`), so
  both stdio servers share one implementation.

The Live Host imports the moved modules and keeps its wiring and behaviour.

**The one widget** (2026-12-13, [Widget changes](#widget-changes) 12) is an `apps/web` build beside
the Live Host's seven: the template `mcp-app-local.html`, the entry `src/mcp-app/local-main.ts`
(`bootWidgetKit`), `local-kit.ts` (each notation's spec behind `import()`), `specs/` (the BPMN, DMN
and Miragon specs every entry shares, and `nouns.ts`), `engines/host.ts` (the engine's host) and
`local-styles.css`, built by `localWidgetConfig` in `vite.widget.config.ts`. `apps/local` copies
the built file and imports none of it.

**Engines move upstream later.** They start in designIQ so that real sessions can settle the op
vocabulary, then move to Miragon/modeler-suite one notation at a time and come back as exact pins,
as bpmn-cli did in ADR 0009, with `wardley-dsl-pin.test.ts` kept in lockstep (decided 2026-12-03).
Until then they can drift from upstream. Context Map's, the Board's, Value Chain's and Team Topology's
are back, as `@miragon/context-maps-operations`, `@miragon/board-operations`,
`@miragon/value-chain-operations` and `@miragon/team-topologies-operations` (ADR 0011, S1).

**stdout is the protocol.** Every reused module logs to stderr only. `@designiq/decisions` loads
lazily behind the validator's guard that sends `console.info` to stderr while it loads (inferno's
development build announces itself on stdout), or the bundle carries inferno's production build.
The bpmn-cli worker is bundled as its own entry.

## Distribution

- **npm `@miragon/design-iq-local`**, built with tsdown like `packages/mcp` (workspace packages
  inlined, declared npm dependencies external, JavaScript for Node 20 and later), with
  `apps/web/dist/mcp-app-local.html` (the one modeler widget; until 2026-12-13 the seven
  `mcp-app*.html`) copied in at build time. It joins release-please's extra-files,
  `publish-npm.yml` (`validator | mcp | local`) and `wardley-dsl-pin.test.ts`, and follows
  designIQ's major.
- **The plugin `design-iq-local`** is a new plugin in the Miragon/skills marketplace (decided
  2026-12-03). Its `.mcp.json` runs `npx -y @miragon/design-iq-local@5 --kind plugin`; it carries
  the guard hook and the skill. The existing `design-iq@miragon-agent-skills` plugin (the content
  repository's skills) is unchanged. The plugin needs Node 20 or later with `npx` on `PATH` in
  every terminal, IDE and Code-tab session; without it the server does not start, Claude Code
  reports a failed MCP server, and the guard hook cannot run ([Guard hook](#guard-hook)). The
  skill names the prerequisite. Spike 2's Python fallback probe is not carried over: the product
  server is Node only, and Cowork's local servers no longer run in its VM ([Folder
  detection](#folder-detection)).
- **The `.mcpb`** is a full esbuild bundle of the same package (spike 3's pattern: manifest 0.3,
  `node ${__dirname}/server/index.js --kind mcpb`, Node 20 or later, no `user_config`). It runs in
  Claude.app's own Node (verified 2026-12-04: Electron helper, Node 24.22.3, macOS arm64), so
  macOS users need no Node of their own. With the one modeler widget, bpmn-cli, the validator and
  the decisions package it is 3,475,595 bytes packed and 14.3 MB unpacked, its one `ui://`
  resource 3,582,012 bytes (2026-12-13). With the seven widgets, each of which inlined the chrome
  and the fonts of its own, it was 4,566,433 bytes packed and 16.2 MB unpacked, the largest
  resource (the DMN modeler) 2,123,929 bytes (2026-12-06; spike 3's was 413,670 bytes packed with
  the textarea widget). `mcpb-smoke` holds it to a budget: packed below 6,000,000 bytes, the
  `ui://` resource below `LOCAL_WIDGET.budget` (4,000,000; each of the seven below 2,500,000
  before), and the build stops when the staged widget, its boot literal included, reaches that
  budget ("mcp-app-local.html is N bytes, over its budget of 4,000,000"); the server serves such
  a file all the same and logs it. It is a release asset that users install themselves: the
  directory no longer accepts `.mcpb` submissions and wants local servers in plugins
  ([MCPB docs][doc-mcpb]), the one route reported not to render widgets ([claude-ai-mcp#274][cam274]).
- **The release asset** (decided 2026-12-05). Every whole-repo release `vX.Y.Z` carries
  `miragon-design.mcpb` and `miragon-design.mcpb.sha256` (`<sha256>  miragon-design.mcpb`),
  names without a version, so
  `https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb` stays one
  link, and a release that changes only the Live Host ships one too. Up to 5.20.0 the file was
  `design-iq-local.mcpb`; since 2026-12-10 it is named as Claude Desktop names the extension
  (Miragon Design), while the manifest's `name` stays `design-iq-local`, so a new file replaces
  an extension installed from an old one. The page for its users is
  `docs/designiq-local.md` (`/designiq-local` on the docs site), which the manifest names as
  `homepage` and `documentation`; `support` is the repository's issues, and there is no
  `privacy_policies` field (the server makes no service call; the page has a privacy section).
  `release-please.yml` builds it from the tag in job `mcpb`, without a token that writes and
  without a cache, twice with `SOURCE_DATE_EPOCH` at the tag commit's time, and both builds must
  give one sha256; the smoke test runs the bundle on Node 24 and Node 20. Job `mcpb-release`
  attaches both files and attests the `.mcpb`'s build provenance
  (`gh attestation verify miragon-design.mcpb --repo Miragon/design-iq`).
- **A reproducible pack.** mcpb's `packExtension` stamps the current time and the disk's modes on
  every entry, so one tag gave another sha256 per build. `build-mcpb.ts` packs the staging folder
  as the plugin zip does (fflate: sorted entries, mode 0644, level 9, one time, `SOURCE_DATE_EPOCH`'s
  in UTC or 1980-01-01 00:00), after mcpb's `validateManifest`, and reads the file back with
  mcpb's `unpackExtension` (`test/mcpb-pack.test.ts`).
- **The build's commit.** Test builds of one version could not be told apart, so the build
  stamps the commit into the bundle, a constant esbuild defines like the workers' file names
  (`DESIGNIQ_BUILD_COMMIT`, `buildStamp` in `scripts/build-files.ts`): seven hex digits of
  `HEAD` (always seven, so a shallow clone stamps what a full one does), `-dirty` when a tracked
  file had changes, `unknown` when git cannot name it (no git, no checkout of this repository
  such as a tarball, or git refusing the folder), which does not stop the build. The plugin zip
  ships the same server, so the same commit. `whereami` names it; run from source there is none,
  and the server runs no git, since it runs on the user's content folder. The release's checkout
  of the tag gives the commit (`test/build-commit.test.ts`; in CI and the release the smoke test
  holds the bundle to the checkout's `HEAD` and to a build with no tracked file changed, and a
  bundle left in `dist/` from an earlier commit only skips that check on a developer's machine).
- **Unsigned.** `mcpb sign` 2.1.2 writes bundles Desktop rejects ("Invalid comment length",
  [mcpb#278][mcpb278]), Desktop's verifier reports every bundle as unsigned ([mcpb#276][mcpb276]),
  and the `isDesktopExtensionSignatureRequired` policy therefore refuses every extension
  ([mcpb#305][mcpb305]). The `.sha256` and the provenance attestation say where the file comes
  from until an mcpb release fixes both; signing is a step of its own then.
- **No update check.** The server makes no network call, so it never learns of a newer release:
  `whereami` shows the version and the build's commit, and the docs page says how to update
  (open the newer file). An extension installed from a file never updates itself; one an
  organization uploads offers its updates to the members.
- **The manifest** sets no `compatibility.claude_desktop` (Desktop's versions were renumbered and
  a wrong floor blocks installs) and lists `darwin`, `win32` and `linux`; what Windows gets is
  [below](#windows).
- **The icon** is the Miragon app icon the web app shows (`apps/web/public/favicon.svg`),
  rasterized by `apps/local/scripts/icon.ts` (`@resvg/resvg-wasm`) at 512 pixels (`icon`) and at
  64, 128 and 256 (`icons`) into `apps/local/assets`. `test/icon.test.ts` renders them again and
  holds them to the SVG's sha256, so a changed favicon or a PNG edited by hand fails; the root
  `.gitattributes` marks the favicon `-text`, so a Windows checkout keeps its bytes. Nothing is
  drawn. The brand owners are to replace it with a designIQ app icon, vendored with
  `brand-assets.mjs` like the tokens.
- **CI.** `validate.yml` builds the `.mcpb` twice with the smoke test on Node 24 and 20
  (`local-mcpb`), opens that `.mcpb`'s seven modelers in the MCP Inspector's web client
  (`local-widget`), runs the `apps/local` suite on macOS (`local-macos`) and, on `windows-latest`
  with that `.mcpb`, the portable suite, the smoke test and the notations' and content-core's
  tests (`local-windows`). All four are advisory: not in `validate`'s needs until they have run
  green for a while. One gate skips their steps for a
  change that touches only what reaches neither: the docs, `deploy/`, the Live Host, the VS Code
  extension, Beluga, the other workflows and the Markdown at the root. Everything else runs
  them, so the widgets' imports from `apps/web/src/lib` and the example content the smoke test
  copies cannot slip past a list.
- **One name.** What the user sees is "Miragon Design" everywhere (`SERVER_TITLE`,
  `src/domain/names.ts`): the `.mcpb`'s `display_name`, `serverInfo.title` in both kinds,
  `whereami` and the plugin kind's open hint, which calls the `.mcpb` "the Miragon Design desktop
  extension", and the plugin's `displayName`. The ids stay: server `designiq-local` (so the tool
  names are unchanged), plugin and extension `design-iq-local`. Spike 3's server was named
  `designiq-desktop`, and `serverInfo.title` said "designIQ desktop" in the `mcpb` kind until
  2026-12-05 and "designIQ local" until 2026-12-09, when the product named the desktop extension
  Miragon Design.

### Windows

What Windows gets is what CI on `windows-latest` proves (`local-windows`, advisory, decision D13),
and that job is new: until it has run green, Windows is **a preview: CI runs the tools' tests there,
and the modelers on Windows are not checked yet.** The docs page, the README and the `.mcpb`'s
description say exactly that, and say "the tools work" only once a green run backs it. The manifest
lists `win32` (2026-12-05), so the checks below can run on the released file. `local-windows` runs
`test:portable` (folder, path gate, lock, create, write path, widget key, the two-process race,
models, both servers' sessions, places, recent folders, the modelers' records (2026-12-11), what
`modeler_state` tells Claude (2026-12-11), line endings, import, the modeler's list, tree and
create, `windows-*` and the smoke test on the `.mcpb`), the notations' and content-core's tests,
on Node 24, with the line endings as committed.
It leaves out the guard and plugin suites, which belong to the plugin kind and parse POSIX shells.
The win32 branches below are also tested on Linux with the platform and the path flavour
injected.

Before the job's first run, its suites ran with Windows' own Node (24.23.0, `node.exe` under Wine
10 on Linux, 2026-12-05): Windows' path module, drive letters, `USERPROFILE` and the working
directory as Windows gives them. That run found assertions that held on POSIX only (a working
directory of `/`, paths built into regular expressions, `isReplaceTemp` on a whole Windows path,
the `runAsWindows` loader on Windows itself) and the path gate refusing a Windows absolute path for
its backslashes; all are fixed. In the last run `test:portable`, with the Windows-only suites and
the `.mcpb` smoke, passed 176 of 196 tests (8 skipped); the 12 that failed need what Wine lacks: 7
create a symlink, 3 hold a file through PowerShell, and 2 start a server of their own, which under
Wine misses the loader hook that stands in for pnpm's symlinked `node_modules`. The notations
suite passed 258 of 262 (the other 4 create symlinks), content-core 21 of 24 (3 skipped). Wine
shows no NTFS sharing rules, 8.3 names, symlinks or PowerShell, so the job's first run on
`windows-latest` is what counts. That run (2026-12-05) passed 186 of the 196 tests of
`test:portable`, the PowerShell holders included (9 skipped). The one that failed found that
Windows' create of the lock followed a dangling symlink at the lock path and made its target;
the lock now opens no path where lstat finds something ([lock](#lock)).

What the code does on Windows:

- A model path is compared with `path.win32`: drive letters and names without regard to case,
  either separator (`outsideModelsFolder`, `insideFolder`), and the model guard canonicalizes
  with the native `realpath`.
- A rename another program refuses is tried again for about 1.6 s and then refused as
  `content/busy` ([compare-and-set](#compare-and-set)); a holder that denies reading as well makes
  the save's read and its second hash wait the same way and end in the same refusal. The widget
  key and the recent folders' state file wait too. A lock create Windows refuses counts as held,
  and when every create was refused and no lock file is there, the save is refused as
  `content/locked-out` (Controlled folder access, the folder's permissions) instead of blaming
  another designIQ process; the removals of a lock and of a takeover marker wait out a scan
  ([lock](#lock)). FAT's `EISDIR` and a temporary file a scan holds are handled on a create, and a
  temporary file left as a second link is removed at the next write ([path gate](#path-gate)).
- The widget key file gets no mode; the profile's access rights guard it ([widget
  key](#widget-key)).
- A create refuses the names Windows cannot hold, on every platform, `COM¹` to `LPT³`, `CONIN$` and
  `CONOUT$` included ([path gate](#path-gate)). A Windows absolute path (`C:\Users\...`) is refused
  as absolute, not for its backslashes.
- The models folder is judged by the native `realpath` when a repository opens or is set up, so a
  junction into `.git` that the JS `realpath` spells `.GIT` is refused (`modelsFolderRefusal` takes
  the realpath; the Live Host's calls are unchanged).
- A pasted path loses its quotes, `%USERPROFILE%` is the home folder, and the desktop app's fixed
  start folder is named as such and never searched upward from, so a `designiq.yml` in `AppData`
  does not decide the folder, also when the extension runs on the system Node
  ([designIQ workspace](#the-designiq-workspace-and-recent-folders)).
  `rootPath` reads a root URI with `fileURLToPath`, so the `C:\C:\…` of
  [claude-code#103692][cc103692] does not arise here; the tests prove it with Windows' reading of
  the URI on every platform.
- A file keeps its CRLF and BOM when a modeler saves LF; a JSON notation keeps its line ending but
  gets no BOM back ([bytes are kept](#bytes-are-kept)).

Pending: the first green run of `local-windows`, before the docs say the tools work on Windows;
then, on a real Windows machine, the checks W1 to W6 of the plan, before they promise the modelers
on Windows:

- **W1, install:** `Get-FileHash` against the `.sha256`, and the wording of the install dialog.
- **W2, runtime:** `whereami`'s node, `win32`, working directory and client lines.
- **W3, a start without a folder:** `%USERPROFILE%\designIQ` set up after one yes.
- **W4, the modelers:** in the classic chat, the incognito chat and the Code tab.
- **W5, an edit by Claude:** `edit_model` on a process, the BPMN worker on Windows.
- **W6, a file another program holds:** `content/busy` after about 2 s, a save after it is let go.

Reported and still open: the Windows bridge drops `ui.resourceUri` ([claude-ai-mcp#1069][cam1069]);
Windows Chat omits result `_meta` ([claude-ai-mcp#1384][cam1384]); local tool calls freeze while
the tab is hidden ([claude-code#93133][cc93133]). For the plugin kind, whether Claude Code spawns
`npx` (a `.cmd` shim on Windows) without a shell is untested; spike 2's `sh start.sh` launcher
failed there.

## Phases

**Before phase 1:** the moves of [Code layout](#code-layout).

**Phase 1** (about 2 to 3 weeks, inferred): `apps/local` with the plugin (server, guard hook,
skill) and the `.mcpb`; `list_models`, `get_outline`, `validate` and `create_model` for all nine
notations; the folder tools; DMN simulate, analyze and test; the seven modelers in local mode, in
one widget since 2026-12-13 ([Widget changes](#widget-changes)); `edit_model` for BPMN; `edit_text` for Wardley, Event
Storming and Markdown with the graph diff, the new parse warnings and `markdownSections`; the CI
tests below. It ends when the [pending checks](#pending-checks) have passed against its server.

**Phase 2** is done. It was planned here at about 3 to 4 weeks (inferred), and at about 43
developer days in [its plan](./local-designiq-phase-2.md), PR by PR, with the decisions of
2026-12-07. Claude now changes a model of every notation through designIQ local: `edit_model`,
`describe_operations` and `layout_model` for BPMN and for the op engines of Context Map, Board,
Value Chain, Team Topology and DMN (its tables, with the behaviour diff and `accept` against the
stored test cases, and its requirements diagram), `edit_text` for Wardley, Event Storming and
Markdown. The layout modes are `tidy`, `redraw` and the new `repair`, as each notation's catalog
names them; Team Topology gained its interaction warnings; the engines and their gate run in a
worker thread, the store's save gate and the outline ids of a large text in a second one. The
modelers ask Claude for its side panel (K3, unchecked), and a person sets a test case an accepted
edit turned red to today's result with one button in the decision modeler's Checks card. What
this section called a conformance kit is the engine kit (`packages/model-engines/test/engine-kit.ts`,
the checks K1 to K18 of the plan's section 7, renamed because `@miragon/modeler-api` has a
conformance kit of its own; the checks an engine passes on its own are now the kit's
`./conformance` of `@miragon/modeler-operations`, which `engine-kit.ts` runs through designIQ's host): one `engine-kit-<notation>.test.ts` per engine runs it over the
notation's template, every fixture the plan names for it, a CRLF copy and a synthetic text near
the size cap, whose timing (K13) holds through `kitBoundOn`. Two DMN fixtures the engine refuses
by design are its refusals instead: the DMN 1.2 file is K15's provocation of
`dmn-edit/unsupported`, and the decisions package's inline fixture `VERSAND` (a rule id twice,
which `dmn-moddle` drops) its provocation of `dmn-edit/lossy`. Its last gate, the checks N0 to N8
of the plan's section 9 against a build, is still open: what of N0 to N4 and N7 needs no Claude runs
by itself in the MCP Inspector, and the plan names what is left;
the [session check](#session-check) runs the tasks of N1 to N6 through the server without a host.

**Later:** the engines upstream; the Live Host gets the generic tools in a PR of its own once they
have proven themselves locally (decided 2026-12-03), which also decides whether its
`get_model_content` and `save_model_content` become app-only; Board and Markdown widgets as their
own decision; op engines for Wardley (`@miragon/wardley-transforms`) and Event Storming behind
`edit_model`, once the text lane has shown where find and replace falls short (the user called
dedicated op endpoints "spannend", exciting, for later; 2026-12-03).

### Phase 2: the pull requests

In the order they merged; "Plan" names the PR of the plan's section 5, or the section a PR outside
the split answers. PR 12 of the plan closes the phase: the kit over every fixture, this section,
ADR 0010's phases and the session check.

| Pull request                                                                                                                                           | Plan                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| [#504 docs(local): the plan of phase 2, Claude edits every notation](https://github.com/Miragon/design-iq/pull/504)                                    | the plan                     |
| [#505 feat(notations, validator, local): Team Topology interaction ends and warnings](https://github.com/Miragon/design-iq/pull/505)                   | PR 4                         |
| [#507 refactor(notations, live-client, decisions, local): the DMN read side an engine needs](https://github.com/Miragon/design-iq/pull/507)            | PR 5                         |
| [#506 refactor(model-engines): one change loop for every notation](https://github.com/Miragon/design-iq/pull/506)                                      | PR 1                         |
| [#510 feat(local): edit_model, describe_operations and layout_model through the engine registry](https://github.com/Miragon/design-iq/pull/510)        | PR 2                         |
| [#511 feat(model-engines, local): the Context Map engine](https://github.com/Miragon/design-iq/pull/511)                                               | PR 3                         |
| [#509 feat(model-engines): DMN cell checks](https://github.com/Miragon/design-iq/pull/509)                                                             | PR 9a                        |
| [#512 test(model-engines): K13 gives windows-latest 2.5 times the bound](https://github.com/Miragon/design-iq/pull/512)                                | section 7, K13               |
| [#513 feat(model-engines): the Value Chain layouter](https://github.com/Miragon/design-iq/pull/513)                                                    | PR 7a                        |
| [#515 feat(model-engines, local): the Board engine](https://github.com/Miragon/design-iq/pull/515)                                                     | PR 6                         |
| [#514 feat(model-engines): Team Topology arrangement and placement](https://github.com/Miragon/design-iq/pull/514)                                     | PR 8a                        |
| [#516 fix(model-engines): the Context Map tidy moves an element a bounded number of times](https://github.com/Miragon/design-iq/pull/516)              | section 5, tidy near the cap |
| [#519 feat(model-engines, local): the Team Topology engine](https://github.com/Miragon/design-iq/pull/519)                                             | PR 8b                        |
| [#517 feat(model-engines, local): the Value Chain engine](https://github.com/Miragon/design-iq/pull/517)                                               | PR 7b                        |
| [#518 feat(model-engines): DMN decision tables](https://github.com/Miragon/design-iq/pull/518)                                                         | PR 9b                        |
| [#524 feat(model-engines, local): the model engines run in a worker thread](https://github.com/Miragon/design-iq/pull/524)                             | section 5, worker fallback   |
| [#525 fix(model-engines): RectIndex bounds the work for large boxes](https://github.com/Miragon/design-iq/pull/525)                                    | section 5, tidy near the cap |
| [#523 fix(model-engines): a Team Topology redraw seats a widened platform under every column it serves](https://github.com/Miragon/design-iq/pull/523) | PR 8a, E19                   |
| [#526 feat(model-engines, local): DMN behaviour diff and accept](https://github.com/Miragon/design-iq/pull/526)                                        | PR 10                        |
| [#527 test: every test file's results reach the CI log](https://github.com/Miragon/design-iq/pull/527)                                                 | the gates of every PR        |
| [#528 perf(local): the outline ids of a change are read off the server thread](https://github.com/Miragon/design-iq/pull/528)                          | section 5, G9                |
| [#529 fix(local): a modeler loads a model near the size cap](https://github.com/Miragon/design-iq/pull/529)                                            | section 5, G9                |
| [#530 feat(model-engines): DMN requirements diagram](https://github.com/Miragon/design-iq/pull/530)                                                    | PR 11                        |
| [#533 fix(local): a create through a dangling folder link is refused in words](https://github.com/Miragon/design-iq/pull/533)                          | a review finding             |
| [#534 fix(local): every free-text field of a graph outline is cut](https://github.com/Miragon/design-iq/pull/534)                                      | a review finding             |
| [#536 fix(model-engines, local): the save gate line agrees with the warnings a change added](https://github.com/Miragon/design-iq/pull/536)            | the user guide's probe       |
| [#537 fix(model-engines): a move goes next to its neighbour or is refused in words](https://github.com/Miragon/design-iq/pull/537)                     | the user guide's probe       |
| [#538 feat(local): the modelers open in Claude's side panel](https://github.com/Miragon/design-iq/pull/538)                                            | the user, 2026-12-09         |
| [#539 feat(web): a person sets a failing test case to today's result in the decision modeler](https://github.com/Miragon/design-iq/pull/539)           | E10, check N5.6              |

### Phase 2: the decisions E1 to E23

The plan's section 10 put 23 questions to the user. On 2026-12-07 the user chose E1, E2, E6, E10,
E20 and E23 ("the user's" below); every other one holds as the plan recommended.

| #   | Question                                                     | Chosen                                                                                                                                                                                                |
| --- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | A board in this track?                                       | (a), the user's: yes, as the second engine                                                                                                                                                            |
| E2  | DMN's requirements diagram?                                  | (b), the user's: tables and the diagram with DMNDI, as the last DMN PR (PR 11)                                                                                                                        |
| E3  | The order of the notations                                   | (a), as recommended: Context Map, Board, Value Chain, Team Topology, DMN                                                                                                                              |
| E4  | Op engines for Wardley and Event Storming now?               | (a), as recommended: no, `edit_text` stays                                                                                                                                                            |
| E5  | The Live Host now or later?                                  | (a), as recommended: later, in a PR of its own with a worker                                                                                                                                          |
| E6  | The first edit of a file not in canonical form               | (a), the user's: normalized, with a note                                                                                                                                                              |
| E7  | Team Topology interaction warnings                           | (a), as recommended: validator WARNs for every repository                                                                                                                                             |
| E8  | The validator fixture with three loose interactions          | (a), as recommended: repaired, copied first as the corridor fixture                                                                                                                                   |
| E9  | Rules the schema model files as errors, under `lint: "warn"` | (a), as recommended: always refused                                                                                                                                                                   |
| E10 | DMN: a stored case would turn red                            | (a), the user's: an `accept` op naming the cases, sent only after a dry run and the user's yes; the case stays red, and `validate --decisions` with it, until a person updates it in the Checks panel |
| E11 | `record_decision_tests` for Claude                           | (a), as recommended: an optional PR 13, after ADR 0010 decides its open question                                                                                                                      |
| E12 | A reference by name                                          | (a), as recommended: an exact, unique name, with a note                                                                                                                                               |
| E13 | Error codes                                                  | (a), as recommended: `<notation>-edit/<code>`, as `bpmn-edit/`                                                                                                                                        |
| E14 | A new layout mode `repair`                                   | (a), as recommended: yes; it moves nothing that has a place, re-seats interactions, re-routes edges and draws what is missing                                                                         |
| E15 | `redraw` for Context Map and DMN                             | (a), as recommended: a layering of their own, no dagre                                                                                                                                                |
| E16 | A board node on a Markdown document                          | (a), as recommended: refused                                                                                                                                                                          |
| E17 | The arrangement of a new Team Topology                       | (a), as recommended: columns as in `sample.tt`                                                                                                                                                        |
| E18 | How the PRs merge                                            | (a), as recommended: PRs 4, 5 and 9a straight to `main`, 1 to 3 stacked, then the engines side by side                                                                                                |
| E19 | May an engine widen a platform?                              | (a), as recommended: only a platform, only in width, only to reach the stream-aligned team the same batch connects to it as x-as-a-service, reported in `format`                                      |
| E20 | Scope and time                                               | (a), the user's: the whole track, about 43 developer days                                                                                                                                             |
| E21 | The VcLayouter and the board helpers: port or upstream?      | (c), settled 2026-12-09: ported into `@designiq/model-engines`, no upstream issue; the user expects the engines to move into Miragon/modeler-suite soon, and the port with them                       |
| E22 | `redraw` for a board                                         | (a), as recommended: refused, a board's arrangement is its author's; `tidy` only removes overlaps                                                                                                     |
| E23 | Renaming, moving and deleting model files                    | (a), the user's: not in this track; a person renames, `validate` reports the broken references, Claude repairs them with `edit_model`                                                                 |

### Phase 2: what it leaves for later

- `validate`'s checks (`checkModel` and the decision tests' gate) and a decision's case runs
  (`simulate_decision`, `run_decision_tests`, `save_decision_tests`) still run on the server's
  thread: 4 to 5 s for `validate` near the size cap, about 0.6 s per case.
- PR 10's behaviour diff reads a decision's views on the server's thread when the decision has
  stored test cases, so a ping waited up to 1.26 s during an edit of such a decision near the cap.
- An operation on a requirements diagram near the cap takes 15 to 24 s, most of it the gate's
  validator and the decision analysis on the text before and after.
- The Live Host answers a model in one piece, so the MCP SDK's limit of 10 MiB on one stdio
  message still applies there; its generic edit tools are a PR of its own (E5).
- K13's timing bounds of other engines fail now and then while the shared development VM is
  loaded (a load of 8 to 15 on 12 cores) and pass when their test file runs alone.
- Of the checks N0 to N8 of the plan's section 9, what needs Claude or its Desktop app is still to be
  run, with the plugin or the `.mcpb` built from `main`.
- PR 13 (`record_decision_tests`) waits for ADR 0010's open question, and PR 14 (`move_model` and
  `delete_model`) is not built, as E23 chose (a).

## Session check

`apps/local/scripts/session-check.ts` plays the sessions of phase 2 through the real stdio server
(the Claude Code kind, driven as `apps/local/test/mcp-session.ts` drives it): 41 tasks over the
nine notations, which together make the calls a user's session makes of each (the outline,
`describe_operations`, `edit_model` batches and a dry run, every layout mode, `validate`, a
refusal the notation must give, a read-back; for Wardley, Event Storming and Markdown `edit_text`,
with `edit_model` and `layout_model` refused), most of them the user's checks N1 to N6 of the
plan. It runs on a copy of `process-documentation` in the system's temp folder, with `sample.tt`,
`conference.cm.json`, `porter.vc.json`, `overview.board` and `tea.owm` of
`packages/notations/test/fixtures/` beside the example's models, and creates a board and a
Markdown document with `create_model`. Every model file it copies carries a canary where no
outline shows it (a comment, a foreign field, a board's meta), and every answer and every line on
the server's stderr is checked for a canary and for file syntax. It prints the table below with
the machine and its load, and exits 1 on a failure. No test script and no CI job runs it: its
times depend on the machine.

```sh
pnpm --filter @miragon/design-iq-local session-check            # --verbose prints every answer
```

Its result with PR 12 on 2026-12-08, on the shared development VM (Linux 7.0 x64, 12 cores of a KVM
processor, 23 GB, Node 24.23.0, a load average of 1.3 before and 1.4 after): 41 of 41 tasks
passed, 92 calls in 2.40 to 2.47 s over three runs, no canary and no file syntax in any answer or
stderr line. The first call starts the BPMN engine's worker thread (0.69 to 0.71 s) and the first
edit of a registered engine the change worker (0.48 to 0.52 s); every other call took at most
0.17 s. The folder's last `validate` reports the case the DMN task accepted
(`decision/test-failed`), N1's ACL warning and, on each process, the comment that carries its
canary (`bpmn/comment`). The times of the first run:

| #   | Notation       | Task                                                                       | Calls | Result | Time   | Slowest call       |
| --- | -------------- | -------------------------------------------------------------------------- | ----- | ------ | ------ | ------------------ |
| 1   | BPMN           | outline and operations                                                     | 2     | pass   | 703 ms | get_outline 698 ms |
| 2   | BPMN           | a task added after a dry run                                               | 2     | pass   | 256 ms | edit_model 170 ms  |
| 3   | BPMN           | layout: tidy, redraw                                                       | 2     | pass   | 130 ms | layout_model 88 ms |
| 4   | BPMN           | refused: an unknown id, the mode repair                                    | 2     | pass   | 38 ms  | edit_model 35 ms   |
| 5   | BPMN           | validate and read back                                                     | 2     | pass   | 67 ms  | get_outline 37 ms  |
| 6   | DMN            | operations                                                                 | 2     | pass   | 10 ms  | get_outline 9 ms   |
| 7   | DMN DRD        | an input data added and connected (N6)                                     | 2     | pass   | 527 ms | edit_model 523 ms  |
| 8   | DMN DRD        | layout: tidy, redraw, repair                                               | 3     | pass   | 57 ms  | layout_model 39 ms |
| 9   | DMN DRD        | refused: removing an input data a column reads                             | 1     | pass   | 9 ms   | edit_model 9 ms    |
| 10  | DMN DRD        | disconnected and removed, validate                                         | 3     | pass   | 130 ms | edit_model 50 ms   |
| 11  | DMN table      | a rule's annotation, the cases stay green, read back                       | 2     | pass   | 40 ms  | edit_model 37 ms   |
| 12  | DMN table      | refused: a cell that does not parse                                        | 1     | pass   | 12 ms  | edit_model 12 ms   |
| 13  | DMN table      | a red case: dry run, accept, run the tests (N5)                            | 4     | pass   | 106 ms | edit_model 41 ms   |
| 14  | Context Map    | outline and operations                                                     | 2     | pass   | 3 ms   | get_outline 2 ms   |
| 15  | Context Map    | a context, customer-supplier with an ACL (N1)                              | 1     | pass   | 20 ms  | edit_model 20 ms   |
| 16  | Context Map    | refused: a second relationship on a pair                                   | 1     | pass   | 5 ms   | edit_model 5 ms    |
| 17  | Context Map    | layout: tidy, redraw; repair refused                                       | 3     | pass   | 10 ms  | layout_model 6 ms  |
| 18  | Context Map    | validate and read back                                                     | 2     | pass   | 7 ms   | validate 5 ms      |
| 19  | Board          | created, a group with two models, an arrow, a note (N2)                    | 3     | pass   | 18 ms  | edit_model 12 ms   |
| 20  | Board          | refused: the board on itself                                               | 1     | pass   | 2 ms   | edit_model 2 ms    |
| 21  | Board          | layout: tidy, repair; redraw refused                                       | 3     | pass   | 5 ms   | layout_model 3 ms  |
| 22  | Board          | overview.board: a note's colour, read back                                 | 4     | pass   | 12 ms  | edit_model 7 ms    |
| 23  | Team Topology  | outline and operations                                                     | 2     | pass   | 4 ms   | get_outline 4 ms   |
| 24  | Team Topology  | a team that uses the platform (N4)                                         | 1     | pass   | 22 ms  | edit_model 22 ms   |
| 25  | Team Topology  | refused: teams that do not face each other                                 | 1     | pass   | 7 ms   | edit_model 7 ms    |
| 26  | Team Topology  | layout: repair, tidy, redraw                                               | 3     | pass   | 15 ms  | layout_model 8 ms  |
| 27  | Team Topology  | validate and read back                                                     | 2     | pass   | 6 ms   | validate 5 ms      |
| 28  | Value Chain    | outline and operations                                                     | 2     | pass   | 2 ms   | get_outline 1 ms   |
| 29  | Value Chain    | a step after Service with its org unit (N3)                                | 2     | pass   | 23 ms  | edit_model 20 ms   |
| 30  | Value Chain    | refused: a hierarchy in a circle                                           | 1     | pass   | 3 ms   | edit_model 3 ms    |
| 31  | Value Chain    | layout: tidy, redraw                                                       | 2     | pass   | 12 ms  | layout_model 10 ms |
| 32  | Value Chain    | validate and read back                                                     | 2     | pass   | 6 ms   | validate 5 ms      |
| 33  | Wardley        | no engine: describe_operations; edit_model, layout_model refused           | 3     | pass   | 2 ms   | edit_model 1 ms    |
| 34  | Wardley        | an element's line from the outline, replaced                               | 3     | pass   | 39 ms  | edit_text 22 ms    |
| 35  | Wardley        | refused: a find that is not there; validate                                | 2     | pass   | 3 ms   | validate 2 ms      |
| 36  | Event Storming | no engine: describe_operations; edit_model, layout_model refused           | 3     | pass   | 2 ms   | edit_model 1 ms    |
| 37  | Event Storming | an element's line from the outline, replaced, read back                    | 3     | pass   | 23 ms  | edit_text 18 ms    |
| 38  | Event Storming | refused: a find that occurs more than once; validate                       | 2     | pass   | 5 ms   | edit_text 3 ms     |
| 39  | Markdown       | created, a paragraph added, its section read back                          | 4     | pass   | 9 ms   | edit_text 3 ms     |
| 40  | Markdown       | no engine: describe_operations; edit_model, layout_model refused; validate | 4     | pass   | 3 ms   | validate 1 ms      |
| 41  | Folder         | validate: the accepted case red, the known warnings                        | 2     | pass   | 65 ms  | validate 33 ms     |

## CI tests

Phase 1 ships these in CI:

- **The canary sweep**, with fixtures per notation that are broken on the canary's line and run
  through `validate`, `edit_text`, `edit_model` and the save gate. Per notation the canary goes
  where nothing is meant to be shown (comments, DI and geometry, extension elements, unused
  attributes); the slots an outline shows on purpose (names, FEEL cells, notes) are held to the
  budget instead, and their canaries sit past the cut. A canary counts in part too, in every check
  of the sweep (`leaks()` over stdio, `holdsCanary` in the outline leak test, the text lane's
  canary test and the server's stdout): ten characters in a row of its random part, in any case,
  also across a line break or an escape, so a hidden text that reaches a result cut short is still
  a leak. A BPMN element's vendor attributes and
  extension elements are in its outline by name only (`[x:note, ext: x:prop]` on a node line,
  `attrs: x:note` and `ext 0: x:prop (attributes value; a body)` in `view: "element"`), never with their values or
  bodies: bpmn-cli's lines spell those, so get_outline rewrites them from the engine's own view
  data, and a line it could not rewrite is left out. Each such name (an attribute's, an extension
  element's type, its attributes' and children's) is a file's text too and is cut at 120
  characters in every view. The two bounded views are exempt the same
  way as in the leak test: a canary inside the requested Markdown section (`view: "section"`) or
  on the requested element's own DSL line (`view: "element"`) may appear in that one result, and
  nowhere else.
- **The leak test**, per fixture and operation. It fails on file syntax (`<bpmn:`, `<dmn:`,
  `"position"`, `"waypoints"`, `"bounds"`, `{"kind":"node"`); on the DSLs' coordinate brackets
  (Wardley's `[visibility, evolution]`, Event Storming's `[x, y]`), except on the requested
  element's own DSL line or lines in a `get_outline` result with `view: "element"` (Wardley,
  Event Storming), while brackets on any other line of that result still fail; on a `get_outline`
  result over its budget (one large fixture per notation included); and on an edit report over
  4 KB. It fixes the [outline budget](#outline-budget).
- **The bridge test**: what a widget tells the model on a save stays within 1 KB; on a switch or
  a create it names the path and the folder only, with no canary of the file in a context line;
  each quote in a context line names the whole path or folder, a double quote in a name included.
- **The two-process race** (two server processes, one of each kind, saving on one base version,
  400 rounds) and the **stale-lock test** (two processes break one stale lock).
- **The two-conversation pin test**: two simulated conversations, a pin set in one, a write
  without `root` in the other is refused.
- **The modelers' records** (2026-12-11; `modelers.test.ts` and `modeler-records.test.ts` in the
  portable suite, `modeler.test.ts` of `@designiq/contracts`): an open names one id on its last
  line, in `structuredContent` and in `_meta`, the record on disk when the answer arrives; the
  `plugin` kind, a missing widget and a path or folder with a line break, U+0085, U+2028 or
  U+2029 name none and put no Modeler line of their own into the text, nor into the Code tab's
  JSON text, also for a name that holds one (POSIX only: Windows keeps no such name). Two server
  processes on one state folder and one key, as Claude Desktop runs them: the view's process
  reads the record the model's process wrote, reads from its folder and moves it, and the model's
  process reads the move at once. Every refusal of `widget_modeler_moved` in its order, nothing written. The id's
  32 characters, the file's modes, an id that is no modeler id never reaching the file system, a
  corrupt, oversized, unreadable or newer record left byte for byte, pruning with the second stat
  (a record renamed into place between the two is kept; no two foreign names differ by letter
  case alone, which APFS and NTFS keep as one file), a folder that takes no file, Windows' missing
  modes and held renames, and two forked contenders that move one record 200 times while every
  read parses. `modelerIdOf` against a replayed text alone, the Code tab's JSON text,
  `structuredContent` alone and `_meta` alone, an id-shaped path, a Modeler line inside a JSON
  text's string and disagreeing sources, and `nextHistory`'s rules table-driven and over 300
  mixed moves. The leak sweep of `server.test.ts` holds every answer of the two modeler tools to
  no canary and no widget key. `modeler-state-tool.test.ts` (portable): `modeler_state` by ids (a
  modeler that moved on, one that did not, one just opened that has not reported yet and an
  unknown id; ids that are none counted, never echoed; no canary, file syntax or key), without ids
  (at most five, newest first, across folders, the ages by an injected clock), a modeler that never
  reported still loading below two minutes after its open and possibly not showing from then on, a
  modeler of another folder (the closing note passes that folder to `get_outline` as `root`), a
  newer modeler of the same model that shows another one, named on the older id's line, a
  move in the view's process answered by the model's process at once, and the `mcpb` kind with its
  widgets and records only. Open…'s Recent (2026-12-11): `recentPaths` over every modeler's visits
  (newest first, each once, at most six, another folder never, the root without case where the
  disk has none, each spelling of a path kept), and `widget_list_folder` over stdio and in the
  use-case (`widget-folder.test.ts`, portable: only models the listing holds, in its spelling and
  with their names, the exact spelling before a twin in another case, none for a
  sub-folder, a gone file or without records, the folder's own records read past 50 newer ones
  of another folder, the rows counted into the 100,000 bytes first);
  in the widget the group's rows and keys (`widget-tree.test.ts`), its first row active and
  its folding without a server call (`widget-models-dom.test.ts`) and, in Chromium, the group
  above the tree, Home, the filter and its rows' switch
  (`widget-models-tree.browser.test.ts`). The path's folders (2026-12-11): the header's
  segments and when its folders are offered (`widget-menu-model.test.ts`), the folders as named
  menu items, the first focus on the first command, ↑ to the last folder and a folder's click
  to `openAt`, waiting under a decision card (`widget-menu-dom.test.ts`), whether the answers
  list a folder (`widget-tree.test.ts`), Open… at a folder, at the models folder, at a folder
  the server answers empty or refuses and at one an answer above left out
  (`widget-models-dom.test.ts`) and, in Chromium, a folder reached with ↑ from the first
  command and chosen with Enter, shown open, active and in view at 400 px, its link style and
  a long path wrapping inside the menu (`widget-models-tree.browser.test.ts`).
- **The one widget** (2026-12-13, [Widget changes](#widget-changes) 12): CI's step "Build the
  widgets (apps/web)" builds the seven and the one; `widget-registry.test.ts` (the eight files),
  `widget-templates.test.ts` (the local template holds every id of the BPMN and the DMN template
  but the todos', and the boot marker once), `widget-local-kit.test.ts` (a spec per notation a
  modeler opens, loaded once, a failed load asked again), `vendor-css.test.ts` (the local build
  scopes the five renderer sheets, their tokens agree), `widget-lifecycle.test.ts` (the swap and
  its races: a later load wins, a failed read or engine keeps the old model, a save of the old
  model never reaches the new engine), the chrome, back, restore, switch and tree suites across
  notations, `pnpm arch` (`local-widget-engines-load-lazily`, `local-widget-carries-no-todos`),
  and in Chromium `widget-one-page.browser.test.ts` (every engine in one page, three teardown
  rounds) and `widget-engine-teardown.browser.test.ts` (no `document` listener left by a DMN
  modeler). `mcpb-smoke` holds the `.mcpb`'s one resource to its budget, and the `.mcpb` build
  stops above it. By hand, not in CI (it needs the web build and a browser):
  `apps/local/test/one-widget-chromium.ts` drives the real server and the built widget under the
  MCP Apps default CSP in a sandbox without the same origin (`--same-origin` adds it) and fails
  on a `ui/message` before the Ask step, a CSP violation but the inlined fonts, an engine
  evaluated before the tool input, a computed style that differs from the single widget's in any
  of the seven notations, a first BPMN canvas more than 300 ms after `mcp-app.html`'s or a switch
  slower than 300 ms, and on listeners, `#canvas` or the heap's objects (without compiled code)
  growing over ten rounds of seven switches. Its numbers are under [Widget
  changes](#widget-changes) 12.
- **The guard's fail-closed test**: CI forces an internal error and checks that a Read of a model
  file is still denied; the guard is held to a latency budget.
- **The instruction-drift test** against `tools/list` and the server instructions, per kind
  (since 2026-12-11: the `mcpb` kind's text also names `modeler_state`, which only that kind
  registers), including the sentence that keeps Claude's own tools off model files, and the
  paragraph and the open result's Modeler line that tell Claude to call `modeler_state`.
- **Windows** (`local-windows`): the portable suite on `windows-latest`, and `windows-fs`, which
  holds a model from a PowerShell child (`[IO.File]::Open` with read sharing): a save waits and
  succeeds once it is let go, or is refused as `content/busy` past the wait, and a created model
  takes 20 saves right after its create.

## Pending checks

From the spike 3 plan. ADR 0010 was accepted on the Code-tab result of 2026-12-04; these checks
stay open as exit criteria of phase 1 and run against its server, not the spike:

- **A2, Code tab, the plugin's `whereami`:** confirms that the surface of spike 2's first Mac run
  was the Code tab. Does the embedded Claude Code declare `io.modelcontextprotocol/ui`? If it
  does, the plugin's widget is tested again with a build that registers the app-only tools; if it
  renders and its calls work, the plugin alone may serve the Code tab.
- **A4 to A6, Code tab, a fresh folder with a canary:** does the model see the app-only tools, and
  can it obtain the file text? Expected: the tools are hidden, or calls fail for want of the key.
  If the model sees them and can read the `ui://` resource, the key moves into a per-open nonce.
  Afterwards the canary and the key are searched in the extension's log in `~/Library/Logs/Claude`
  and in Claude Code's MCP logs: do they hold message bodies?
- **The guard hook**, which no spike has shipped: its denials, its fail-closed path and whether
  it fires in the Code tab and in Cowork.
- **B, Chat without a folder setting:** are roots offered; does `use_folder` work; do Code tab and
  Chat share one server process (pid and start time); does a still-open Code-tab modeler save into
  its own folder after the chat pins another. Spike 1's Chat canary is open too.
- **C, Cowork with the `.mcpb`:** does the widget render on the device bridge; how does the folder
  arrive; which tool prefix and icon appear; did Claude use its own file tools.
- **Versions** of Desktop and Claude Code for the 2026-12-04 run ("Claude 1.0.0" is the host
  string, not the app version). Then the drafted comment on [claude-ai-mcp#274][cam274] is posted.
- **The real widgets** (bpmn-js, dmn-js, the five Miragon renderers) loading and saving through a
  local server in Desktop. The `.mcpb`'s size with all seven is measured, and since 2026-12-13 with
  the one widget that holds them ([Distribution](#distribution)).
- **K1, a download from a desktop extension's modeler:** does Claude Desktop open its save dialog
  when Export as PNG or SVG asks the host to download a file from a local `.mcpb`'s modeler
  (`ui/download-file`)? Checked: Export as PNG or SVG opened its save dialog (December 2026,
  Claude Desktop on macOS, designIQ local 5.19.0); the user docs say so.
- **K3, where a modeler shows:** the modelers showed inline in the chat (December 2026, Claude
  Desktop on macOS, designIQ local 5.19.0). Since then each `ui://` resource asks Claude for its
  side panel ([Widget changes](#widget-changes)). Unchecked: does a modeler open there without a
  click in Claude Desktop on a Mac, and do the panel's title-bar buttons make it fill the chat
  area? A report says Claude ignored the preference for a local server on 2026-11-11
  ([EndeavorMCP#303][endeavor303]).
- **K4, a message from a modeler:** closed for navigation (2026-12-13): Open…, Recent, Back and
  New… open a model of every notation in place and send no message ([Widget
  changes](#widget-changes) 9 and 12; until then Open… on a model of another notation sent
  ``Open `<path>` in its designIQ modeler.``). It stays open for "Ask the assistant to fix it",
  the one `ui/message` a local modeler sends (item 5). Claude Desktop is reported to ask the user
  to approve such a message, to take at most 8,000 characters and to take it only after a user
  action. Unchecked in Claude Desktop: does the message arrive from a local `.mcpb`'s modeler and
  how does its approval look; does the host declare the message capability; does it leave the
  request in the message box, and does its answer come before the user decided (the toast says
  "Your request is in the chat" either way); is the prompt visible while the modeler fills the
  side panel or the chat area?
- **The one widget in Claude Desktop** (2026-12-13): does Claude Desktop mount the one `ui://`
  resource of 3,582,012 bytes (the DMN widget's 2,123,929 bytes are proven), how long its first
  canvas takes there against a single widget's, and does a switch to another notation keep the
  side panel?
- **Probe Q1, one model in two modelers** ([Widget changes](#widget-changes) 9, 2026-12-12): does
  a view's `BroadcastChannel` reach another view of the same server in one chat (the ext-apps
  spec calls the default sandbox origin "typically per-conversation")? If it does, the takeover
  works in Claude Desktop as on the Live Host, and the sentences that say it does not happen there
  (here and in [MCP integration](mcp-integration.md)) are dropped.
- **Probe Q2, Q3 and Q7, a modeler after a chat reload** ([Widget changes](#widget-changes) 10,
  2026-12-11): does Claude Desktop replay the open result's text on a reload, a reopened chat and
  a restart without calling the tool again (Q2, Q3; if it calls it again, each reload names a new
  modeler and the modeler shows the model Claude opened, as before, while the conversation may
  keep the first id: `modeler_state` on it then names the newer modeler of the same model when it
  shows another one, and tells Claude to ask the user, [Open hint](#open-hint))? Does a view's
  `widget_modeler_state` reach the other server process and find the record (Q7 asked too
  whether the app-only tools bound to the first widget's resource work from the other six
  widgets; since 2026-12-13 every tool names the one widget's resource, so that part is moot)?
- **A model file attached to the chat:** with a `.bpmn` attached and "import the attached file",
  does Claude ask for the file's path and call `import_model`, or work from the attachment?
  Unchecked; the docs tell the user not to attach a model file either way, since its text reaches
  Claude with the message.
- **`local-windows` green, then W1 to W6 on a real Windows machine** ([Windows](#windows)): until
  the job has run green, the docs call Windows a preview whose tools' tests CI runs; until W1 to W6
  pass, they say the modelers on Windows are not checked yet.

## Sources

Official pages (read 2026-12-03):

- [MCP Apps quickstart][doc-quickstart], [MCP Apps getting started][doc-getting-started],
  [Plugin platform support][doc-platform], [MCPB][doc-mcpb], [Connectors overview][doc-connectors],
  [Claude Desktop changelog][doc-changelog], [Claude Code MCP][doc-cc-mcp], [Claude Code
  changelog][doc-cc-changelog], [Use Claude Cowork on web, desktop and mobile][doc-cowork-web],
  [How we contain Claude][doc-contain].

GitHub issues (state as of 2026-12-03):

| Issue                          | Title                                                                                                                                                                       | State                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| [claude-ai-mcp#274][cam274]    | Cowork plugin mode does not advertise extensions.io.modelcontextprotocol/ui; MCP App iframes never render for plugin-installed servers                                      | open                     |
| [claude-ai-mcp#383][cam383]    | Cowork: connected local MCP server's tools missing from tool-discovery on first turn (search-before-connect race); agent then wrongly reports the connector 'not installed' | open                     |
| [claude-ai-mcp#826][cam826]    | ui/update-model-context is accepted but never reaches the model (Claude Desktop 1.26832.0) (read 2026-12-11)                                                                | open                     |
| [claude-ai-mcp#1085][cam1085]  | Cowork declares MCP capabilities it does not render: elicitation never surfaces on desktop, MCP Apps panels never mount on mobile (read 2026-12-05)                         | open                     |
| [claude-ai-mcp#1069][cam1069]  | Claude Desktop 2.2553 (Windows): MCP Apps from a local stdio server no longer render …                                                                                      | open                     |
| [claude-ai-mcp#1133][cam1133]  | Unified chat (cloud session): MCP App UI of a local MCP server never renders; the same server renders fine in a local Cowork session                                        | open                     |
| [claude-ai-mcp#1384][cam1384]  | Windows Desktop Chat 18.19841.1.0 omits tool-result \_meta from mounted MCP Apps                                                                                            | open                     |
| [claude-ai-mcp#1388][cam1388]  | Claude Desktop (macOS): MCP Roots from one Claude Code session replace the allowed directories of local filesystem servers for all linked sessions                          | open                     |
| [claude-code#41549][cc41549]   | Feature Request: Expose Workspace Path to MCP Servers via Environment Variable                                                                                              | closed, not planned      |
| [claude-code#78665][cc78665]   | pdf-viewer plugin: local PDFs always rejected …                                                                                                                             | closed, not planned      |
| [claude-code#93133][cc93133]   | Claude Desktop (Windows): local MCP tool calls freeze while the session tab is not visible; hosted calls and scheduled tasks unaffected                                     | open                     |
| [claude-code#96043][cc96043]   | Desktop: MCP elicitation is declared but never presented; `onElicitation` is never wired, and `local-agent-mode-*` declares no `elicitation` (read 2026-12-05)              | open                     |
| [claude-code#98256][cc98256]   | MCP elicitation: capability is declared but requests are auto-declined ("print mode") in interactive VSCode sessions (read 2026-12-05)                                      | open                     |
| [claude-code#99677][cc99677]   | MCP App widgets lose the tool result's \_meta when a Code-tab conversation is reloaded                                                                                      | open                     |
| [claude-code#103692][cc103692] | pdf-viewer opens no local PDF on Windows: roots become `C:\C:\...`, configured folders are wiped, and `${HOME}` in their default is never expanded                          | open                     |
| [claude-code#103809][cc103809] | Desktop Code tab: MCP App widgets receive no structuredContent (payload only as JSON text)                                                                                  | open                     |
| [claude-code#104045][cc104045] | Desktop Code tab: MCP App widget is not rendered when the tool name contains a dot                                                                                          | closed 2026-10-28, fixed |
| [claude-code#105334][cc105334] | Desktop app declines MCP elicitation requests without showing them, while advertising elicitation support (read 2026-12-05)                                                 | open                     |
| [claude-code#106708][cc106708] | MCP App tool calls fail with "IPC not available" in the Claude desktop Code tab                                                                                             | open                     |
| [claude-code#108122][cc108122] | Desktop 4.23118.0 (macOS): MCP Apps from local stdio servers no longer render in Chat …                                                                                     | open                     |
| [claude-code#112594][cc112594] | Desktop 7.37095.0: MCP Apps views from plugin MCP servers never render (anthropic/hasUiResource set only for non-plugin servers)                                            | open                     |
| [ext-apps#696][ea696]          | Claude Desktop strips structuredContent from ui/notifications/tool-result …                                                                                                 | open                     |
| [ext-apps#825][ea825]          | Claude Desktop: MCP Apps not rendered in chats with a folder attached, while the connection still advertises MCP Apps support                                               | open                     |
| [mcpb#276][mcpb276]            | verifyMcpbFile always reports signed extensions as "unsigned" (node-forge pkcs7.verify() is an unimplemented stub) (read 2026-12-05)                                        | open                     |
| [mcpb#278][mcpb278]            | `mcpb sign` produces bundles that strict zip parsers reject, including Claude Desktop itself ("Invalid comment length") (read 2026-12-05)                                   | open                     |
| [mcpb#304][mcpb304]            | Claude Desktop does not restart a local MCPB server after its `user_config` is saved, so new values never reach `${user_config.*}` args (read 2026-12-05)                   | open                     |
| [mcpb#305][mcpb305]            | Claude Desktop's "signature required" policy (isDesktopExtensionSignatureRequired) refuses every extension, because verification never returns signed (read 2026-12-05)     | open                     |

[doc-quickstart]: https://claude.com/docs/connectors/building/mcp-apps/quickstart
[doc-getting-started]: https://claude.com/docs/connectors/building/mcp-apps/getting-started
[doc-platform]: https://claude.com/docs/plugins/platform-support
[doc-mcpb]: https://claude.com/docs/connectors/building/mcpb
[doc-connectors]: https://claude.com/docs/connectors/overview
[doc-changelog]: https://claude.com/docs/cowork/changelog
[doc-cc-mcp]: https://code.claude.com/docs/en/mcp
[doc-apps-troubleshooting]: https://claude.com/docs/connectors/building/mcp-apps/troubleshooting
[doc-display-modes]: https://claude.com/docs/connectors/building/mcp-apps/display-modes
[doc-cc-changelog]: https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
[doc-cowork-web]: https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile
[doc-contain]: https://www.anthropic.com/engineering/how-we-contain-claude
[cam274]: https://github.com/anthropics/claude-ai-mcp/issues/274
[cam383]: https://github.com/anthropics/claude-ai-mcp/issues/383
[cam826]: https://github.com/anthropics/claude-ai-mcp/issues/826
[cam1069]: https://github.com/anthropics/claude-ai-mcp/issues/1069
[cam1133]: https://github.com/anthropics/claude-ai-mcp/issues/1133
[cam1384]: https://github.com/anthropics/claude-ai-mcp/issues/1384
[cam1388]: https://github.com/anthropics/claude-ai-mcp/issues/1388
[cam1085]: https://github.com/anthropics/claude-ai-mcp/issues/1085
[cc41549]: https://github.com/anthropics/claude-code/issues/41549
[cc78665]: https://github.com/anthropics/claude-code/issues/78665
[cc93133]: https://github.com/anthropics/claude-code/issues/93133
[cc96043]: https://github.com/anthropics/claude-code/issues/96043
[cc98256]: https://github.com/anthropics/claude-code/issues/98256
[cc99677]: https://github.com/anthropics/claude-code/issues/99677
[cc103692]: https://github.com/anthropics/claude-code/issues/103692
[cc103809]: https://github.com/anthropics/claude-code/issues/103809
[cc104045]: https://github.com/anthropics/claude-code/issues/104045
[cc105334]: https://github.com/anthropics/claude-code/issues/105334
[cc106708]: https://github.com/anthropics/claude-code/issues/106708
[cc108122]: https://github.com/anthropics/claude-code/issues/108122
[cc112594]: https://github.com/anthropics/claude-code/issues/112594
[endeavor303]: https://github.com/jowch/EndeavorMCP/pull/303
[ea696]: https://github.com/modelcontextprotocol/ext-apps/issues/696
[ea825]: https://github.com/modelcontextprotocol/ext-apps/issues/825
[mcpb276]: https://github.com/modelcontextprotocol/mcpb/issues/276
[mcpb278]: https://github.com/modelcontextprotocol/mcpb/issues/278
[mcpb304]: https://github.com/modelcontextprotocol/mcpb/issues/304
[mcpb305]: https://github.com/modelcontextprotocol/mcpb/issues/305
