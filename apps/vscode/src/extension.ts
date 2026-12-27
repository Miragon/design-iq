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
 * come back as WorkspaceEdits, dirty or not, and the document is kept clean
 * once the host has confirmed every change. Documents nobody has open only
 * exist on the host; writeFile (a save) is the same minimal diff, a no-op once
 * bound, and ends once the host has it: a save offline, or refused, fails.
 *
 * What the person typed is never replaced by the room's text without their say
 * (M17), and a document reads as saved only once the host has it. A session
 * that ends while its document is open (a sign-out, a new sign-in) holds its
 * binding on the ended session's document: VS Code shows the document unsaved,
 * and the room's next session takes what it held (carry.ts). A host that
 * refuses the session (its end, a right taken away) holds its binding the same
 * way, and keeps the session for the next sign-in, which sends what it holds;
 * so does a refused session that holds changes whose document was closed. A
 * host that restarts closes the room and the session rejoins. A document with
 * text of its own the room cannot merge asks the person which version stays.
 * The status bar says how the document in front stands (live, offline,
 * holding changes until a sign-in, or waiting for one).
 *
 * Other extensions' editors of these documents (the Miragon modelers) share
 * the person's canvas presence through the API activate() returns
 * (api/design-iq-api.d.ts): the presence hub (presence-hub.ts) follows each
 * room's session as the file system opens, holds and drops it, and writes
 * only its canvas presence.
 *
 * A STRUCTURED room (a board) has no Y.Text to bind: VS Code shows it
 * read-only, as its canonical codec text, re-read once the room rests after a
 * change (structured-room.ts). A write is refused with the web app's link,
 * where a board is edited.
 */
import {
  DOC_TOO_LARGE,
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
import { carriedState, carryInto, type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import * as vscode from "vscode";
import WebSocket from "ws";
import type * as Y from "yjs";

import type { DesignIqExports, UriLike } from "../api/design-iq-api.d.ts";
import { LiveAuth } from "./auth.ts";
import { hostJson } from "./host-api.ts";
import { LEGACY_SECTION, legacyCopies } from "./legacy-settings.ts";
import { LiveBinding } from "./live-binding.ts";
import { hostUrls, plainHttpRemote } from "./login-flow.ts";
import { modelItems, modelUri, repoItems } from "./model-picker.ts";
import { plainText, refusalNotice, unreadableNotice } from "./notice-text.ts";
import { PresenceHub } from "./presence-hub.ts";
import { SCHEME } from "./scheme.ts";
import { sharesSelection } from "./share-setting.ts";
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

/** the closes of a room after which the host refuses what the session holds (another
 *  history, a renewed one, an update past the size limit): the session ends. Any
 *  other close (a restart closes every room before it ends the sockets) is followed
 *  by the session's rejoin, as in the web app (connection-state.ts watchClosedRoom) */
const ENDS_THE_SESSION = new Set([STALE_HISTORY, HISTORY_RENEWED, DOC_TOO_LARGE]);

/** how long a closed room may wait for its socket to drop (a restart) before it is
 *  opened anew, carrying what it holds; the web app waits as long */
const CLOSED_ROOM_WAIT_MS = 30_000;

/** how long a save waits for the host to confirm what it wrote; the document is
 *  saved later on its own once the host has it */
const SAVE_CONFIRM_MS = 10_000;

/** the file name of a room, as the person's messages say it */
const fileOf = (room: string): string => room.split("/").pop() ?? room;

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
  /** why the host refused the session while its document was open, or while it
   *  held unconfirmed changes: it is kept, and signs in again at the next sign-in
   *  (signedIn) */
  refused?: string;
  /** whether the session's socket is up */
  online: boolean;
  /** how many of the session's changes the host has not confirmed (0: it has every one) */
  unsynced(): number;
  /** saves waiting for the host's confirmation: told when the session's state changes */
  waiters: Set<() => void>;
  /** the host closed the room over a socket that is still up: opened anew unless
   *  the socket drops (a restart) or the room syncs again first */
  closed?: ReturnType<typeof setTimeout>;
}

/** how an open live document stands with its room (the status bar shows it):
 *  live, offline (its socket is down: what is typed is sent once it is back),
 *  held (it holds changes that wait for a sign-in, or for the person's choice)
 *  or waiting (its session ended or was refused, nothing of it is pending: a
 *  sign-in makes it live again) */
export type SyncState = "live" | "offline" | "held" | "waiting";

/** the person's choice for a document whose own text the room cannot merge:
 *  theirs into the room, or the room's text (theirs then opens as a copy) */
export type HeldChoice = "mine" | "room";

/** what the file system tells the presence hub (presence-hub.ts) of the rooms' sessions */
type LivePresenceHub = Pick<PresenceHub, "registerClient" | "attach" | "detach" | "moved" | "deactivate">;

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
  /** how long a closed room waits for its socket to drop (default CLOSED_ROOM_WAIT_MS) */
  closedRoomWaitMs?: number;
  /** how long a save waits for the host's confirmation (default SAVE_CONFIRM_MS) */
  saveConfirmMs?: number;
  /** a document of a structured room was opened: VS Code shows it read-only */
  onReadOnly(room: string, noun: string): void;
  /** an open document holds text the room does not have and cannot merge (a
   *  window restored with it unsaved, a room whose history was renewed while
   *  the changes waited): ask the person whether theirs or the room's stays.
   *  The room's: their text must not be lost, it opens as a copy */
  chooseHeld(room: string, mine: string, languageId: string): Promise<HeldChoice>;
  /** the presence hub of the API: it learns every session's client (never a peer),
   *  each room's session as it is held and dropped, and a rename */
  presenceHub: LivePresenceHub;
}

