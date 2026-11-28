/**
 * The STRUCTURED live-doc lane end to end (epic #118 step 8). The pipeline —
 * seed from canonical text, element edits, write-through, stale-seed drop,
 * restart-restore, CAS + element-wise reconcile over REST — runs against a
 * REAL Hocuspocus server exactly like content.test.ts does for text rooms:
 * first with an INJECTED codec (the house jsonLinesCodec on a .md path, so
 * the lane is held to the codec contract, not to one notation), then on a
 * real `.board` through the registry's own board codec and its strict reader
 * (a refused file is never opened; a valid file in another form is not taken
 * for a changed one).
 *
 * Release/history coverage is INHERENT, not separate: both read the
 * workspace FILE, and the write-through test pins that the file always holds
 * the canonical line-per-element encoding — a release PR of a structured doc
 * therefore diffs line-per-element by construction.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { ELEMENTS_KEY } from "@designiq/contracts/live";
import { openLiveSession } from "@designiq/live-client";
import { readSnapshot, reconcileSnapshot } from "@designiq/live-client/structured";
import { docCodecFor, jsonLinesCodec } from "@designiq/notations/codecs";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { type ContentDeps, getContent, putContent } from "../src/application/content.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { UnreadableDocumentError } from "../src/domain/rooms.ts";
import { CONTENT_CONFIG_FILE, loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const PATH = "processes/board.md"; // an EDITABLE extension without a baseline gate; the codec injection makes it structured
const ROOM = `${REPO.fullName}/${PATH}`;
const codec = jsonLinesCodec();
const docCodec = (path: string) => (path === PATH ? codec : undefined);

const BOARD = {
  meta: { title: "Order flow" },
  elements: {
    e1: { type: "command", text: "Place order", x: 20 },
    e2: { type: "event", text: "Order placed", x: 100 },
  },
};
const CANONICAL = codec.encode(BOARD);

const servers: Server[] = [];
after(async () => {
  await Promise.all(servers.map((s) => s.destroy()));
  setTimeout(() => process.exit(), 2000).unref();
});

/** tmpdir content repo + real Hocuspocus with the INJECTED structured codec
 *  (`registry`: none injected — a path resolves through the notation registry) */
function setup(existing?: { ws: string; db: DatabaseSync }, opts: { registry?: boolean } = {}) {
  const ws = existing?.ws ?? mkdtempSync(join(tmpdir(), "designiq-structured-"));
  if (!existing) {
    mkdirSync(join(ws, "processes"), { recursive: true });
    writeFileSync(join(ws, CONTENT_CONFIG_FILE), "models: processes\n");
    writeFileSync(join(ws, PATH), CANONICAL);
  }
  const db = existing?.db ?? new DatabaseSync(":memory:");
  const lineage = new LineageStore(db, REPO.fullName);
  const registry = { get: (n: string) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) };
  const workspaces = { ensure: async () => ws };
  const liveDocs = new Set<string>();
  const injected = opts.registry ? {} : { docCodec };
  const hp = new Server({
    ...makeCollabHooks({
      lineage,
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry,
      workspaces,
      contentConfig: loadContentConfig,
      liveDocs,
      ...injected,
    }),
  });
  servers.push(hp);
  const deps: ContentDeps = {
    registry,
    workspaces,
    openDoc: (room) => hp.hocuspocus.openDirectConnection(room),
    maxDocBytes: 8_000_000,
    ...injected,
  };
  return { ws, db, deps, hp, lineage, liveDocs };
}

/** peer-open with the same open-during-unload retry the use-case applies —
 *  Hocuspocus can hand out a doc whose async unload is still in flight
 *  (content.test.ts precedent; a raw open here hangs the suite) */
