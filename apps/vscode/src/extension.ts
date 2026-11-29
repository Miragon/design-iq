/**
 * The designIQ extension — the "thin client" from the platform concept (revision 2):
 * no Live-Share clone, just a FileSystemProvider for `designiq://` whose file
 * contents are bound to the Live Host's Y.Text documents.
 *
 * The Miragon BPMN Modeler (a CustomTextEditorProvider matching *.bpmn by glob,
 * scheme-independent) opens these virtual documents like any other file.
 *
 * Identity: the editor sign-in (auth.ts) — the Live Host's own provider / OIDC
 * login, bounced back through this extension's URI handler; the session id it
 * yields is the ws token AND the REST bearer. A LIVE_AUTH=none host needs no
 * sign-in (everyone is its local principal). Presence: every live document
 * announces the identity the host reports in the room's roster.
 *
 * Sync (the M1 layer, live-binding.ts): an OPEN document is bound two-way to
 * its room — local changes go into the shared Y.Text at once as minimal diffs
 * (sync rule 2, the same updateText the web app uses), remote transactions
 * come back as WorkspaceEdits, dirty or not, and the document is kept clean.
 * Documents nobody has open only exist on the host; writeFile (a save) is the
 * same minimal diff, a no-op once bound.
 *
 * A STRUCTURED room (a board) has no Y.Text to bind: VS Code shows it
 * read-only, as its canonical codec text, re-read once the room rests after a
 * change (structured-room.ts). A write is refused with the web app's link,
 * where a board is edited.
 */
import {
  HISTORY_RENEWED,
  isGoneRefusal,
  isUnreadableRefusal,
  type MovedNotice,
  type PresenceUser,
  SESSION_EXPIRED,
  STALE_HISTORY,
  type StoreNotice,
} from "@designiq/contracts/live";
import type { Me, ModelInfo, RepoInfo } from "@designiq/contracts/live-host";
import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import * as vscode from "vscode";
import WebSocket from "ws";
import type * as Y from "yjs";

import { LiveAuth } from "./auth.ts";
import { hostJson } from "./host-api.ts";
import { LEGACY_SECTION, legacyCopies } from "./legacy-settings.ts";
import { LiveBinding } from "./live-binding.ts";
import { hostUrls } from "./login-flow.ts";
import { modelItems, modelUri, repoItems } from "./model-picker.ts";
import { plainText, refusalNotice, unreadableNotice } from "./notice-text.ts";
import { SCHEME } from "./scheme.ts";
import { StoreStateNotices } from "./store-state.ts";
import { followStructured, structuredCodec, structuredNoun, structuredText, webEditorLink } from "./structured-room.ts";

/** set per target (globalState / workspaceState) once the legacy settings
 *  were carried over — a key the user clears afterwards stays cleared */
const LEGACY_MIGRATED = "designiq.legacySettingsCopied";

