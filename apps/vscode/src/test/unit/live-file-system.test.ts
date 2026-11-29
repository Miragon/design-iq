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
 * held and reaches the room then, over the same session.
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
export const FileType = { File: 1 };
export const FilePermission = { Readonly: 1 };
export const workspace = {
  textDocuments: [],
  changeListeners: [],
  edits: [],
  onDidChangeTextDocument(listener) { this.changeListeners.push(listener); return { dispose() {} }; },
  async applyEdit(edit) { this.edits.push(edit); return true; },
};
export class WorkspaceEdit { constructor() { this.replaced = []; } replace(uri, range, text) { this.replaced.push(text); } }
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
  /** the credential the session signs in with now */
  token(): string;
  destroyed: boolean;
  reauths: number;
}
type OpenOptions = { room: string; token: string | (() => string); onAuthenticationFailed?: (reason: string) => void };
const opened: ScriptedSession[] = [];
(globalThis as { __openLiveSession?: unknown }).__openLiveSession = (opts: OpenOptions) => {
  const on: Record<string, Array<(arg: unknown) => void>> = { store: [], online: [], synced: [] };
  let resolveSynced!: () => void;
  const synced = new Promise<void>((resolve) => (resolveSynced = resolve));
  const doc = new Y.Doc();
  const script: ScriptedSession = {
    room: opts.room,
    content: doc.getText("content"),
    destroyed: false,
    reauths: 0,
    store: (payload) => {
      const notice = parseStoreNotice(payload);
      if (notice) for (const cb of on.store!) cb(notice);
    },
    online: (up) => {
      for (const cb of on.online!) cb(up);
    },
    synced: () => resolveSynced(),
    refuse: (reason) => opts.onAuthenticationFailed?.(reason),
    token: () => (typeof opts.token === "function" ? opts.token() : opts.token),
  };
  opened.push(script);
  const subscribe = (kind: string) => (cb: (arg: unknown) => void) => {
    on[kind]?.push(cb);
    return () => undefined;
  };
  return {
    doc,
    content: script.content,
    setUser: () => undefined,
    reauthenticate: () => {
      script.reauths++;
    },
    onMoved: () => () => undefined,
    onDocClose: () => () => undefined,
    onStoreState: subscribe("store"),
    onOnline: (cb: (up: boolean) => void) => {
      on.online!.push(cb as (arg: unknown) => void);
      cb(false); // as the real session: the socket's state at once, not up yet
      return () => undefined;
    },
    whenSynced: () => synced,
    destroy: () => {
      script.destroyed = true;
    },
  };
};
const LIVE_CLIENT_STUB = "export const openLiveSession = (...args) => globalThis.__openLiveSession(...args);";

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

function fileSystem(token: () => string = () => "token") {
  const told: Array<{ room: string; notice: StoreNotice | undefined }> = [];
  const refusals: string[] = [];
  const fs = new LiveFileSystem({
    wsUrl: () => "ws://127.0.0.1:1",
    token: async () => token(),
    presence: async () => ({ name: "Alice", color: "#335de5" }),
    onAuthFailed: (_room, reason) => void refusals.push(reason),
    onMoved: () => undefined,
    onClosed: () => undefined,
    onStoreState: (room, notice) => void told.push({ room, notice }),
    webLink: () => "",
    onReadOnly: () => undefined,
  });
  return { fs, told, refusals };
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
    getText: () => doc.text,
    positionAt: (offset: number) => offset,
    save: async () => true,
    type(more: string) {
      doc.text += more;
      doc.version++;
      for (const listener of vscode.workspace.changeListeners)
        listener({ document: doc, contentChanges: [{ text: more }] });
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
  s.content.insert(0, "<definitions />"); // the room, as the first sync brings it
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
