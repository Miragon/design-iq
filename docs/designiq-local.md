# designIQ local in Claude Desktop

designIQ local lets Claude work with the models on your own computer, without a server, a login
or git. It reads BPMN processes, DMN decisions, Wardley Maps, Team Topologies, Event Storming
boards, Context Maps, Value Chains, Markdown documents and boards as outlines, checks them, edits
processes, decisions, Team Topologies, Context Maps, Value Chains, boards, Wardley Maps, Event
Storming boards and documents, brings in a model file from elsewhere on your computer, and opens
every notation but Markdown and boards in a designIQ modeler, where you edit the model yourself.

It comes as a Claude Desktop extension, a file named `miragon-design.mcpb` that every designIQ
release after 5.20.0 carries ([Download and check](#download-and-check) names the file of the
releases before). In Claude Desktop the extension is called **Miragon Design**: its install dialog
and Settings > Extensions show that name, and Claude knows the extension by it. It runs in the
Node that Claude Desktop brings, so you install nothing else.

## What it is

- **Your models are files.** A designIQ folder is any folder with a `designiq.yml` in it, which
  names the folder its models are in. Every file there with a model extension (`.bpmn`, `.dmn`,
  `.owm`, `.storm`, ...) is a model.
- **designIQ local never hands Claude a model file's whole text.** Claude sees an outline
  (names, steps, connections, counts), and when it asks, one section of a document or the lines
  of one element of a Wardley Map or Event Storming board. It changes a model through edits that
  designIQ applies to the file: operations on the elements of a process, a decision, a Team
  Topology, a Context Map, a Value Chain or a board, exact replacements in the text of a Wardley
  Map, an Event Storming board or a Markdown document. A decision's operations reach its tables
  and its requirements diagram: designIQ draws what Claude adds there next to what it is connected
  to, and does not remove what a table still reads. Claude can also tidy a diagram, draw it anew
  or draw what has no place in it yet. An edit of a decision runs its stored test cases before and
  after the change: one it would turn red stops the edit until you say yes, and then stays red
  until you update it in the decision modeler: under a failing case its Checks card offers
  **Update to today's result**, which shows the expected result and today's, and records today's
  on your second click. An edit that lets two rules of a UNIQUE table match one input together
  says so, with that input, and so do the decision checks. The modelers load and save the file
  themselves, with a key that only they hold.
- **Nothing to set up at install time.** designIQ local asks for no folder when you install it.
  It uses the folder of your session, a recent designIQ folder or one you name, and offers your
  designIQ workspace when there is none ([First steps](#first-steps)).

The same server also runs as a Claude Code plugin for the terminal and the IDE, under the same
name. This page is about the desktop extension.

## Requirements

- Claude Desktop on macOS or Windows (10 or 11), a current version.
- No Node, no terminal and no setting: the extension runs in Claude Desktop's own Node.

On Windows designIQ local is a preview: designIQ's CI runs the tools' tests on Windows, and the
modelers on Windows are not checked yet. [Windows](#windows) says what that means and what to know
there.

## Download and check

Every release after 5.20.0 carries the extension under the same names, so these two links always
lead to the newest one:

- [miragon-design.mcpb](https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb)
- [miragon-design.mcpb.sha256](https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb.sha256),
  its checksum

Releases 5.19.0 and 5.20.0 carry the same extension as `design-iq-local.mcpb`, with
`design-iq-local.mcpb.sha256` ([5.20.0](https://github.com/Miragon/design-iq/releases/tag/v5.20.0)).
If you download one of them, keep that name, since its checksum file names it, and check it with
`shasum -a 256 -c design-iq-local.mcpb.sha256` (on Windows, the lines below with that name).

Download both into one folder. To check that the file is the one the release built, run this in
Terminal, in that folder:

```sh
shasum -a 256 -c miragon-design.mcpb.sha256
```

It prints `miragon-design.mcpb: OK`. If your browser renamed the file
(`miragon-design (1).mcpb`), rename it back first. On Windows, check it in PowerShell
([Windows](#check-the-download-on-windows)). Or download and check in one go:

```sh
cd ~/Downloads
curl -fLO https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb
curl -fLO https://github.com/Miragon/design-iq/releases/latest/download/miragon-design.mcpb.sha256
shasum -a 256 -c miragon-design.mcpb.sha256
```

## Install

1. Double-click `miragon-design.mcpb`. Claude Desktop opens its install dialog. Or open
   **Settings > Extensions** in Claude Desktop and drag the file onto that page.
2. If Claude Desktop warns that the extension is not signed, that is expected: Miragon Design is
   not signed yet, because signed extensions do not work in Claude Desktop today
   ([mcpb#278](https://github.com/modelcontextprotocol/mcpb/issues/278),
   [mcpb#276](https://github.com/modelcontextprotocol/mcpb/issues/276)). The checksum above and
   the [build provenance](#for-admins) say where the file comes from.
3. Confirm the installation. The extension shows up as **Miragon Design** in Settings >
   Extensions.

## First steps

Start a chat and ask for something designIQ does, for example "Create a process Order intake
with Miragon Design". Without a folder, Claude answers with the places it can use:

- **your designIQ workspace**, the folder `designIQ` in your home folder (`~/designIQ`, on
  Windows `%USERPROFILE%\designIQ`). Claude
  asks you first; once you say yes, designIQ creates it with a `designiq.yml` whose models
  folder is the workspace itself, so a model file you put there is a model at once.
- **your recent designIQ folders**, the ones designIQ local used before.
- **any other folder you name** that has a `designiq.yml`.

When exactly one recent folder exists and the chat names none, designIQ local uses it without
asking. Every answer names the folder it acted on. Claude Desktop's Code tab hands its project
folder over, so a session there works on that folder. The folder Claude Desktop starts designIQ
local in (`/` on macOS, Claude's program folder or `C:\Windows\System32` on Windows) never counts
as yours: designIQ looks for no `designiq.yml` there or in a folder above it. That holds also when
"Use built-in Node.js for MCP" is off in Claude Desktop's settings.

The workspace never goes into Documents, Desktop or Downloads, which macOS guards with a
permission prompt, or into a folder iCloud Drive or OneDrive syncs.

To name a folder, paste its full path into the chat. A path in your home folder may start with
`~/` (on Windows also `%USERPROFILE%\`), and the quotes Windows Explorer's "Copy as path" puts
around a path are fine.

## Bring a model file in

A model file you have elsewhere, a download or another tool's export, comes into your designIQ
folder by its path. Copy the file's path and paste it into the chat, for example "Import
/Users/me/Downloads/order-intake.bpmn with Miragon Design":

- **On a Mac**, in Finder: right-click the file, hold the Option key and choose "Copy … as
  Pathname".
- **On Windows**, in Explorer: hold Shift, right-click the file and choose "Copy as path".

Claude calls `import_model`, which copies the file into the models folder of your designIQ folder:

- under its own name, or, when a file or a model of that name is there already, under the first
  free one from `-2` to `-99` (`order-intake-2.bpmn`). It never writes over a file. The same file
  imported again is "already imported", and nothing is written.
- A `.xml` file from a BPMN or DMN tool comes in when you say which it is, as a name ending in
  `.bpmn` or `.dmn` ("Import ... as processes/order-intake.bpmn").
- A decision (`.dmn`) brings its test file `<name>.tests.yaml` along when it lies beside it.
- A file with validation errors comes in, and Claude tells you about them: the modeler may not
  open it until they are fixed.
- A board (`.board`) is saved the way designIQ saves every board, so its bytes may differ from the
  file's (line ends, spaces, the order of its keys) while its content is the same. The same board
  imported again is "already imported" too.

It refuses a file whose extension is no model's (`.bpmn`, `.dmn`, `.owm`, `.wmap`, `.tt`,
`.ttm.json`, `.storm`, `.cm.json`, `.vc.json`, `.md`, `.board`, or `.xml` with a name as above), a
folder (name it as your designIQ folder instead), a file that is in this folder's models already, a
file larger than a model file may be, and a file that is not UTF-8 text (save a UTF-16 file as
UTF-8 first). A file from another designIQ folder is copied; Claude can also work on it where it is
when you name that folder.

It never reads a file in a private place, where programs keep their settings and keys: a hidden
folder or file, whose name starts with a dot (`~/.ssh`, `~/.claude`, `~/.config`, or `.notes.md`
anywhere), and `~/Library` on a Mac or `AppData` on Windows, also when a symbolic link leads there.
Your cloud drives on a Mac are not private: a file in iCloud Drive, also in an app's folder there
(Obsidian, Pages), or in a folder of `~/Library/CloudStorage` (OneDrive, Dropbox, Google Drive, Box)
comes in. A yes in the chat does not change this. Copy the file to another folder, for example
Downloads, then import it from there.

Claude sees the outline of the imported model, never the file's text. Do not attach a model file
to the chat: its text goes to Claude with your message, before any tool runs. Copy its path and
paste that instead. If you attached one anyway, designIQ's instructions ask Claude to ask you for
the path and import the file from there, not to work from the attachment.

## Where the modelers show

The modelers are MCP Apps, which Claude Desktop shows beside the chat only on some of its
surfaces:

| Where             | Modeler                                                                                       | The tools |
| ----------------- | --------------------------------------------------------------------------------------------- | --------- |
| The Code tab      | shows                                                                                         | work      |
| The classic chat  | shows; in a new chat perhaps only after your next message                                     | work      |
| An incognito chat | shows, as reported                                                                            | work      |
| The unified Chat  | reported to show only after your next message, or not at all                                  | work      |
| Cowork            | reported not to show in a session that runs in the cloud, and to show in one on your computer | work      |

Where no modeler shows, Claude asks you to send another message, which is often enough in a new
chat ([claude-code#108122](https://github.com/anthropics/claude-code/issues/108122)), and
otherwise suggests the Code tab or an incognito chat. A Code session started from the
new-session screen may lack the extension's tools
([claude-code#113877](https://github.com/anthropics/claude-code/issues/113877)).

The table is what designIQ's own runs (the Code tab, the classic chat) and public reports (the
rest, [claude-ai-mcp#1133](https://github.com/anthropics/claude-ai-mcp/issues/1133) for Cowork)
showed in December 2026. Claude Desktop changes often; `whereami` names the connection a chat
uses (its client name), which helps when a report on GitHub needs it.

designIQ asks Claude to open each modeler in Claude's side panel, beside the conversation, at about
half the chat's width. Drag the panel's edge to widen it. The buttons in the panel's title bar make
the modeler fill the chat area or put it back into the conversation; the modeler's own Exit
fullscreen button at its top right puts it back too. A modeler opened later takes the panel over,
and the one before it goes back into the conversation. Claude has the side panel only in a
conversation with its unified experience, which combines Chat and Cowork, and not in every
organization. It leaves the modeler in the conversation when the panel shows something else (a
file, another app), after you closed the panel on a designIQ modeler in the same conversation
(until you open one with Claude's expand button above it, or reload), in a narrow window, and in a
conversation without the side panel. Where the panel shows something else or you closed it, the
modeler's Open fullscreen button, or Claude's expand button, opens it in the side panel. In a
narrow window, or in a conversation without the side panel, the Open fullscreen button makes it
fill the chat area, where Claude offers that. Before designIQ asked for the side panel, its
modelers showed in the conversation (December 2026, Claude Desktop on macOS, designIQ local
5.19.0).

### Export an image

Every modeler's menu offers Export as PNG and Export as SVG: the BPMN and DMN modelers as well as
the Wardley Map, Team Topology, Event Storming, Context Map and Value Chain ones. The image is
named after the model's file. The DMN modeler exports its decision requirements diagram (DRD); in a
decision table the two entries stay off, with "Open the DRD to export an image".

The modeler hands the image to Claude Desktop, which offers to save it where it supports downloads
from a modeler. For this desktop extension, Export as PNG or SVG opened Claude Desktop's save
dialog (December 2026, Claude Desktop on macOS, designIQ local 5.19.0). Where a client does not
support it, the modeler says that your client cannot save files from it. designIQ local never
writes an exported image into your designIQ folder.

## Other models in the modeler

A modeler stays open while you move on to another model. Its menu starts with these entries:

- **Open…** shows every model in your designIQ folder as a folder tree, whatever its kind, each
  with its icon and its name. The folders down to the model you have open show open, and that
  model is marked "Open now". Since 2026-12-11 **Recent** heads the tree: up to five models of
  this folder that its modelers showed most recently on this computer, newest first, one in a
  sub-folder with that folder beside its name, without the model you have open. It counts the
  modelers of every chat on this computer in this folder, and a model that was moved, renamed or
  deleted since drops out. When Recent has models, the first one is selected, so Enter in the
  field above the tree opens the model shown most recently besides yours; otherwise the model you
  have open is selected. Recent closes and opens as a folder does and is open again the next
  time. Click a folder or press the right and left arrow keys to open and close it; the up and
  down arrow keys move through the tree, typing a name's first letters jumps to it, Enter opens
  the model and Escape closes the tree. Type into the field above the tree to filter by name or
  path across all folders; Recent hides while you filter. Every model of a kind a designIQ
  modeler opens (a process, a decision, a Wardley Map, a Team Topology, an Event Storming board, a
  Context Map, a Value Chain) opens in place, from Recent as from the tree: the modeler changes to
  the editor of that kind, and its menu, its title and its tools change with it. No message goes
  into the chat. Until 2026-12-13 a model of another kind said "Opens through Claude" and went to Claude
  as a message from you, for Claude to open it in a modeler of its own.
  A Markdown document or a board says "No modeler yet": no modeler of this extension shows it.
  Choosing it sends nothing, and while you are on its row the line under the tree says "No
  designIQ modeler opens it yet. To work on it, ask Claude in the chat."
  A folder with more than 500 entries shows the first 500 and says how many there are, such as
  "Showing 500 of 812. Type to filter.": what you type then searches all of them. A folder whose
  name the tree cannot open (a tab or a backslash in it, which macOS and Linux allow) is counted
  the same way, and typing finds the models in it.
- **New process…**, **New Wardley Map…** and so on, named after the kind of model on screen, ask
  for a name and the kind of model, the one on screen chosen at first, and show the file they
  create: in the folder of the model you have open, with the extension of that kind. designIQ
  writes the same starter that Claude's `create_model` writes, never over a file that exists and
  never with the file name of another model of its kind in another folder; when it refuses, the
  modeler shows why and keeps the name you typed. The new model opens in place, whatever its kind.
  A modeler that only shows a model offers no New.
- **Back** (since 2026-12-11), named after the model it returns to, such as "Back to
  order-to-cash", returns to the model the modeler showed before, of whatever kind, as a
  browser's Back does. Each
  time you open another model in the modeler, with Open…, New… or the line under the menu button,
  the model you leave goes on top of its list, and Back opens the newest one there. The list holds
  up to 20 models and has no Forward. A model that was moved, renamed or deleted since is passed
  over, and the modeler says which; when every model on the list is gone, the modeler stays where
  it is and says so. When you open another model while Back is still on its way, your choice
  wins. While the list is empty, the menu shows Back greyed out with "No earlier model
  in this modeler". Back keeps its list after a reload of the chat too, as the modeler keeps the
  model it shows ([After a reload of the chat](#after-a-reload-of-the-chat)). It has no keyboard
  shortcut yet: in the open menu, type B.
- **The path** at the top of the menu, such as `processes/finance/invoice.bpmn`, opens Open… at
  one of its folders (since 2026-12-11): click a folder, or reach it in the open menu with Home or
  the up arrow key. The tree then shows with that folder open and selected, Recent still above
  it; the models folder itself, or a folder outside it, opens the tree at its top. When the tree
  does not list the folder, because it was moved or deleted since, holds no model the tree lists,
  or sits in a folder that holds more than the tree shows, the tree opens at its top too and says
  why. While Claude's change waits for your decision on its card, the folders are greyed out, as
  Open… is.

Before it opens the other model, with Open…, New… or Back alike, the modeler saves the one you
worked on. When that save does not go through (no connection, a change of Claude's that waits for
your decision on its card, a save that failed), the model stays open and the modeler says why, so
no change is lost. A decision also stays open while its Checks card holds a test case you have not
saved yet. The modeler tells Claude the path of the model you opened or created, after Open… and
New… the folder it is in too (after Back and the line under the menu button the path only), never
its content, each between backticks, such as
``The user opened `processes/order.bpmn` in the designIQ modeler, in the folder `/Users/ana/designIQ`.``
A path or a folder with a control or invisible character or a backtick is left out, and so is one
too long for the note's 1 KB. Such a note reaches Claude where your client passes it on; Claude
Desktop is reported not to ([claude-ai-mcp#826](https://github.com/anthropics/claude-ai-mcp/issues/826)).
So since 2026-12-11, before Claude reads, changes or discusses "the model in the modeler", it asks
designIQ which model each of its modelers in the chat shows now, also after a reload of the chat,
and reads that one through its outline. When more than one modeler could be meant, Claude asks
you which, unless you named the model. Naming the model still helps.

### An empty model

A model that holds only its starter (a process's start event, a decision's empty table, a map's
title) shows a card such as "This process is empty" or "This Wardley Map is empty", with how to
add the first element. It does not block the canvas and goes away with your first change.

### A file that is gone

While you can see it, the modeler checks every few seconds that its file is still there. When the
file was moved, renamed or deleted outside the modeler, a card says so and offers **Open another
model** and **New process…** (or the kind of model on screen). Nothing is saved meanwhile. A
change you had not saved yet stays on the canvas behind the card, and the card says that opening
another model discards it. When the file comes back under its name, the card goes away and the
modeler saves that change.

### After a reload of the chat

Since 2026-12-11 a modeler remembers which model it shows. When you reload the chat, it is meant
to show the model it showed last, from the same folder, not only the one Claude opened in it, and
since 2026-12-13 also when that model is of another kind: a modeler Claude opened on a process may
come back on a decision you opened in it. This
is not checked in Claude Desktop yet: should Claude open the model again on a reload, the modeler
shows the model Claude opened, as before. Whenever it shows another model than the one Claude
opened, a line under the menu button says so: "Claude opened `order-to-cash.bpmn` here". Its
button opens that model again, after your changes are saved, as **Open…** does, and **Back** goes
on from the models the modeler showed before the reload.

The modeler keeps this on your computer, beside the list of recent folders ([Uninstall](#uninstall)).
In a chat on another computer where the folder is at the same place, once its record was removed as
old (each time Claude opens a model, designIQ removes the records of modelers unused for 90 days,
see [Uninstall](#uninstall)), or when the model it showed last cannot be opened any more, it shows
the model Claude opened, and a message says why when it could not reopen the other one. When the
folder was renamed or moved, no longer holds its `designiq.yml`, or is not at that place on the
other computer, the modeler opens no model of another folder: a card says the folder is gone and
asks you to open the model again (since 2026-12-12). **Try again** on that card shows the same card
while the folder is gone and opens the model once it is back (since 2026-12-13). Your saved changes
are in the files either way. A change you had not saved yet when you reloaded is gone, as before.

### A large model

A model file may hold up to 8 MB. Every model up to that size opens in its modeler and saves back:
near the limit the modeler loads it in a few parts, which takes a moment longer, and when someone
else saved it in the meantime, the card that asks what to do loads their version the same way.
When a save finds more problems than one answer can list, the modeler lists the first and counts
the rest; the save itself has landed. A file larger than 8 MB does not open in a modeler. A
decision table or test file of several megabytes can be too large for the decision modeler's
Checks card, which says so, and near the limit each test case of a decision takes about half a
second to run.

## Update

An installed extension does not update itself, and designIQ local makes no update check. To
update, download the newest `miragon-design.mcpb` (the same link as above) and open it. Every
version has the same extension id, so Claude Desktop is expected to install it in place of the
older one. If **Settings > Extensions** still lists the older version afterwards (a version from
before the extension was called Miragon Design shows up as **designIQ local**), uninstall it there
(your models, the list of recent folders and, since 2026-12-11, the modelers' records stay, see
[Uninstall](#uninstall)) and open the new file again. Claude Desktop is reported not to install
the same version again, so a file you already installed changes nothing. To see which version runs, ask Claude to call `whereami` of
Miragon Design; its first line starts with `Miragon Design` and the version, and the line after
it names the commit the file was built from (`build: commit 1a2b3c4`), which tells two files of
one version apart, such as test builds.

## Uninstall

In **Settings > Extensions**, open Miragon Design and uninstall it. Your models stay where they
are, the designIQ workspace too. So does the list of recent folders, which holds folder paths
only: `~/Library/Application Support/designIQ/state.json` on macOS,
`%LOCALAPPDATA%\designIQ\state.json` on Windows. So does the folder `modelers` beside it, which
holds one small file per modeler Claude opened (since 2026-12-11): the folder, the model it opened,
the model it showed last and the ones before, paths and times only, never a model's content.
Each time Claude opens a model in a modeler, designIQ removes the files there that have not
changed for 90 days, and the oldest ones while there are more than 200. The third place is the folder
`.designiq/agents` in your home folder, which names the models Claude is working on (since
2026-12-25): designIQ removes each file there itself. One that a killed program left goes when Claude
works on a model after a later start, once it is more than ten minutes old. Delete the list and the
folders by hand if you want them gone.

## Windows

designIQ local runs on Windows in the Node that Claude Desktop brings, as on macOS. **On Windows it
is a preview.** designIQ's CI runs the tools' tests on Windows for every change to designIQ local,
on the extension file too: listing, outlines, checks, edits by Claude, creating models and saving.
That job is new and does not hold a release back yet, so its results are no promise yet; this page
says when they are. **The modelers on Windows are not checked yet.** Whether they show and save in
Claude Desktop on Windows is open until a run on a real Windows machine confirms it, and this page
says so once one has. Reports say that Claude Desktop on Windows may leave out what a modeler needs
to show
([claude-ai-mcp#1069](https://github.com/anthropics/claude-ai-mcp/issues/1069),
[claude-ai-mcp#1384](https://github.com/anthropics/claude-ai-mcp/issues/1384)). Until then, let
Claude edit the models, or edit them in another tool. If you try a modeler on Windows, an issue
with the `whereami` answer and what you saw helps.

### Check the download on Windows

In PowerShell, in the folder you downloaded both files to:

```powershell
cd "$env:USERPROFILE\Downloads"
(Get-FileHash .\miragon-design.mcpb -Algorithm SHA256).Hash.ToLower()
(Get-Content .\miragon-design.mcpb.sha256).Split(" ")[0]
```

The two lines must be the same 64 characters. If your browser renamed the file
(`miragon-design (1).mcpb`), rename it back first.

### Name a folder

In Explorer, hold Shift, right-click the folder and choose **Copy as path**, then paste the path
into the chat; the quotes around it are fine. `%USERPROFILE%\Models` and `~\Models` name the
folder `Models` in your user folder. A new model's name cannot contain `< > : " | ? *`, end in a
dot or a space, or be a name Windows reserves (`CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`,
`COM1` to `COM9`, `LPT1` to `LPT9`, and `COM` or `LPT` with `¹`, `²` or `³`); designIQ refuses such
names on every system, so your folder works on Windows too.

### A file another program has open

Windows does not let designIQ replace a model file another program holds open: an editor,
Explorer's preview pane, a virus scan or a sync client. A program that holds it without letting
others read it stops designIQ from reading it as well. designIQ tries again for about two seconds,
then says that the file "is open in another program, which keeps Windows from replacing it; close
it or wait a moment, then save again." Close the file there, or wait, and save again; nothing was
changed.

### Microsoft Defender and Controlled folder access

Microsoft Defender scans a file when designIQ writes it and may hold it for a moment; designIQ
waits for that, and if the message above comes anyway, the next save usually works. **Controlled folder access**
(Windows Security > Virus & threat protection > Ransomware protection) goes further: it blocks
apps it does not know from writing to protected folders such as Documents, Pictures and Desktop,
and Windows reports "Unauthorized changes blocked". Your designIQ workspace lies in your user
folder, outside those folders. In a protected folder a save cannot even create the small lock file
designIQ keeps beside a model while it saves it: after about three seconds designIQ says that
"Windows refused to create a file in its folder" and names Controlled folder access and the
folder's permissions; nothing was changed. If you keep models in a protected folder, either move
them out or allow Claude under **Allow an app through Controlled folder access**; ask your admin
first where they manage it.

### OneDrive

The designIQ workspace never lies in a folder OneDrive syncs. If OneDrive backs up your
Documents and Desktop (Known Folder Move), models you keep there are synced like any file: OneDrive
may hold a file for a moment while it uploads (designIQ waits, as above), and a file that is only
online is downloaded when designIQ reads it.

## Privacy

- designIQ local makes no network calls: no update check, no telemetry, no account.
- Claude sees what designIQ local answers: folder and file paths, outlines (names, steps,
  connections, counts), validation findings, and when it asks, one section of a document or the
  lines of one map element, never a model file's whole text. Like every tool result, those
  answers are part of your conversation with Claude.
- The modelers read and save the model files on your computer through designIQ local, with a
  key that only the modeler holds.
- Outside your designIQ folders, designIQ local writes the list of recent folders and, beside it,
  one file per modeler with the models it opened and showed, paths and times only (see
  [Uninstall](#uninstall)), and, in its own extension folder, the file with the modelers' key.
- While Claude works on a model, designIQ local also keeps one small file in the folder
  `.designiq/agents` in your home folder (since 2026-12-25). An editor outside Claude that has the same
  model open and supports it, such as a coming version of the Miragon BPMN Modeler, can then show
  where Claude works; the modelers in the chat do not show it. The file holds the name of the app Claude runs in, the folders and paths of the models, the ids
  of the elements Claude changed or proposes to change, and times, never a model's content. designIQ
  local removes it when Claude's work on the models ends, with the session at the latest. It stays on
  this computer, and only your user account can read it.
- Each open names its modeler by an id such as `mdl-7KQ2ZX4WPA`, which Claude sees in the chat. The
  id is no key: reading and saving a model in the modeler still needs the key that only the
  modeler holds.
- When Claude asks which model a modeler shows (since 2026-12-11), designIQ local answers with
  modeler ids, notations, models' paths, folders and since when they show them, never a model's
  content. Without an id it answers up to five modelers whose model changed most recently on this
  computer, from any of your chats; with an id it may also name a newer modeler of the same
  model, which can be one of another chat. When a modeler's folder was renamed or moved, or no
  longer holds its `designiq.yml`, the answer says so (since 2026-12-13), and Claude asks you
  where the model is now instead of reading a model of the same name in a folder above it.
- Open…'s Recent (since 2026-12-11) lists the models of that folder that the modelers of any of
  your chats on this computer showed, paths and names only. It goes to the modeler, as the rest of
  Open…'s tree does, never into a message to Claude.
- A modeler writes into the chat only when you choose **Ask the assistant to fix it** on a model
  it cannot open: the file's path and what went wrong, never what the file holds. Your chat client
  may leave that request in the message box for you to send, with a caution of its own above it;
  the modeler then says "Your request is in the chat". Opening, creating and going back to models
  in the modeler sends no message (since 2026-12-13); what the modeler notes for Claude about the
  model you opened is in [Other models in the modeler](#other-models-in-the-modeler).

## For admins

- **Roll it out to an organization.** On Team and Enterprise plans, an owner can upload
  `miragon-design.mcpb` as an extension for the organization. Members then get it, and its
  updates, from Claude Desktop instead of a file.
- **The allowlist.** With the organization's extension allowlist on, extensions a member installs
  from a file are turned off; upload designIQ local for the organization instead.
- **Signatures.** With `isDesktopExtensionSignatureRequired` set, Claude Desktop refuses this
  unsigned extension (today it refuses every extension that way:
  [mcpb#305](https://github.com/modelcontextprotocol/mcpb/issues/305)).
- **Where the file comes from.** Every release attests the build provenance of
  `miragon-design.mcpb`: which workflow of `Miragon/design-iq` built it, from which commit. Check
  it with the GitHub CLI:

  ```sh
  gh attestation verify miragon-design.mcpb --repo Miragon/design-iq
  ```

- **One tag, one file.** The release builds the extension twice from its tag and publishes it
  only when both builds give the same checksum.

## Troubleshooting

Ask Claude: "Call whereami of Miragon Design." It answers with what the server sees, paths and
names only: its version, the build (the commit the file was built from; "with uncommitted changes
to tracked files" when the build had some, "commit unknown" when it was built with no git checkout
of designIQ, "from source" when the server runs from the repository's sources), the Node it runs
on, the client, the folder of this call and how it was chosen, the designIQ workspace, the
recent folders and, since 2026-12-11, the folder of the modelers' records and how many it holds.

| What you see                                               | What helps                                                                                                                                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No modeler shows                                           | Send any message and ask again; otherwise open the model in the Code tab or an incognito chat ([Where the modelers show](#where-the-modelers-show)).                                |
| Claude finds no designIQ tools                             | Check that Miragon Design is on in Settings > Extensions. In a Code session, see [claude-code#113877](https://github.com/anthropics/claude-code/issues/113877).                     |
| Claude asks for a folder each time                         | Several recent folders exist and the chat names none: say which one, or start in the Code tab with the project open.                                                                |
| An import is refused for a private place                   | Copy the file to another folder, for example Downloads, and import it from there ([Bring a model file in](#bring-a-model-file-in)).                                                 |
| Claude says the widget key was rotated                     | Quit and reopen Claude Desktop; turning the extension off and on may keep the old process.                                                                                          |
| `whereami` names an older version                          | Download the newest file and open it ([Update](#update)).                                                                                                                           |
| The modeler says the model is gone                         | Its file was moved, renamed or deleted outside the modeler: open another model from the card, or put the file back ([A file that is gone](#a-file-that-is-gone)).                   |
| The modeler shows another model than the chat says         | It shows the model it showed last; the line under its menu button names the one Claude opened, and its button opens it again ([After a reload](#after-a-reload-of-the-chat)).       |
| A save says the file is open elsewhere                     | Windows: close the file in the other program, or wait a moment, and save again ([Windows](#a-file-another-program-has-open)).                                                       |
| A save says Windows refused to create a file in its folder | Windows: Controlled folder access or the folder's permissions block new files there; move the models or allow Claude ([Windows](#microsoft-defender-and-controlled-folder-access)). |
| A new model is refused for a link that leads nowhere       | A folder link on the way (a symbolic link, or a junction on Windows) leads to a folder that is gone or closed to you: point it at a folder, remove it, or use another folder.       |
| A new model is refused for a folder closed to designIQ     | The folder's permissions (mode or owner; on Windows also Controlled folder access) keep designIQ from opening or writing to it: change them or allow Claude, or use another folder. |

To report a problem, open an issue at
[github.com/Miragon/design-iq/issues](https://github.com/Miragon/design-iq/issues) with the
`whereami` answer. It holds paths and names, never your models' content; remove any path you
would rather not share.
