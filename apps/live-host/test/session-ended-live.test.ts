/**
 * A session that ends under an open editor, on a real Hocuspocus with the real
 * room hooks (src/application/collab.ts) and @designiq/live-client (review of
 * the connection state, finding 5):
 *
 * - the rejoin after a dropped socket is refused with SESSION_EXPIRED, not the
 *   "permission-denied" of a revoked right, so the editor asks for a sign-in;
 * - a refused rejoin with nothing changed reads 0 unconfirmed changes (the
 *   provider's own count starts at 1 on every connect and would say forever
 *   that changes are not saved); an edit made meanwhile counts;
 * - once the person signed in again, the session signs in with the new token
 *   (its getter) over the same socket, and the edit reaches the room: the
 *   document is kept, not opened anew. The same for a board's models, over
 *   their group.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { SESSION_EXPIRED } from "@designiq/contracts/live";
import { type LiveSession, type LiveSessionGroup, openLiveSession, openLiveSessionGroup } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
/** the host's sessions: a test ends one by deleting it, as the store does after 12 h */
const SESSIONS = new Map<string, Session>();
const signIn = (id: string): void =>
  void SESSIONS.set(id, {
    id,
    user: { login: "alice", name: "alice", avatarUrl: null, provider: "oidc" },
    createdAt: Date.now(),
  });

const servers: Server[] = [];
const sessions: LiveSession[] = [];
const groups: LiveSessionGroup[] = [];
after(async () => {
  for (const session of sessions) session.destroy();
  for (const group of groups) group.destroy();
  await Promise.all(servers.map((server) => server.destroy()));
});

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function liveHost(files: Record<string, string>) {
  const workspace = mkdtempSync(join(tmpdir(), "designiq-session-ended-"));
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  for (const [path, text] of Object.entries(files)) writeFileSync(join(workspace, path), text);
  const server = new Server({
    port: 0,
    quiet: true,
    debounce: 20,
    maxDebounce: 100,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: (id) => (id === undefined ? undefined : SESSIONS.get(id)) },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: { ensure: async () => workspace },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs: new Set<string>(),
    }),
  });
  servers.push(server);
  await server.listen();
  return { server, url: `ws://127.0.0.1:${server.address.port}` };
}

/** a network the test can drop: every socket of it is cut, the next one connects again */
function network() {
  const open: WebSocket[] = [];
  class Network extends WebSocket {
    constructor(address: string, ...rest: unknown[]) {
      super(address, ...(rest as []));
      open.push(this);
    }
  }
  return { Network, drop: () => open.splice(0).forEach((socket) => socket.terminate()) };
}

const text = (server: Server, room: string): string =>
  server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "";

test("a session that ended: the rejoin is refused as SESSION_EXPIRED, and a new sign-in carries the edit into the room", async () => {
  const path = "processes/ended.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, url } = await liveHost({ [path]: '<definitions id="ended" />\n' });
  signIn("sess-morning");
  let token = "sess-morning";
  const net = network();
  const refusals: string[] = [];
  const session = openLiveSession({
    url,
    room,
    token: () => token,
    WebSocketPolyfill: net.Network,
    onAuthenticationFailed: (reason) => refusals.push(reason),
  });
  sessions.push(session);
  let syncs = 0;
  let unsynced = -1;
  let online = false;
  session.onSynced(() => syncs++);
  session.onUnsynced((count) => (unsynced = count));
  session.onOnline((up) => (online = up));
  await until("first sync", () => syncs === 1 && unsynced === 0);

  // the working day is over: the session ends, the socket drops, the rejoin carries the old token
  SESSIONS.delete("sess-morning");
  net.drop();
  await until("refused", () => refusals.length === 1);
  assert.deepEqual(refusals, [SESSION_EXPIRED], "not permission-denied: the person signs in again");
  assert.equal(online, true, "the socket itself is up");
  assert.equal(unsynced, 0, "nothing changed since the host confirmed the last change: nothing unsaved");

  // the editor stays editable: the edit waits in the document
  updateText(session.content, '<definitions id="ended" v="after the session ended" />\n');
  assert.ok(unsynced > 0, "an edit after the refusal is not confirmed");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.doesNotMatch(text(server, room), /after the session ended/, "the host takes nothing from a refused session");

  // signed in again (in another tab): the getter has the new token, the same socket signs in with it
  signIn("sess-evening");
  token = "sess-evening";
  session.reauthenticate();
  await until("synced again and confirmed", () => syncs === 2 && unsynced === 0);
  await until("the edit is in the room", () => text(server, room).includes("after the session ended"));
  assert.deepEqual(refusals, [SESSION_EXPIRED], "no second refusal");
});

test("a board's models over their group: refused when the session ended, signed in again together", async () => {
  const paths = ["processes/a.bpmn", "processes/b.bpmn"];
  const { server, url } = await liveHost(Object.fromEntries(paths.map((p) => [p, `<definitions id="${p}" />\n`])));
  signIn("sess-group");
  let token = "sess-group";
  const net = network();
  const group = openLiveSessionGroup({ url, token: () => token, WebSocketPolyfill: net.Network });
  groups.push(group);
  const refusals: string[] = [];
  const opened = paths.map((path) => {
    const session = group.open(`${REPO.fullName}/${path}`, { onAuthenticationFailed: (r) => refusals.push(r) });
    const state = { syncs: 0, unsynced: -1 };
    session.onSynced(() => state.syncs++);
    session.onUnsynced((count) => (state.unsynced = count));
    return { session, state };
  });
  await until("both synced", () => opened.every((o) => o.state.syncs === 1));
  SESSIONS.delete("sess-group");
  net.drop();
  await until("both refused", () => refusals.length === 2);
  assert.deepEqual(refusals, [SESSION_EXPIRED, SESSION_EXPIRED]);
  assert.deepEqual(
    opened.map((o) => o.state.unsynced),
    [0, 0],
  );
  updateText(opened[0]!.session.content, '<definitions id="a" v="edited on the board" />\n');
  signIn("sess-group-2");
  token = "sess-group-2";
  group.reauthenticate();
  await until("both back", () => opened.every((o) => o.state.syncs === 2 && o.state.unsynced === 0));
  await until("the board's edit is in its model's room", () =>
    text(server, `${REPO.fullName}/processes/a.bpmn`).includes("edited on the board"),
  );
});

test("reauthenticate does nothing for a session the host has not refused", async () => {
  const path = "processes/fine.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { url } = await liveHost({ [path]: '<definitions id="fine" />\n' });
  signIn("sess-fine");
  const session = openLiveSession({ url, room, token: "sess-fine", WebSocketPolyfill: WebSocket });
  sessions.push(session);
  let syncs = 0;
  session.onSynced(() => syncs++);
  await until("first sync", () => syncs === 1);
  session.reauthenticate();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(syncs, 1, "no second sign-in on a joined room");
});