/** exported for its unit test (src/test/unit/live-file-system.test.ts) */
export class LiveFileSystem implements vscode.FileSystemProvider {
  private readonly docs = new Map<string, LiveDoc>();
  /** sessions being opened — stat + readFile race for the same uri, one socket */
  private readonly opening = new Map<string, { promise: Promise<LiveDoc>; generation: number }>();
  /** counts the credential changes (a sign-in, a sign-out): an open still in flight
   *  with an older credential is no longer joined, and its session not kept */
  private generation = 0;
  /** open TextDocuments bound two-way to their room (live-binding.ts), by room */
  private readonly bindings = new Map<string, LiveBinding>();
  /** the mtime stat last served for a room's file: a new session under a document
   *  that stays open keeps it, so VS Code's next save does not see a newer file */
  private readonly servedMtimes = new Map<string, number>();
  /** the rooms whose person is being asked which text stays (choose) */
  private readonly choosing = new Set<string>();
  private readonly emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.emitter.event;
  private readonly stateEmitter = new vscode.EventEmitter<void>();
  /** fires when an open document's sync state may have changed (syncState) */
  readonly onDidChangeState = this.stateEmitter.event;
  private readonly deps: LiveDeps;

  constructor(deps: LiveDeps) {
    this.deps = deps;
  }

  private ensure(uri: vscode.Uri): Promise<LiveDoc> {
    const name = roomOf(uri);
    const existing = this.docs.get(name);
    if (existing) return Promise.resolve(existing);
    const pending = this.opening.get(name);
    if (pending?.generation === this.generation) return pending.promise;
    const generation = this.generation;
    const promise: Promise<LiveDoc> = this.open(name, uri, generation).finally(() => {
      if (this.opening.get(name)?.promise === promise) this.opening.delete(name);
    });
    this.opening.set(name, { promise, generation });
    return promise;
  }

