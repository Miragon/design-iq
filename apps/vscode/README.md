# designIQ for VS Code

> **Developer Preview.** The extension works against a Live Host of the same release and
> is used in pilots, but it is not in the Visual Studio Marketplace or Open VSX yet, and
> its behavior can still change between releases. Each release carries it as
> `design-iq-<version>.vsix` among the assets of its GitHub release.

[designIQ](https://github.com/Miragon/design-iq) is collaborative modeling and
architecture with AI — live, Git-native, with every model a file in your repo.
This extension brings its live models into the editor: it opens the Live Host's
model documents as `designiq://` files — the same live Y.Text the web app and
the MCP tools edit. The Miragon BPMN Modeler
(`miragon-gmbh.vs-code-bpmn-modeler`) opens the `.bpmn` and `.dmn` files among
them like any other, and the Miragon modeler-suite editors open the other
diagrams (Wardley Maps, Team Topologies, Event Storming, Context Maps, Value
Chains) where they are installed. Markdown, and a notation without an editor,
opens as text. A board (`.board`) has no such text: it
syncs element by element, so it opens read-only, as its file's text (one JSON
line per element), and follows the live board. Boards are edited in the web
app.

## Install

Take `design-iq-<version>.vsix` from the GitHub release of the Live Host you work with
(the extension and the host share their version), then:

```
code --install-extension design-iq-<version>.vsix
```

or **Extensions: Install from VSIX…** in the Command Palette. Set `designiq.serverUrl` to
the Live Host's `https://` address and run **designIQ: Sign in**. A plain `http://`
address of another machine works, but the extension warns about it and asks before it
signs in: the session would travel unencrypted. Every pull request builds the VSIX too
(the `vsix` artifact of its Validate run).

Build one yourself with `pnpm --filter design-iq package`: a bundle without sourcemaps,
packaged by vsce with the README, the manifest and the license, and nothing else.

## Run it (development)

Open the monorepo (or `apps/vscode`) in VS Code and press **F5** — "Run designIQ
Extension" compiles the bundle (with sourcemaps, so breakpoints land in the
`.ts` sources) and starts an Extension Development Host with your normal
extensions, the Miragon modeler included. Without the debugger:

```
pnpm --filter design-iq compile
code --extensionDevelopmentPath=$PWD/apps/vscode
```

Settings (`designiq.*`):

| Setting                   | Default                 | What                                                                                                                                                                                              |
| ------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serverUrl`               | `http://localhost:8301` | The Live Host — `http(s)://` or `ws(s)://`, both work.                                                                                                                                            |
| `presence.shareSelection` | `true`                  | Share your selection (and pointer) in a model's editor with the room, as the web app does. A user setting only: a workspace's `.vscode/settings.json` cannot set it. Any value but `true` is off. |

A dev build from before the rename kept the URL under `bpmLive.serverUrl`; <!-- legacy-name-ok: the pre-rename settings key -->
the first start copies it to `designiq.serverUrl` (user and workspace
settings alike, never over a value already set there). Sign in again once:
the new extension id starts with an empty SecretStorage.

Commands:

- **designIQ: Open Live Model** — pick a repository (the ones you may write),
  then a model of any notation; the list shows folder, notation, who is on it
  and whether it carries unreleased changes. _Enter a path…_ at the end takes
  a repo-relative path by hand. A board is listed with a lock and `read-only`;
  it opens read-only, and its notice offers **Open in the web app**.
- **designIQ: Sign in** / **Sign in with a session token…** / **Sign out**. The
  status-bar item runs the sign-in while signed out and the open command once
  signed in.

Listing the repositories and models shows a notification with a Cancel button; a Live
Host that does not answer within 30 seconds ends the call with a message instead of
leaving the command waiting.

