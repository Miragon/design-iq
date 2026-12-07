/**
 * A room retired while its document is still on its way to the disk, against the Live
 * Host's REAL room hooks in a real Hocuspocus server, with the retire (room-migrations.ts
 * retireRoom), the rename, the move, the delete and "Load latest" wired as server.ts and
 * http/api.ts wire them:
 *
 *   - a store that began before a rename, a move or a delete of its model (its
 *     write-through waits for the checkout) wrote the OLD file back after the file had
 *     moved or gone: the renamed model stood twice, the deleted one came back
 *   - a room whose load read its file before a delete looked for it finished loading
 *     after the file went, and its first store brought the file back
 *   - "Load latest" retired a board's preview of a model whose last edit the store's
 *     debounce still held: a reset that failed afterwards lost the edit, and one that
 *     went through had the board's session send it back into the reset room when it
 *     rejoined; its confirmation did not name that edit, which was in no file yet
 *   - a REST or MCP save that reached a room while a rename, a move or a delete
 *     retired it applied its change to the closed room's document and answered 200:
 *     the change was in no file
 *   - a "Load latest" whose cleanup failed after `git reset --hard` left the rooms'
 *     lineages on the old state, so the next open wrote it back over main's work
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { CONTENT_KEY, isGoneRefusal, roomName } from "@designiq/contracts/live";
import { AppError } from "@designiq/http-kit";
import { type LiveSession, type LiveSessionGroup, openLiveSession, openLiveSessionGroup } from "@designiq/live-client";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { type ContentDeps, putContent } from "../src/application/content.ts";
import { lineageFollowsFile } from "../src/application/lineage-follows-file.ts";
import { retireRoom, RoomMigrations, storePending } from "../src/application/room-migrations.ts";
import { attendedDocument } from "../src/application/room-presence.ts";
import { deleteModels, moveModels, type PreviewRooms, renameModel } from "../src/application/scaffold.ts";
import { syncDiscardPreview, syncRepo } from "../src/application/sync.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { ChangesMovedError, ResetIncompleteError } from "../src/repos/workspaces.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const ORDER_PATH = "processes/order.bpmn";
const ORDER = roomName(REPO.fullName, ORDER_PATH);
const MAIN = '<definitions id="order" />\n';
const SESSIONS = new Map<string, Session>([
  [
    "sess-alice",
    { id: "sess-alice", user: { login: "alice", name: "alice", avatarUrl: null, provider: "github" }, createdAt: 0 },
  ],
]);
const ALICE = { name: "Alice", color: "#335de5" };

const servers: Server[] = [];
const sessions: Array<LiveSession | LiveSessionGroup> = [];
const proxies: net.Server[] = [];
after(async () => {
  for (const session of sessions) session.destroy();
  for (const proxy of proxies) proxy.close();
  await Promise.all(servers.map((server) => server.destroy()));
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

async function until(what: string, condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`not within ${timeoutMs} ms: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** a TCP proxy to `port`; cut() drops every connection through it (the network blips) */
async function tcpProxy(port: number) {
  const open = new Set<net.Socket>();
  const proxy = net.createServer((client) => {
    const upstream = net.connect(port, "127.0.0.1");
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => {
        open.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  proxies.push(proxy);
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  return {
    url: `ws://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`,
    cut: () => {
      for (const socket of open) socket.destroy();
    },
  };
}

/**
 * A Live Host on a tmpdir content repo. `gate`: while set, the checkout is handed out
 * only once it settles: a store's write-through waits there, as it waits for a fetch
 * or a clone of the real checkout. `endGate`: the end of a room's load waits there
 * (the second time it asks whether a migration holds the room)
 */
async function liveHost(opts: { debounce?: number } = {}) {
  const workspace = tempDir("designiq-retired-");
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(workspace, ORDER_PATH), MAIN);
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const migrations = new RoomMigrations();
  const liveDocs = new Set<string>();
  const gates: {
    store?: Promise<void>;
    waiting: number;
    /** thrown by the checkout a store waited for (a fetch or a clone that failed) */
    fail?: Error;
    loadEnd?: Promise<void>;
    loads: number;
  } = {
    waiting: 0,
    loads: 0,
  };
  const server: Server = new Server({
    port: 0,
    quiet: true,
    debounce: opts.debounce ?? 20,
    maxDebounce: (opts.debounce ?? 20) * 2,
    ...makeCollabHooks({
      lineage,
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: (id) => (id === undefined ? undefined : SESSIONS.get(id)) },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: {
        ensure: async () => {
          const gate = gates.store;
          if (gate) {
            gates.waiting++;
            await gate;
            if (gates.fail) throw gates.fail;
          }
          return workspace;
        },
      },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs,
      migrations: {
        isRetired: (room) => migrations.isRetired(room),
        forget: (room) => migrations.forget(room),
        awaitCheckout: (room) => migrations.awaitCheckout(room),
        // a load asks at its start and at its end
        settled: async (room) => {
          if (gates.loadEnd && ++gates.loads % 2 === 0) await gates.loadEnd;
          await migrations.settled(room);
        },
      },
    }),
  });
  servers.push(server);
  await server.listen();
  const followFile = lineageFollowsFile(lineage);
  // server.ts rooms.retire and attended, http/api.ts previewRooms
  const previews: PreviewRooms = {
    attended: (name) => {
      const doc = server.hocuspocus.documents.get(name);
      return doc ? attendedDocument(doc) : true;
    },
    retire: (name, notice) => retireRoom(server.hocuspocus, migrations, name, notice),
    hold: (rooms) => migrations.hold(rooms),
    saveLineage: (name, state) => lineage.save(name, state),
    by: "Bob",
  };
  // server.ts flushStores: a store waiting in its debounce runs now (storeAgain)
  const flushStores = async (rooms: string[]): Promise<void> => {
    const hocuspocus = server.hocuspocus;
    const storeNow = async (room: string): Promise<void> => {
      const document = hocuspocus.documents.get(room);
      if (!document) return;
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
    };
    await Promise.all(rooms.map((room) => storePending(hocuspocus, room, storeNow)));
  };
  /** the checkout's snapshot, as git's tree id fingerprints it (WorkspaceManager.discardPreview) */
  const checkoutToken = (): string =>
    createHash("sha256")
      .update(readFileSync(join(workspace, ORDER_PATH), "utf8"))
      .digest("hex");
  /** GET …/sync (http/api.ts): unreleased is what differs from main's file */
  const discardPreview = () =>
    syncDiscardPreview(
      {
        workspaces: {
          ensure: async () => workspace,
          discardPreview: async () => ({
            discard: readFileSync(join(workspace, ORDER_PATH), "utf8") === MAIN ? [] : [ORDER_PATH],
            token: checkoutToken(),
          }),
        },
        liveDocs: () => [...liveDocs],
        flushStores,
      },
      REPO,
    );
  /** "Load latest" (http/api.ts), its reset a fake that does what git's does to the file: a
   *  confirmed snapshot other than the checkout's refuses, as WorkspaceManager's does */
  const loadLatest = (reset: () => Promise<{ changed: string[] }>, token?: string) =>
    syncRepo(
      {
        workspaces: {
          isHostRepo: () => false,
          ensure: async () => workspace,
          resetToDefault: async (_repo, opts) => {
            if (opts?.token !== undefined && opts.token !== checkoutToken()) throw new ChangesMovedError([ORDER_PATH]);
            return reset();
          },
        },
        liveDocs: () => [...liveDocs],
        lineageFollowsFile: (repo, path) => void followFile(roomName(repo.fullName, path), join(workspace, path)),
        previews,
        maxDocBytes: 8_000_000,
        flushStores,
      },
      REPO,
      "Bob",
      token,
    );
  /** the content routes and MCP tools (http/api.ts): their writes go through `openDoc` */
  const content = (openDoc: ContentDeps["openDoc"]): ContentDeps => ({
    registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
    workspaces: { ensure: async () => workspace },
    openDoc,
    maxDocBytes: 8_000_000,
    migrations,
  });
  /** the room's text as a REST read gets it */
  const read = async (room: string): Promise<string> => {
    const direct = await server.hocuspocus.openDirectConnection(room);
    let text = "";
    await direct.transact((doc) => void (text = doc.getText(CONTENT_KEY).toString()));
    await direct.disconnect();
    return text;
  };
  return {
    server,
    url: `ws://127.0.0.1:${server.address.port}`,
    workspace,
    lineage,
    migrations,
    liveDocs,
    gates,
    previews,
    loadLatest,
    discardPreview,
    content,
    read,
    file: (path: string) => readFileSync(join(workspace, path), "utf8"),
    exists: (path: string) => existsSync(join(workspace, path)),
  };
}

/** an edit in alice's editor whose store is held on its way: it waits for the checkout */
async function storeOnItsWay(host: Awaited<ReturnType<typeof liveHost>>, edit: string) {
  const alice = openLiveSession({ url: host.url, room: ORDER, token: "sess-alice", WebSocketPolyfill: WebSocket });
  sessions.push(alice);
  alice.setUser(ALICE);
  await alice.whenSynced();
  const gate = deferred();
  host.gates.store = gate.promise;
  alice.content.insert(alice.content.length, edit);
  await until("the store is on its way", () => host.gates.waiting > 0);
  return {
    alice,
    /** let the store go once the room was retired */
    releaseOnRetire: async () => {
      await until("the room was retired", () => host.migrations.isRetired(ORDER));
      host.gates.store = undefined;
      gate.resolve();
    },
  };
}

test("a rename while the room's store is on its way: the old file does not come back, the new one has the edit", async () => {
  const host = await liveHost();
  const store = await storeOnItsWay(host, "<!-- typed -->");
  const renamed = renameModel(REPO, host.workspace, { path: ORDER_PATH, name: "shipping" }, "Bob", {
    liveDocs: () => [...host.liveDocs],
    rooms: { retire: host.previews.retire, hold: host.previews.hold },
    lineage: {
      save: (room, state) => host.lineage.save(room, state),
      drop: (room) => host.lineage.drop(room),
      rename: (from, to) => host.lineage.rename(from, to),
    },
    editContent: async () => undefined,
  });
  await store.releaseOnRetire();
  const result = await renamed;
  assert.equal(result.path, "processes/shipping.bpmn");
  await until("the old room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
  assert.equal(host.exists(ORDER_PATH), false, "the old file stays gone: its store wrote it before the rename");
  assert.match(host.file("processes/shipping.bpmn"), /<!-- typed -->/);
});

test("a rename while the room's store is on its way, whose checkout then fails: the store writes nothing, and the room unloads", async () => {
  const host = await liveHost();
  const store = await storeOnItsWay(host, "<!-- typed -->");
  // the room's state went with the retire, so a store that finds the room retired writes nothing; one
  // that failed on its way there (its checkout; the file guard that found the file gone, which CI
  // hit) failed the store instead, and Hocuspocus kept the retired room loaded for good
  host.gates.fail = new Error("the fetch behind the checkout failed");
  const renamed = renameModel(REPO, host.workspace, { path: ORDER_PATH, name: "shipping" }, "Bob", {
    liveDocs: () => [...host.liveDocs],
    rooms: { retire: host.previews.retire, hold: host.previews.hold },
    lineage: {
      save: (room, state) => host.lineage.save(room, state),
      drop: (room) => host.lineage.drop(room),
      rename: (from, to) => host.lineage.rename(from, to),
    },
    editContent: async () => undefined,
  });
  await store.releaseOnRetire();
  await renamed;
  await until("the old room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
  assert.equal(host.exists(ORDER_PATH), false, "the old file stays gone");
  assert.match(host.file("processes/shipping.bpmn"), /<!-- typed -->/, "the edit went with the retire");
  assert.equal(host.migrations.isRetired(ORDER), false, "unloaded: a file created at the old path is a new room");
});

/**
 * The repository's chain as WorkspaceManager.withRepo runs it: a rename, a move or a
 * delete checks and changes its files in it, and a store's write-through waits for
 * the checkout behind whatever runs there (ensure). `entered`: the operation holds
 * the chain, its own work held until `go`
 */
function repoChain(host: Awaited<ReturnType<typeof liveHost>>) {
  let tail: Promise<unknown> = Promise.resolve();
  const entered = deferred();
  const go = deferred();
  // lets a store go that would otherwise wait for good, so a failing test ends
  const escape = deferred();
  const serial = <T>(op: () => Promise<T>): Promise<T> => {
    const next = tail.then(async () => {
      entered.resolve();
      await go.promise;
      return op();
    });
    tail = next.catch(() => undefined);
    // from now on a store's checkout waits for the operation
    host.gates.store = Promise.race([tail.then(() => undefined), escape.promise]);
    return next;
  };
  return { serial, entered: entered.promise, go: go.resolve, escape: escape.resolve };
}

/** `step` (an operation reaching a point the test holds it at), or the operation's own
 *  failure the moment it ends without reaching it */
function entering(step: Promise<unknown>, operation: Promise<unknown>): Promise<unknown> {
  return Promise.race([
    step,
    operation.then(() => {
      throw new Error("the operation ended before it reached the point the test holds it at");
    }),
  ]);
}

/** `done` within `ms`, or a failure naming `what` (a wait that never ends) */
async function within<T>(what: string, done: Promise<T>, ms = 5000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`not within ${ms} ms: ${what}`)), ms);
  });
  try {
    return await Promise.race([done, expired]);
  } finally {
    clearTimeout(timer);
  }
}