  private async open(name: string, uri: vscode.Uri, generation: number): Promise<LiveDoc> {
    // credential + the identity the host assigns it (one /api/me per credential)
    const [token, presence] = await Promise.all([this.deps.token(), this.deps.presence()]);
    const credential = { token };
    /** the session's changes the host has not confirmed (onUnsynced) */
    let unconfirmed = 0;
    // one session (provider + its own socket) per live document — session.destroy()
    // tears BOTH down (the spike destroyed only providers and leaked the sockets)
    const session = openLiveSession({
      url: this.deps.wsUrl(),
      room: name,
      token: () => credential.token,
      WebSocketPolyfill: WebSocket,
      onAuthenticationFailed: (reason) => {
        // an open the person's sign-in overtook (an old credential): theirs is on its way
        if (generation !== this.generation && this.docs.get(name)?.session !== session) return;
        const doc = this.docs.get(name);
        if (doc?.session === session) {
          const holds = this.bindings.has(name) || unconfirmed > 0;
          if (doc.ytext && holds && LIFTED_BY_SIGN_IN.has(reason)) {
            // the session ended, or its right was taken away, while the document is
            // open (an edit refused, the host's sweep, a rejoin after sleep) or while
            // it holds changes the host has not confirmed (its document was closed,
            // the refusal came again with a reconnect): keep the session. Its Y.Doc
            // holds the refused edit and what is typed until the next sign-in, which
            // signs it in again and sends them (signedIn); a new session would pull
            // the room over the document. The binding is held meanwhile: the document
            // stays unsaved, so VS Code keeps what it holds at a quit or a reload
            doc.refused = reason;
            this.bindings.get(name)?.hold(unconfirmed > 0);
            this.wake(doc);
            this.stateEmitter.fire();
          } else {
            // forget the doc so the next open reconnects with a fresh credential
            this.takenBack(doc);
            this.docs.delete(name);
            this.deps.presenceHub.detach(name, session);
            this.detach(name);
            session.destroy();
            this.wake(doc);
          }
        }
        this.deps.onAuthFailed(name, reason);
      },
    });
    // this window's client in the room: never one of the API's peers, also once the session is replaced
    const own = session.awareness?.clientID;
    if (typeof own === "number") this.deps.presenceHub.registerClient(own);
    session.setUser(presence);
    // renamed on the host (#208): this room closes right after the notice —
    // forget the session, mark the file gone, and offer the new one
    session.onMoved((notice) => {
      const open = this.docs.get(name);
      if (open?.session !== session) return;
      this.takenBack(open);
      this.docs.delete(name);
      // every editor's publish on the old room is taken back; a new editor on the new file takes its own
      this.deps.presenceHub.moved(name);
      this.deps.presenceHub.detach(name, session);
      this.detach(name);
      session.destroy();
      this.wake(open);
      this.emitter.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
      this.deps.onMoved(name, notice);
    });
    // the host could not store this room's changes (its document stays clean).
    // It tells a joining session at once, before the first sync this open waits
    // for: the session being opened is the room's too, not only the open one
    const owns = (): boolean => {
      const open = this.docs.get(name);
      return open ? open.session === session : this.opening.get(name)?.generation === generation;
    };
    session.onStoreState((notice) => {
      if (owns()) this.deps.onStoreState(name, notice);
    });
    // a dropped connection: the host may store the room meanwhile, or give its
    // change up at a restart, and tells the session anew once it rejoins
    session.onOnline((online) => {
      const open = this.docs.get(name);
      if (open?.session === session) {
        // a closed room whose socket drops is a restart: the rejoin takes it back
        if (!online) this.takenBack(open);
        if (open.online !== online) {
          open.online = online;
          this.wake(open);
          this.stateEmitter.fire();
        }
      }
      if (!online && owns()) this.deps.onStoreState(name, undefined);
    });
    // what the host has not confirmed keeps the open document unsaved; once it has
    // every change, the document is saved (live-binding.ts settle)
    session.onUnsynced((count) => {
      const was = unconfirmed;
      unconfirmed = count;
      const open = this.docs.get(name);
      if (open?.session !== session) return;
      if (count === 0 && was > 0) this.bindings.get(name)?.settle();
      this.wake(open);
      if (count === 0 || was === 0) this.stateEmitter.fire();
    });
    session.onSynced(() => {
      const open = this.docs.get(name);
      if (open?.session !== session) return;
      this.takenBack(open);
      // a sync is a sign-in that took (signedIn, a right given back): the refusal is
      // over, and a binding held on this session follows the room again; its
      // document is saved once the host confirmed what it held
      open.refused = undefined;
      const binding = this.bindings.get(name);
      if (binding?.held && !binding.choosing && binding.ytext === open.ytext) binding.follow(open.ytext);
      this.wake(open);
      this.stateEmitter.fire();
    });
    // the host closed this room for the session
    session.onDocClose((reason) => {
      const open = this.docs.get(name);
      if (open?.session !== session) return;
      if (!ENDS_THE_SESSION.has(reason)) {
        // a restart closes every room, then ends the sockets: the session rejoins
        // with what it holds. A close the socket outlives opens the room anew
        this.takenBack(open);
        open.closed = setTimeout(() => {
          open.closed = undefined;
          if (this.docs.get(name) !== open) return;
          this.retire(name, open);
          this.stateEmitter.fire();
          // its open document gets the new session's binding, which carries what this one held
          this.ensure(uri).catch(() => undefined);
        }, this.deps.closedRoomWaitMs ?? CLOSED_ROOM_WAIT_MS);
        return;
      }
      // a history of another document, a rejected update: the session sends nothing
      // more, so forget it, or every later edit and save would go nowhere; the next
      // open starts afresh
      this.takenBack(open);
      this.docs.delete(name);
      this.deps.presenceHub.detach(name, session);
      this.detach(name);
      session.destroy();
      this.wake(open);
      this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
      this.deps.onClosed(name, reason);
    });
    try {
      await session.whenSynced(10_000);
    } catch (err) {
      session.destroy(); // a failed session must not leak its socket either
      throw toFsError(err, name);
    }
    if (generation !== this.generation) {
      // signed in or out while it opened: the room opens with the credential of now
      session.destroy();
      return this.ensure(uri);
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
        online: true,
        unsynced: () => unconfirmed,
        waiters: new Set(),
      };
      const changed = () => this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
      followStructured(session.doc, () => {
        if (this.docs.get(name) !== doc) return; // dropped meanwhile (sign-out, rename)
        doc.mtime = Math.max(Date.now(), doc.mtime + 1);
        changed();
      });
      this.docs.set(name, doc);
      this.deps.presenceHub.attach(name, session);
      // a document already open on this uri (a session re-opened after
      // sign-out or an auth failure) re-reads what changed in between
      if (vscode.workspace.textDocuments.some((d) => d.uri.scheme === SCHEME && roomOf(d.uri) === name)) changed();
      return doc;
    }