The status bar says how the live document in front stands: `· live` behind your name
while it syncs, **offline** while the Live Host cannot be reached (what you type is kept
and sent once it is back), and **sign in to sync** while a document holds changes the
Live Host does not have yet because your session ended. A document whose session ended
with nothing of it pending only waits for the sign-in: the status bar offers it, without
the warning.

## Sign-in

_designIQ: Sign in_ opens the host's own login (GitHub OAuth, or the SSO login
when the host has one) in your browser. The callback bounces back into this
editor through `vscode://miragon-gmbh.design-iq/auth` with a one-time code,
which the extension exchanges for its session — the one credential the host
accepts on the websocket and the REST routes. It is stored in VS Code's
SecretStorage per host URL; the browser gets no cookie, so signing out of the
web app never signs the editor out (and vice versa). Sessions last a working
day (12h); after that the next open asks you to sign in again.

Works in VS Code, Insiders, VSCodium, Cursor, Windsurf, Positron, Trae, Kiro,
Void and Antigravity on the desktop. Another editor built on VS Code needs its
`vscode.env.uriScheme` in the host's `LIVE_EDITOR_SCHEMES`; the sign-in names
the scheme when the host refuses it. Browser-hosted VS Code (vscode.dev) is not
covered.

**Older hosts, or no way back into the editor:** _designIQ: Sign in with a
session token…_ takes a token by hand. Sign in to the host in your browser and
paste the value of its session cookie, `__Host-designiq_sid` (`designiq_sid`
over plain http), from the browser's developer tools (Application or Storage,
Cookies). The page itself never sees it: the cookie is HttpOnly, and the host
no longer names the session in `<host>/api/me` (older hosts show it there as
`wsToken`). The extension verifies it against `/api/me`, shows you in the
status bar and reconnects open documents under that identity. That session is
the browser's: signing out there signs the editor out too. The browser sign-in probes the host first and points
you here when the host has no editor sign-in yet. Whatever credential is in
use, presence shows the identity the host assigns it.

## Sync

An open document is bound two-way to its room: what you type (or the Miragon
modeler writes) goes into the shared document at once as a minimal diff, what
others change comes back as an edit into your open document, dirty or not,
and the document is saved on its own once the Live Host has confirmed every change
(the Live Host holds the working copy; releases go through git). Until then it
shows as unsaved, so VS Code keeps it when it quits or reloads, and asks before it
is closed. A save ends once the Live Host has your changes; offline, or with a
session the host refused, it fails and the document stays unsaved.

What you type is never replaced by the room's text without your say:

- When your session ends while a document is open (its 12 hours are over, you signed out
  elsewhere, your write access was taken away), the document stays editable and keeps
  what you type, unsaved. The status bar asks you to sign in; the sign-in sends it. A
  document you close meanwhile keeps its changes for that sign-in too.
- A sign-in or sign-out while the network is gone, or before the Live Host confirmed your
  last change, keeps the document's unsent changes. VS Code shows it as unsaved
  meanwhile, and the next connection merges them into the room, together with what
  others changed.
- A document with changes the room cannot merge (a window restored with it unsaved, or a
  model whose history the Live Host renewed meanwhile) asks you: **Keep mine** writes
  your version into the live model, **Use the live model** keeps the room's and opens
  yours beside it as an unsaved copy. Until you chose, a save is refused.

A board is the exception. Its live document is a set of elements, not a text,
so nothing is bound: the file system serves the board's canonical text (the
bytes git and the validator see) read-only and re-reads it once the board has
rested for a moment after a change. A write to it is refused, and the notice
shown when a board opens offers it in the web app.

## Presence

Each open live document announces you (name, avatar, the same color as in
the web app) in the room's roster; on a `LIVE_AUTH=none` host you show up as
its local principal (`LIVE_LOCAL_USER`) — no sign-in needed there.

The editors of other extensions that open these documents (the Miragon BPMN
Modeler, the modeler-suite editors) can show who else is in the model, with
their selection outlined in their color, and share yours: designIQ hands them
the room's presence through its API. Turn `designiq.presence.shareSelection`
off and the room sees you in it, but not what you select.