async function openPeer(hp: Server, room: string) {
  for (let i = 0; ; i++) {
    const conn = await hp.hocuspocus.openDirectConnection(room);
    if (!conn.document?.isDestroyed) return conn;
    await conn.disconnect().catch(() => undefined);
    if (i >= 3) throw new Error(`room is stuck unloading: ${room}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("seed: the canonical text populates the element maps; write-through re-encodes it", async () => {
  const { ws, hp } = setup();
  const conn = await openPeer(hp, ROOM);
  await conn.transact((doc: Y.Doc) => {
    assert.deepEqual(readSnapshot(doc), BOARD, "seeded element-wise from the canonical text");
    // a live element edit — one attribute
    (doc.getMap(ELEMENTS_KEY).get("e1") as Y.Map<unknown>).set("x", 42);
  });
  await conn.disconnect(); // forces the store hook (write-through)
  const onDisk = await readFile(join(ws, PATH), "utf8");
  const expected = codec.encode({ ...BOARD, elements: { ...BOARD.elements, e1: { ...BOARD.elements.e1, x: 42 } } });
  assert.equal(onDisk, expected, "the file is the canonical encoding — one element line changed");
});

test("restart: the lineage restores an edited board", async () => {
  const first = setup();
  const conn = await openPeer(first.hp, ROOM);
  await conn.transact((doc: Y.Doc) => {
    (doc.getMap(ELEMENTS_KEY).get("e2") as Y.Map<unknown>).set("text", "Order confirmed");
  });
  await conn.disconnect();
  const second = setup({ ws: first.ws, db: first.db });
  const conn2 = await openPeer(second.hp, ROOM);
  await conn2.transact((doc: Y.Doc) => {
    assert.equal(readSnapshot(doc).elements.e2?.text, "Order confirmed", "edit survived the restart");
  });
  await conn2.disconnect();
});

test("kill -9 after write-through: lineage LOST, the board reseeds from the edited canonical", async () => {
  // the true crash case: edits written through to the file, live.db gone —
  // a fresh db must rebuild the board from the canonical text alone
  const first = setup();
  const conn = await openPeer(first.hp, ROOM);
  await conn.transact((doc: Y.Doc) => {
    (doc.getMap(ELEMENTS_KEY).get("e1") as Y.Map<unknown>).set("text", "Edited before crash");
  });
  await conn.disconnect(); // write-through lands the canonical on disk
  const revived = setup({ ws: first.ws, db: new DatabaseSync(":memory:") }); // live.db is gone
  const conn2 = await openPeer(revived.hp, ROOM);
  await conn2.transact((doc: Y.Doc) => {
    assert.equal(readSnapshot(doc).elements.e1?.text, "Edited before crash", "reseeded from the edited canonical");
  });
  await conn2.disconnect();
});

test("a stale UNEDITED structured seed is continued with the changed file", async () => {
  // the eager-persist scenario: a seed-marked row exists (no client ever
  // edited — built directly, since any store clears the marker), then the
  // workspace file changes out of band before the next open
  const { ws, hp, lineage } = setup();
  const seedDoc = new Y.Doc();
  reconcileSnapshot(seedDoc, codec.decode(CANONICAL));
  lineage.saveSeed(ROOM, Y.encodeStateAsUpdate(seedDoc));
  const changed = codec.encode({ meta: { title: "Rewritten" }, elements: {} });
  writeFileSync(join(ws, PATH), changed);

  const conn = await openPeer(hp, ROOM);
  await conn.transact((doc: Y.Doc) => {
    const snapshot = readSnapshot(doc);
    assert.equal(snapshot.meta.title, "Rewritten", "the changed file is taken in");
    assert.deepEqual(snapshot.elements, {}, "no duplicated elements from the dead seed");
  });
  await conn.disconnect();
});

test("REST: getContent serves the canonical text; putContent CAS-gates and reconciles element-wise", async () => {
  const { deps, hp } = setup();
  const got = await getContent(deps, REPO, PATH);
  assert.equal(got.content, CANONICAL);

  // a co-editor moves e2 AFTER the read — the agent's token is now stale
  const conn = await openPeer(hp, ROOM);
  await conn.transact((doc: Y.Doc) => {
    (doc.getMap(ELEMENTS_KEY).get("e2") as Y.Map<unknown>).set("x", 500);
  });
  await conn.disconnect();
  const stale = await putContent(deps, REPO, PATH, {
    content: codec.encode({ ...BOARD, meta: { title: "Stale write" } }),
    baseVersion: got.baseVersion,
  });
  assert.ok(!stale.ok, "a stale token must conflict");
  assert.match(stale.ok ? "" : stale.conflict.currentContent, /"x":500/, "the conflict carries the current canonical");

  // fresh read → whole-board save that renames e1: reconcile touches ONLY e1
  const fresh = await getContent(deps, REPO, PATH);
  const renamed = codec.decode(fresh.content);
  renamed.elements.e1 = { ...renamed.elements.e1, text: "Submit order" };
  const saved = await putContent(deps, REPO, PATH, { content: codec.encode(renamed), baseVersion: fresh.baseVersion });
  assert.ok(saved.ok);
  const after = await getContent(deps, REPO, PATH);
  const snapshot = codec.decode(after.content);
  assert.equal(snapshot.elements.e1?.text, "Submit order");
  assert.equal(snapshot.elements.e2?.x, 500, "the co-editor's move survived the whole-board save");
  assert.equal(after.baseVersion, saved.ok ? saved.result.baseVersion : "", "the returned token matches the doc");
});

test("a non-canonical (but decodable) payload normalizes — token matches the canonical state", async () => {
  const { deps } = setup();
  const got = await getContent(deps, REPO, PATH);
  // same board, scrambled key order and a garbage line — decode is total
  const messy = `garbage line\n{"meta":{"title":"Order flow"},"version":1,"format":"structured-model"}\n{"x":20,"id":"e1","text":"Place order","type":"command"}\n{"id":"e2","type":"event","text":"Order placed","x":100}\n`;
  const saved = await putContent(deps, REPO, PATH, { content: messy, baseVersion: got.baseVersion });
  assert.ok(saved.ok);
  const after = await getContent(deps, REPO, PATH);
  assert.equal(after.content, CANONICAL, "the doc holds the canonical form, not the messy payload");
  assert.equal(saved.ok ? saved.result.baseVersion : "", after.baseVersion);
});

// ── a real .board: the registry's codec, its strict reader ───────────────────

const BOARD_PATH = "processes/workshop.board";
const BOARD_ROOM = `${REPO.fullName}/${BOARD_PATH}`;
const board = docCodecFor("board")!;
const WORKSHOP = {
  meta: { title: "Workshop", version: 1 },
  elements: {
    n_a: { kind: "node", type: "text", text: "Ask finance", x: 0, y: 0, width: 240, height: 160, z: "a" },
  },
};

test("a real .board: seeded through the registry's board codec, an element edit written through canonically", async () => {
  const { ws, hp } = setup(undefined, { registry: true });
  writeFileSync(join(ws, BOARD_PATH), board.encode(WORKSHOP));
  const conn = await openPeer(hp, BOARD_ROOM);
  await conn.transact((doc: Y.Doc) => {
    assert.deepEqual(readSnapshot(doc), WORKSHOP, "element-wise, not a Y.Text of JSON lines");
    (doc.getMap(ELEMENTS_KEY).get("n_a") as Y.Map<unknown>).set("x", 64);
  });
  await conn.disconnect();
  const expected = { ...WORKSHOP, elements: { n_a: { ...WORKSHOP.elements.n_a, x: 64 } } };
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), board.encode(expected));
});

test("a board its reader refuses is never loaded: the ws client is told the line, nothing persists", async () => {
  const { ws, hp, lineage, liveDocs } = setup(undefined, { registry: true });
  const refused = `${board.encode(WORKSHOP)}{"id":"n_a","kind":"node"}\n`;
  writeFileSync(join(ws, BOARD_PATH), refused);
  await assert.rejects(
    () => hp.hocuspocus.openDirectConnection(BOARD_ROOM),
    (e: unknown) =>
      e instanceof UnreadableDocumentError &&
      e.path === BOARD_PATH &&
      // what Hocuspocus forwards to a ws client as its permission-denied reason
      e.reason ===
        `${BOARD_PATH} is not a board this host can open without losing content: line 3 repeats the element id n_a`,
  );
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), refused, "the file keeps every line");
  assert.equal(lineage.load(BOARD_ROOM), undefined, "no seed was persisted");
  assert.equal(liveDocs.size, 0);
  assert.equal(hp.hocuspocus.documents.size, 0, "no document stays loaded");
  // once the file is repaired (git), the room opens like any other
  writeFileSync(join(ws, BOARD_PATH), board.encode(WORKSHOP));
  const conn = await openPeer(hp, BOARD_ROOM);
  await conn.transact((doc: Y.Doc) => assert.deepEqual(readSnapshot(doc), WORKSHOP));
  await conn.disconnect();
});

test("over ws, a client opening a board its reader refuses is told which line", async () => {
  const ws = mkdtempSync(join(tmpdir(), "designiq-structured-ws-"));
  mkdirSync(join(ws, "processes"));
  writeFileSync(join(ws, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(ws, BOARD_PATH), `${board.encode(WORKSHOP)}not json\n`);
  const petra = { id: "sess-petra", user: { login: "petra", name: "Petra", avatarUrl: null, provider: "github" } };
  const server = new Server({
    port: 0,
    quiet: true,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: (id) => (id === petra.id ? { ...petra, createdAt: Date.now() } : undefined) },
      access: { canWrite: async () => true },
      registry: { get: (n: string) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: { ensure: async () => ws },
      contentConfig: loadContentConfig,
      liveDocs: new Set(),
    }),
  });
  servers.push(server);
  await server.listen();
  const session = openLiveSession({
    url: `ws://127.0.0.1:${server.address.port}`,
    room: BOARD_ROOM,
    token: petra.id,
    WebSocketPolyfill: WebSocket,
  });
  try {
    // Hocuspocus forwards the load error's `reason` as the permission-denied reason
    await assert.rejects(
      () => session.whenSynced(5_000),
      (e: Error) =>
        e.message ===
        `auth failed: ${BOARD_PATH} is not a board this host can open without losing content: line 3 is no JSON`,
    );
  } finally {
    session.destroy();
  }
});

