# designIQ local in Claude Desktop

designIQ local lets Claude work with the models on your own computer, without a server, a login
or git. It reads BPMN processes, DMN decisions, Wardley Maps, Team Topologies, Event Storming
boards, Context Maps, Value Chains and Markdown documents as outlines, checks them, edits
processes, Wardley Maps, Event Storming boards and documents, and opens every notation but
Markdown in a designIQ modeler, where you edit the model yourself.

It comes as a Claude Desktop extension, a file named `design-iq-local.mcpb` that every designIQ
release carries. It runs in the Node that Claude Desktop brings, so you install nothing else.

## What it is

- **Your models are files.** A designIQ folder is any folder with a `designiq.yml` in it, which
  names the folder its models are in. Every file there with a model extension (`.bpmn`, `.dmn`,
  `.owm`, `.storm`, ...) is a model.
- **designIQ local never hands Claude a model file's whole text.** Claude sees an outline
  (names, steps, connections, counts), and when it asks, one section of a document or the lines
  of one element of a Wardley Map or Event Storming board. It changes a model through edits that
  designIQ applies to the file. The modelers load and save the file themselves, with a key that
  only they hold.
- **Nothing to set up at install time.** designIQ local asks for no folder when you install it.
  It uses the folder of your session, a recent designIQ folder or one you name, and offers your
  designIQ workspace when there is none ([First steps](#first-steps)).

The same server also runs as a Claude Code plugin for the terminal and the IDE. This page is
about the desktop extension.

## Requirements

- Claude Desktop on macOS, a current version.
- No Node, no terminal and no setting: the extension runs in Claude Desktop's own Node.

Windows is not supported yet: a later release adds it and says here what works there.

## Download and check

Every release carries the extension under the same names, so these two links always lead to the
newest one:

- [design-iq-local.mcpb](https://github.com/Miragon/design-iq/releases/latest/download/design-iq-local.mcpb)
- [design-iq-local.mcpb.sha256](https://github.com/Miragon/design-iq/releases/latest/download/design-iq-local.mcpb.sha256),
  its checksum

Download both into one folder. To check that the file is the one the release built, run this in
Terminal, in that folder:

```sh
shasum -a 256 -c design-iq-local.mcpb.sha256
```

It prints `design-iq-local.mcpb: OK`. If your browser renamed the file
(`design-iq-local (1).mcpb`), rename it back first. Or download and check in one go:

```sh
cd ~/Downloads
curl -fLO https://github.com/Miragon/design-iq/releases/latest/download/design-iq-local.mcpb
curl -fLO https://github.com/Miragon/design-iq/releases/latest/download/design-iq-local.mcpb.sha256
shasum -a 256 -c design-iq-local.mcpb.sha256
```

## Install

1. Double-click `design-iq-local.mcpb`. Claude Desktop opens its install dialog. Or open
   **Settings > Extensions** in Claude Desktop and drag the file onto that page.
2. If Claude Desktop warns that the extension is not signed, that is expected: designIQ local is
   not signed yet, because signed extensions do not work in Claude Desktop today
   ([mcpb#278](https://github.com/modelcontextprotocol/mcpb/issues/278),
   [mcpb#276](https://github.com/modelcontextprotocol/mcpb/issues/276)). The checksum above and
   the [build provenance](#for-admins) say where the file comes from.
3. Confirm the installation. The extension shows up as **designIQ local** in Settings >
   Extensions.

## First steps

Start a chat and ask for something designIQ does, for example "Create a process Order intake
with designIQ local". Without a folder, Claude answers with the places it can use:

- **your designIQ workspace**, the folder `designIQ` in your home folder (`~/designIQ`). Claude
  asks you first; once you say yes, designIQ creates it with a `designiq.yml` whose models
  folder is the workspace itself, so a model file you put there is a model at once.
- **your recent designIQ folders**, the ones designIQ local used before.
- **any other folder you name** that has a `designiq.yml`.

When exactly one recent folder exists and the chat names none, designIQ local uses it without
asking. Every answer names the folder it acted on. Claude Desktop's Code tab hands its project
folder over, so a session there works on that folder.

The workspace never goes into Documents, Desktop or Downloads, which macOS guards with a
permission prompt, or into a folder iCloud Drive or OneDrive syncs.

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

## Update

An installed extension does not update itself, and designIQ local makes no update check. To
update, download the newest `design-iq-local.mcpb` (the same link as above) and open it. Every
version has the same extension id, so Claude Desktop is expected to install it in place of the
older one. If **Settings > Extensions** still lists the older version afterwards, uninstall
designIQ local there (your models and the list of recent folders stay, see
[Uninstall](#uninstall)) and open the new file again. Claude Desktop is reported not to install
the same version again, so a file you already installed changes nothing. To see which version
runs, ask Claude to call `whereami` of designIQ local; its first line names the version.

## Uninstall

In **Settings > Extensions**, open designIQ local and uninstall it. Your models stay where they
are, the designIQ workspace too. So does the list of recent folders,
`~/Library/Application Support/designIQ/state.json`, which holds folder paths only; delete it by
hand if you want it gone.

## Privacy

- designIQ local makes no network calls: no update check, no telemetry, no account.
- Claude sees what designIQ local answers: folder and file paths, outlines (names, steps,
  connections, counts), validation findings, and when it asks, one section of a document or the
  lines of one map element, never a model file's whole text. Like every tool result, those
  answers are part of your conversation with Claude.
- The modelers read and save the model files on your computer through designIQ local, with a
  key that only the modeler holds.
- Outside your designIQ folders, designIQ local writes the list of recent folders, paths only
  (see [Uninstall](#uninstall)), and, in its own extension folder, the file with the modelers'
  key.

## For admins

- **Roll it out to an organization.** On Team and Enterprise plans, an owner can upload
  `design-iq-local.mcpb` as an extension for the organization. Members then get it, and its
  updates, from Claude Desktop instead of a file.
- **The allowlist.** With the organization's extension allowlist on, extensions a member installs
  from a file are turned off; upload designIQ local for the organization instead.
- **Signatures.** With `isDesktopExtensionSignatureRequired` set, Claude Desktop refuses this
  unsigned extension (today it refuses every extension that way:
  [mcpb#305](https://github.com/modelcontextprotocol/mcpb/issues/305)).
- **Where the file comes from.** Every release attests the build provenance of
  `design-iq-local.mcpb`: which workflow of `Miragon/design-iq` built it, from which commit. Check
  it with the GitHub CLI:

  ```sh
  gh attestation verify design-iq-local.mcpb --repo Miragon/design-iq
  ```

- **One tag, one file.** The release builds the extension twice from its tag and publishes it
  only when both builds give the same checksum.

## Troubleshooting

Ask Claude: "Call whereami of designIQ local." It answers with what the server sees, paths and
names only: its version, the Node it runs on, the client, the folder of this call and how it was
chosen, the designIQ workspace and the recent folders.

| What you see                           | What helps                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No modeler shows                       | Send any message and ask again; otherwise open the model in the Code tab or an incognito chat ([Where the modelers show](#where-the-modelers-show)).            |
| Claude finds no designIQ tools         | Check that designIQ local is on in Settings > Extensions. In a Code session, see [claude-code#113877](https://github.com/anthropics/claude-code/issues/113877). |
| Claude asks for a folder each time     | Several recent folders exist and the chat names none: say which one, or start in the Code tab with the project open.                                            |
| Claude says the widget key was rotated | Quit and reopen Claude Desktop; turning the extension off and on may keep the old process.                                                                      |
| `whereami` names an older version      | Download the newest file and open it ([Update](#update)).                                                                                                       |

To report a problem, open an issue at
[github.com/Miragon/design-iq/issues](https://github.com/Miragon/design-iq/issues) with the
`whereami` answer. It holds paths and names, never your models' content; remove any path you
would rather not share.