### The presence API, for extension authors

`activate()` resolves `{ v1 }`. The types, and every rule a consumer relies on,
are one dependency-free file, [`api/design-iq-api.d.ts`](api/design-iq-api.d.ts):
copy it into your extension unchanged (the `git.d.ts` pattern). Ask designIQ
only about a `designiq:` document:

```ts
import * as vscode from "vscode";

import type { DesignIqExports, DocumentPresence } from "./design-iq-api";

async function presenceOf(uri: vscode.Uri): Promise<DocumentPresence | undefined> {
  if (uri.scheme !== "designiq") return undefined;
  const ext = vscode.extensions.getExtension<DesignIqExports>("miragon-gmbh.design-iq");
  if (!ext) return undefined;
  const exp = ext.isActive ? ext.exports : await ext.activate().then(undefined, () => undefined);
  const api = typeof exp?.v1?.presence === "function" ? exp.v1 : undefined;
  return api?.presence(uri);
}
```

Take one handle per editor: `publish({ selection, cursor })` while the editor
is visible, `publish(null)` when it is hidden, `dispose()` when it closes;
`onPeers(listener)` delivers the room's other clients. No extension, no
exports, no `v1` or an `undefined` handle all mean the same: show nothing and
throw nothing. Declare no `extensionDependencies`.

## Limits

- The binding keeps an open document and its room converged, but the apply
  of a remote edit is asynchronous: a keystroke landing in exactly that few-ms
  window wins locally and can revert a peer's edit from the same instant. The
  web app has no such window (Monaco edits are synchronous with Yjs). An edit
  of another extension (the Miragon BPMN Modeler's) that VS Code applies first
  is merged with the peer's edit line by line, and so is a save. Where that
  merge fails (both change the same lines, an insertion at the edge of the
  other's change, or a change of very many lines), the document's text wins
  whole, and peer edits it has not received yet are reverted with it.
- No Explorer tree yet: models are opened through the picker, not browsed as
  a workspace folder.
- A board cannot be edited in VS Code: it opens read-only, edits go through
  the web app.
- A build of this extension that predates boards lists a board like any
  model but opens it as an empty text document, and what is typed there never
  reaches the file (the Live Host does not guard against it). Update the
  extension before you open boards in VS Code.

## Tests

- `pnpm --filter design-iq test`: unit tests of the sign-in, picker and
  settings helpers, of the board's read-only lane (`structured-room.ts`), of the
  file system's held changes across a session's end, a sign-in and a sign-out,
  of the presence API's hub (`presence-hub.ts`) and how the file system feeds
  it, of the REST time limit, and of the manifest against the ids the code and
  the release rely on.
- `pnpm --filter design-iq test:e2e`: a real VS Code (downloaded once) with
  the Miragon modeler, against a running Live Host on `localhost:8301` with
  `LIVE_AUTH=none` (`DESIGNIQ_E2E_HOST` for another one); asserts the picker's
  data path, content sync both ways, presence, the presence API and the custom
  editor. Its board step writes a board into the content checkout, removes it
  afterwards, and asserts that it opens read-only as its canonical text, follows
  a guest's element edit and refuses a write; its presence step renames a
  scratch model it writes and removes the same way.
- `pnpm --filter design-iq test:e2e:auth`: a real VS Code against a Live Host
  with `LIVE_AUTH=oidc` that the suite starts itself (ports 8650 to 8652), with
  an identity provider of its own and the live-host tests' GitHub stub. It signs
  in through the editor sign-in's URI callback, ends the session under an open
  model, and signs out and in while the host is away, and asserts that every
  edit reaches the file and nothing is pulled over the document.

Both need a display: `xvfb-run -a` on a machine without one. CI runs both, and
packages the `.vsix`, on every pull request.
