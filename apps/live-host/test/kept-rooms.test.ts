/**
 * Rooms kept loaded while their store fails (application/store-health.ts,
 * collab.ts) against the Live Host's REAL room hooks in a real Hocuspocus
 * server, with StoreHealth, its retry and its notify wired as server.ts wires
 * them:
 *
 *   - a read of a model over the size limit that nobody changed leaves nothing
 *     loaded and nothing failing (it held the room until a restart before)
 *   - a ws editor hears that its change was not stored and that it was stored
 *     again; neither the failure, its retries nor the refused unloads log a stack
 *   - a room kept loaded with nobody in it does not block "Load latest" (it is
 *     retired, its loads held until the reset is done); a person in one does
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { storeNotice } from "@designiq/contracts/live";
import { AppError } from "@designiq/http-kit";
import { type LiveSession, openLiveSession, type StoreNotice } from "@designiq/live-client";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { RoomMigrations } from "../src/application/room-migrations.ts";
import { attendedDocument } from "../src/application/room-presence.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { syncRepo } from "../src/application/sync.ts";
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
const ORDER = `${REPO.fullName}/processes/order.bpmn`;
const SESSIONS = new Map<string, Session>([
  [
    "sess-alice",
    { id: "sess-alice", user: { login: "alice", name: "alice", avatarUrl: null, provider: "github" }, createdAt: 0 },
  ],
]);

const servers: Server[] = [];
const sessions: LiveSession[] = [];
after(async () => {
  for (const session of sessions) session.destroy();
  await Promise.all(servers.map((server) => server.destroy()));
});

/** a Live Host on a tmpdir content repo whose live.db refuses while `refuse` is set */
async function liveHost(opts: { maxDocBytes?: number; order?: string } = {}) {
  const maxDocBytes = opts.maxDocBytes ?? 8_000_000;
  const workspace = mkdtempSync(join(tmpdir(), "designiq-kept-"));
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(workspace, "processes", "order.bpmn"), opts.order ?? '<definitions id="order" />\n');
  const store = { refuse: false };
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const save = lineage.save.bind(lineage);
  lineage.save = (room, update) => {
    if (store.refuse) throw new Error("database is locked");
    save(room, update);
  };
  const migrations = new RoomMigrations();
  const liveDocs = new Set<string>();
  const logged: string[] = [];
  // server.ts storeHealth: its retry runs Hocuspocus' store, its notify tells the room
  const health: StoreHealth = new StoreHealth({
    firstRetryMs: 50,
    maxRetryMs: 100,
    log: (line) => void logged.push(line),
    retry: async (room) => {
      const hocuspocus = server.hocuspocus;
      const document = hocuspocus.documents.get(room);
      if (!document) return false;
      await hocuspocus.storeDocumentHooks(
        document,
        {
          instance: hocuspocus,
          clientsCount: document.getConnectionsCount(),
          document,
          documentName: room,
          lastContext: {},
          lastTransactionOrigin: { source: "local" },
        },
        true,
      );
      return true;
    },
    notify: (room, failure) => server.hocuspocus.documents.get(room)?.broadcastStateless(storeNotice(failure)),
  });
  const server: Server = new Server({
    port: 0,
    quiet: true,
    debounce: 50,
    maxDebounce: 200,
    ...makeCollabHooks({
      lineage,
      docGuard: new DocSizeGuard(maxDocBytes),
      maxDocBytes,
      sessions: { get: (id) => (id === undefined ? undefined : SESSIONS.get(id)) },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: { ensure: async () => workspace },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs,
      migrations,
      storeHealth: health,
    }),
  });
  servers.push(server);
  await server.listen();
  const resets: string[] = [];
  // http/api.ts: Load latest with the preview rooms as server.ts wires them
  const loadLatest = () =>
    syncRepo(
      {
        workspaces: {
          isHostRepo: () => false,
          ensure: async () => workspace,
          resetToDefault: async () => {
            resets.push(`reset with ${[...liveDocs].length} room(s) loaded`);
            return { changed: ["processes/order.bpmn"] };
          },
        },
        liveDocs: () => [...liveDocs],
        lineageFollowsFile: () => undefined,
        previews: {
          attended: (name) => {
            const doc = server.hocuspocus.documents.get(name);
            return doc ? attendedDocument(doc) : true;
          },
          retire: (name) => {
            const doc = server.hocuspocus.documents.get(name);
            if (!doc) return undefined;
            migrations.retire(name);
            health.forget(name);
            const unattended = doc.getConnectionsCount() === 0;
            server.hocuspocus.closeConnections(name);
            const state = Y.encodeStateAsUpdate(doc);
            if (unattended) void server.hocuspocus.unloadDocument(doc);
            return state;
          },
          hold: (rooms) => migrations.hold(rooms),
        },
      },
      REPO,
    );
  return {
    server,
    url: `ws://127.0.0.1:${server.address.port}`,
    store,
    health,
    liveDocs,
    logged,
    resets,
    loadLatest,
  };
}

