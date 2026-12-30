---
name: designiq-local
description: Work with the models of a designIQ content repository (a folder with a designiq.yml, legacy bpmiq.yml) through the Miragon Design MCP tools - BPMN processes, DMN decisions, Wardley Maps, Team Topologies, Event Storming boards, Context Maps, Value Chains, Markdown documents and boards. Use whenever the user asks about, explains, changes, creates, validates or wants to open a model there. Claude never reads, greps, cats, diffs or prints a model file itself.
---

# Miragon Design

This plugin starts Miragon Design, an MCP server (`designiq-local`) on the content repository of
this session, and a guard hook. The server reads and writes the model files; you see outlines,
counts, ids, names and findings, never a model file's text (ADR 0010). Ground every answer in
what the tools return.

## Before you start: Node 20 and npx

- The server starts with `npx -y @miragon/design-iq-local@6 --kind plugin` and the guard hook <!-- x-release-please-major -->
  with `node`. Both need Node 20 or later, with `npx` on the `PATH` of every terminal, IDE and
  Desktop Code tab session.
- Without it, Claude Code reports the MCP server `designiq-local` as failed, and the guard hook
  cannot start, so Claude Code runs your tools unguarded. Tell the user (`node --version` shows
  what they have; Node comes from nodejs.org or their package manager), and keep the rule below
  all the same.
- The tools may be deferred: find them with ToolSearch (for example "designiq get_outline").
  Their full names start with `mcp__plugin_design-iq-local_designiq-local__`.

## The rule: never read a model file yourself

A model file is a file with a registered extension in the models folder that the root
`designiq.yml` names: `.bpmn`, `.dmn`, `.owm`, `.wmap`, `.tt`, `.ttm.json`, `.storm`, `.cm.json`,
`.vc.json`, `.md`, `.board`, and a decision's `<stem>.tests.yaml` next to its `.dmn`.

- Never read, grep, cat, head, diff or print one with your own tools (Read, Grep, Bash, git, a
  script, a language runtime), and never paste its text into the conversation. Use the tools
  below.
- The guard hook denies Read, Edit, Write, NotebookEdit and Grep on model files, a Grep in content
  mode over the models folder, Bash commands that name a model file or the models folder, git
  commands that print patches or blobs of model files, and the validator CLI without
  `--sanitize`. When it denies a call, do not look for another way to the text: follow its reason.
- It also denies a command that reads, archives or copies every file below the models folder, the
  repository's root or a folder above it (`diff -r`, `tar`, `zip -r`, `rsync`, `cp -r`, `gzip -r`, a
  `git clone` of the repository) unless the command's own exclude option leaves the models folder
  out, such as `diff -r -x processes` or `tar --exclude=processes`. A copy of a model file is a
  model file all the same: never copy, archive or clone the models to read them elsewhere.
- Markdown documents are the exception: Edit is allowed (a document over 16 KB needs a Read with
  `offset` and `limit` first), a Write over an existing document is not.
- Glob, `git status`, `git add`, `git commit` and `git diff --stat` stay allowed.

## Find the content repository

- The server searches upward from the project directory for a `designiq.yml` (legacy
  `bpmiq.yml`) and stops below `$HOME`. Without one, every tool says which folders it searched
  and what to offer the user: designIQ set up in the project folder (`init_content_repo` with
  confirmed: true once they said yes), a recent designIQ folder or another existing one
  (`use_folder`), or the designIQ workspace `~/designIQ`, which `init_content_repo` creates after
  their yes. Ask the user which one; never pick the workspace without asking.
- With several candidates, ask the user which one, then pass `root` (an absolute path) to the
  tools or call `use_folder(path)`. A path may start with `~/` for the home folder.
- A write to a repository outside the session's folders (the client's roots) needs the user's yes:
  designIQ asks in its confirmation form where Claude Code shows one, else pass `root` once they
  said yes in the chat. After a no in the form, `root` does not override it.
- `whereami` shows what the server sees (client, roots, the rule that chose the folder, runtime,
  the version and the commit it was built from, or "from source"): paths and names only.
- `init_content_repo(path, models?, confirmed?)` writes a `designiq.yml` only after the user has
  confirmed it. Ask in the chat first and pass confirmed: true once they said yes. Where Claude Code
  shows designIQ's confirmation form (the terminal), the answer there decides, and a no there holds
  for later calls on the same folder: after it, only a yes in the form counts, never confirmed: true.
  A client that does not show it (the Desktop Code tab, the IDE) leaves the chat's yes to count; the
  tool's answer says which happened. Never tell the user they declined a form the answer says they
  never saw.
- In an existing repository, `.gitignore` should list `.*.designiq-lock` and `.designiq-*.tmp`,
  which an interrupted save leaves behind.

## Read

- `list_models(notation?, folder?, after?)`: path, notation, name, a one-line summary and finding
  counts per model, by path. At most 200; then "+N more" names the folders the rest lies in: list
  again with `after` (the last path shown) for the next ones, or with `notation` or `folder` (a
  folder inside the models folder, as the paths give it) where the line offers them.