/** room name = repo-qualified path = uri.path without the leading slash */
const roomOf = (uri: vscode.Uri): string => uri.path.replace(/^\//, "");

/** the refusals of an open room that a new sign-in can lift: the session ended
 *  (a sign-out, its age, its row deleted), the write right was taken away */
const LIFTED_BY_SIGN_IN = new Set([SESSION_EXPIRED, "permission-denied"]);

interface LiveDoc {
  session: LiveSession;
  /** the room's Y.Text, bound two-way to an open document; absent in a
   *  structured room, which VS Code shows read-only */
  ytext: Y.Text | undefined;
  /** the document as the file system serves it */
  text(): string;
  mtime: number;
  /** what the session signs in with, read at every sign-in (a reconnect, reauthenticate) */
  credential: { token: string };
  /** why the host refused the session while its document was open: it is kept,
   *  and signs in again at the next sign-in (signedIn) */
  refused?: string;
}

/** what the file system needs from the outside — connection + identity */
interface LiveDeps {
  wsUrl(): string;
  token(): Promise<string>;
  presence(): Promise<PresenceUser>;
  /** the host refused our credential (expired session, or not signed in to an authenticated host) */
  onAuthFailed(room: string, reason: string): void;
  /** the document was renamed on the host (#208) — its room is closed; the
   *  document now lives in `notice.room` */
  onMoved(room: string, notice: MovedNotice): void;
  /** the host closed the room for this session (e.g. STALE_HISTORY: the model was
   *  replaced while VS Code was away); its edits since are not applied */
  onClosed(room: string, reason: string): void;
  /** the host could not store the room's latest changes, or (stored) stores
   *  them again: VS Code keeps a live document clean, so it says so here.
   *  undefined: the room's session lost its connection, what the host stored
   *  is unknown until it tells the session again after the rejoin */
  onStoreState(room: string, notice: StoreNotice | undefined): void;
  /** the web app's editor of a room's file */
  webLink(room: string): string;
  /** a document of a structured room was opened: VS Code shows it read-only */
  onReadOnly(room: string, noun: string): void;
}

/** exported for its unit test (src/test/unit/live-file-system.test.ts) */
export class LiveFileSystem implements vscode.FileSystemProvider {
  private readonly docs = new Map<string, LiveDoc>();
  /** sessions being opened — stat + readFile race for the same uri, one socket */
  private readonly opening = new Map<string, Promise<LiveDoc>>();
  /** open TextDocuments bound two-way to their room (live-binding.ts), by room */
  private readonly bindings = new Map<string, LiveBinding>();
  private readonly emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.emitter.event;
  private readonly deps: LiveDeps;

  constructor(deps: LiveDeps) {
    this.deps = deps;
  }

  private ensure(uri: vscode.Uri): Promise<LiveDoc> {
    const name = roomOf(uri);
    const existing = this.docs.get(name);
    if (existing) return Promise.resolve(existing);
    let opening = this.opening.get(name);
    if (!opening) {
      opening = this.open(name, uri).finally(() => this.opening.delete(name));
      this.opening.set(name, opening);
    }
    return opening;
  }

  private async open(name: string, uri: vscode.Uri): Promise<LiveDoc> {
    // credential + the identity the host assigns it (one /api/me per credential)
    const [token, presence] = await Promise.all([this.deps.token(), this.deps.presence()]);
    const credential = { token };
    // one session (provider + its own socket) per live document — session.destroy()
    // tears BOTH down (the spike destroyed only providers and leaked the sockets)
    const session = openLiveSession({
      url: this.deps.wsUrl(),
      room: name,
      token: () => credential.token,
      WebSocketPolyfill: WebSocket,
      onAuthenticationFailed: (reason) => {
        const doc = this.docs.get(name);
        if (doc?.session === session) {
          if (doc.ytext && this.bindings.has(name) && LIFTED_BY_SIGN_IN.has(reason)) {
            // the session ended, or its right was taken away, while the document is
            // open (an edit refused, the host's sweep, a rejoin after sleep): keep the
            // session and its binding. Its Y.Doc holds the refused edit and what is
            // typed until the next sign-in, which signs it in again and sends them
            // (signedIn); a new session would pull the room over the document
            doc.refused = reason;
          } else {
            // forget the doc so the next open reconnects with a fresh credential
            this.docs.delete(name);
            this.detach(name);
            session.destroy();
          }
        }
        this.deps.onAuthFailed(name, reason);
      },
    });
    session.setUser(presence);
    // renamed on the host (#208): this room closes right after the notice —
    // forget the session, mark the file gone, and offer the new one
    session.onMoved((notice) => {
      if (this.docs.get(name)?.session !== session) return;
      this.docs.delete(name);
      this.detach(name);
      session.destroy();
      this.emitter.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
      this.deps.onMoved(name, notice);
    });
    // the host could not store this room's changes (its document stays clean).
    // It tells a joining session at once, before the first sync this open waits
    // for: the session being opened is the room's too, not only the open one
    const owns = (): boolean => {
      const open = this.docs.get(name);
      return open ? open.session === session : this.opening.has(name);
    };
    session.onStoreState((notice) => {
      if (owns()) this.deps.onStoreState(name, notice);
    });
    // a dropped connection: the host may store the room meanwhile, or give its
    // change up at a restart, and tells the session anew once it rejoins
    session.onOnline((online) => {
      if (!online && owns()) this.deps.onStoreState(name, undefined);
    });
    // the host closed this room for the session (a history of another document,
    // a rejected update): the session sends nothing more, so forget it, or every
    // later edit and save would go nowhere; the next open starts afresh
    session.onDocClose((reason) => {
      if (this.docs.get(name)?.session !== session) return;
      this.docs.delete(name);
      this.detach(name);
      session.destroy();
      this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
      this.deps.onClosed(name, reason);
    });
    try {
      await session.whenSynced(10_000);
    } catch (err) {
      session.destroy(); // a failed session must not leak its socket either
      throw toFsError(err, name);
    }

    const codec = structuredCodec(name);
    if (codec) {
      // a structured room: never CONTENT_KEY. The read-only document is CLEAN
      // for good, so the Changed event is what makes VS Code re-read it.
      const doc: LiveDoc = {
        session,
        ytext: undefined,
        text: () => structuredText(session.doc, codec),
        mtime: Date.now(),
        credential,
      };
      const changed = () => this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
      followStructured(session.doc, () => {
        if (this.docs.get(name) !== doc) return; // dropped meanwhile (sign-out, rename)
        doc.mtime = Math.max(Date.now(), doc.mtime + 1);
        changed();
      });
      this.docs.set(name, doc);
      // a document already open on this uri (a session re-opened after
      // sign-out or an auth failure) re-reads what changed in between
      if (vscode.workspace.textDocuments.some((d) => d.uri.scheme === SCHEME && roomOf(d.uri) === name)) changed();
      return doc;
    }

    const ytext = session.content;
    const doc: LiveDoc = { session, ytext, text: () => ytext.toString(), mtime: Date.now(), credential };
    ytext.observe(() => {
      doc.mtime = Date.now();
      // a bound document follows the room itself (WorkspaceEdit); the Changed
      // event would make VS Code re-read a CLEAN file on top of that
      if (!this.bindings.has(name)) this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
    });
    this.docs.set(name, doc);
    // a document already open on this uri (a session re-opened after sign-out
    // or an auth failure) gets its binding back
    const openDoc = vscode.workspace.textDocuments.find((d) => d.uri.scheme === SCHEME && roomOf(d.uri) === name);
    if (openDoc) this.attach(name, openDoc, ytext);
    return doc;
  }

  private attach(name: string, textDoc: vscode.TextDocument, ytext: Y.Text): void {
    if (this.bindings.has(name) || textDoc.isClosed) return;
    this.bindings.set(name, new LiveBinding(textDoc, ytext));
  }

  private detach(name: string): void {
    this.bindings.get(name)?.dispose();
    this.bindings.delete(name);
  }

  /** an opened TextDocument of ours → bind it two-way to its room; a
   *  structured room's document stays unbound and read-only */
  async bind(textDoc: vscode.TextDocument): Promise<void> {
    if (textDoc.uri.scheme !== SCHEME) return;
    const name = roomOf(textDoc.uri);
    const doc = await this.ensure(textDoc.uri);
    if (doc.ytext) this.attach(name, textDoc, doc.ytext);
    else this.deps.onReadOnly(name, structuredNoun(name));
  }

  /** a closed TextDocument of ours → drop the binding (the session stays for
   *  the next open; closeAll() ends it) */
  unbind(textDoc: vscode.TextDocument): void {
    if (textDoc.uri.scheme !== SCHEME) return;
    this.detach(roomOf(textDoc.uri));
  }

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const doc = await this.ensure(uri);
    if (!doc.ytext) {
      const size = new TextEncoder().encode(doc.text()).byteLength;
      return {
        type: vscode.FileType.File,
        ctime: 0,
        mtime: doc.mtime,
        size,
        permissions: vscode.FilePermission.Readonly,
      };
    }
    return { type: vscode.FileType.File, ctime: 0, mtime: doc.mtime, size: doc.ytext.length };
  }

  readDirectory(): [string, vscode.FileType][] {
    return []; // documents are opened directly by path (M1: tree from the workspace API)
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const doc = await this.ensure(uri);
    return new TextEncoder().encode(doc.text());
  }

  async writeFile(uri: vscode.Uri, content: Uint8Array): Promise<void> {
    const doc = await this.ensure(uri);
    if (!doc.ytext) {
      // a structured room has no text lane that would carry a write into its file
      const name = roomOf(uri);
      const file = name.split("/").pop() ?? name;
      throw vscode.FileSystemError.NoPermissions(
        plainText(
          `${file} is a ${structuredNoun(name)}: VS Code shows it read-only. Edit it in the web app: ${this.deps.webLink(name)}`,
        ),
      );
    }
    // minimal diff into the shared Y.Text (concept sync rule 2) — a full replace
    // would clobber concurrent remote edits; no-ops when the content matches
    updateText(doc.ytext, new TextDecoder().decode(content));
  }

  createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions("read/edit only");
  }
  delete(): void {
    throw vscode.FileSystemError.NoPermissions("deletion goes through git releases");
  }
  rename(): void {
    throw vscode.FileSystemError.NoPermissions("renames go through git releases");
  }

  /**
   * A new sign-in (designiq.login, a pasted token). A session the host refused
   * while its document was open signs in again with the new credential, over
   * the same document: what it held reaches the room, and the document is not
   * pulled back to the room's text. Every other session ends, and its document
   * opens anew under the new credential (bind).
   */
  async signedIn(): Promise<void> {
    const refused = [...this.docs].filter(([, doc]) => doc.refused !== undefined);
    for (const [name, doc] of [...this.docs]) {
      if (doc.refused !== undefined) continue;
      this.detach(name);
      doc.session.destroy();
      this.docs.delete(name);
    }
    if (refused.length === 0) return;
    const [token, presence] = await Promise.all([this.deps.token(), this.deps.presence()]);
    for (const [name, doc] of refused) {
      if (this.docs.get(name) !== doc) continue; // ended meanwhile (a sign-out, a rename)
      doc.credential.token = token;
      doc.refused = undefined;
      doc.session.setUser(presence);
      // over the socket as it is; a socket that is down signs in with the new token on its reconnect
      doc.session.reauthenticate();
    }
  }

  /** drop every live session (provider AND socket); open editors reconnect
   *  on their next read/write with the then-current credential */
  closeAll(): void {
    for (const name of this.bindings.keys()) this.detach(name);
    for (const doc of this.docs.values()) doc.session.destroy();
    this.docs.clear();
  }

  dispose(): void {
    this.closeAll();
    this.emitter.dispose();
  }
}