async function until(what: string, condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`not within ${timeoutMs} ms: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** what console.error printed while `run` ran (Hocuspocus logs a hook's error there, stack and all) */
async function errorsDuring(run: () => Promise<void>): Promise<unknown[][]> {
  const printed: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void printed.push(args);
  try {
    await run();
  } finally {
    console.error = original;
  }
  return printed;
}

test("a read of a model over the size limit that nobody changed leaves nothing loaded, and Load latest runs", async () => {
  const host = await liveHost({
    maxDocBytes: 200,
    order: `<definitions id="order">${"x".repeat(400)}</definitions>\n`,
  });
  const printed = await errorsDuring(async () => {
    const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
    await direct.disconnect(); // a REST GET: no edit, and its disconnect stores
    await until("the room unloaded", () => host.liveDocs.size === 0);
  });
  assert.deepEqual(host.health.failures(), [], "nothing failed: its file holds it");
  assert.deepEqual(printed, []);
  assert.deepEqual(await host.loadLatest(), { branch: "main", changed: ["processes/order.bpmn"] });
});

test("a ws editor hears that its change was not stored, and that it was stored again; no stack is logged", async () => {
  const host = await liveHost();
  const alice = openLiveSession({ url: host.url, room: ORDER, token: "sess-alice", WebSocketPolyfill: WebSocket });
  sessions.push(alice);
  alice.setUser({ name: "Alice", color: "#335de5" });
  const heard: StoreNotice[] = [];
  alice.onStoreState((notice) => heard.push(notice));
  let unsynced = -1;
  alice.onUnsynced((count) => (unsynced = count));
  await alice.whenSynced();
  const printed = await errorsDuring(async () => {
    host.store.refuse = true;
    alice.content.insert(0, "<!-- edited -->");
    await until("alice heard the failure", () => heard.length === 1);
    assert.equal(unsynced, 0, "the room has her change: the unsynced count cannot tell");
    assert.deepEqual(heard[0], {
      type: "designiq/store",
      stored: false,
      reason: "live.db refused it: database is locked",
      inLiveDb: false,
    });
    // a few retries, then the cause goes away
    await new Promise((resolve) => setTimeout(resolve, 300));
    host.store.refuse = false;
    await until("alice heard it was stored", () => heard.length === 2);
  });
  assert.deepEqual(heard[1], { type: "designiq/store", stored: true });
  assert.deepEqual(printed, [], "Hocuspocus logged no error for the failed store, its retries or anything else");
  assert.equal(host.logged.filter((line) => line.startsWith("not stored:")).length, 1, "logged once");
  assert.equal(host.logged.filter((line) => line.startsWith("stored again:")).length, 1);
});

test("a client joining a room whose store fails hears it at once", async () => {
  const host = await liveHost();
  host.store.refuse = true;
  const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
  await direct.transact((doc) => doc.getText("content").insert(0, "<!-- by an agent -->"));
  await direct.disconnect(); // stores: refused, the room stays loaded
  assert.equal(host.health.failure(ORDER)?.inLiveDb, false);
  const bob = openLiveSession({ url: host.url, room: ORDER, token: "sess-alice", WebSocketPolyfill: WebSocket });
  sessions.push(bob);
  const heard: StoreNotice[] = [];
  bob.onStoreState((notice) => heard.push(notice));
  await bob.whenSynced();
  await until("bob heard it", () => heard.length > 0);
  assert.equal(heard[0]?.stored, false);
  assert.match(bob.content.toString(), /by an agent/, "the change the host kept in memory");
  host.store.refuse = false;
  await until("stored again", () => heard.at(-1)?.stored === true);
  bob.destroy();
});

test("a room kept loaded with nobody in it does not block Load latest: it is retired; a person in one still refuses", async () => {
  const host = await liveHost();
  host.store.refuse = true;
  const printed = await errorsDuring(async () => {
    const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
    await direct.transact((doc) => doc.getText("content").insert(0, "<!-- unstored -->"));
    await direct.disconnect();
    // the last connection left: Hocuspocus tries to unload it, and is refused, quietly
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  assert.deepEqual(printed, [], "a refused unload logs nothing");
  assert.equal(host.liveDocs.size, 1, "kept loaded: its change is in memory only");

  // a person in it: refused as before
  const alice = openLiveSession({ url: host.url, room: ORDER, token: "sess-alice", WebSocketPolyfill: WebSocket });
  sessions.push(alice);
  alice.setUser({ name: "Alice", color: "#335de5" });
  await alice.whenSynced();
  await assert.rejects(host.loadLatest(), (e: unknown) => e instanceof AppError && e.code === "sync/live-sessions");
  alice.destroy();
  await until("alice left", () => host.server.hocuspocus.documents.get(ORDER)?.getConnectionsCount() === 0);

  // nobody in it: Load latest retires it and resets (the web client confirmed the discard)
  assert.deepEqual(await host.loadLatest(), { branch: "main", changed: ["processes/order.bpmn"] });
  await until("the retired room unloaded", () => host.liveDocs.size === 0);
  assert.deepEqual(host.health.failures(), [], "nothing is owed for a room that is gone");
});