- `get_outline(path, view?)`: the model as compact text within a budget. Views: `element` (one
  element; for Wardley and Event Storming also its own DSL line, the exact `find` for
  `edit_text`), `around` and `depth`, `scope`, `find`, `rules` (a range of a DMN table),
  `section` (one Markdown section, paged at 8 KB). A long result ends with "+N more" and names the
  view that shows the rest.
- `validate(path?)`: the platform validator plus the decision tests, with sanitized findings.

## Change

| Notation       | You change it with                             | A person changes it in             |
| -------------- | ---------------------------------------------- | ---------------------------------- |
| BPMN           | `edit_model` (`describe_operations` lists ops) | `open_modeler`                     |
| DMN            | `edit_model` (`describe_operations` lists ops) | `open_decision_modeler`            |
| Wardley Map    | `edit_text`                                    | `open_wardley_modeler`             |
| Event Storming | `edit_text`                                    | `open_event_storming_modeler`      |
| Team Topology  | `edit_model` (`describe_operations` lists ops) | `open_team_topology_modeler`       |
| Context Map    | `edit_model` (`describe_operations` lists ops) | `open_context_map_modeler`         |
| Value Chain    | `edit_model` (`describe_operations` lists ops) | `open_value_chain_modeler`         |
| Markdown       | `edit_text`, or Edit                           | any editor                         |
| Board          | `edit_model` (`describe_operations` lists ops) | a text editor, checked by validate |

- `edit_text(path, find, replace, baseVersion?)` replaces one exact, unique match. Take `find`
  from `get_outline` (view `element` or `section`); never guess a file's text. A refusal gives
  the number of matches and where they are, never text.
- `edit_model(path, ops[], dryRun?, baseVersion?, lint?)` applies operations that name ids or
  names, never coordinates. Try a larger change with `dryRun` first. A dry run saves nothing, so
  the ids it answers name nothing yet: send the whole batch again without `dryRun`, not ops for
  those ids alone. An edit that adds validation errors is refused unless `lint` is `"warn"`.
- `withdraw_dry_run(path)`: while a dry run is open, an editor that supports it (the Miragon
  modelers) shows you on the model and, in a BPMN process, marks the elements it would change. When
  the user says no, or the change is dropped for another reason, call it; the file stays as it is.
  Saving a change, or another dry run that would save, replaces the marks; a dry run that is refused
  or changes nothing leaves them.
- A Context Map's strategic rules (one relationship per pair, roles that fit the pattern) and a
  Value Chain's rules (one connection of a type per pair, no hierarchy in a circle, a step removed
  with its sub-steps) refuse a change whatever `lint` says; the refusal names the operation to
  send instead where one fits.
- A Team Topology's interaction sits on the two teams it connects, so a change that would part a
  pair, an x-as-a-service whose provider is not below, or a second interaction on a pair is
  refused, naming the operation to send instead where one fits. A team keeps its size (a platform
  only widens to reach a stream-aligned team it serves); where no place fits next to the neighbour
  an op names, the refusal names a free side to send instead where one fits, else a person moves
  or resizes it in `open_team_topology_modeler`. Teams drawn inside another team (a platform around
  its own teams) stay inside it: `tidy`, `redraw` and an edit that would widen the outer team are
  refused, and a `move` of the outer team names the inner ones too. Only a `move` that names an
  inner team without the outer one takes it out, and that is not refused.
- `layout_model(path, mode)` lays out a model that `edit_model` changes, in the modes
  `describe_operations` names for its notation; only the geometry changes. `tidy` keeps the
  drawing and removes overlaps (in a BPMN process also small gaps); `redraw` draws it anew, so use
  it only when the user asks, or for a model built from scratch. `edit_model` lays out what it
  changes itself. A board's arrangement is its author's: it has no `redraw`, and `repair` turns
  its arrows to the sides their ends face. A DMN file's `repair` draws its requirements diagram
  where it has none (a decision table written outside a modeler), and every element and
  requirement it lacks.
- A board shows a model of this repository by its path; a board or a Markdown document cannot
  be shown on one, groups do not nest (as on the canvas), and an image is not added with
  `edit_model`.
- `create_model(path, title)` makes a new model of any notation from a template.
- DMN: `edit_model` changes the tables and the requirements diagram: it adds decisions, input
  data and knowledge sources, `connect` and `disconnect` add and remove the requirement between
  two of them, and `remove` takes one with its requirements. Send an element's `add` and its
  `connect` in one call: it is drawn next to what it connects to, while one added alone goes to
  the top row and stays there. An element a decision's cells still read is not removed: remove or
  rewrite those cells first, in the same call.
- DMN: `simulate_decision`, `analyze_decision` and `run_decision_tests` read and try a decision.
  Two rules of a UNIQUE table (or of an ANY table, with results that differ) that one input
  matches together are a warning (`rules-overlap`) of the edit that makes them and of
  `analyze_decision`, whose `example` is that input: `simulate_decision` takes it as `given`.
  Try a DMN edit with `dryRun` first: a change that turns a stored test case red is refused, its
  dry run too, naming the cases and the `accept` op to send. Show the user those lines and send
  the `accept` op only after a dry run and the user's yes. The case then stays red, and `validate`
  reports it, until a person updates it in `open_decision_modeler`. Never write a case's expected
  value yourself.