test("an empty .board is not rewritten by opening or reading it", async () => {
  const { ws, hp } = setup(undefined, { registry: true });
  writeFileSync(join(ws, BOARD_PATH), "");
  const conn = await openPeer(hp, BOARD_ROOM);
  await conn.transact((doc: Y.Doc) => assert.deepEqual(readSnapshot(doc), { elements: {}, meta: {} }));
  await conn.disconnect(); // forces the store hook — it finds the file already holds this (empty) board
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), "", "still empty, so not a changed file");
});

test("a seed of a valid board in another form is not stale: the next open resumes it instead of re-seeding", async () => {
  const { ws, hp, lineage } = setup(undefined, { registry: true });
  // valid, but not the canonical bytes (other key order on the header)
  const valid = '{"version":1,"meta":{"title":"Workshop","version":1},"format":"structured-model"}\n';
  writeFileSync(join(ws, BOARD_PATH), valid);
  const seedDoc = new Y.Doc();
  reconcileSnapshot(seedDoc, board.decode(valid));
  lineage.saveSeed(BOARD_ROOM, Y.encodeStateAsUpdate(seedDoc));
  const conn = await openPeer(hp, BOARD_ROOM);
  await conn.transact((doc: Y.Doc) => {
    // resumed: the seed's own history, not a second one from a fresh seed
    assert.ok(Y.encodeStateVector(doc).toString() === Y.encodeStateVector(seedDoc).toString(), "the seed was resumed");
  });
  await conn.disconnect();
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), valid, "and the file keeps its form");
});

