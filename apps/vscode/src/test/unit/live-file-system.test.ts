/**
 * The live file system's store notices (extension.ts LiveFileSystem), driven
 * through the class itself: the vscode API is a stub (the unit tests run
 * outside VS Code) and every live session is a scripted one, so a test says
 * exactly when the host's messages arrive.
 *
 * The Live Host tells a session that joins a room whose store fails at once,
 * before the session's first sync is done (collab.ts connected): the open,
 * which waits for that sync, must not be what makes the session listen.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

import { parseStoreNotice, type StoreNotice, storeNotice } from "@designiq/contracts/live";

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
export const workspace = { textDocuments: [] };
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
  store(notice: string): void;
  online(up: boolean): void;
  synced(): void;
  destroyed: boolean;
}
const opened: ScriptedSession[] = [];
(globalThis as { __openLiveSession?: unknown }).__openLiveSession = (opts: { room: string }) => {
  const on: Record<string, Array<(arg: unknown) => void>> = { store: [], online: [], synced: [] };
  let resolveSynced!: () => void;
  const synced = new Promise<void>((resolve) => (resolveSynced = resolve));
  const script: ScriptedSession = {
    room: opts.room,
    destroyed: false,
    store: (payload) => {
      const notice = parseStoreNotice(payload);
      if (notice) for (const cb of on.store!) cb(notice);
    },
    online: (up) => {
      for (const cb of on.online!) cb(up);
    },
    synced: () => resolveSynced(),
  };
  opened.push(script);
  const subscribe = (kind: string) => (cb: (arg: unknown) => void) => {
    on[kind]?.push(cb);
    return () => undefined;
  };
  return {
    doc: {},
    content: { observe: () => undefined, toString: () => "", length: 0 },
    setUser: () => undefined,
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

const ROOM = "acme/models/processes/order.bpmn";
const FAILING = storeNotice({ reason: "live.db refused it: database is locked", inLiveDb: false });

function fileSystem() {
  const told: Array<{ room: string; notice: StoreNotice | undefined }> = [];
  const fs = new LiveFileSystem({
    wsUrl: () => "ws://127.0.0.1:1",
    token: async () => "token",
    presence: async () => ({ name: "Alice", color: "#335de5" }),
    onAuthFailed: () => undefined,
    onMoved: () => undefined,
    onClosed: () => undefined,
    onStoreState: (room, notice) => void told.push({ room, notice }),
    webLink: () => "",
    onReadOnly: () => undefined,
  });
  return { fs, told };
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