    const ytext = session.content;
    // a document already open on this uri (a session re-opened after sign-out
    // or an auth failure, or an extension host restarted under it) gets its
    // binding back, and the file an mtime no newer than the one VS Code holds:
    // the one served last, or the oldest there is when this host served none
    const openDoc = vscode.workspace.textDocuments.find((d) => d.uri.scheme === SCHEME && roomOf(d.uri) === name);
    const served = this.servedMtimes.get(name);
    const doc: LiveDoc = {
      session,
      ytext,
      text: () => ytext.toString(),
      mtime: openDoc ? (served ?? 1) : Math.max(Date.now(), (served ?? 0) + 1),
      credential,
      online: true,
      unsynced: () => unconfirmed,
      waiters: new Set(),
    };
    ytext.observe(() => {
      // a bound document follows the room itself (WorkspaceEdit); the Changed
      // event would make VS Code re-read a CLEAN file on top of that. Its mtime
      // stays what VS Code read: a newer one without that event fails its next
      // save as "File Modified Since" whenever the size differs too
      if (this.bindings.has(name)) return;
      doc.mtime = Math.max(Date.now(), doc.mtime + 1);
      this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
    });
    this.docs.set(name, doc);
    // the room's session for the API's handles: their publish goes to it at once
    this.deps.presenceHub.attach(name, session);
    this.stateEmitter.fire();
    if (openDoc) this.attach(name, openDoc, ytext);
    return doc;
  }

  private attach(name: string, textDoc: vscode.TextDocument, ytext: Y.Text): void {
    const bound = this.bindings.get(name);
    if (bound) {
      // the person is being asked already: the answer applies to the room as it is then
      if (this.choosing.has(name)) return;
      // a choice still open (asked before, its session ended meanwhile): ask again
      if (bound.choosing) void this.choose(name, bound);
      // held on a session that ended (a sign-out, a new sign-in): carry what it
      // has into this one, never pull the room's text over it
      else if (bound.held && bound.ytext !== ytext) this.carry(name, bound, ytext);
      return;
    }
    if (textDoc.isClosed) return;
    const binding = new LiveBinding(textDoc, ytext, () => (this.docs.get(name)?.unsynced() ?? 0) === 0);
    this.bindings.set(name, binding);
    // an unsaved document with text of its own: no base to merge it on
    if (binding.choosing) void this.choose(name, binding);
    // opened again on a refused session that held changes: they wait for the sign-in
    else {
      const doc = this.docs.get(name);
      if (doc?.refused !== undefined) binding.hold(doc.unsynced() > 0);
    }
  }

  /**
   * What the ended session's document holds and the room lacks goes into the
   * room (the same history: only this client's own changes can be missing,
   * carry.ts), and the document follows the room. A room that took another
   * history meanwhile (renewed, replaced) cannot take them: the person chooses.
   */
  private carry(name: string, binding: LiveBinding, ytext: Y.Text): void {
    const ended = binding.ytext.doc;
    const into = ytext.doc;
    if (ended && into && carryInto(into, carriedState(ended)) === "diverged") {
      binding.choose();
      void this.choose(name, binding);
      return;
    }
    binding.follow(ytext);
    this.stateEmitter.fire();
  }

  /** asks the person which text stays, once at a time; the answer applies to the room as it is then */
  private async choose(name: string, binding: LiveBinding): Promise<void> {
    this.choosing.add(name);
    this.stateEmitter.fire();
    try {
      const choice = await this.deps.chooseHeld(name, binding.documentText, binding.languageId);
      // closed meanwhile, or its session ended (a sign-out): the binding stays as
      // it is, and the room's next session asks again
      const room = this.docs.get(name)?.ytext;
      if (this.bindings.get(name) === binding && room) binding.follow(room, choice === "mine");
    } catch (err) {
      // the binding stays held: nothing is lost, the room's next session asks again
      console.warn("[designiq] could not ask which version stays", err);
    } finally {
      this.choosing.delete(name);
      this.stateEmitter.fire();
    }
  }

  private detach(name: string): void {
    this.bindings.get(name)?.dispose();
    this.bindings.delete(name);
    this.stateEmitter.fire();
  }

  /**
   * The session of `name` ends while its document may stay open (a sign-out, a
   * new sign-in): its binding is held on the session's document, which keeps
   * what the host has not confirmed and what is typed until the next session
   * of the room takes it (carry). A document nobody has open has nothing to hold.
   */
  private retire(name: string, doc: LiveDoc): void {
    this.takenBack(doc);
    const binding = this.bindings.get(name);
    if (binding && doc.ytext) binding.hold(doc.unsynced() > 0);
    else this.detach(name);
    this.deps.presenceHub.detach(name, doc.session);
    doc.session.destroy();
    this.docs.delete(name);
    this.wake(doc);
  }

  /** a closed room is back (its rejoin synced) or will be (its socket dropped) */
  private takenBack(doc: LiveDoc): void {
    if (doc.closed) clearTimeout(doc.closed);
    doc.closed = undefined;
  }

  /** the saves waiting on `doc` look again (confirmation) */
  private wake(doc: LiveDoc): void {
    for (const waiter of [...doc.waiters]) waiter();
  }

  /**
   * A save ends once the host has every change of the room's session: the
   * document reads as saved only then. A session that cannot send them now (its
   * socket is down, the host refused it, it ended) fails the save at once, one
   * the host does not confirm in time after SAVE_CONFIRM_MS. The document stays
   * unsaved either way and is saved on its own once the host has it.
   */
  private async confirmation(name: string, doc: LiveDoc): Promise<void> {
    const file = fileOf(name);
    const deadline = Date.now() + (this.deps.saveConfirmMs ?? SAVE_CONFIRM_MS);
    for (;;) {
      if (doc.unsynced() === 0) return;
      if (this.docs.get(name) !== doc) {
        throw vscode.FileSystemError.Unavailable(
          plainText(
            `designIQ: ${file} is not saved: its live session ended before the Live Host had every change. What you typed stays in the document.`,
          ),
        );
      }
      if (doc.refused !== undefined) {
        throw vscode.FileSystemError.Unavailable(
          plainText(`designIQ: ${file} holds changes the Live Host does not have yet. Sign in to send them.`),
        );
      }
      if (!doc.online) {
        throw vscode.FileSystemError.Unavailable(
          plainText(
            `designIQ: the Live Host cannot be reached, so ${file} is not saved yet. What you typed is kept and saved once the host is back.`,
          ),
        );
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        throw vscode.FileSystemError.Unavailable(
          plainText(
            `designIQ: the Live Host has not confirmed the changes of ${file} yet. They are kept and saved once it has.`,
          ),
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, left);
        function done(): void {
          clearTimeout(timer);
          doc.waiters.delete(done);
          resolve();
        }
        doc.waiters.add(done);
      });
    }
  }

  /** how the open document of `room` stands with its room; undefined: not a live document of ours */
  syncState(room: string): SyncState | undefined {
    const binding = this.bindings.get(room);
    const doc = this.docs.get(room);
    const refused = doc?.refused !== undefined;
    if (binding?.holdsChanges || (refused && (doc?.unsynced() ?? 0) > 0)) return "held";
    if (binding?.held || refused) return "waiting";
    if (!doc) return binding ? "waiting" : undefined;
    return doc.online ? "live" : "offline";
  }

  /** the rooms whose document holds changes that wait for a sign-in or a choice
   *  (a refused session's whose document was closed among them) */
  heldRooms(): string[] {
    const rooms = new Set([...this.bindings.keys(), ...this.docs.keys()]);
    return [...rooms].filter((room) => this.syncState(room) === "held");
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
    // in bytes, as readFile serves the text: the UTF-16 length differs for any non-ASCII character
    const size = new TextEncoder().encode(doc.ytext.toString()).byteLength;
    this.servedMtimes.set(roomOf(uri), doc.mtime);
    return { type: vscode.FileType.File, ctime: 0, mtime: doc.mtime, size };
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
    const name = roomOf(uri);
    const binding = this.bindings.get(name);
    // the person has still to choose between their text and the room's: a save
    // would make that choice for them
    if (binding?.choosing) {
      throw vscode.FileSystemError.Unavailable(
        plainText(
          `designIQ: ${fileOf(name)} holds changes the live model does not have yet. Choose first which version stays.`,
        ),
      );
    }
    // its session ended or was refused: the host has none of it until a sign-in,
    // and a save that passed would let VS Code drop the document at a quit
    if (binding?.held || doc.refused !== undefined) {
      throw vscode.FileSystemError.Unavailable(
        plainText(
          `designIQ: ${fileOf(name)} holds changes the Live Host does not have yet. Sign in to send them; it is saved once they are in.`,
        ),
      );
    }
    // minimal diff into the shared Y.Text (concept sync rule 2) — a full replace
    // would clobber concurrent remote edits; no-ops when the content matches.
    // A bound document merges what it changed with what the room has and the
    // document not yet (LiveBinding.save)
    const text = new TextDecoder().decode(content);
    if (binding) binding.save(text);
    else updateText(doc.ytext, text);
    await this.confirmation(name, doc);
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
   * while its document was open, or while it held changes, signs in again with
   * the new credential, over the same document: what it held reaches the room,
   * and the document is not pulled back to the room's text; its held binding
   * follows the room once the session synced (onSynced). Every other session
   * ends, and its document opens anew under the new credential (bind), carrying
   * what the ended session had not sent yet (retire, carry): a socket that was
   * down at the sign-in.
   */
  async signedIn(): Promise<void> {
    this.generation++;
    const refused = [...this.docs].filter(([, doc]) => doc.refused !== undefined);
    for (const [name, doc] of [...this.docs]) {
      if (doc.refused === undefined) this.retire(name, doc);
    }
    this.stateEmitter.fire();
    if (refused.length === 0) return;
    const [token, presence] = await Promise.all([this.deps.token(), this.deps.presence()]);
    for (const [name, doc] of refused) {
      if (this.docs.get(name) !== doc) continue; // ended meanwhile (a sign-out, a rename)
      doc.credential.token = token;
      doc.session.setUser(presence);
      // over the socket as it is; a socket that is down signs in with the new token on its
      // reconnect. It stays refused until it synced: its binding held, a save refused
      doc.session.reauthenticate();
    }
    this.stateEmitter.fire();
  }

  /** end every live session (provider AND socket), a sign-out: open editors
   *  reconnect on their next read/write with the then-current credential, and
   *  carry what their ended session held (retire) */
  closeAll(): void {
    this.generation++;
    for (const [name, doc] of [...this.docs]) this.retire(name, doc);
    this.stateEmitter.fire();
  }

  dispose(): void {
    // first, while the sessions still exist: every publish is taken back from the rooms
    this.deps.presenceHub.deactivate();
    for (const name of [...this.bindings.keys()]) this.detach(name);
    const docs = [...this.docs];
    this.docs.clear();
    for (const [name, doc] of docs) {
      this.deps.presenceHub.detach(name, doc.session);
      this.takenBack(doc);
      doc.session.destroy();
      this.wake(doc); // a save still waiting ends: the session is gone
    }
    this.emitter.dispose();
    this.stateEmitter.dispose();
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

/** the presence hub of this activation: deactivate() withdraws its publishes */
let presenceHub: PresenceHub | undefined;

/** designiq.presence.shareSelection as the person set it for VS Code (scope application:
 *  a value in a checked-in workspace setting is ignored, so it can never switch it on);
 *  a value that is no boolean is off (share-setting.ts) */
function shareSelection(): boolean {
  const config = vscode.workspace.getConfiguration("designiq");
  const key = "presence.shareSelection";
  return sharesSelection(config.inspect<unknown>(key), config.get<unknown>(key));
}

/**
 * The API's lookup (api/design-iq-api.d.ts): a new handle on the live room of
 * a designiq: uri, undefined for any other scheme or an authority. It opens no
 * session and announces no one, and never throws.
 */
function presenceOf(hub: PresenceHub, uri: UriLike | string): ReturnType<PresenceHub["handle"]> {
  try {
    const parsed = vscode.Uri.parse(String(uri));
    if (parsed.scheme !== SCHEME || parsed.authority !== "") return undefined;
    return hub.handle(roomOf(parsed));
  } catch (err) {
    console.warn("[designiq] presence: not a uri", err);
    return undefined;
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<DesignIqExports> {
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
  // the window's canvas presence per room, for other extensions' editors (the API below)
  presenceHub?.deactivate();
  const hub = new PresenceHub({ sharing: shareSelection() });
  presenceHub = hub;

  const fsProvider = new LiveFileSystem({
    presenceHub: hub,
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
      // the session ended or its right was taken away: the status bar asks for the sign-in now
      if (LIFTED_BY_SIGN_IN.has(reason)) auth.sessionRefused();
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
    // a document with changes the room cannot merge: theirs, or the room's with theirs kept as a copy
    chooseHeld: async (room, mine, languageId) => {
      const file = room.split("/").pop() ?? room;
      const keep = "Keep mine";
      const choice = await vscode.window.showWarningMessage(
        plainText(`designIQ: ${file} has changes the live model does not have, and they cannot be merged into it.`),
        {
          modal: true,
          detail:
            "They were made while VS Code was signed out, offline or closed, and the live model changed in another way meanwhile. " +
            "Keep mine writes your version into the live model, for everyone who has it open. " +
            "Use the live model keeps the live model, and opens your version beside it as an unsaved copy.",
        },
        keep,
        "Use the live model",
      );
      if (choice === keep) return "mine";
      const copy = await vscode.workspace.openTextDocument({ content: mine, language: languageId });
      await vscode.window.showTextDocument(copy, { viewColumn: vscode.ViewColumn.Beside, preview: false });
      return "room";
    },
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
  /** who the host says we are, as the status bar shows it */
  let shown: Me["user"] | undefined;
  /** the status bar: who we are on the host, and how the live document in front
   *  stands with its room. A document whose changes wait for a sign-in (its
   *  session ended) or for the person's choice turns it into a warning */
  const paint = () => {
    const host = hostUrls(serverUrl()).http;
    const me = shown;
    const held = fsProvider.heldRooms();
    const active = vscode.window.activeTextEditor?.document.uri;
    const state = active?.scheme === SCHEME ? fsProvider.syncState(roomOf(active)) : undefined;
    status.backgroundColor = undefined;
    if (held.length > 0) {
      const files = held.map((room) => room.split("/").pop() ?? room).join(", ");
      status.text = "$(warning) designIQ: sign in to sync";
      status.tooltip = `${files}: ${held.length === 1 ? "holds" : "hold"} changes the Live Host at ${host} does not have yet. Sign in to send them.`;
      status.command = "designiq.login";
      status.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else if (state === "offline") {
      status.text = "$(debug-disconnect) designIQ: offline";
      status.tooltip = `The Live Host at ${host} cannot be reached. What you type is kept and sent once it is back.`;
      status.command = undefined;
    } else {
      const live = state === "live" ? " · live" : "";
      status.text = me ? `$(account) designIQ: @${me.login}${live}` : `$(account) designIQ: sign in${live}`;
      status.tooltip = !me
        ? `Sign in to the Live Host at ${host}`
        : me.provider === "local"
          ? `${host} runs without authentication: you are @${me.login}`
          : `Signed in to ${host} as ${me.name || me.login}`;
      if (state === "live") status.tooltip += ". The model in front is live.";
      // its session ended or was refused, and it holds nothing the host lacks: a sign-in makes it live again
      if (state === "waiting") status.tooltip += ". The model in front is not live: sign in to follow it again.";
      status.command = me && state !== "waiting" ? "designiq.open" : "designiq.login";
    }
    status.show();
  };
  /** the identity the HOST reports for our credential: the signed-in person,
   *  a none-mode host's local principal, or nobody (→ offer the sign-in).
   *  Paints the stored identity at once, then what the host says — the latest
   *  call wins; a slow answer for an earlier host is dropped. */
  let renderSeq = 0;
  const renderStatus = async () => {
    const seq = ++renderSeq;
    shown = auth.me();
    paint();
    const me = await auth.identity();
    if (seq !== renderSeq) return;
    shown = me;
    paint();
  };
  void renderStatus();
  /** a plain-http host on another machine: the session id would travel unencrypted.
   *  Said once per URL while VS Code runs; a sign-in asks first (confirmPlainHttp) */
  const warnedPlainHttp = new Set<string>();
  const warnPlainHttp = () => {
    const { http } = hostUrls(serverUrl());
    if (!plainHttpRemote(http) || warnedPlainHttp.has(http)) return;
    warnedPlainHttp.add(http);
    void vscode.window.showWarningMessage(
      plainText(
        `designIQ: ${http} is reached over plain http, so your session and the models travel unencrypted. Use the https:// address of the Live Host.`,
      ),
    );
  };
  warnPlainHttp();
  /** before a credential goes to a plain-http host on another machine: the person agrees, or nothing is sent */
  const confirmPlainHttp = async (): Promise<boolean> => {
    const { http } = hostUrls(serverUrl());
    if (!plainHttpRemote(http)) return true;
    const go = "Sign in anyway";
    const choice = await vscode.window.showWarningMessage(
      plainText(`designIQ: ${http} is reached over plain http.`),
      {
        modal: true,
        detail:
          "Your session would travel unencrypted, and anyone on the network could take it over. Set designiq.serverUrl to the https:// address of the Live Host instead.",
      },
      go,
    );
    return choice === go;
  };
  /** bind an open document to its room; a refusal was told already (onAuthFailed),
   *  a host that cannot be reached leaves it as it is until the next open */
  const bind = (d: vscode.TextDocument) => {
    fsProvider.bind(d).catch((err: unknown) => console.warn(`[designiq] ${d.uri.path}: ${(err as Error).message}`));
  };
  /** (re)connect every open live document — at activation (a restored window)
   *  and after a sign-out, so open editors move to the new identity */
  const rebindOpen = () => {
    fsProvider.closeAll();
    for (const d of vscode.workspace.textDocuments) bind(d);
  };
  rebindOpen();
  /** a new sign-in: a document whose session the host refused signs in again and
   *  sends what it holds, every other one moves to the new identity */
  const signedIn = () => {
    void fsProvider.signedIn();
    for (const d of vscode.workspace.textDocuments) bind(d);
  };

  context.subscriptions.push(
    auth,
    status,
    auth.onDidChange(() => void renderStatus()),
    fsProvider.onDidChangeState(paint),
    vscode.window.onDidChangeActiveTextEditor(paint),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("designiq.presence.shareSelection")) hub.setSharing(shareSelection());
      if (!e.affectsConfiguration("designiq")) return;
      warnPlainHttp();
      void renderStatus();
    }),
    vscode.workspace.registerFileSystemProvider(SCHEME, fsProvider, { isCaseSensitive: true }),
    { dispose: () => fsProvider.dispose() },
    // the live binding follows the document lifecycle
    vscode.workspace.onDidOpenTextDocument(bind),
    vscode.workspace.onDidCloseTextDocument((d) => fsProvider.unbind(d)),
    // the sign-in callback: <uriScheme>://miragon-gmbh.design-iq/auth?code=…&state=…
    vscode.window.registerUriHandler({ handleUri: (uri) => auth.handleUri(uri) }),
    vscode.commands.registerCommand("designiq.login", async () => {
      if (!(await confirmPlainHttp())) return;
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
          `Session token for ${http}: sign in there in the browser and paste the value of its session cookie ` +
            "(__Host-designiq_sid, designiq_sid over http, in the browser's developer tools)",
        ),
        password: true,
        ignoreFocusOut: true,
      });
      if (!token?.trim()) return;
      if (!(await confirmPlainHttp())) return;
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
        repos = await loading(`designIQ: listing the repositories on ${http}…`, (signal) =>
          hostJson<RepoInfo[]>(`${http}/api/repos`, { token, signal }),
        );
      } catch (err) {
        if (isCancelled(err)) return;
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
        // a repository nobody opened since the host started is cloned first: that can take a while
        models = await loading(`designIQ: listing the models of ${repo.fullName}…`, (signal) =>
          hostJson<ModelInfo[]>(`${http}/api/repos/${repo.fullName}/models`, { token, signal }),
        );
      } catch (err) {
        if (isCancelled(err)) return;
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

  /** a REST call with a notification that says what it waits for, and a Cancel that ends it */
  function loading<T>(title: string, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return Promise.resolve(
      vscode.window.withProgress(
        // the repository's name comes from the host: VS Code reads link syntax in a progress title
        { location: vscode.ProgressLocation.Notification, title: plainText(title), cancellable: true },
        (_progress, cancel) => {
          const abort = new AbortController();
          cancel.onCancellationRequested(() => abort.abort());
          return call(abort.signal);
        },
      ),
    );
  }

  function offerSignIn(message: string): void {
    void vscode.window.showErrorMessage(plainText(`designIQ: ${message}`), "Sign in").then((choice) => {
      if (choice) void vscode.commands.executeCommand("designiq.login");
    });
  }

  // the API other extensions read (api/design-iq-api.d.ts): v1 only grows, a break ships as v2
  return {
    v1: {
      presence: (uri: UriLike | string) => presenceOf(hub, uri),
    },
  } satisfies DesignIqExports;
}

/** the person pressed Cancel on a loading notification: nothing to report */
const isCancelled = (err: unknown): boolean => err instanceof Error && err.message === "cancelled";

/** every publish is taken back while the sessions still exist (the file system's dispose does it too) */
export function deactivate(): void {
  presenceHub?.deactivate();
  presenceHub = undefined;
}
