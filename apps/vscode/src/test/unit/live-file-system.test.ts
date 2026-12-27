/**
 * The live file system's store notices (extension.ts LiveFileSystem), driven
 * through the class itself: the vscode API is a stub (the unit tests run
 * outside VS Code) and every live session is a scripted one, so a test says
 * exactly when the host's messages arrive.
 *
 * The Live Host tells a session that joins a room whose store fails at once,
 * before the session's first sync is done (collab.ts connected): the open,
 * which waits for that sync, must not be what makes the session listen.
 *
 * A session the host ends while its document is open (a sign-out, its age, a
 * right taken away) keeps the document: what is typed until the sign-in is
 * held and reaches the room then, over the same session. A document reads as
 * saved only once the host has every change of it.
 *
 * The presence API's hub (presence-hub.ts) is the real one: the file system
 * tells it of every room's session as it is held and dropped, so a handle's
 * publish follows the room across sessions, a refusal and a rename.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { parseStoreNotice, SESSION_EXPIRED, type StoreNotice, storeNotice } from "@designiq/contracts/live";
import * as Y from "yjs";

/** what the stub vscode module offers: the few parts the file system touches */
const VSCODE_STUB = `
export class EventEmitter {
  constructor() { this.listeners = []; this.event = (l) => { this.listeners.push(l); return { dispose() {} }; }; }
  fire(e) { for (const l of this.listeners) l(e); }
  dispose() {}
}
export const FileChangeType = { Changed: 1, Created: 2, Deleted: 3 };
export const EndOfLine = { LF: 1, CRLF: 2 };
export const FileType = { File: 1 };
export const FilePermission = { Readonly: 1 };
export const workspace = {
  textDocuments: [],
  changeListeners: [],
  edits: [],
  onDidChangeTextDocument(listener) { this.changeListeners.push(listener); return { dispose() {} }; },
  async applyEdit(edit) {
    this.edits.push(edit);
    for (const { uri, range, text } of edit.changes) {
      const doc = this.textDocuments.find((d) => d.uri.path === uri.path);
      if (doc?.apply) doc.apply(range.start, range.end, text);
    }
    return true;
  },
};
export class WorkspaceEdit {
  constructor() { this.replaced = []; this.changes = []; }
  replace(uri, range, text) { this.replaced.push(text); this.changes.push({ uri, range, text }); }
}
export class Range { constructor(start, end) { this.start = start; this.end = end; } }
export class Disposable { constructor(f) { this.f = f; } dispose() { this.f?.(); } }
export class FileSystemError extends Error {
  static Unavailable(m) { return new FileSystemError(String(m)); }
  static NoPermissions(m) { return new FileSystemError(String(m)); }
  static FileNotFound(m) { return new FileSystemError(String(m)); }
}
`;