test("a rename, a move or a delete in the repository's chain while the room's store waits for the checkout behind it: neither waits for the other, and no old file comes back", async () => {
  for (const op of ["rename", "move", "delete"] as const) {
    const host = await liveHost();
    const board = openLiveSessionGroup({ url: host.url, token: "sess-alice", WebSocketPolyfill: WebSocket });
    sessions.push(board);
    const preview = board.open(ORDER);
    preview.setUser(null);
    await preview.whenSynced();
    const chain = repoChain(host);
    const done: Promise<unknown> =
      op === "rename"
        ? renameModel(REPO, host.workspace, { path: ORDER_PATH, name: "shipping" }, "Bob", {
            liveDocs: () => [...host.liveDocs],
            rooms: { retire: host.previews.retire, hold: host.previews.hold },
            lineage: {
              save: (room, state) => host.lineage.save(room, state),
              drop: (room) => host.lineage.drop(room),
              rename: (from, to) => host.lineage.rename(from, to),
            },
            editContent: async () => undefined,
            serial: chain.serial,
          })
        : op === "move"
          ? moveModels(
              REPO,
              host.workspace,
              { paths: [ORDER_PATH], folder: "archive" },
              {
                liveDocs: () => [...host.liveDocs],
                renameLineage: (from, to) => host.lineage.rename(from, to),
                previews: host.previews,
                serial: chain.serial,
              },
            )
          : deleteModels(
              REPO,
              host.workspace,
              { paths: [ORDER_PATH] },
              {
                liveDocs: () => [...host.liveDocs],
                dropLineage: (room) => host.lineage.drop(room),
                previews: host.previews,
                serial: chain.serial,
              },
            );
    // an operation that fails before it enters the chain fails the test at once: awaited
    // alone, the chain's entry waited for good (a run hung here for 14 hours)
    await within(`the ${op} enters the repository's chain`, entering(chain.entered, done));
    // an agent's save while the operation holds the chain: its store waits for the checkout
    const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
    await direct.transact((doc) => doc.getText(CONTENT_KEY).insert(0, `<!-- saved before the ${op} -->`));
    void direct.disconnect();
    await until("the store waits for the checkout", () => host.gates.waiting > 0);
    chain.go();
    try {
      await within(`the ${op} in the chain`, done);
    } finally {
      host.gates.store = undefined;
      chain.escape();
    }
    await until("the old room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
    assert.equal(host.exists(ORDER_PATH), false, `${op}: the old file does not come back`);
    if (op === "rename") assert.match(host.file("processes/shipping.bpmn"), /saved before the rename/);
    if (op === "move") assert.match(host.file("processes/archive/order.bpmn"), /saved before the move/);
  }
});

test("a move or a delete of a board's preview while its store is on its way leaves no old file behind", async () => {
  for (const op of ["move", "delete"] as const) {
    const host = await liveHost();
    const board = openLiveSessionGroup({ url: host.url, token: "sess-alice", WebSocketPolyfill: WebSocket });
    sessions.push(board);
    const preview = board.open(ORDER);
    preview.setUser(null);
    await preview.whenSynced();
    // an agent's save: its direct connection is gone, its store is on its way
    const gate = deferred();
    host.gates.store = gate.promise;
    const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
    await direct.transact((doc) => doc.getText(CONTENT_KEY).insert(0, `<!-- saved before the ${op} -->`));
    void direct.disconnect();
    await until("the store is on its way", () => host.gates.waiting > 0);
    const done =
      op === "move"
        ? moveModels(
            REPO,
            host.workspace,
            { paths: [ORDER_PATH], folder: "archive" },
            {
              liveDocs: () => [...host.liveDocs],
              renameLineage: (from, to) => host.lineage.rename(from, to),
              previews: host.previews,
            },
          )
        : deleteModels(
            REPO,
            host.workspace,
            { paths: [ORDER_PATH] },
            {
              liveDocs: () => [...host.liveDocs],
              dropLineage: (room) => host.lineage.drop(room),
              previews: host.previews,
            },
          );
    await until("the room was retired", () => host.migrations.isRetired(ORDER));
    host.gates.store = undefined;
    gate.resolve();
    await done;
    await until("the old room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
    assert.equal(host.exists(ORDER_PATH), false, `${op}: the old file does not come back`);
    if (op === "move") assert.match(host.file("processes/archive/order.bpmn"), /saved before the move/);
  }
});

test("a delete while a room's load is on its way: the load is refused, and the deleted file stays gone", async () => {
  const host = await liveHost();
  const loadEnd = deferred();
  host.gates.loadEnd = loadEnd.promise;
  // a REST save opens the room: its load read the file and waits at its end
  const opening = host.server.hocuspocus.openDirectConnection(ORDER);
  const opened = opening.catch(() => undefined);
  try {
    await until("the load reached its end", () => host.gates.loads === 2);
    assert.equal(host.liveDocs.size, 0, "not loaded yet: the delete does not find it");
    const holding = deferred();
    const deleted = deleteModels(
      REPO,
      host.workspace,
      { paths: [ORDER_PATH] },
      {
        liveDocs: () => [...host.liveDocs],
        dropLineage: (room) => host.lineage.drop(room),
        previews: {
          ...host.previews,
          hold: (rooms) => {
            holding.resolve();
            return host.previews.hold(rooms);
          },
        },
      },
    );
    // the load goes on while the delete holds the room: it asks once the delete let go of it
    await within("the delete holds the room", entering(holding.promise, deleted));
    host.gates.loadEnd = undefined;
    loadEnd.resolve();
    assert.deepEqual((await deleted).deleted, [ORDER_PATH]);
    const refused = await opening.then(
      async (direct) => {
        // what a load that went through does next: the save's store writes the file
        await direct.transact((doc) => doc.getText(CONTENT_KEY).insert(0, "<!-- saved -->"));
        await direct.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 100));
        return undefined;
      },
      (e: unknown) => (e as { reason?: string }).reason,
    );
    assert.ok(refused !== undefined && isGoneRefusal(refused), `the load is refused as gone, not: ${String(refused)}`);
    assert.equal(host.exists(ORDER_PATH), false, "the deleted file stays gone");
    assert.equal(host.liveDocs.size, 0);
  } finally {
    // a load that went through is let go of: the server's end waits for its connection
    host.gates.loadEnd = undefined;
    loadEnd.resolve();
    await (await opened)?.disconnect();
  }
});

