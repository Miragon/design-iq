# ADR 0010. designIQ local: a stdio MCP server on the content repository the user has open

- **Status:** accepted (2026-12-04) on spike 3's Code-tab result; the checks it left open are exit
  criteria of phase 1 ([pending checks](#pending-checks)).
  Widened by [ADR 0011](0011-modeling-tools-in-the-modeler-suite.md) (2026-12-18): decision 8 now
  sends the readings, the gate, the server and the app to Miragon/modeler-suite too, and designIQ
  local retires in that ADR's stage S4, when this ADR is superseded.
- **Context:** the user's request and interviews (2026-12-03 and 2026-12-04), three spikes (branch
  `spike/local-plugin`), research on where MCP Apps render, an unpublished design note (2026-12-03).
- **Related:** [0003](0003-module-architecture-and-shared-packages.md) (`no-app-to-app`),
  [0005](0005-in-process-mcp-and-oidc-resource-server.md) (the `/mcp` widget contract, here without
  its live part), [0006](0006-notation-plugins-and-structured-doc-shape.md) (the notation registry),
  [0009](0009-bpmn-editing-through-bpmn-cli.md) (bpmn-cli, the BPMN engine here too)
- **Design:** [designIQ local: design details][design] (evidence, details, tables, sources; linked
  per decision). Evidence is **verified** (by us or on the user's Mac), **reported** or **pending**.

## Context

designIQ has two MCP servers, and neither works on the folder a person has open in Claude without a
host ([details][d-servers]): the Live Host's `/mcp` (ADR 0005) needs a login and live rooms and lets
an agent read a model's full text; `packages/mcp` is read-only, without widgets.

**The request.** On 2026-12-03 (09:22 UTC) the user asked for a radically simplified designIQ on the
files of the folder they open: no login, no git, no live modeling, no release as a pull request;
keep the MCP-App widgets, the semantic outline and edit tools, and validation. The hard rule, in the
user's words: "was nicht passieren soll ist, dass auf einmal alle XMLs und Dokumente 1:1 durchs LLM
fließen" (what must not happen is that all the XML files and documents suddenly flow through the LLM
one to one). At 09:37 UTC the user corrected a BPMN-centred first draft: "es soll nicht […] um bpmn
gehen, sondern um alle Modeler" (it should not be about BPMN but about all modelers). All nine
notations get the same generic tools; bpmn-cli is the BPMN instance.

**Evidence** ([where MCP Apps render][d-render], [spikes][d-spikes]):

- Rendering depends on who owns the MCP connection and on the route, not on the tab (research,
  2026-12-03): Desktop's own client renders (`.mcpb`, config file; the Code tab since v1.37937.0,
  2026-08-25); plugin servers ([claude-ai-mcp#274][cam274]) and bridged routes such as Cowork
  ([ext-apps#825][ea825]) show no widget (reported).
- Spikes 1 and 2 (verified 2026-12-03): app-only load and save work in Desktop Chat; headless Claude
  Code 2.1.335 hides app-only tools from the model, but asked for a model's first line, Claude
  printed the canary with its own Bash (run r5).
- Spike 3 (verified 2026-12-04, Desktop Code tab, `.mcpb`): a textarea widget rendered, loaded (881
  chars) and saved with key and root; the folder came from MCP roots. Its self-test (2026-12-03,
  Node 20 and 24) found no canary in 112 model-visible results, 85 error texts and 1166 stderr
  lines; the canary sat in a file that parses. No real widget has run locally yet.

## Decision

### 1. What designIQ local is, and the content contract

A stdio MCP server (`designiq-local`) that a Claude client starts on the user's machine, on one
content repository (a root `designiq.yml`, legacy `bpmiq.yml` still read) and all nine notations. It
keeps widgets, outlines, semantic edits and validation; no login (the OS user), git (the user's
own), live sync, release, todos, multi-repo, web app, port or service call ([contract][d-contract]).

- **A `designiq.yml` is required**, found by an upward search like git: the user rejected "any
  folder" (2026-12-03), and with it the design note's fallback. Without one, every tool says why.
  `init_content_repo` writes one only after the user confirmed, through elicitation wherever the
  client declares it: `confirmed: true` is only the model's promise, and a cloned repo can steer it.
  Where a client declares forms but shows none (an answer faster than a person reads, none within
  30 s), the yes in the chat counts as it does without forms; a person's no in a form never does
  (2026-12-05, [confirmation forms][d-confirm]).
- **Discovery is the platform's own** (`@designiq/notations/content`), so a repository that
  validates in CI is one designIQ local opens.

### 2. The hard rule: no model file flows through the model

The file text of every model and of a decision's `<stem>.tests.yaml` never reaches the model whole.
Derived text (outline lines, FEEL cells, rule rows, change reports, findings) is allowed but has
volume too, so every model-visible result has a budget ([outline budget][d-budget]); there is no
`view: "source"`. Two bounded exceptions, decided by the user on 2026-12-04:

- **Markdown:** `get_outline` shows the text of one section per call, paged at 8 KB, beside the
  section-wise `edit_text` and Claude's own Edit (both 2026-12-03).
- **One element's DSL line:** for Wardley and Event Storming, `view: "element"` may show that
  element's own DSL line or lines (`component Tea [0.63, 0.81]`), never the whole file, counted
  toward the budget, so `edit_text` gets an exact `find`. Overviews keep the `evo`/`vis` spelling.
  The CI leak test and canary sweep exempt only the section or line a call asks for.

**Layer 1, the server, on every surface, tested in CI** ([server guarantees][d-guarantees]):

- No model-visible result, `structuredContent`, error text or log line carries file text beyond
  these two views; whole files leave the server only in app-only results. Parser messages lose their
  quotes; `structuredContent` repeats the text, since Claude Code hands it to the model. A widget
  tells the model only that the user saved a path or, after the user opened or created another
  model in it, which path and folder it shows now, at most 1 KB, each in backticks by the one rule
  of a quoted path (section 7) or left out ([widgets][d-widgets]).
- **App-only calls need a widget key** in the widget HTML: only the host enforces
  `visibility: ["app"]`, and basic-host forwards every widget call (spike 1). **The app-only tools
  are gated on the kind**, never on the declared UI capability (basic-host renders without it,
  Cowork declares it without rendering; superseding the design note): `mcpb` registers them,
  `plugin` does not ("plugin (text only)", 2026-12-03), as no plugin widget renders today.

**Layer 2, Claude's own tools, best effort.** The server alone cannot keep the rule (spike 2 r5).
The plugin's strict PreToolUse [guard hook][d-hook] (2026-12-03) denies Claude's file tools, Bash
and patch-printing git on model files, allows Markdown's Edit, and fails closed, as Claude Code runs
the tool anyway when a hook crashes (without Node on `PATH` it cannot start; the tool runs). The
server's instructions carry the rule where no hook runs; [gaps][d-gaps] stay documented, not closed.

### 3. One server, two artifacts

One npm package, `@miragon/design-iq-local`, is the server on every surface; `--kind plugin|mcpb`
changes only the `open_*` hint, `whereami`, the app-only tools, `modeler_state` and the server
instructions that name it (both since 2026-12-11, section 6) and which writes need `root`. Two
artifacts (interview, 2026-12-03; [surfaces][d-surfaces]):

- **The Claude Code plugin `design-iq-local`** (server, hook, skill) for terminal, IDE, Desktop Code
  tab and Cowork's tools: only a plugin brings the hook, and terminal and IDE load no `.mcpb`.
- **The Desktop extension "designIQ local" (`.mcpb`)**: only a server Desktop connects itself
  renders widgets. No folder setting: "beim installieren des plugins den ordner auszuwählen macht
  doch keinen sinn" (picking the folder at plugin install makes no sense; 2026-12-03).

The modeler is only an MCP-App widget; Cowork gets the tools but no modeler for now (round 5,
2026-12-03). In the Code tab both artifacts load: two sets of the same tools behind one lock (a
consequence of the split, not a user decision); the plugin's `open_*` hint points to the extension.

### 4. The folder

The first rule that finds a content repository decides: `DESIGNIQ_ROOT`, `CLAUDE_PROJECT_DIR` (the
launch folder, verified 2026-12-03), MCP roots (verified 2026-12-04 in the Code tab), the working
directory (`/` for a desktop extension on macOS, 2026-12-04). Several candidates give a list, and
Claude asks the user ([folder detection][d-folder]).

- **An explicit `root` argument wins**, then the `use_folder` pin, then detection. Roots are a hint,
  not proof: Desktop lends one session's roots to others, Cowork passes none (reported).
- **The upward search stops below `$HOME`**, and a root at or above `$HOME` is refused. It stops
  at a `designiq.yml` a stat cannot check just now too (a denial, a disk error, a file another
  program holds), and the call is refused, never answered from a parent folder's repository
  (2026-12-13). Detection stops there as well: a rule that meets such a file uses no folder, and
  no later rule's folder or other root takes its place (2026-12-13).
- **Without a folder** (Desktop's chat names none), the start answer offers the recent designIQ
  folders and the designIQ workspace `~/designIQ`, which `init_content_repo` makes after the
  user's yes, with `models: .` (2026-12-05). The recent folders live in a state file outside
  every repository that holds paths only. In the `mcpb` kind, when the client named no folder, the
  only recent folder is used without asking (rule e, 2026-12-05); `root` and the pin still win.
- **One extension process may serve several conversations** (pending B), so in the `mcpb` kind
  writes need `root` once a pin or a second root exists; an open modeler saves where it loaded.
- **Startup only `stat`s**, because an account-installed plugin starts in every project.

### 5. Every write: one path gate, a lock, compare-and-set, the save gate

Normative for every writer ([write path][d-write]). One path gate keeps every write inside the
models folder, also after `realpath`. Files that do not round-trip through UTF-8 and read-only files
are refused, so no save rewrites bytes nobody edited. A lock file per file (`O_EXCL`, atomic stale
takeover): without it two processes on one base version lost 310 updates in 400 rounds (spike 1),
with it none; spike 3 had one winner in 400 of 400 rounds. Compare-and-set on the sha256
`baseVersion`, spelled as the Live Host's, gives a stale widget save the widgets' conflict card. The
save gate runs in the Live Host's order (widgets `lint: "warn"`, AI edits `"block"`); a Wardley save
goes through `patchDSL`, so a move plus a rename changes 3 lines, not 10.

### 6. Tools

Every notation gets `list_models`, `get_outline`, `validate` and `create_model` in phase 1, plus the
folder tools and one `open_*` tool per notation a modeler opens, seven, all of which name the one
modeler widget since 2026-12-13 ([tools][d-tools], [per notation][d-notation]).

- **The text lane** `edit_text(path, find, replace)` for Wardley, Event Storming and Markdown
  (accepted 2026-12-03): one exact, unique match; a graph diff (Wardley, Event Storming) or a
  heading-tree and fence check (Markdown) that refuses silent losses; new `*/parse` warnings, since
  the validator only checks that extraction does not throw ([text lane][d-text]).
- **The op lane** `edit_model(path, ops[])`: one engine per notation, ops on ids, never coordinates.
  BPMN through bpmn-cli (ADR 0009) in phase 1, the other structured notations in phase 2.
- **DMN in phase 1** (2026-12-03): Claude reads, simulates, analyzes and tests; a person edits, in
  the widget. No `xml` argument, which would invite the model to send XML.
- **The `open_*` hint** says plainly when no modeler shows and that Claude must never read the file
  (on 2026-12-03 Claude claimed an open modeler and improvised); it is worded per kind and
  conditional, since Cowork declares the UI capability without rendering.
- **The app-only tools** keep the Live Host's names and wire shapes, so the real widgets run
  unchanged. Todo, live, release and git tools are not registered. The modeler's "Open…" and
  "New …" tools (`widget_list_models`, `widget_list_folder`, `widget_create_model`) have no Live
  Host implementation yet; their wire types are shared, so a Live Host may implement them later.
  Two have no Live Host counterpart by design (2026-12-11): `widget_modeler_state` and
  `widget_modeler_moved` read and move the record designIQ local keeps on this computer of each
  modeler an open call names (its folder, the model it shows, its Back), so that a modeler mounted
  again after a chat reload, maybe in the host's other server process, can show what it showed
  last; the widget calls them since the same day. The Live Host keeps no modeler's state.
- **`modeler_state`** (2026-12-11), model-visible and registered in the `mcpb` kind only, with its
  widget and those records: by the modeler ids the open results name, or without ids the
  modelers whose model changed most recently on this computer, it tells Claude which model each modeler shows,
  paths, ids, times and folders only. The user can open other models in a modeler and a reloaded
  chat's modeler shows the model it showed last, while the widget's `ui/update-model-context` is
  reported not to reach the model in Claude Desktop (claude-ai-mcp#826). So the `mcpb` kind's
  server instructions and the open result's Modeler line tell Claude to call it before it works
  on the model the user has open, and the `plugin` kind's instructions stay as they were: that
  kind shows no modeler, and a twin there would read Claude Desktop's records as its own. Since a
  modeler opens every notation (2026-12-13), its line names the notation of the model it shows and,
  when the user opened a model of another notation, the one it was opened with. A modeler whose
  folder holds no content repository any more is named as such, never as a folder to pass as
  `root`, from which `get_outline` would search upward to a parent folder's model (2026-12-13).

- **`withdraw_dry_run` and the agent records** (2026-12-25): each server process says in one file
  below `~/.designiq/agents` which model files its agent works on and which elements it changed or
  proposes to change, so that a modeler with the file open can show the agent
  ([#611 feat(local): local agents as presence peers in every
  modeler](https://github.com/Miragon/design-iq/issues/611)). Each modeler reads the files itself, by
  the contract `apps/local/api/design-iq-agents.ts` it copies; designIQ's VS Code extension is needed
  only for a designIQ room. An open dry run is shown until it is saved, replaced or withdrawn, at
  most an hour, and the tool withdraws it, since designIQ cannot see the person's no
  ([agent records][d-agents]).

### 7. Widgets: the `apps/web` bundles, with local-mode changes

One `apps/web/dist` widget with the engines of all seven modelers (2026-12-13; from 2026-12-03 the
seven single-notation widgets the Live Host serves), with twelve [local-mode changes][d-widgets]
(counted 2026-12-13; this section said six, then nine, then ten, then eleven, until then). Board
and Markdown get none in phase 1: the arch
rules `widgets-carry-no-board` and `widgets-draw-no-mermaid` forbid both, and lifting them is a
decision of its own. A local modeler's "Open…" lists the models of all nine notations as a folder
tree, one folder per call of the app-only `widget_list_folder` (2026-12-09). A row without a
modeler says beforehand what choosing it does (2026-12-11): a board or a Markdown document says "No
modeler yet" and sends nothing, and while it is the active row the line under the tree says to ask
Claude in the chat. A model of any of the seven notations opens in place, in its notation's
engine, and "New …" makes a model of any of them and opens it there (2026-12-13). From 2026-12-11
until then a model of another notation said "Opens through Claude" and was handed to Claude as one
`ui/message` with its repo-relative path, for the model to open it with its own `open_*` tool,
waiting up to ten minutes for the user's approval; the twelfth change removed the case, so
navigation sends no message. One rule and backticks hold for every quoted path ("Ask the
assistant", the context lines): never a control or invisible character, a joiner inside a word or
an emoji sequence goes as it is, and the backtick, which the rule refuses, is the one character
that could end the quote. The tenth change (2026-12-11): a modeler remembers what it shows. It
waits up to 5 s for its open result beside the tool input, finds the modeler id in the result's
text (the one part a chat reload is expected to replay reliably, not probed in Claude Desktop yet),
asks for its record and opens the model it showed last from the record's folder, writes every
model it lands on, and says in a line under its menu button which model Claude opened, with a
button back to it. Without a record it opens what Claude opened,
from the folder the open result names, exactly (2026-12-12): never searched upward, so a folder
renamed or without its `designiq.yml` shows a card, not a parent folder's model of the same name,
and no root id is bound beside that folder, so Try again reads it exactly again (2026-12-13). Only a
folder or `designiq.yml` a stat finds missing is gone; a stat that fails otherwise (a denial, a disk
error) is refused as a folder designIQ could not read just now, never answered as gone (2026-12-13); a
result that comes after the tool input opened alone, and loaded nothing or landed from another
folder, reads that input again from its folder, once the user's own load settled (2026-12-12).
The eleventh (2026-12-11): the menu's Back, after Open… and New…, returns to the model the
modeler showed before, a browser's Back without Forward over at most 20 models (the record's
`back`, so it goes on after a chat reload). It saves the canvas first, passes over a model that is
gone and says so, and has no keyboard shortcut. With it, Open… heads its tree with Recent
(2026-12-11): up to five models of the folder that its modelers showed most recently on this
computer, which `widget_list_folder` derives from the records' visits on each call, so Recent keeps
no file of its own; its first row is the active one. And the folders of the path in the menu's
header are menu items (2026-12-11): each opens Open… at that folder, open and active; the models
folder itself, a folder outside it, or one the tree does not list opens the tree at its top.

The twelfth (2026-12-13): one widget holds every modeler, so Open…, New…, Back and Recent open a
model of every notation in place. `apps/web` builds it beside the Live Host's seven, which stay as
they were; designIQ local serves it alone as one `ui://` resource that every open and app-only tool
names. Each notation's engine sits behind `import()` and is evaluated when a model of its notation
first loads; an arch rule turns a static import of one red. The notation of each model's path picks
the engine (`modelerNotationOf`), so nothing new goes over the wire, and the server still refuses a
read of another notation's path (`path/wrong-notation`), so no engine saves its export over another
notation's file. The engine swaps once the read landed; a failed read or an engine that cannot
start keeps the old model on screen under its card. Every engine mounts into a host of its own and
the renderer sheets are scoped as the SPA scopes them, so each notation computes the same styles as
its single widget; the teardown removes the extras, the composition's state, the engine and its
host in that order, with four per-mount leaks fixed first. A modeler's record (schema 2) follows it
across notations; a designIQ before it reads such a record as a newer one's and leaves it alone.
"Ask the assistant to fix it" stays the one `ui/message` a local modeler sends, and its toast says
the request is in the chat, which may leave it in the message box, never that it was sent.

### 8. Where the code lives

A new `apps/local` (not the design note's `apps/local-mcp`); `packages/mcp` stays as it is
([Alternatives](#alternatives-considered)). What it reuses from the Live Host moves to `packages/`
first (`no-app-to-app`); the engines go to a new `packages/model-engines` and, once real sessions
settle the op vocabulary, to Miragon/modeler-suite (2026-12-03). stdout is the protocol, so every
reused module logs to stderr ([code layout][d-code]).

### 9. Distribution

The npm package follows designIQ's major. The plugin, a new `design-iq-local` in the Miragon/skills
marketplace (2026-12-03), starts it with `npx` and so needs Node 20 or later; the `design-iq` skills
plugin is unchanged. The `.mcpb` bundles it and runs in Claude.app's own Node (verified 2026-12-04),
a release asset, since the directory no longer accepts `.mcpb` submissions. On Windows the tools are
claimed as far as CI on `windows-latest` proves them, and the modelers are not until a run on a
real Windows machine passes the checks W1 to W6 (2026-12-05, [Windows][d-win]).

### 10. Phases

Phase 1 (about 2 to 3 weeks, inferred), after the moves of decision 8 ([phases][d-phases]):
decisions 1 to 9, `edit_model` for BPMN and the [CI tests][d-ci]; it ends when the [pending
checks](#pending-checks) have passed against its server.

Phase 2 is done (planned at about 3 to 4 weeks, inferred; its plan, PR by PR:
[local-designiq-phase-2.md][d-plan]): the op engines of Context Map, Board, Value Chain, Team
Topology and DMN (its tables, with the behaviour diff and `accept`, and its requirements diagram)
behind `edit_model`, `describe_operations` and `layout_model` (`tidy`, `redraw` and the new
`repair`), Team Topology's interaction warnings, and the engines and their gate in a worker thread.
The modelers ask Claude for its side panel (K3, unchecked), and a person sets a test case an
accepted edit turned red to today's result with one button in the decision modeler's Checks card.
What the design called a conformance kit is the engine kit (K1 to K18), which every engine passes
over its notation's template, the fixtures the plan names, a CRLF copy and a text near the size
cap; two DMN fixtures the engine refuses by design, the DMN 1.2 file and the decisions package's
`VERSAND`, are its refusals `dmn-edit/unsupported` and `dmn-edit/lossy`. Its last gate, the
checks N0 to N8 against a build, is still open: what of N0 to N4 and N7 needs no Claude runs by
itself in the MCP Inspector ([ADR 0011](0011-modeling-tools-in-the-modeler-suite.md)). The design's
[phases][d-phases] carry its pull requests with what each implements, the decisions in full and a
[session check][d-session] of 41 tasks through the server. It shipped in these pull requests:

- [#504 docs(local): the plan of phase 2, Claude edits every notation](https://github.com/Miragon/design-iq/pull/504)
- [#505 feat(notations, validator, local): Team Topology interaction ends and warnings](https://github.com/Miragon/design-iq/pull/505)
- [#507 refactor(notations, live-client, decisions, local): the DMN read side an engine needs](https://github.com/Miragon/design-iq/pull/507)
- [#506 refactor(model-engines): one change loop for every notation](https://github.com/Miragon/design-iq/pull/506)
- [#510 feat(local): edit_model, describe_operations and layout_model through the engine registry](https://github.com/Miragon/design-iq/pull/510)
- [#511 feat(model-engines, local): the Context Map engine](https://github.com/Miragon/design-iq/pull/511)
- [#509 feat(model-engines): DMN cell checks](https://github.com/Miragon/design-iq/pull/509)
- [#512 test(model-engines): K13 gives windows-latest 2.5 times the bound](https://github.com/Miragon/design-iq/pull/512)
- [#513 feat(model-engines): the Value Chain layouter](https://github.com/Miragon/design-iq/pull/513)
- [#515 feat(model-engines, local): the Board engine](https://github.com/Miragon/design-iq/pull/515)
- [#514 feat(model-engines): Team Topology arrangement and placement](https://github.com/Miragon/design-iq/pull/514)
- [#516 fix(model-engines): the Context Map tidy moves an element a bounded number of times](https://github.com/Miragon/design-iq/pull/516)
- [#519 feat(model-engines, local): the Team Topology engine](https://github.com/Miragon/design-iq/pull/519)
- [#517 feat(model-engines, local): the Value Chain engine](https://github.com/Miragon/design-iq/pull/517)
- [#518 feat(model-engines): DMN decision tables](https://github.com/Miragon/design-iq/pull/518)
- [#524 feat(model-engines, local): the model engines run in a worker thread](https://github.com/Miragon/design-iq/pull/524)
- [#525 fix(model-engines): RectIndex bounds the work for large boxes](https://github.com/Miragon/design-iq/pull/525)
- [#523 fix(model-engines): a Team Topology redraw seats a widened platform under every column it serves](https://github.com/Miragon/design-iq/pull/523)
- [#526 feat(model-engines, local): DMN behaviour diff and accept](https://github.com/Miragon/design-iq/pull/526)
- [#527 test: every test file's results reach the CI log](https://github.com/Miragon/design-iq/pull/527)
- [#528 perf(local): the outline ids of a change are read off the server thread](https://github.com/Miragon/design-iq/pull/528)
- [#529 fix(local): a modeler loads a model near the size cap](https://github.com/Miragon/design-iq/pull/529)
- [#530 feat(model-engines): DMN requirements diagram](https://github.com/Miragon/design-iq/pull/530)
- [#533 fix(local): a create through a dangling folder link is refused in words](https://github.com/Miragon/design-iq/pull/533)
- [#534 fix(local): every free-text field of a graph outline is cut](https://github.com/Miragon/design-iq/pull/534)
- [#536 fix(model-engines, local): the save gate line agrees with the warnings a change added](https://github.com/Miragon/design-iq/pull/536)
- [#537 fix(model-engines): a move goes next to its neighbour or is refused in words](https://github.com/Miragon/design-iq/pull/537)
- [#538 feat(local): the modelers open in Claude's side panel](https://github.com/Miragon/design-iq/pull/538)
- [#539 feat(web): a person sets a failing test case to today's result in the decision modeler](https://github.com/Miragon/design-iq/pull/539)
- and PR 12 of the plan, which closes the phase: the kit over every fixture, these phases and the
  session check

Its decisions, E1 to E23 of the plan: the user chose E1 (a), a board as the second engine; E2 (b),
DMN's tables and requirements diagram, the diagram last; E6 (a), a file not in canonical form
normalized on its first edit, with a note; E10 (a), an `accept` op for a stored case an edit turns
red, sent only after a dry run and the user's yes, the case red until a person updates it; E20 (a),
the whole track; E23 (a), no tools that rename, move or delete a model file. Every other one holds
as recommended: E3 (a), the order Context Map, Board, Value Chain, Team Topology, DMN; E4 (a),
`edit_text` stays for Wardley and Event Storming; E5 (a), the Live Host later, in a PR of its own
with a worker; E7 (a), Team Topology interaction WARNs in the validator; E8 (a), the validator's
fixture repaired, copied first as the corridor fixture; E9 (a), what a schema model files as an
error refused whatever `lint` says; E11 (a), `record_decision_tests` as an optional PR 13 after the
open question below; E12 (a), a reference by an exact, unique name, with a note; E13 (a), the
codes `<notation>-edit/<code>`; E14 (a), the mode `repair`; E15 (a), a layering of their own for
`redraw` of Context Map and DMN; E16 (a), no board node on a Markdown document; E17 (a), a new Team
Topology in columns; E18 (a), the merge order; E19 (a), a platform widened only to reach the
stream-aligned team the same batch connects to it as x-as-a-service; E21 (c), the VcLayouter and
the board helpers ported now, with no issue upstream: the user expects the model engines to move
into Miragon/modeler-suite soon, and the port with them (2026-12-09); E22 (a), no `redraw` for a
board.

What phase 2 leaves for later:

- `validate`'s checks and a decision's case runs still run on the server's thread, 4 to 5 s for
  `validate` near the size cap.
- The behaviour diff of a decision with stored test cases reads its views on the server's thread,
  so a ping waited up to 1.26 s during such an edit near the cap.
- An operation on a requirements diagram near the cap takes 15 to 24 s, most of it the gate's
  validator and the decision analysis.
- The Live Host answers a model in one piece, so the MCP SDK's 10 MiB limit on one stdio message
  still applies there.
- K13's timing bounds hold the time the work's thread ran, the fastest of up to three runs
  (`kitTimed`), since the clock failed them now and then on a loaded development VM or CI runner.
- What is left of the checks N0 to N8, and the open question on `record_decision_tests` below, on which its
  PR 13 waits.

Later: engines upstream; the generic tools on the Live Host in their own PR (2026-12-03), deciding
whether the Live Host's content tools become app-only; Board and Markdown widgets; Wardley and Event
Storming op engines where the text lane falls short.

## Pending checks

Spike 3 verified the Code tab with the `.mcpb` on 2026-12-04 (widget, load and save, the folder from
MCP roots), and this ADR was accepted on that result. Still open from its plan ([in full][d-pending]),
as exit criteria of phase 1 that run against its server rather than the spike: **A2**, the plugin's `whereami` in
the Code tab; **A4 to A6**, the Code-tab canary run and whether the host logs hold message bodies
(if the model can read the `ui://` resource, the key becomes a per-open nonce); the **guard hook**,
which no spike has shipped; **B**, Chat without a folder setting, and whether Chat and Code tab
share a process; **C**, Cowork with the `.mcpb`; the **versions** of the 2026-12-04 run, then the
comment on [claude-ai-mcp#274][cam274]; the **real widgets** in a local run, and the `.mcpb`'s size.
Since 2026-12-13 ([widget changes][d-widgets] 12): does Claude Desktop mount the **one widget**, a
`ui://` resource of 3,582,012 bytes where the DMN widget's 2.1 MB are proven, and how long does its
first canvas take there; and **K4** for "Ask the assistant to fix it", now the one message a local
modeler sends: does it arrive, and how does the host's approval look?

## Consequences

- designIQ runs without a host (one `npx` command or one `.mcpb`, models on disk, history in the
  user's own git), and the hard rule is a property of the server that CI checks, not a prompt
  convention: on the Live Host an agent can read a model's whole text, here it cannot. Paging
  through every Markdown section still reads the whole document.
- The guard hook is best effort and known to run only in Claude Code; in Chat with a filesystem
  extension and in Cowork, only the server's instructions ask Claude to keep its tools off model
  files, and nothing enforces it.
- In phase 1 nobody edits a board through designIQ local, and people alone edit DMN, Team Topology,
  Context Map and Value Chain, in the widget. From phase 2 Claude edits a Team Topology, a Context
  Map, a Value Chain, a board and a DMN decision with `edit_model`; a person still has no designIQ
  editor for a board here, only a text editor that `validate` checks. A decision edit that would
  turn a stored test case red needs the user's yes (`accept`); the case then stays red, and the
  decisions gate with it, until a person updates the case in the decision modeler.
- The full Code-tab experience needs both artifacts, with two sets of the same tools in view. The
  widgets depend on undocumented Desktop behaviour and a `.mcpb` route the directory deprecated.
- One widget for every modeler (2026-12-13): a modeler opens a model of every notation in place and
  navigation writes nothing into the chat, but every view carries the whole bundle, 3,582,012 bytes
  against 2.1 MB for the largest single widget, and its first canvas comes about 200 ms later in
  headless Chromium (unchecked in Claude Desktop). Only the engine family of the models a view
  shows is evaluated, and a switch to another notation took about 40 ms there. `apps/web` builds
  eight widget files, the Live Host's seven and designIQ local's one, from one core.
- Collaboration is out: two people meet in git. Two local processes on one file are safe, an outside
  editor up to the gap between hash and rename. The Live Host gives modules to `packages/`, release
  plumbing grows by one package, and engines here can drift from upstream.

## Alternatives considered

- **Grow `packages/mcp`:** it breaks its read-only contract, adds write tools to its HTTP entry,
  loads widgets and engines onto every read-only user, inverts the layering ([code layout][d-code]).
- **One plugin for everything:** plugin widgets do not render ([claude-ai-mcp#274][cam274],
  [claude-code#112594][cc112594]). **Only a `.mcpb`:** no hooks, no terminal or IDE. **A modeler in
  the browser on localhost** (rejected by the user, 2026-12-03): also a port and a second write
  path. **A remote connector:** the files would leave the machine ([rejected routes][d-routes]).
- **A folder setting at install time**, **any folder as a repository:** rejected by the user. **No
  text edits for Wardley and Event Storming** (design note): replaced by the text lane. **Raw read
  or write of the text DSLs as a fallback:** breaks the hard rule.
- **Markdown as headings and summaries only, a byte budget per document and conversation, or the
  find and replace lane alone:** the user chose the 8 KB section view (2026-12-04).
- **One edit tool per notation:** 9 to 11 KB of descriptions against about 9 KB for the generic set
  (inferred); per-notation op vocabularies behind `edit_model` stay possible.
- **A separate repository:** the user leaned towards an app in this monorepo (2026-12-03); it would
  need the shared packages and the widget build published and pinned first.
- **Opening a model of another notation through Claude** (the hand-off, 2026-12-11 to 2026-12-13):
  the modeler sent ``Open `<path>` in its designIQ modeler.`` as the user, which a chat client may
  hold for the user's approval or leave in the message box, and the model then opened another
  modeler. Replaced by one widget, so no navigation depends on a prompt.
- **Two widgets** (BPMN and DMN in one, the five Miragon renderers in the other): smaller views, but
  a hand-off by message between them would stay. **A self-unpacking widget** (its script gzipped and
  base64-encoded, unpacked with `DecompressionStream` at boot, about 1.9 MB of HTML): one more build
  step for a size no host is known to refuse; it is the recommended answer, still open, if Claude
  Desktop does not show the one widget, rather than navigation by prompts.

## Open questions and follow-ups

- **Markdown and Claude Code's Edit**, which needs a prior Read: does a ranged Read satisfy it?
- **`record` for decision tests** (CLAUDE.md hard rule 5): model-visible, now that Claude edits DMN
  too (phase 2), though only people edit the test cases? Until decided, recording runs in the
  widget's Checks panel only, and a case a decision edit turns red stays red until a person updates
  it there.
- **Where the moved modules live** (`packages/model-engines` and a content-core package, or one);
  **`packages/mcp` long term** (read-only server with fly.io and `list_todos`, or a mode of
  `designiq-local`); **the root id's form** (the absolute path, or a display id the server maps).
- **Does a plugin PreToolUse hook fire for Cowork's own file tools?** What does the eye-with-slash
  icon on the Code tab's tool row mean? Does `whereami` ship, or only in a diagnostics build?
- **Will Anthropic answer** [claude-ai-mcp#274][cam274] and [claude-code#112594][cc112594], and
  document how a server learns a session's folder? **Delete** `spike/local-plugin` after the tests.

[design]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md
[d-servers]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#the-existing-mcp-servers
[d-agents]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#agent-records
[d-render]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#where-mcp-apps-render
[d-spikes]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#spikes
[d-contract]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#content-contract
[d-confirm]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#confirmation-forms
[d-budget]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#outline-budget
[d-guarantees]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#server-guarantees
[d-hook]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#guard-hook
[d-gaps]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#what-nothing-covers
[d-surfaces]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#surfaces
[d-routes]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#rejected-routes
[d-folder]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#folder-detection
[d-write]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#write-path
[d-tools]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#tools
[d-notation]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#per-notation
[d-text]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#text-lane
[d-widgets]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#widget-changes
[d-code]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#code-layout
[d-win]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#windows
[d-phases]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#phases
[d-session]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#session-check
[d-plan]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-phase-2.md
[d-ci]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#ci-tests
[d-pending]: https://github.com/Miragon/design-iq/blob/main/docs/local-designiq-design.md#pending-checks
[cam274]: https://github.com/anthropics/claude-ai-mcp/issues/274
[cc112594]: https://github.com/anthropics/claude-code/issues/112594
[ea825]: https://github.com/modelcontextprotocol/ext-apps/issues/825