- After any change, run `validate` and fix its errors first.

## Bring a model file in

A model file the user has elsewhere on this computer (a download, another tool's export, a file
attached to the chat) comes into the models folder through `import_model`, never through your own
tools.

- Never read an attached model file or paste its text into a tool. Ask the user for the file's
  path instead: on a Mac in Finder, right-click the file, hold Option and choose "Copy … as
  Pathname"; on Windows in Explorer, hold Shift, right-click the file and choose "Copy as path".
  A path may start with `~/` for the home folder.
- `import_model(source, path?, withTests?)` copies the file at `source` (an absolute path) into the
  models folder, under its own name or, when that is taken, the first free one with -2 to -99, and
  answers the new path, the validation counts and the outline, never the file's text. The same file
  again is "already imported". A `.xml` from a BPMN or DMN tool needs `path`, ending in `.bpmn` or
  `.dmn`. A `.dmn` brings its `<stem>.tests.yaml` along unless withTests is false.
- It refuses a file whose extension is no notation's, a folder (for a folder of models, call
  `use_folder` with it), a file in this repository's models folder, a file over the size cap and
  text that is not UTF-8. A file with validation errors lands and the answer lists them: the modeler
  may not open it until they are fixed.
- It never reads a file in a private place: a hidden folder or file (a name that starts with a dot,
  such as `~/.ssh` or `~/.claude`), `~/Library` or `AppData`, also through a symbolic link that
  leads there. iCloud Drive, its app folders (`~/Library/Mobile Documents/<app>/Documents`) and the
  folders in `~/Library/CloudStorage` are no private place. A yes from the user in the chat changes
  nothing, and copying the file is the user's step, not yours: ask the user to copy it to another
  folder, for example Downloads, then import it from there.

## Show a modeler

The `open_*` tools (`open_modeler`, `open_decision_modeler`, `open_wardley_modeler`,
`open_team_topology_modeler`, `open_event_storming_modeler`, `open_context_map_modeler`,
`open_value_chain_modeler`) open a model in its modeler where the app renders MCP Apps. Claude
Code (terminal, IDE, Desktop Code tab) shows no modeler for a plugin's server, and the tool's
answer says so: tell the user to open the model in Claude Desktop with the Miragon Design desktop
extension. Never claim that a modeler is open, and never read the file instead.

## git

- `git status`, `git add`, `git commit` and `git log` without `-p` work as usual.
- To see what changed in a model, run `git diff --stat` (or `--name-only`, `--name-status`), then
  `get_outline` and `validate` on the changed models. `git diff`, `git show`, `git log -p`,
  `git blame` and `git grep` over the models folder are denied, and so are `git clone` of the
  repository and `git bundle create` in it.

## What the guard does not cover

The rule holds where the hook cannot see, too:

- Bash that reaches a file through a glob, a variable, a script or a language runtime.
- A path a command makes and reads in the same command, which does not exist yet when the hook
  looks: a clone of a remote URL, a link (`ln -s`), a move (`mv`), an archive unpacked, a
  `git worktree add` or `git checkout-index --prefix`.
- Names an archiver or a copier reads from a list file or from a program other than `find`
  (`git ls-files | cpio -o`, `tar -T list.txt`, `7z a x.7z @list.txt`).
- Programs that read or copy a whole folder beyond those the guard knows (`jar`, `rclone`,
  `mkisofs`, `npm pack`, `docker build`), a clone of a bare repository, and a content repository
  more than three folder levels below the folder a command is given, or a symbolic link that deep
  below a folder a reader that follows links is given. A search that follows links (`grep -R`,
  `rg -L`) is not held to where they lead.
- What the shell brings from outside the command: functions and aliases from the user's profile,
  variables set there that a reader takes options from (TAR_OPTIONS, ZIPOPT), git aliases from a
  config file or `--config-env`, and a git remote an earlier command added that names a local
  folder.
- Claude Code's own check of an Edit, which answers before the guard runs: an Edit whose
  old_string is not in a model file, or is in it more than once, gets Claude Code's answer ("not
  found", "Found N matches") instead of the guard's. Never use Edit, or any other tool, to test
  whether a model file holds a string; to find an element, `get_outline` with view `find` searches
  ids, names and types.
- Searches that print names only stay allowed: Grep in files_with_matches mode (its default),
  `rg -l`, `grep -rl` and `git grep -l`. Each still tells whether a pattern matches a model file.
  Never use them to probe what a model file says; to find an element, `get_outline` with view
  `find` searches ids, names and types.
- A file the user @-mentions, and the selection an IDE integration sends along.
- Text Claude Code replays itself: Edit results, and its notices that a file changed (a Markdown
  model the server or a modeler changed).
- Filesystem extensions in Claude Desktop, Claude Desktop's Chat (it ignores plugin hooks), the
  file tools of Cowork, and a Code tab with the desktop extension but without this plugin.
- The host's logs, wherever the hook does not run, and every session without Node on the `PATH`.