/** a board whose preview of the model holds an edit the store's debounce has not stored yet */
async function boardWithPendingEdit(host: Awaited<ReturnType<typeof liveHost>>, edit: string) {
  const proxy = await tcpProxy(host.server.address.port);
  const board = openLiveSessionGroup({ url: proxy.url, token: "sess-alice", WebSocketPolyfill: WebSocket });
  sessions.push(board);
  const preview = board.open(ORDER);
  // armed: the person edits the model on the board; then Done (a preview again)
  preview.setUser(ALICE);
  await preview.whenSynced();
  let unsynced = -1;
  preview.onUnsynced((count) => (unsynced = count));
  preview.content.insert(preview.content.length, edit);
  await until("the room has the edit", () => unsynced === 0);
  preview.setUser(null);
  const doc = host.server.hocuspocus.documents.get(ORDER);
  await until("nobody is in the room", () => doc !== undefined && !attendedDocument(doc));
  assert.ok(!host.file(ORDER_PATH).includes(edit), "not stored yet");
  return { preview, proxy };
}

test("Load latest with a board's preview holding an edit not stored yet: its rejoin brings nothing back into the reset room", async () => {
  const host = await liveHost({ debounce: 30_000 });
  const { preview, proxy } = await boardWithPendingEdit(host, "<!-- typed on the board -->");
  const result = await host.loadLatest(async () => {
    writeFileSync(join(host.workspace, ORDER_PATH), MAIN); // git reset --hard
    return { changed: [ORDER_PATH] };
  });
  assert.deepEqual(result.changed, [ORDER_PATH]);
  await until("the retired room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
  // the board's socket drops and comes back: its session rejoins the reset room
  let synced = 0;
  preview.onSynced(() => synced++);
  proxy.cut();
  await until("the preview rejoined", () => synced > 0, 10_000);
  await until("the preview took the reset in", () => preview.content.toString() === MAIN);
  assert.equal(await host.read(ORDER), MAIN, "the room holds main's version, nothing of the discarded edit");
  assert.equal(host.file(ORDER_PATH), MAIN);
});

test("Load latest whose reset fails after the rooms were retired keeps what they held", async () => {
  const host = await liveHost({ debounce: 30_000 });
  await boardWithPendingEdit(host, "<!-- typed on the board -->");
  await assert.rejects(
    host.loadLatest(async () => {
      throw new Error("git fetch: the remote did not answer");
    }),
    /the remote did not answer/,
  );
  await until("the retired room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
  assert.match(await host.read(ORDER), /typed on the board/, "the room's next open has the edit");
  await until("written through", () => host.file(ORDER_PATH).includes("typed on the board"));
});

/** a direct connection whose write lets the test know it ran (`written`) */
function signalledOpen(host: Awaited<ReturnType<typeof liveHost>>) {
  const written = deferred();
  const openDoc: ContentDeps["openDoc"] = async (room) => {
    const conn = await host.server.hocuspocus.openDirectConnection(room);
    return {
      transact: async (cb) => {
        await conn.transact(cb);
        written.resolve();
      },
      disconnect: () => conn.disconnect(),
      document: conn.document,
    };
  };
  return { openDoc, written: written.promise };
}

test("a REST or MCP save that reaches a room a rename, a move or a delete is retiring is refused (409), never answered 200", async () => {
  for (const op of ["rename", "move", "delete"] as const) {
    const host = await liveHost();
    // the operation goes on once the agent's save reached the room it retired: a retire
    // waits for a store whose file write is under way, and a store that still waits for
    // the checkout writes nothing once its room is retired, so the retire need not wait
    // for that one (room-migrations.ts retireRoom)
    const paused = deferred();
    const previews: PreviewRooms = {
      ...host.previews,
      retire: async (name, notice) => {
        const state = await host.previews.retire(name, notice);
        await paused.promise;
        return state;
      },
    };
    // where the model goes; a deleted one goes nowhere
    const to = op === "rename" ? "processes/shipping.bpmn" : op === "move" ? "processes/archive/order.bpmn" : undefined;
    // an edit whose store waits for the checkout: a person's in their editor (a rename),
    // a board's preview whose last store is on its way (a move, a delete)
    const gate = deferred();
    let release: () => Promise<void>;
    if (op === "rename") {
      const store = await storeOnItsWay(host, "<!-- typed -->");
      release = async () => {
        paused.resolve();
        await store.releaseOnRetire();
      };
    } else {
      const board = openLiveSessionGroup({ url: host.url, token: "sess-alice", WebSocketPolyfill: WebSocket });
      sessions.push(board);
      const preview = board.open(ORDER);
      preview.setUser(null);
      await preview.whenSynced();
      host.gates.store = gate.promise;
      const direct = await host.server.hocuspocus.openDirectConnection(ORDER);
      await direct.transact((doc) => doc.getText(CONTENT_KEY).insert(0, "<!-- typed -->"));
      void direct.disconnect();
      await until("the store is on its way", () => host.gates.waiting > 0);
      release = async () => {
        paused.resolve();
        await until("the room was retired", () => host.migrations.isRetired(ORDER));
        host.gates.store = undefined;
        gate.resolve();
      };
    }
    const done =
      op === "rename"
        ? renameModel(REPO, host.workspace, { path: ORDER_PATH, name: "shipping" }, "Bob", {
            liveDocs: () => [...host.liveDocs],
            rooms: { retire: previews.retire, hold: previews.hold },
            lineage: {
              save: (room, state) => host.lineage.save(room, state),
              drop: (room) => host.lineage.drop(room),
              rename: (from, to) => host.lineage.rename(from, to),
            },
            editContent: async () => undefined,
          })
        : op === "move"
          ? moveModels(
              REPO,
              host.workspace,
              { paths: [ORDER_PATH], folder: "archive" },
              {
                liveDocs: () => [...host.liveDocs],
                renameLineage: (from, to) => host.lineage.rename(from, to),
                previews,
              },
            )
          : deleteModels(
              REPO,
              host.workspace,
              { paths: [ORDER_PATH] },
              {
                liveDocs: () => [...host.liveDocs],
                dropLineage: (room) => host.lineage.drop(room),
                previews,
              },
            );
    await until("the room was retired", () => host.migrations.isRetired(ORDER));
    // the agent read the model as the room holds it, and its save lands in the retired room
    // while the room's last store is on its way: without the refusal its compare-and-set passed
    const current = host.server.hocuspocus.documents.get(ORDER)?.getText(CONTENT_KEY).toString() ?? "";
    const { openDoc, written } = signalledOpen(host);
    const saved = putContent(host.content(openDoc), REPO, ORDER_PATH, {
      content: `${current}\n<!-- saved by the agent -->\n`,
      baseVersion: baseVersionOf(current),
      lint: "warn",
    });
    const outcome = saved.then(
      (result) => result,
      (e: unknown) => e,
    );
    await written;
    await release();
    await done;
    const refused = await outcome;
    assert.ok(refused instanceof AppError, `${op}: refused, not ${JSON.stringify(refused)}`);
    assert.equal(refused.status, 409);
    if (to === undefined) {
      // nowhere to write again: the agent is told the model was deleted or reset
      assert.equal(refused.code, "content/closed");
    } else {
      assert.equal(refused.code, "content/moved");
      assert.ok(refused.message.includes(to), `${op}: it names where the model went: ${refused.message}`);
    }
    await until("the old room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
    assert.equal(host.exists(ORDER_PATH), false, `${op}: the old file does not come back`);
    if (to !== undefined) {
      assert.match(host.file(to), /<!-- typed -->/);
      assert.doesNotMatch(host.file(to), /saved by the agent/, `${op}: nothing was saved, and the 409 says so`);
    }
  }
});

test("Load latest names an edit of a board's model its store's debounce still held, and refuses a confirmation made before it", async () => {
  // GET …/sync: the edit is stored first, so the list names it
  const host = await liveHost({ debounce: 30_000 });
  assert.deepEqual((await host.discardPreview()).discard, [], "nothing unreleased before the edit");
  await boardWithPendingEdit(host, "<!-- typed on the board -->");
  const shown = await host.discardPreview();
  assert.deepEqual(shown.discard, [ORDER_PATH], "the edit is named");
  assert.match(host.file(ORDER_PATH), /typed on the board/);

  // POST …/sync with what the person saw before the edit: refused, the edit stays
  const other = await liveHost({ debounce: 30_000 });
  const before = await other.discardPreview();
  await boardWithPendingEdit(other, "<!-- typed on the board -->");
  let resets = 0;
  await assert.rejects(
    other.loadLatest(async () => {
      resets++;
      writeFileSync(join(other.workspace, ORDER_PATH), MAIN);
      return { changed: [ORDER_PATH] };
    }, before.token),
    (e: unknown) => e instanceof AppError && e.code === "sync/changes-moved" && e.status === 409,
  );
  assert.equal(resets, 0, "nothing reset");
  await until("the retired room unloaded", () => !other.server.hocuspocus.documents.has(ORDER));
  assert.match(await other.read(ORDER), /typed on the board/, "the edit is still there");
  assert.match(other.file(ORDER_PATH), /typed on the board/);
});

test("Load latest whose cleanup fails after git reset --hard: the room takes main's file in, and never writes its old state over it", async () => {
  const host = await liveHost({ debounce: 30_000 });
  await boardWithPendingEdit(host, "<!-- typed on the board -->");
  const upstream = `${MAIN}<!-- merged upstream -->\n`;
  await assert.rejects(
    host.loadLatest(async () => {
      // git reset --hard went through, then git clean -fd failed
      writeFileSync(join(host.workspace, ORDER_PATH), upstream);
      throw new ResetIncompleteError(
        [ORDER_PATH],
        undefined,
        "warning: failed to remove processes/x: Permission denied",
      );
    }),
    (e: unknown) => e instanceof AppError && e.code === "sync/incomplete",
  );
  await until("the retired room unloaded", () => !host.server.hocuspocus.documents.has(ORDER));
  assert.equal(await host.read(ORDER), upstream, "the room has main's version");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(host.file(ORDER_PATH), upstream, "main's work stays in the file");
});