test("a board rewritten out of band: a client with the old history merges, an element main removed stays removed", async () => {
  const { ws, hp, lineage } = setup(undefined, { registry: true });
  writeFileSync(join(ws, BOARD_PATH), board.encode(WORKSHOP));
  const first = await openPeer(hp, BOARD_ROOM);
  // a client holds this history (a tab whose socket then drops)
  const tab = new Y.Doc();
  await first.transact((doc: Y.Doc) => Y.applyUpdate(tab, Y.encodeStateAsUpdate(doc)));
  await first.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 50));

  // main removed the board's element (a catch-up), the lineage follows the file
  const main = { ...WORKSHOP, elements: {} };
  writeFileSync(join(ws, BOARD_PATH), board.encode(main));
  lineage.markFileAuthoritative(BOARD_ROOM);

  const again = await openPeer(hp, BOARD_ROOM);
  await again.transact((doc: Y.Doc) => {
    assert.deepEqual(readSnapshot(doc), main, "the file is taken in");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(tab)); // the tab's old history merges in
    assert.deepEqual(readSnapshot(doc), main, "the removed element does not come back");
  });
  await again.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), board.encode(main));
});

test("a board rewritten out of band into a text its reader refuses: the room stays closed, file and lineage untouched", async () => {
  const { ws, hp, lineage } = setup(undefined, { registry: true });
  writeFileSync(join(ws, BOARD_PATH), board.encode(WORKSHOP));
  const first = await openPeer(hp, BOARD_ROOM);
  await first.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const row = lineage.load(BOARD_ROOM);
  assert.ok(row);

  const refused = `${board.encode(WORKSHOP)}{"id":"n_a","kind":"node"}\n`;
  writeFileSync(join(ws, BOARD_PATH), refused);
  lineage.markFileAuthoritative(BOARD_ROOM);
  await assert.rejects(() => hp.hocuspocus.openDirectConnection(BOARD_ROOM), UnreadableDocumentError);
  assert.equal(await readFile(join(ws, BOARD_PATH), "utf8"), refused, "the file keeps every line");
  assert.deepEqual(lineage.load(BOARD_ROOM), row, "the lineage is not rewritten from a lossy read");
});