/** a failed open as VS Code's error; its message can end up in a
 *  notification, so a refusal that quotes the file gets the fixed sentence */
function toFsError(err: unknown, room: string): vscode.FileSystemError {
  const message = err instanceof Error ? err.message : String(err);
  if (!message.startsWith("auth failed")) return vscode.FileSystemError.Unavailable(plainText(message));
  return vscode.FileSystemError.NoPermissions(
    isUnreadableRefusal(message) ? unreadableNotice(room, message.replace(/^auth failed: /, "")) : plainText(message),
  );
}

/** carry the host URL of a pre-rename dev build over to the new key, once
 *  per target and never over a value set since (legacy-settings.ts) */
async function migrateLegacySettings(context: vscode.ExtensionContext): Promise<void> {
  const config = vscode.workspace.getConfiguration("designiq");
  const legacy = vscode.workspace.getConfiguration(LEGACY_SECTION).inspect<string>("serverUrl");
  for (const { target, value } of legacyCopies(legacy, config.inspect<string>("serverUrl"))) {
    const memo = target === "global" ? context.globalState : context.workspaceState;
    if (memo.get(LEGACY_MIGRATED)) continue;
    const to = target === "global" ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
    await config.update("serverUrl", value, to);
    await memo.update(LEGACY_MIGRATED, true);
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // before anything reads the host URL, so documents restored with the window
  // connect to the carried-over host; an unwritable settings.json must not
  // keep the extension from starting
  await migrateLegacySettings(context).catch((err: unknown) => {
    console.warn("[designiq] could not carry over the legacy settings", err);
  });
  const config = () => vscode.workspace.getConfiguration("designiq");
  const serverUrl = () => config().get<string>("serverUrl") ?? "http://localhost:8301";
  const auth = new LiveAuth(context, serverUrl);
  /** the repos the picker listed: where a room name's repo ends (webEditorLink) */
  const knownRepos = new Set<string>();
  /** the rooms whose read-only notice was shown since activation */
  const toldReadOnly = new Set<string>();
  /** what the host said about each room's store (store-state.ts) */
  const storeStates = new StoreStateNotices();
  const webLink = (room: string) => webEditorLink(hostUrls(serverUrl()).http, room, knownRepos);

  const fsProvider = new LiveFileSystem({
    wsUrl: () => hostUrls(serverUrl()).ws,
    token: () => auth.token(),
    presence: () => auth.presence(),
    onAuthFailed: (room, reason) => {
      // a board on disk its reader would not write back whole: no sign-in helps, the file needs a repair.
      // The reason quotes the file (an element id), so the notice is a fixed sentence (notice-text.ts).
      if (isUnreadableRefusal(reason)) {
        void vscode.window.showErrorMessage(`designIQ: ${unreadableNotice(room, reason)}`);
        return;
      }
      // renamed, moved or deleted while the editor was offline: no sign-in brings it back
      if (isGoneRefusal(reason)) {
        void vscode.window.showErrorMessage(
          plainText(`designIQ: ${room.split("/").pop() ?? room} was renamed, moved or deleted while you were offline.`),
        );
        return;
      }
      void vscode.window.showErrorMessage(refusalNotice(room, reason), "Sign in").then((choice) => {
        if (choice) void vscode.commands.executeCommand("designiq.login");
      });
    },
    onClosed: (room, reason) => {
      const file = room.split("/").pop() ?? room;
      void vscode.window.showErrorMessage(
        plainText(
          reason === STALE_HISTORY
            ? `designIQ: ${file} was replaced while VS Code was away (deleted and created anew, or its history was lost). Reopen it to continue with the current version; what you changed meanwhile was not applied.`
            : reason === HISTORY_RENEWED
              ? `designIQ: the Live Host renewed the history of ${file} while VS Code was away (it had grown to the size limit). Nothing of the model was lost; reopen it to continue, what you changed meanwhile was not applied.`
              : `designIQ: the Live Host closed ${file} (${reason || "no reason given"}). Reopen it to continue.`,
        ),
      );
    },
    // the host tells when a room's store starts failing (again to a session that
    // joins or rejoins meanwhile) and when it works again (store-state.ts)
    onStoreState: (room, notice) => {
      if (!notice) return storeStates.forget(room);
      const message = storeStates.heard(room, notice);
      if (message?.level === "info") void vscode.window.showInformationMessage(message.text);
      else if (message) void vscode.window.showWarningMessage(message.text);
    },
    onMoved: (room, notice) => {
      const from = room.split("/").pop() ?? room;
      const to = notice.to.split("/").pop() ?? notice.to;
      void vscode.window
        .showInformationMessage(
          plainText(`designIQ: ${notice.by || "Someone"} renamed ${from} to ${to}.`),
          `Open ${to}`,
        )
        .then((choice) => {
          if (choice) void vscode.commands.executeCommand("vscode.open", vscode.Uri.parse(`${SCHEME}:/${notice.room}`));
        });
    },
    webLink,
    // once per room and activation: the document itself says read-only on every keystroke
    onReadOnly: (room, noun) => {
      if (toldReadOnly.has(room)) return;
      toldReadOnly.add(room);
      const file = room.split("/").pop() ?? room;
      void vscode.window
        .showInformationMessage(
          plainText(
            `designIQ: ${file} is a ${noun}. VS Code shows it read-only and follows it live; edit it in the web app.`,
          ),
          "Open in the web app",
        )
        .then((choice) => {
          if (choice) void vscode.env.openExternal(vscode.Uri.parse(webLink(room)));
        });
    },
  });

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  const paint = (host: string, me: Me["user"] | undefined) => {
    status.text = me ? `$(account) designIQ: @${me.login}` : "$(account) designIQ: sign in";
    status.tooltip = !me
      ? `Sign in to the Live Host at ${host}`
      : me.provider === "local"
        ? `${host} runs without authentication — you are @${me.login}`
        : `Signed in to ${host} as ${me.name || me.login}`;
    status.command = me ? "designiq.open" : "designiq.login";
    status.show();
  };
  /** the identity the HOST reports for our credential: the signed-in person,
   *  a none-mode host's local principal, or nobody (→ offer the sign-in).
   *  Paints the stored identity at once, then what the host says — the latest
   *  call wins; a slow answer for an earlier host is dropped. */
  let renderSeq = 0;
  const renderStatus = async () => {
    const seq = ++renderSeq;
    const host = hostUrls(serverUrl()).http;
    paint(host, auth.me());
    const me = await auth.identity();
    if (seq === renderSeq) paint(host, me);
  };
  void renderStatus();
  /** (re)connect every open live document — at activation (a restored window)
   *  and after a sign-out, so open editors move to the new identity */
  const rebindOpen = () => {
    fsProvider.closeAll();
    for (const d of vscode.workspace.textDocuments) void fsProvider.bind(d);
  };
  rebindOpen();
  /** a new sign-in: a document whose session the host refused signs in again and
   *  sends what it holds, every other one moves to the new identity */
  const signedIn = () => {
    void fsProvider.signedIn();
    for (const d of vscode.workspace.textDocuments) void fsProvider.bind(d);
  };

  context.subscriptions.push(
    auth,
    status,
    auth.onDidChange(() => void renderStatus()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("designiq")) void renderStatus();
    }),
    vscode.workspace.registerFileSystemProvider(SCHEME, fsProvider, { isCaseSensitive: true }),
    { dispose: () => fsProvider.dispose() },
    // the live binding follows the document lifecycle
    vscode.workspace.onDidOpenTextDocument((d) => void fsProvider.bind(d)),
    vscode.workspace.onDidCloseTextDocument((d) => fsProvider.unbind(d)),
    // the sign-in callback: <uriScheme>://miragon-gmbh.design-iq/auth?code=…&state=…
    vscode.window.registerUriHandler({ handleUri: (uri) => auth.handleUri(uri) }),
    vscode.commands.registerCommand("designiq.login", async () => {
      try {
        const me = await auth.login();
        signedIn();
        void vscode.window.showInformationMessage(
          plainText(`designIQ: signed in as ${me.user.name || me.user.login}.`),
        );
      } catch (err) {
        void vscode.window.showErrorMessage(plainText(`designIQ: sign-in failed — ${(err as Error).message}`));
      }
    }),
    // the manual route: a session token pasted from a browser login — for hosts
    // without the editor sign-in (older Live Hosts), or when no browser can
    // reach this editor's URI scheme
    vscode.commands.registerCommand("designiq.loginWithToken", async () => {
      const { http } = hostUrls(serverUrl());
      const token = await vscode.window.showInputBox({
        prompt: plainText(
          `Session token for ${http}: sign in there in the browser, open ${http}/api/me and paste its wsToken`,
        ),
        password: true,
        ignoreFocusOut: true,
      });
      if (!token?.trim()) return;
      try {
        const me = await auth.useToken(token.trim());
        signedIn();
        void vscode.window.showInformationMessage(
          plainText(`designIQ: signed in as ${me.user.name || me.user.login}.`),
        );
      } catch (err) {
        void vscode.window.showErrorMessage(
          plainText(`designIQ: the token was not accepted — ${(err as Error).message}`),
        );
      }
    }),
    vscode.commands.registerCommand("designiq.logout", async () => {
      await auth.logout();
      rebindOpen();
      void vscode.window.showInformationMessage("designIQ: signed out.");
    }),
    vscode.commands.registerCommand("designiq.open", async () => {
      const { http } = hostUrls(serverUrl());
      const token = await auth.token();
      // the picker's data path is the host's overview: the repos this session
      // may write, then every model of every notation in the chosen one
      let repos: RepoInfo[];
      try {
        repos = await hostJson<RepoInfo[]>(`${http}/api/repos`, { token });
      } catch (err) {
        return offerSignIn(`could not list the repositories on ${http} — ${(err as Error).message}`);
      }
      const repoChoices = repoItems(repos);
      for (const r of repos) knownRepos.add(r.fullName);
      if (repoChoices.length === 0) {
        void vscode.window.showWarningMessage(plainText(`designIQ: no repository with write access on ${http}.`));
        return;
      }
      const repo =
        repoChoices.length === 1
          ? repoChoices[0]?.value
          : (await vscode.window.showQuickPick(repoChoices, { placeHolder: "Repository" }))?.value;
      if (!repo) return;
      let models: ModelInfo[];
      try {
        models = await hostJson<ModelInfo[]>(`${http}/api/repos/${repo.fullName}/models`, { token });
      } catch (err) {
        return offerSignIn(`could not list the models of ${repo.fullName} — ${(err as Error).message}`);
      }
      const byHand = { label: "$(edit) Enter a path…", description: "repo-relative model path", value: undefined };
      const pick = await vscode.window.showQuickPick([...modelItems(models), byHand], {
        placeHolder: `Model in ${repo.fullName}`,
        matchOnDescription: true,
        matchOnDetail: true,
      });
      if (!pick) return;
      const path =
        pick.value?.path ??
        (await vscode.window.showInputBox({
          prompt: plainText(`Model path in ${repo.fullName} (repo-relative)`),
          value: "processes/",
        }));
      if (!path) return;
      // a board opens like every model: the file system shows it read-only
      // and its notice offers the web app
      await vscode.commands.executeCommand("vscode.open", vscode.Uri.parse(modelUri(repo.fullName, path)));
    }),
  );

  function offerSignIn(message: string): void {
    void vscode.window.showErrorMessage(plainText(`designIQ: ${message}`), "Sign in").then((choice) => {
      if (choice) void vscode.commands.executeCommand("designiq.login");
    });
  }
}

export function deactivate(): void {}