/** a scripted live session: the test emits the host's messages */
interface ScriptedSession {
  room: string;
  /** the room's text in this session's document */
  content: Y.Text;
  store(notice: string): void;
  online(up: boolean): void;
  synced(): void;
  /** the host refuses the session's sign-in (or ends its open room) */
  refuse(reason: string): void;
  /** the host closes the room over the socket (a doc-level close) */
  close(reason: string): void;
  /** the credential the session signs in with now */
  token(): string;
  /** the host confirms every change the session sent (its unsynced count drops to 0) */
  confirm(): void;
  /** the session's changes the host has not confirmed */
  unsynced: number;
  destroyed: boolean;
  reauths: number;
  /** the client id of the session's awareness */
  clientId: number;
  /** what the presence hub wrote into the session's canvas field last (undefined: nothing yet) */
  canvas: unknown;
  /** the host renamed the room's file (#208) */
  move(notice: { type: string; to: string; room: string; by: string }): void;
  /** the room's other clients' awareness states change */
  peers(states: Array<{ clientId: number; user?: unknown; canvas?: unknown }>): void;
}
/** the transaction origin of what the host sends a session: no change of the session's own */
const HOST = { source: "host" };
type OpenOptions = { room: string; token: string | (() => string); onAuthenticationFailed?: (reason: string) => void };
const opened: ScriptedSession[] = [];
let nextClientId = 1000;
(globalThis as { __openLiveSession?: unknown }).__openLiveSession = (opts: OpenOptions) => {
  const on: Record<string, Array<(arg: unknown) => void>> = {
    store: [],
    online: [],
    synced: [],
    close: [],
    unsynced: [],
    refused: [],
    change: [],
    moved: [],
  };
  /** whether the socket is up, as onOnline reports it at once */
  let up = false;
  /** the awareness's states as y-protocols holds them: by client id, the session's own included */
  const states = new Map<number, unknown>();
  let resolveSynced!: () => void;
  let rejectSynced!: (err: Error) => void;
  const synced = new Promise<void>((resolve, reject) => {
    resolveSynced = resolve;
    rejectSynced = reject;
  });
  synced.catch(() => undefined);
  const doc = new Y.Doc();
  const script: ScriptedSession = {
    room: opts.room,
    content: doc.getText("content"),
    destroyed: false,
    reauths: 0,
    clientId: nextClientId++,
    canvas: undefined,
    move: (notice) => {
      for (const cb of on.moved!) cb(notice);
    },
    peers: (next) => {
      for (const id of [...states.keys()]) if (id !== script.clientId) states.delete(id);
      for (const { clientId, ...state } of next) states.set(clientId, state);
      for (const cb of [...on.change!]) cb(undefined);
    },
    store: (payload) => {
      const notice = parseStoreNotice(payload);
      if (notice) for (const cb of on.store!) cb(notice);
    },
    online: (now) => {
      up = now;
      for (const cb of on.online!) cb(now);
    },
    synced: () => {
      resolveSynced();
      for (const cb of on.synced!) cb(undefined);
    },
    refuse: (reason) => {
      opts.onAuthenticationFailed?.(reason);
      for (const cb of on.refused!) cb(reason);
      rejectSynced(new Error(`auth failed: ${reason}`)); // as the real one: an open waiting for its sync fails
    },
    close: (reason) => {
      for (const cb of on.close!) cb(reason);
    },
    token: () => (typeof opts.token === "function" ? opts.token() : opts.token),
    unsynced: 0,
    confirm: () => {
      script.unsynced = 0;
      for (const cb of on.unsynced!) cb(0);
    },
  };
  // as the real session: every change of its own counts until the host confirmed it
  doc.on("update", (_update: Uint8Array, origin: unknown) => {
    if (origin === HOST) return;
    script.unsynced++;
    for (const cb of on.unsynced!) cb(script.unsynced);
  });
  opened.push(script);
  const subscribe = (kind: string) => (cb: (arg: unknown) => void) => {
    on[kind]?.push(cb);
    return () => undefined;
  };
  return {
    doc,
    content: script.content,
    awareness: {
      clientID: script.clientId,
      getStates: () => states,
      on: (_event: string, cb: (arg: unknown) => void) => void on.change!.push(cb),
      off: (_event: string, cb: (arg: unknown) => void) => {
        on.change = on.change!.filter((c) => c !== cb);
      },
    },
    setUser: () => undefined,
    setCanvasPresence: (canvas: unknown) => {
      script.canvas = canvas;
      // as y-protocols: the own state changes, and every listener hears of it
      states.set(script.clientId, { canvas });
      for (const cb of [...on.change!]) cb(undefined);
    },
    onSignInRefused: subscribe("refused"),
    reauthenticate: () => {
      script.reauths++;
    },
    onMoved: subscribe("moved"),
    onDocClose: subscribe("close"),
    onSynced: subscribe("synced"),
    onStoreState: subscribe("store"),
    onUnsynced: (cb: (count: number) => void) => {
      on.unsynced!.push(cb as (arg: unknown) => void);
      cb(script.unsynced); // as the real session: the count at once
      return () => undefined;
    },
    onOnline: (cb: (up: boolean) => void) => {
      on.online!.push(cb as (arg: unknown) => void);
      cb(up); // as the real session: the socket's state at once (not up before the test says so)
      return () => undefined;
    },
    whenSynced: () => synced,
    destroy: () => {
      script.destroyed = true;
    },
  };
};
/** the real carry of a renamed document's last edits (carry.ts): the file system carries an ended session's with it */
const CARRY = new URL("./carry.ts", import.meta.resolve("@designiq/live-client")).href;
const LIVE_CLIENT_STUB = `export const openLiveSession = (...args) => globalThis.__openLiveSession(...args);
export { carriedState, carryInto } from ${JSON.stringify(CARRY)};`;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "vscode") {
      return { url: `data:text/javascript,${encodeURIComponent(VSCODE_STUB)}`, shortCircuit: true };
    }
    if (specifier === "@designiq/live-client") {
      return { url: `data:text/javascript,${encodeURIComponent(LIVE_CLIENT_STUB)}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { LiveFileSystem } = await import("../../extension.ts");
const { PresenceHub } = await import("../../presence-hub.ts");
/** the stub (the same module the extension imports) */
const vscode = (await import("vscode")) as unknown as {
  workspace: {
    textDocuments: unknown[];
    changeListeners: Array<(e: unknown) => void>;
    edits: Array<{ replaced: string[] }>;
  };
};

const ROOM = "acme/models/processes/order.bpmn";
const FAILING = storeNotice({ reason: "live.db refused it: database is locked", inLiveDb: false });

function fileSystem(
  token: () => string = () => "token",
  choice: "mine" | "room" = "room",
  closedRoomWaitMs?: number,
  saveConfirmMs?: number,
) {
  const told: Array<{ room: string; notice: StoreNotice | undefined }> = [];
  const refusals: string[] = [];
  /** what the person was asked about: the room, and the text of theirs it would keep as a copy */
  const asked: Array<{ room: string; mine: string }> = [];
  /** the closes the person was told of: the session ended with them */
  const closed: string[] = [];
  /** the presence hub of the API, as activate() hands it to the file system */
  const hub = new PresenceHub({ log: () => undefined });
  const fs = new LiveFileSystem({
    presenceHub: hub,
    wsUrl: () => "ws://127.0.0.1:1",
    token: async () => token(),
    presence: async () => ({ name: "Alice", color: "#335de5" }),
    onAuthFailed: (_room, reason) => void refusals.push(reason),
    onMoved: () => undefined,
    onClosed: (_room, reason) => void closed.push(reason),
    onStoreState: (room, notice) => void told.push({ room, notice }),
    webLink: () => "",
    onReadOnly: () => undefined,
    closedRoomWaitMs,
    saveConfirmMs,
    chooseHeld: async (room, mine) => {
      asked.push({ room, mine });
      return choice;
    },
  });
  return { fs, told, refusals, asked, closed, hub };
}

const uri = { scheme: "designiq", path: `/${ROOM}` } as unknown as Parameters<
  InstanceType<typeof LiveFileSystem>["stat"]
>[0];

async function session(): Promise<ScriptedSession> {
  const start = opened.length;
  for (let i = 0; i < 100 && opened.length === start; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const s = opened.at(-1);
  assert.ok(s && opened.length > start, "a session was opened");
  return s;
}

test("a room whose store fails is told when it is opened: the host says so before the first sync ends", async () => {
  const { fs, told } = fileSystem();
  const opening = fs.stat(uri);
  const s = await session();
  s.online(true);
  s.store(FAILING); // the host's join notice, before its sync step
  s.synced();
  await opening;
  const failures = told.filter((t) => t.notice?.stored === false);
  assert.equal(failures.length, 1, "the failure reached the extension");
  assert.equal(failures[0]?.room, ROOM);
  fs.closeAll();
});

test("a session that lost its connection no longer knows what the host stored: the extension hears so", async () => {
  const { fs, told } = fileSystem();
  const opening = fs.stat(uri);
  const s = await session();
  s.online(true);
  s.synced();
  await opening;
  s.store(FAILING);
  told.length = 0;
  s.online(false);
  assert.deepEqual(told, [{ room: ROOM, notice: undefined }]);
  fs.closeAll();
});

/** an open TextDocument of a live room, as much of one as the binding uses; `type` is the person typing */
function textDocument(room: string, text: string) {
  const doc = {
    uri: { scheme: "designiq", path: `/${room}` },
    text,
    version: 1,
    isClosed: false,
    isDirty: false,
    languageId: "xml",
    saves: 0,
    getText: () => doc.text,
    positionAt: (offset: number) => offset,
    save: async () => {
      doc.saves++;
      doc.isDirty = false;
      return true;
    },
    type(more: string) {
      doc.text += more;
      doc.version++;
      doc.isDirty = true;
      for (const listener of vscode.workspace.changeListeners)
        listener({ document: doc, contentChanges: [{ text: more }] });
    },
    /** a WorkspaceEdit lands (positions are offsets here): VS Code tells every listener, as for typing */
    apply(start: number, end: number, text: string) {
      doc.text = doc.text.slice(0, start) + text + doc.text.slice(end);
      doc.version++;
      doc.isDirty = true;
      for (const listener of vscode.workspace.changeListeners) listener({ document: doc, contentChanges: [{ text }] });
    },
  };
  return doc;
}

test("a session that ends while its document is open keeps it: what is typed until the sign-in reaches the room then", async () => {
  let token = "morning";
  const { fs, refusals } = fileSystem(() => token);
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  s.content.doc!.transact(() => s.content.insert(0, "<definitions />"), HOST); // the room, as the first sync brings it
  s.online(true);
  s.synced();
  await opening;
  editor.type(" before");
  assert.equal(s.content.toString(), "<definitions /> before", "bound: typing reaches the room's text");

  // the host ends the session's open room (a sign-out elsewhere, its age, the sweep)
  s.refuse(SESSION_EXPIRED);
  assert.deepEqual(refusals, [SESSION_EXPIRED], "the person is asked to sign in");
  assert.equal(s.destroyed, false, "the session and its document stay");
  editor.type(" after the end");
  assert.equal(s.content.toString(), "<definitions /> before after the end", "held in the session's document");

  // signed in again: the same session signs in with the new credential and sends what it holds
  token = "evening";
  const sessions = opened.length;
  await fs.signedIn();
  await fs.bind(editor as never); // the extension binds every open document after a sign-in
  assert.equal(opened.length, sessions, "no new session");
  assert.equal(s.reauths, 1);
  assert.equal(s.token(), "evening");
  assert.deepEqual(vscode.workspace.edits, [], "the document was not pulled back to the room's text");
  assert.equal(editor.text, "<definitions /> before after the end");
  assert.equal(s.content.toString(), editor.text);
  editor.type(" signed in");
  assert.equal(s.content.toString(), "<definitions /> before after the end signed in", "still bound");
  fs.closeAll();
  vscode.workspace.textDocuments.length = 0;
});

test("a refused session whose document is not open is forgotten; a sign-in opens every other session anew", async () => {
  const { fs } = fileSystem();
  const opening = fs.stat(uri);
  const s = await session();
  s.online(true);
  s.synced();
  await opening;
  s.refuse(SESSION_EXPIRED);
  assert.equal(s.destroyed, true, "nothing typed into it: the next open signs in afresh");

  const reopening = fs.stat(uri);
  const t = await session();
  t.online(true);
  t.synced();
  await reopening;
  await fs.signedIn();
  assert.equal(t.destroyed, true, "a session the host did not refuse moves to the new identity (a new one)");
  assert.equal(t.reauths, 0);
});

/** the room on the host: what a session's first sync brings is its state */
function hostRoom(text: string): Y.Doc {
  const room = new Y.Doc();
  room.getText("content").insert(0, text);
  return room;
}

/** a session's first sync: the room's state, then the socket is up */
function sync(s: ScriptedSession, room: Y.Doc): void {
  const doc = s.content.doc!;
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(room), HOST);
  s.online(true);
  s.synced();
}

/** what the host received from a session: everything its document has that the room lacks; it confirms it */
function receive(room: Y.Doc, s: ScriptedSession): void {
  Y.applyUpdate(room, Y.encodeStateAsUpdate(s.content.doc!));
  s.confirm();
}

/** longer than the binding waits before it saves a settled document */
const pastTheSave = () => new Promise((resolve) => setTimeout(resolve, 400));
const encoded = (text: string) => new TextEncoder().encode(text);

/** the texts the binding's edits put into the open document */
const pulled = (): string[] => vscode.workspace.edits.flatMap((e) => e.replaced);

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** after the test, pass or fail: the next one starts with no open document */
function resetAfter(t: { after(fn: () => void): void }, fs: { dispose(): void }): void {
  t.after(() => {
    fs.dispose();
    vscode.workspace.textDocuments.length = 0;
    vscode.workspace.edits.length = 0;
  });
}

test("a sign-in while the socket was down: what was typed meanwhile reaches the new session's room (M17)", async (t) => {
  const { fs, asked } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  assert.equal(fs.syncState(ROOM), "live");

  s.online(false); // the network is gone: what is typed stays in the session's document
  assert.equal(fs.syncState(ROOM), "offline");
  editor.type(" offline");

  // the person signs in (again, or as someone else) before the socket is back
  await fs.signedIn();
  assert.equal(s.destroyed, true, "the session moves to the new identity");
  assert.equal(fs.syncState(ROOM), "held", "the document holds what the room does not have");
  editor.type(" held");
  const binding = fs.bind(editor as never);
  const next = await session();
  sync(next, room);
  await binding;
  await settle();

  assert.equal(next.content.toString(), "<definitions /> offline held", "carried into the new session's document");
  assert.deepEqual(pulled(), [], "the room's text was not pulled over the document");
  assert.equal(editor.text, "<definitions /> offline held");
  assert.deepEqual(asked, [], "the same history: nobody needs to be asked");
  receive(room, next);
  assert.equal(room.getText("content").toString(), "<definitions /> offline held", "and the host takes it");
  editor.type(" live");
  assert.equal(next.content.toString(), "<definitions /> offline held live", "bound to the new session");
  assert.equal(fs.syncState(ROOM), "live");
});

test("a sign-out keeps what the host has not confirmed and what is typed until the next session takes it (M17)", async (t) => {
  const { fs, asked } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  editor.type(" unconfirmed"); // on its way, the host has not confirmed it
  const savesBefore = editor.saves;

  fs.closeAll(); // the sign-out
  editor.type(" signed out");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(editor.saves, savesBefore, "a held document is not saved: VS Code shows it unsaved");
  assert.equal(editor.isDirty, true);
  room.getText("content").insert(0, "<!-- a peer -->"); // the room goes on meanwhile

  const binding = fs.bind(editor as never); // the extension binds every open document again
  const next = await session();
  sync(next, room);
  await binding;
  await settle();
  assert.equal(next.content.toString(), "<!-- a peer --><definitions /> unconfirmed signed out", "both, merged");
  assert.equal(editor.text, next.content.toString(), "the document takes what the room had that it lacked");
  assert.deepEqual(asked, []);
});

test("a document that comes to its room unsaved, with text of its own, is not overwritten: the person chooses (M17)", async () => {
  for (const choice of ["room", "mine"] as const) {
    const { fs, asked } = fileSystem(() => "token", choice);
    const room = hostRoom("<definitions />");
    // a window restored with the document unsaved (hot exit): no session holds its changes
    const editor = textDocument(ROOM, "<definitions /> restored");
    editor.isDirty = true;
    vscode.workspace.textDocuments.push(editor);
    const binding = fs.bind(editor as never);
    const s = await session();
    sync(s, room);
    await binding;
    await settle();
    assert.deepEqual(asked, [{ room: ROOM, mine: "<definitions /> restored" }], `${choice}: asked, with their text`);
    if (choice === "mine") {
      assert.equal(s.content.toString(), "<definitions /> restored", "theirs went into the room");
      assert.deepEqual(pulled(), []);
    } else {
      assert.equal(s.content.toString(), "<definitions />", "the room's text stays");
      assert.deepEqual(pulled(), [""], "the document follows the room (theirs opened as a copy)");
    }
    assert.equal(fs.syncState(ROOM), "live");
    fs.dispose();
    vscode.workspace.textDocuments.length = 0;
    vscode.workspace.edits.length = 0;
  }
});

test("held changes the renewed room cannot merge are neither carried nor dropped: the person chooses (M17)", async (t) => {
  const { fs, asked } = fileSystem(() => "token", "mine");
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  fs.closeAll();
  editor.type(" mine");

  // the host renewed the room's history meanwhile (HISTORY_RENEWED): the same text, another history
  const binding = fs.bind(editor as never);
  const next = await session();
  sync(next, hostRoom("<definitions />"));
  await binding;
  await settle();
  assert.deepEqual(asked, [{ room: ROOM, mine: "<definitions /> mine" }]);
  assert.equal(next.content.toString(), "<definitions /> mine", "the person kept theirs: written over the room's");
});

test("a held document refuses a save while the person has still to choose", async (t) => {
  let answer!: (choice: "mine" | "room") => void;
  const fs = new LiveFileSystem({
    presenceHub: new PresenceHub(),
    wsUrl: () => "ws://127.0.0.1:1",
    token: async () => "token",
    presence: async () => ({ name: "Alice", color: "#335de5" }),
    onAuthFailed: () => undefined,
    onMoved: () => undefined,
    onClosed: () => undefined,
    onStoreState: () => undefined,
    webLink: () => "",
    onReadOnly: () => undefined,
    chooseHeld: () => new Promise((resolve) => (answer = resolve)),
  });
  resetAfter(t, fs);
  const editor = textDocument(ROOM, "<definitions /> restored");
  editor.isDirty = true;
  vscode.workspace.textDocuments.push(editor);
  const binding = fs.bind(editor as never);
  const s = await session();
  sync(s, hostRoom("<definitions />"));
  await binding;
  assert.deepEqual(fs.heldRooms(), [ROOM]);
  await assert.rejects(
    fs.writeFile(uri, new TextEncoder().encode(editor.text)),
    /Choose first which version stays/,
    "a save would choose for the person",
  );
  assert.equal(s.content.toString(), "<definitions />");
  answer("mine");
  await settle();
  assert.equal(s.content.toString(), "<definitions /> restored");
  assert.deepEqual(fs.heldRooms(), []);
});

test("a refused session's document waits for the sign-in; it holds changes, and says so, once something is typed", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  let told = 0;
  fs.onDidChangeState(() => told++);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const before = told;
  s.refuse(SESSION_EXPIRED);
  assert.ok(told > before, "the status bar hears it");
  assert.equal(fs.syncState(ROOM), "waiting", "nothing typed: nothing is held, it waits for the sign-in");
  assert.deepEqual(fs.heldRooms(), []);
  editor.type(" after the end");
  assert.equal(fs.syncState(ROOM), "held");
  assert.deepEqual(fs.heldRooms(), [ROOM]);
  await fs.signedIn();
  assert.equal(fs.syncState(ROOM), "held", "signed in again, not synced yet: still held");
  s.synced(); // the sign-in took
  receive(room, s);
  assert.equal(fs.syncState(ROOM), "live");
  assert.deepEqual(fs.heldRooms(), []);
});

test("what is typed after the host refused the session keeps the document unsaved, and a save fails, until a sign-in sent it (M17)", async (t) => {
  let token = "morning";
  const { fs } = fileSystem(() => token);
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  s.refuse(SESSION_EXPIRED); // the session's 12 h are over
  editor.type(" after the end");
  await pastTheSave();
  assert.equal(editor.saves, 0, "not saved: the host has none of it");
  assert.equal(editor.isDirty, true, "unsaved: VS Code keeps it at a quit or a reload, and asks before it is closed");
  await assert.rejects(
    fs.writeFile(uri, encoded(editor.text)),
    /holds changes the Live Host does not have yet\. Sign in to send them/,
    "a save that passed would let VS Code drop the document",
  );

  token = "evening";
  await fs.signedIn();
  assert.equal(s.reauths, 1, "the same session signs in again");
  await pastTheSave();
  assert.equal(editor.saves, 0, "signed in, not synced yet: still unsaved");
  s.synced(); // the sign-in took
  await pastTheSave();
  assert.equal(editor.saves, 0, "synced, the host has not confirmed the held edit yet: still unsaved");
  receive(room, s); // the host has it now
  await pastTheSave();
  assert.equal(room.getText("content").toString(), "<definitions /> after the end");
  assert.equal(editor.saves, 1, "saved once the host has it");
  assert.equal(editor.isDirty, false);
  assert.deepEqual(pulled(), [], "nothing was pulled over the document");
  editor.type(" signed in");
  assert.equal(s.content.toString(), "<definitions /> after the end signed in", "bound and live again");
});

test("a refused session that holds changes outlives its document's close and another refusal: the next sign-in sends them (M17)", async (t) => {
  let token = "morning";
  const { fs, refusals } = fileSystem(() => token);
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  s.refuse(SESSION_EXPIRED);
  editor.type(" after the end");
  // the tab is closed (Don't Save: what was typed is in the session already)
  editor.isClosed = true;
  vscode.workspace.textDocuments.length = 0;
  fs.unbind(editor as never);
  // the socket dropped and came back (sleep, a network blip): the host refuses it again
  s.refuse(SESSION_EXPIRED);
  assert.equal(s.destroyed, false, "kept: it holds what the host has not confirmed");
  assert.deepEqual(fs.heldRooms(), [ROOM], "the status bar keeps asking for the sign-in");
  assert.deepEqual(refusals, [SESSION_EXPIRED, SESSION_EXPIRED]);

  token = "evening";
  const sessions = opened.length;
  await fs.signedIn();
  assert.equal(opened.length, sessions, "no new session");
  assert.equal(s.reauths, 1, "it signs in again with the new credential");
  assert.equal(s.token(), "evening");
  s.synced();
  receive(room, s);
  assert.equal(room.getText("content").toString(), "<definitions /> after the end", "the host has the edit");
  assert.deepEqual(fs.heldRooms(), []);
});

test("what is typed offline keeps the document unsaved until the host has it; a save meanwhile fails (M17)", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  s.online(false);
  editor.type(" offline");
  await pastTheSave();
  assert.equal(editor.saves, 0, "not saved: the host has none of it");
  assert.equal(editor.isDirty, true, "unsaved: VS Code keeps it at a quit or a reload");
  await assert.rejects(fs.writeFile(uri, encoded(editor.text)), /cannot be reached, so order\.bpmn is not saved yet/);
  assert.equal(fs.syncState(ROOM), "offline");

  s.online(true);
  s.synced(); // the rejoin
  receive(room, s);
  await pastTheSave();
  assert.equal(room.getText("content").toString(), "<definitions /> offline");
  assert.equal(editor.saves, 1, "saved once the host has it");
  assert.equal(editor.isDirty, false);
});

test("a save ends once the host confirmed what it wrote, and fails when it does not in time", async (t) => {
  const { fs } = fileSystem(() => "token", "room", undefined, 200);
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  let saved = false;
  const saving = fs.writeFile(uri, encoded("<definitions /> saved")).then(() => void (saved = true));
  await settle();
  assert.equal(saved, false, "the host has not confirmed it yet");
  receive(room, s);
  await saving;
  assert.equal(room.getText("content").toString(), "<definitions /> saved");

  await assert.rejects(
    fs.writeFile(uri, encoded("<definitions /> unconfirmed")),
    /has not confirmed the changes of order\.bpmn yet/,
  );

  // a save still waiting when the session ends (a sign-out) ends with it
  const ending = fs.writeFile(uri, encoded("<definitions /> signed out"));
  await settle();
  fs.closeAll();
  await assert.rejects(ending, /its live session ended before the Live Host had every change/);
});

/** a stat of the room's file, as VS Code makes it before and after a save */
async function statOf(fs: ReturnType<typeof fileSystem>["fs"]): Promise<{ mtime: number; size: number }> {
  const { mtime, size } = await fs.stat(uri);
  return { mtime, size };
}
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 5));

test("a bound document's size is its text in UTF-8 bytes, as readFile serves it", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom('<task name="Prüfen" />');
  const editor = textDocument(ROOM, '<task name="Prüfen" />');
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const read = await fs.readFile(uri);
  assert.equal((await statOf(fs)).size, read.byteLength);
});

test("a room change under a bound document keeps the mtime VS Code read: its next save is not refused as modified since", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const read = await statOf(fs);
  await aMoment();
  s.content.doc!.transact(() => s.content.insert(s.content.length, " peer"), HOST);
  await settle();
  assert.equal((await statOf(fs)).mtime, read.mtime, "the binding brings the change to the document itself");
  editor.type(" mine");
  await aMoment();
  assert.equal((await statOf(fs)).mtime, read.mtime, "nor does typing make the file newer than the document");
});

test("a new session under a document that stays open keeps the mtime VS Code read (a sign-in)", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const read = await statOf(fs);
  await aMoment();
  await fs.signedIn(); // the session ends and the document stays open
  editor.type(" held");
  const binding = fs.bind(editor as never);
  const next = await session();
  sync(next, room);
  await binding;
  await settle();
  assert.equal(next.content.toString(), "<definitions /> held");
  assert.equal((await statOf(fs)).mtime, read.mtime, "VS Code's next save sees the file it read");
});

test("a document already open when the extension host starts gets a file no newer than the one VS Code read", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const before = Date.now(); // VS Code read the file before this host started (a restart, a hot exit)
  await aMoment();
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  assert.ok((await statOf(fs)).mtime <= before);
});

test("a room change under a document nobody has open makes the file newer, so VS Code reads it again", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const read = await statOf(fs);
  await aMoment();
  s.content.doc!.transact(() => s.content.insert(s.content.length, " peer"), HOST);
  assert.ok((await statOf(fs)).mtime > read.mtime);
});

test("a sign-out with nothing typed holds nothing: the document only waits for the sign-in", async (t) => {
  const { fs } = fileSystem(() => "");
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  editor.type(" confirmed");
  receive(room, s);
  await pastTheSave();
  assert.equal(editor.isDirty, false, "the host has it, the document is saved");

  fs.closeAll(); // the sign-out
  assert.equal(fs.syncState(ROOM), "waiting");
  assert.deepEqual(fs.heldRooms(), [], "no warning of changes that do not exist");
  // the extension binds every open document again: an authenticated host refuses no credential
  const binding = fs.bind(editor as never).catch((err: Error) => err);
  const next = await session();
  next.refuse(SESSION_EXPIRED);
  assert.ok((await binding) instanceof Error);
  assert.equal(fs.syncState(ROOM), "waiting");
  assert.deepEqual(fs.heldRooms(), []);

  editor.type(" signed out"); // typed now, it is held
  assert.equal(fs.syncState(ROOM), "held");
  assert.deepEqual(fs.heldRooms(), [ROOM]);
});

test("a host that restarts closes the room first: the session stays and rejoins with what it holds (M17)", async (t) => {
  const { fs, closed } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  // the restart: every room closed over the open socket, then the socket ends (1012)
  s.close("Reset Connection");
  editor.type(" during the restart");
  s.online(false);
  assert.equal(s.destroyed, false, "the session stays: its provider rejoins on the next socket");
  assert.deepEqual(closed, [], "nothing to tell: the room comes back on its own");
  assert.equal(fs.syncState(ROOM), "offline");
  editor.type(" offline");
  s.online(true);
  s.synced(); // the rejoin
  receive(room, s);
  assert.equal(room.getText("content").toString(), "<definitions /> during the restart offline");
  assert.equal(fs.syncState(ROOM), "live");
});

test("a room the host closed and never took back is opened anew, carrying what it held (M17)", async (t) => {
  const { fs, closed } = fileSystem(() => "token", "room", 50);
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;

  s.close("Reset Connection"); // the socket stays up, the room does not come back
  editor.type(" held");
  const next = await session();
  assert.equal(s.destroyed, true, "after the wait the closed session ends");
  sync(next, room);
  await settle();
  assert.equal(next.content.toString(), "<definitions /> held", "the new session took what the old one held");
  assert.equal(editor.text, "<definitions /> held");
  assert.deepEqual(closed, []);
});

test("a close after which the host refuses the session's history ends it, and says so", async (t) => {
  const { fs, closed } = fileSystem();
  resetAfter(t, fs);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, hostRoom("<definitions />"));
  await opening;
  s.close("stale-history");
  assert.equal(s.destroyed, true);
  assert.deepEqual(closed, ["stale-history"]);
});

test("a sign-in while an open with the old credential is still on its way opens the room with the new one (M17)", async (t) => {
  let token = "anonymous";
  const { fs, refusals } = fileSystem(() => token);
  resetAfter(t, fs);
  const room = hostRoom("<definitions />");
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  editor.type(" mine");

  // signed out while the host is away: the open with the placeholder waits for the host
  token = "anonymous";
  fs.closeAll();
  const stale = fs.bind(editor as never).catch((err: Error) => err);
  const old = await session();
  // the person signs in before it is answered; the extension binds every open document
  token = "evening";
  await fs.signedIn();
  const binding = fs.bind(editor as never);
  const fresh = await session();
  assert.notEqual(fresh, old, "the sign-in does not join the open with the old credential");
  assert.equal(fresh.token(), "evening");
  old.refuse(SESSION_EXPIRED); // the host is back and refuses the placeholder
  assert.ok((await stale) instanceof Error);
  assert.deepEqual(refusals, [], "nobody is asked to sign in again: the sign-in overtook it");
  sync(fresh, room);
  await binding;
  await settle();
  assert.equal(fresh.content.toString(), "<definitions /> mine", "what the ended session held reached the room");
});

/** a peer's change of the room's text, as the host brings it to the session */
function peerReplaces(s: ScriptedSession, from: string, to: string): void {
  const at = s.content.toString().indexOf(from);
  assert.ok(at >= 0, `the room holds ${from}`);
  s.content.doc!.transact(() => {
    s.content.delete(at, from.length);
    s.content.insert(at, to);
  }, HOST);
}
/** another extension's edit of the open document (the Miragon modeler's WorkspaceEdit) */
function foreignReplaces(editor: ReturnType<typeof textDocument>, from: string, to: string): void {
  const at = editor.text.indexOf(from);
  assert.ok(at >= 0, `the document holds ${from}`);
  editor.apply(at, at + from.length, to);
}
/** VS Code's applyEdit, replaced for one test */
function replaceApplyEdit(t: { after(fn: () => void): void }, applyEdit: (edit: unknown) => Promise<boolean>) {
  const workspace = vscode.workspace as unknown as { applyEdit: (edit: unknown) => Promise<boolean> };
  const original = workspace.applyEdit;
  workspace.applyEdit = applyEdit;
  t.after(() => void (workspace.applyEdit = original));
  return (edit: unknown) => original.call(workspace, edit);
}
const THREE_LINES = "<a />\n<b />\n<c />\n";

test("a peer's change VS Code refuses, because another extension wrote first, reaches the document after that write: neither is lost", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  let calls = 0;
  const apply = replaceApplyEdit(t, async (edit) => {
    if (calls++ > 0) return apply(edit);
    // the modeler's write reaches VS Code a moment before the binding's edit, which VS Code then refuses as stale
    foreignReplaces(editor, "<c />", "<C />");
    return false;
  });

  peerReplaces(s, "<a />", "<A />");
  await settle();
  assert.equal(editor.text, "<A />\n<b />\n<C />\n", "the document has the peer's change and the modeler's");
  assert.equal(s.content.toString(), "<A />\n<b />\n<C />\n", "the room has both");

  // the save that follows writes the document, which now matches the room
  const saving = fs.writeFile(uri, encoded(editor.text));
  receive(room, s);
  await saving;
  assert.equal(room.getText("content").toString(), "<A />\n<b />\n<C />\n", "the peer's change stays in the room");
});

test("a save while a peer's change is still on its way to the document does not write the document over the room", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  let release: (() => void) | undefined;
  const apply = replaceApplyEdit(t, (edit) => {
    if (release) return apply(edit); // only the first edit is held
    const version = editor.version;
    return new Promise((resolve) => {
      // as VS Code: an edit made for an older version of the document is refused
      release = () => resolve(editor.version === version ? apply(edit) : false);
    });
  });

  peerReplaces(s, "<a />", "<A />");
  await settle();
  assert.ok(release, "the binding's edit is on its way");
  editor.type("<d />\n"); // what is typed meanwhile is ignored as the inbound edit, as today
  const saving = fs.writeFile(uri, encoded(editor.text)); // the document lacks the peer's change
  await settle();
  receive(room, s);
  await saving;
  assert.match(s.content.toString(), /^<A \/>\n/, "the peer's change stays in the room");
  release!();
  await settle();
  assert.equal(editor.text, s.content.toString(), "document and room agree");
  assert.match(editor.text, /^<A \/>\n/, "the document has the peer's change");
});

test("a refused peer's change of the line another extension wrote first gives way to the document's text, as typing does", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  let calls = 0;
  const apply = replaceApplyEdit(t, async (edit) => {
    if (calls++ > 0) return apply(edit);
    foreignReplaces(editor, "<b />", "<mine />");
    return false;
  });

  peerReplaces(s, "<b />", "<theirs />");
  await settle();
  assert.equal(editor.text, "<a />\n<mine />\n<c />\n", "the document keeps what was written into it");
  assert.equal(s.content.toString(), editor.text, "document and room agree");
});

test("a save whose snapshot predates a peer's change the document already has does not take that change back", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const snapshot = editor.text; // VS Code takes the save's snapshot before it writes
  peerReplaces(s, "<a />", "<A />");
  await settle();
  assert.equal(editor.text, "<A />\n<b />\n<c />\n", "the pull landed before the write");
  const saving = fs.writeFile(uri, encoded(snapshot));
  await settle();
  receive(room, s);
  await saving;
  assert.equal(s.content.toString(), "<A />\n<b />\n<c />\n", "the peer's change stays in the room");
});

test("a document whose line breaks VS Code normalises still comes clean after a peer's change", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const apply = replaceApplyEdit(t, (edit) => {
    // as VS Code: inserted text takes the document's line breaks
    const change = (edit as { changes: Array<{ text: string }> }).changes[0]!;
    change.text = change.text.replace(/\r\n|\r/g, "\n");
    return apply(edit);
  });
  peerReplaces(s, "<b />\n", "<B />\r\n");
  await settle();
  receive(room, s);
  await pastTheSave();
  assert.equal(editor.isDirty, false, "saved: a live document has no unsaved state of its own");
});

test("a pull refused round after round because another writer keeps landing first still brings the peer's change once it stops", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  let calls = 0;
  const apply = replaceApplyEdit(t, async (edit) => {
    if (calls++ >= 8) return apply(edit);
    editor.apply(editor.text.length, editor.text.length, `<w${calls} />\n`); // a write of the modeler's, every time first
    return false;
  });

  peerReplaces(s, "<a />", "<A />");
  await settle();
  await settle();
  assert.match(editor.text, /^<A \/>\n/, "the document has the peer's change");
  assert.equal(s.content.toString(), editor.text, "document and room agree");
  editor.type("<typed />\n");
  assert.match(s.content.toString(), /^<A \/>\n/, "typing afterwards keeps the peer's change in the room");
});

test("a peer's line breaks the document does not use bring no endless pulls: VS Code's save comes clean once", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const apply = replaceApplyEdit(t, (edit) => {
    const change = (edit as { changes: Array<{ text: string }> }).changes[0]!;
    change.text = change.text.replace(/\r\n|\r/g, "\n"); // as VS Code: inserted text takes the document's line breaks
    return apply(edit);
  });
  peerReplaces(s, "<b />\n", "<B />\r\n");
  await settle();
  assert.equal(editor.text, "<a />\n<B />\n<c />\n");
  receive(room, s);
  const edits = vscode.workspace.edits.length;
  for (let save = 0; save < 3; save++) await fs.writeFile(uri, encoded(editor.text)); // as VS Code's saves
  await settle();
  assert.equal(vscode.workspace.edits.length, edits, "no save pulls the document again");
});

test("another extension's write to an open bound document replaces the room's text, as before", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  const writing = fs.writeFile(uri, encoded("<x />\n"));
  await settle();
  receive(room, s);
  await writing;
  await settle();
  assert.equal(s.content.toString(), "<x />\n");
  assert.equal(editor.text, "<x />\n", "the document follows the room");
});

test("a pull whose session ends while a peer's next change waits stops instead of calling itself again", async (t) => {
  const { fs } = fileSystem();
  resetAfter(t, fs);
  const room = hostRoom(THREE_LINES);
  const editor = textDocument(ROOM, THREE_LINES);
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, room);
  await opening;
  let release: (() => void) | undefined;
  const apply = replaceApplyEdit(t, (edit) => {
    if (release) return apply(edit);
    return new Promise((resolve) => {
      release = () => resolve(apply(edit));
    });
  });
  peerReplaces(s, "<a />", "<A />");
  await settle();
  const failures: unknown[] = [];
  const failed = (reason: unknown) => void failures.push(reason);
  process.on("unhandledRejection", failed);
  t.after(() => void process.off("unhandledRejection", failed));
  peerReplaces(s, "<c />", "<C />"); // waits for the pull in flight
  s.refuse(SESSION_EXPIRED); // the binding is held
  release!();
  await settle();
  await settle();
  assert.deepEqual(failures, [], "no RangeError: maximum call stack size exceeded");
  assert.notEqual(fs.syncState(ROOM), "live", "held until a sign-in");
});

// ── the API's presence (presence-hub.ts): the file system tells the hub of every room's session ──

/** a peer's awareness state as a web tab sends it */
const BOB = { clientId: 7, user: { name: "Bob", color: "#0e7490" }, canvas: { cursor: null, selection: ["Task_2"] } };
const BOB_DELIVERED = {
  clientId: 7,
  user: { name: "Bob", color: "#0e7490", colorSlot: 1, kind: "human" },
  canvas: { cursor: null, selection: ["Task_2"] },
};

test("presence: a handle's publish reaches the room's session once it is held, and the next one after a sign-out", async (t) => {
  const { fs, hub } = fileSystem();
  resetAfter(t, fs);
  const sessions = opened.length;
  const handle = hub.handle(ROOM)!;
  const seen: unknown[][] = [];
  handle.onPeers((peers) => void seen.push(peers));
  handle.publish({ selection: ["Task_1"] });
  assert.equal(opened.length, sessions, "a handle and its publish open no session");
  assert.deepEqual(seen, [[]], "no session: no peers");

  const opening = fs.stat(uri);
  const s = await session();
  assert.equal(s.canvas, undefined, "nothing is written before the session is the room's");
  sync(s, hostRoom("<definitions />"));
  await opening;
  assert.deepEqual(s.canvas, { cursor: null, selection: ["Task_1"] });
  s.peers([BOB]);
  assert.deepEqual(seen.at(-1), [BOB_DELIVERED]);

  fs.closeAll(); // a sign-out
  assert.deepEqual(seen.at(-1), [], "the session is gone: no peers");
  const reopening = fs.stat(uri);
  const next = await session();
  sync(next, hostRoom("<definitions />"));
  await reopening;
  assert.deepEqual(next.canvas, { cursor: null, selection: ["Task_1"] }, "back without a new publish");
  next.peers([{ clientId: s.clientId, user: { name: "Alice", color: "#335de5" } }, BOB]);
  assert.deepEqual(seen.at(-1), [BOB_DELIVERED], "the replaced session's client is never a peer");
});

test("presence: a refused session delivers no peers until its sign-in synced; a withdrawal meanwhile holds", async (t) => {
  const { fs, hub } = fileSystem();
  resetAfter(t, fs);
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, hostRoom("<definitions />"));
  await opening;
  const handle = hub.handle(ROOM)!;
  const seen: unknown[][] = [];
  handle.onPeers((peers) => void seen.push(peers));
  handle.publish({ selection: ["Task_1"] });
  s.peers([BOB]);
  assert.deepEqual(seen.at(-1), [BOB_DELIVERED]);

  s.refuse(SESSION_EXPIRED); // kept: its document is open
  assert.equal(s.destroyed, false);
  assert.deepEqual(seen.at(-1), [], "refused: no peers");
  handle.publish(null);
  assert.equal(s.canvas, null, "a withdrawal holds at once, refused or not");
  handle.publish({ selection: ["Task_3"] });
  assert.deepEqual(s.canvas, { cursor: null, selection: ["Task_3"] }, "written: the sign-in's sync sends it");

  await fs.signedIn(); // the same session signs in again, in place
  assert.equal(s.reauths, 1);
  s.synced();
  assert.deepEqual(seen.at(-1), [BOB_DELIVERED], "the refusal ended at the sync");
  assert.deepEqual(s.canvas, { cursor: null, selection: ["Task_3"] }, "the same session, the same publish");
  handle.dispose();
  assert.equal(s.canvas, null);
});

test("presence: closing the room's last document keeps the publish; a rename takes back every handle's", async (t) => {
  const { fs, hub } = fileSystem();
  resetAfter(t, fs);
  const editor = textDocument(ROOM, "<definitions />");
  vscode.workspace.textDocuments.push(editor);
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, hostRoom("<definitions />"));
  await opening;
  const a = hub.handle(ROOM)!;
  const b = hub.handle(ROOM)!;
  const seen: unknown[][] = [];
  a.onPeers((peers) => void seen.push(peers));
  a.publish({ selection: ["Task_1"] });
  b.publish({ selection: [], cursor: { x: 1, y: 2 } });
  s.peers([BOB]);

  fs.unbind(editor as never); // its last TextDocument closed: the session stays for the next open
  vscode.workspace.textDocuments.length = 0;
  assert.deepEqual(s.canvas, { cursor: null, selection: ["Task_1"] }, "the record stays on the wire");

  const renamed = "acme/models/processes/invoice.bpmn";
  s.move({ type: "moved", to: "processes/invoice.bpmn", room: renamed, by: "Bob" });
  assert.equal(s.destroyed, true);
  assert.equal(s.canvas, null, "the old room's publish is taken back");
  assert.deepEqual(seen.at(-1), [], "the old handle delivers []");
  a.publish({ selection: ["Task_1"] }); // still callable
  b.dispose();

  // the room's next session gets what was published after the rename, not before
  const reopening = fs.stat(uri);
  const next = await session();
  sync(next, hostRoom("<definitions />"));
  await reopening;
  assert.deepEqual(next.canvas, { cursor: null, selection: ["Task_1"] });
});

test("presence: the file system's dispose withdraws every publish while the sessions exist, and ends the API", async () => {
  const { fs, hub } = fileSystem();
  const opening = fs.stat(uri);
  const s = await session();
  sync(s, hostRoom("<definitions />"));
  await opening;
  const handle = hub.handle(ROOM)!;
  const seen: unknown[][] = [];
  handle.onPeers((peers) => void seen.push(peers));
  handle.publish({ selection: ["Task_1"] });
  s.peers([BOB]);
  const calls = seen.length;
  fs.dispose();
  assert.equal(s.canvas, null, "withdrawn");
  assert.equal(s.destroyed, true);
  assert.deepEqual(seen.slice(calls), [[]], "each listener once with []");
  assert.equal(hub.handle(ROOM), undefined, "no handle after the deactivation");
  handle.publish({ selection: ["Task_2"] });
  assert.equal(s.canvas, null, "a no-op");
});
