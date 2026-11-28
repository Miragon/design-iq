/**
 * Collaboration hooks (src/application/collab.ts) — the Hocuspocus room
 * lifecycle, called directly with minimal fake payloads (no server boot, no
 * websocket). Registry/workspace fakes follow the established inline style
 * (test/rooms.test.ts); the lineage store runs on an in-memory SQLite.
 *
 * The heart of it: restore-vs-seed. A persisted lineage must be RESTORED and
 * never re-seeded on top — the historic every-character-duplicates bug class.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { TOO_MANY_CONNECTIONS } from "@designiq/contracts/live";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { type CollabDeps, makeCollabHooks } from "../src/application/collab.ts";
import { RoomMigrations } from "../src/application/room-migrations.ts";
import { CONNECTION_HEADER, ConnectionLimiter } from "../src/domain/conn-limit.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const ROOM = "acme/models/processes/order/order.bpmn";

const session = (login = "petra"): Session => ({
  id: `sess-${login}`,
  user: { login, name: login, avatarUrl: null, provider: "github" },
  createdAt: Date.now(),
});

/** a tmpdir workspace + fully-injected deps; overrides mirror server.ts wiring */
function setup(over: Partial<CollabDeps> = {}) {
  const ws = mkdtempSync(join(tmpdir(), "designiq-collab-"));
  mkdirSync(join(ws, "processes", "order"), { recursive: true });
  const deps: CollabDeps = {
    lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
    docGuard: new DocSizeGuard(8_000_000),
    maxDocBytes: 8_000_000,
    sessions: { get: () => undefined },
    access: { canWrite: async () => true },
    registry: { get: (n) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) },
    workspaces: { ensure: async () => ws },
    contentConfig: () => ({ processes: "processes" }),
    liveDocs: new Set<string>(),
    ...over,
  };
  return { ws, deps, hooks: makeCollabHooks(deps) };
}

// ── onAuthenticate ──────────────────────────────────────────────────────────

test("onAuthenticate: session with write access passes, without is refused", async () => {
  const s = session();
  const { hooks } = setup({ sessions: { get: (id) => (id === s.id ? s : undefined) } });
  const ctx = await hooks.onAuthenticate({ token: s.id, documentName: ROOM });
  assert.equal(ctx.user.login, "petra");

  const denied = setup({
    sessions: { get: () => s },
    access: { canWrite: async () => false },
  });
  await assert.rejects(() => denied.hooks.onAuthenticate({ token: s.id, documentName: ROOM }), /no write access/);
});

test("onAuthenticate signs the connection in to its user's bucket; a user at the cap is refused by name", async () => {
  const s = session();
  const limiter = new ConnectionLimiter({ total: 10, perAddress: 5, perUser: 1 });
  const { hooks } = setup({ sessions: { get: (id) => (id === s.id ? s : undefined) }, connections: limiter });
  const join = async (address: string) => {
    const admitted = limiter.admit(address);
    assert.ok("id" in admitted);
    const requestHeaders = new Headers({ [CONNECTION_HEADER]: admitted.id });
    return hooks.onAuthenticate({ token: s.id, documentName: ROOM, requestHeaders });
  };
  await join("10.0.0.7");
  assert.equal(limiter.fromAddress("10.0.0.7"), 0, "signed in: no longer counted against the office's address");
  assert.equal(limiter.ofUser("petra"), 1);
  const refused = await join("10.0.0.7").catch((e: unknown) => e);
  assert.equal((refused as { reason?: string }).reason, TOO_MANY_CONNECTIONS);
  assert.equal(limiter.fromAddress("10.0.0.7"), 1, "the refused one counts against its address until it closes");
});

test("onAuthenticate: an unknown token is invalid; LIVE_AUTH=none makes every join the local principal", async () => {
  const { hooks } = setup();
  await assert.rejects(() => hooks.onAuthenticate({ token: "wrong", documentName: ROOM }), /invalid session/);

  // none mode (ADR 0007): whatever token was sent, the join IS the local
  // principal — no session lookup, no per-repo check (access would say no here)
  const local = { login: "dominik", name: "dominik", avatarUrl: null, provider: "local" };
  const none = setup({ local, access: { canWrite: async () => false } });
  const ctx = await none.hooks.onAuthenticate({ token: "anything", documentName: ROOM });
  assert.equal(ctx.user.login, "dominik");
  // malformed/unknown rooms are rejected BEFORE the principal is considered
  await assert.rejects(
    () => none.hooks.onAuthenticate({ token: "anything", documentName: "stranger/repo/x.bpmn" }),
    /not a connected repository/,
  );
  // a browser page from another site is NOT the local principal — the join is
  // refused like an unknown token, unless it carries a widget ticket
  const crossSite = new Headers({ "sec-fetch-site": "cross-site", origin: "https://evil.example" });
  await assert.rejects(
    () => none.hooks.onAuthenticate({ token: "anything", documentName: ROOM, requestHeaders: crossSite }),
    /invalid session/,
  );
  const ticketed = setup({
    local,
    wsTickets: { redeem: (t) => (t === "ticket-1" ? { login: "widget-user", provider: "oidc" } : undefined) },
  });
  const viaTicket = await ticketed.hooks.onAuthenticate({
    token: "ticket-1",
    documentName: ROOM,
    requestHeaders: crossSite,
  });
  assert.equal(viaTicket.user.login, "widget-user", "the MCP-App iframe still gets in on its ticket");
  const sameOrigin = await none.hooks.onAuthenticate({
    token: "anything",
    documentName: ROOM,
    requestHeaders: new Headers({ "sec-fetch-site": "same-origin" }),
  });
  assert.equal(sameOrigin.user.login, "dominik");
});

// ── onLoadDocument: restore vs seed ─────────────────────────────────────────

test("onLoadDocument: a persisted lineage is restored, NOT re-seeded on top (char-duplication bug class)", async () => {
  const { ws, deps, hooks } = setup();
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn from disk/>");

  // a previous run persisted this lineage — its content DIFFERS from the file
  const previous = new Y.Doc();
  previous.getText("content").insert(0, "<bpmn from lineage/>");
  deps.lineage.save(ROOM, Y.encodeStateAsUpdate(previous));

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  // restored exactly — the workspace file must NOT have been inserted on top
  assert.equal(doc.getText("content").toString(), "<bpmn from lineage/>");
});

test("onLoadDocument: no lineage → seeds once from the workspace file", async () => {
  const { ws, hooks } = setup();
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn from disk/>");

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  assert.equal(doc.getText("content").toString(), "<bpmn from disk/>");
});

test("onLoadDocument: the seed is persisted EAGERLY — a host death before the debounced store must not re-seed (#103)", async () => {
  const { ws, deps, hooks } = setup();
  const content = "<bpmn from disk/>";
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), content);

  // first load seeds from the workspace file …
  const server1 = new Y.Doc();
  await hooks.onLoadDocument({ document: server1, documentName: ROOM });
  // … and the lineage row must exist NOW, not only after the debounced
  // onStoreDocument (which a dying host never reaches)
  assert.ok(deps.lineage.load(ROOM), "seed persisted in onLoadDocument itself");

  // a browser tab syncs the seeded doc and keeps holding it in memory
  const browser = new Y.Doc();
  Y.applyUpdate(browser, Y.encodeStateAsUpdate(server1));

  // the host dies without ever reaching onStoreDocument, then restarts:
  // the next load must RESTORE the eager row (not seed a second time) …
  await hooks.afterUnloadDocument({ documentName: ROOM });
  const server2 = new Y.Doc();
  await hooks.onLoadDocument({ document: server2, documentName: ROOM });
  // … so the tab's auto-reconnect push merges cleanly instead of duplicating
  Y.applyUpdate(server2, Y.encodeStateAsUpdate(browser));

  assert.equal(server2.getText("content").toString(), content, "content must not grow on reconnect");
});

test("onLoadDocument: a never-edited seed row is REPLACED when the workspace file changed out of band (no stale pinning)", async () => {
  // in-place host checkout: no reconcile/reset path ever drops lineage there, so
  // without the stale-seed check a view-only open would pin the file's content
  // in live.db forever and the next edit would overwrite out-of-band updates
  const { ws, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>");

  // view-only session: seed (persisted eagerly), then the tab closes
  await hooks.onLoadDocument({ document: new Y.Doc(), documentName: ROOM });
  await hooks.afterUnloadDocument({ documentName: ROOM });

  // the operator updates the file out of band (git pull, editor, an agent)
  writeFileSync(file, "<bpmn v2 out-of-band/>");

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  assert.equal(doc.getText("content").toString(), "<bpmn v2 out-of-band/>", "the fresh file wins over a pure seed");
});

test("onLoadDocument: an EDITED row wins over an out-of-band file change (client history is irreplaceable)", async () => {
  const { ws, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>");

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "edited: ");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // clears the seed marker
  await hooks.afterUnloadDocument({ documentName: ROOM });

  writeFileSync(file, "<bpmn v2 out-of-band/>");

  const reopened = new Y.Doc();
  await hooks.onLoadDocument({ document: reopened, documentName: ROOM });
  assert.equal(reopened.getText("content").toString(), "edited: <bpmn v1/>", "edited lineage is never dropped");
});

test("onLoadDocument: an over-cap workspace file is seeded but never persisted (durable footprint stays bounded)", async () => {
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(10), maxDocBytes: 10 });
  const big = "definitely more than ten bytes of content";
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), big);

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  assert.equal(doc.getText("content").toString(), big, "the room itself still opens");
  assert.equal(deps.lineage.load(ROOM), undefined, "oversized seed must never reach SQLite");
});

test("onLoadDocument: throws for a missing file (room validated, nothing registered)", async () => {
  const { deps, hooks } = setup();
  await assert.rejects(
    () => hooks.onLoadDocument({ document: new Y.Doc(), documentName: "acme/models/processes/ghost.bpmn" }),
    /no such file/,
  );
  // a failed load must leak neither a live room nor a guard entry
  assert.equal(deps.liveDocs.size, 0);
  assert.equal(deps.docGuard.tracked, 0);
});

test("onLoadDocument: rooms outside the configured processes folder are refused", async () => {
  const { ws, hooks } = setup();
  writeFileSync(join(ws, "notes.md"), "outside the processes folder");
  await assert.rejects(
    () => hooks.onLoadDocument({ document: new Y.Doc(), documentName: "acme/models/notes.md" }),
    /outside the configured processes folder/,
  );
});

test("onLoadDocument: a repo without a usable contract file has no live rooms at all", async () => {
  const { ws, hooks } = setup({ contentConfig: () => undefined });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn/>");
  await assert.rejects(
    () => hooks.onLoadDocument({ document: new Y.Doc(), documentName: ROOM }),
    /— not a content repo$/,
  );
});

test("onLoadDocument: a *.bpmn symlink escaping the checkout is refused (no arbitrary host read)", async () => {
  // a symlink inside the processes folder pointing outside the checkout passes
  // the lexical containment but must be caught by resolveRoom's realpath guard
  const { ws, hooks } = setup();
  const outside = mkdtempSync(join(tmpdir(), "designiq-collab-out-"));
  writeFileSync(join(outside, "secret"), "not-yours");
  symlinkSync(join(outside, "secret"), join(ws, "processes", "order", "pwn.bpmn"));
  await assert.rejects(
    () =>
      hooks.onLoadDocument({
        document: new Y.Doc(),
        documentName: "acme/models/processes/order/pwn.bpmn",
      }),
    /symlink/,
  );
});

// ── liveDocs + docGuard symmetry ────────────────────────────────────────────

test("load registers liveDocs + guard; afterUnloadDocument removes both (symmetry)", async () => {
  const { ws, deps, hooks } = setup();
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn/>");

  await hooks.onLoadDocument({ document: new Y.Doc(), documentName: ROOM });
  assert.ok(deps.liveDocs.has(ROOM));
  assert.equal(deps.docGuard.tracked, 1);

  await hooks.afterUnloadDocument({ documentName: ROOM });
  assert.ok(!deps.liveDocs.has(ROOM));
  assert.equal(deps.docGuard.tracked, 0);
});

// ── onChange: the repo's last live edit (#213) ──────────────────────────────

test("onChange stamps the room's repo, resolving it once per loaded room — not on every update", async () => {
  let lookups = 0;
  const edits: string[] = [];
  const { hooks } = setup({
    registry: {
      get: (n) => {
        lookups++;
        return n.toLowerCase() === REPO.fullName ? REPO : undefined;
      },
    },
    activity: { liveEdit: (repo) => edits.push(repo) },
  });
  for (let i = 0; i < 5; i++) await hooks.onChange({ documentName: ROOM });
  assert.deepEqual(edits, Array(5).fill(REPO.fullName), "every update reaches the activity (it throttles)");
  const perResolve = lookups;
  assert.ok(perResolve > 0);
  await hooks.onChange({ documentName: ROOM });
  assert.equal(lookups, perResolve, "later updates of the room pay no registry read");

  // unloaded → forgotten: the next load resolves again (a reconnected repo, the bounded map)
  await hooks.afterUnloadDocument({ documentName: ROOM });
  await hooks.onChange({ documentName: ROOM });
  assert.equal(lookups, perResolve * 2);
});

test("onChange: a room of a disconnected repo stamps nothing", async () => {
  const edits: string[] = [];
  const { hooks } = setup({
    registry: { get: () => undefined },
    activity: { liveEdit: (repo) => edits.push(repo) },
  });
  await hooks.onChange({ documentName: ROOM });
  assert.deepEqual(edits, []);
});

// ── onStoreDocument: the size cap ───────────────────────────────────────────

test("onStoreDocument under the cap persists lineage + writes through to the file", async () => {
  const { ws, deps, hooks } = setup();
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<stale/>");

  const doc = new Y.Doc();
  doc.getText("content").insert(0, '<bpmn v="2"/>');
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.ok(deps.lineage.load(ROOM), "lineage persisted");
  assert.equal(await readFile(join(ws, "processes", "order", "order.bpmn"), "utf8"), '<bpmn v="2"/>');
});

test("an XML model that is no well-formed XML stays in live.db, its file keeps the last well-formed state (review H22)", async () => {
  const { ws, deps, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  const good = '<bpmn v="2"></bpmn>';
  writeFileSync(file, '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  const text = doc.getText("content");
  text.insert(0, good);
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  // a merge that crossed leaves a second root and a stray digit
  text.insert(text.length, '<bpmn v="3"></bpmn>5');
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(await readFile(file, "utf8"), good, "the file keeps its last well-formed state");
  const stored = new Y.Doc();
  Y.applyUpdate(stored, deps.lineage.load(ROOM)!);
  assert.equal(
    stored.getText("content").toString(),
    `${good}<bpmn v="3"></bpmn>5`,
    "the room's state is kept for its repair",
  );
  // healed: written through again
  text.delete(good.length, text.length - good.length);
  text.insert(0, "<!-- healed -->");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(await readFile(file, "utf8"), `<!-- healed -->${good}`);
});

test("onStoreDocument above the cap skips persist + write-through but still re-anchors the guard", async () => {
  const guard = new DocSizeGuard(10);
  const { ws, deps, hooks } = setup({ docGuard: guard, maxDocBytes: 10 });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<original/>");

  const doc = new Y.Doc();
  doc.getText("content").insert(0, "definitely more than ten bytes of content");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });

  assert.equal(deps.lineage.load(ROOM), undefined, "oversized doc must never reach SQLite");
  assert.equal(
    await readFile(join(ws, "processes", "order", "order.bpmn"), "utf8"),
    "<original/>",
    "oversized doc must never reach the workspace file",
  );
  // re-anchored: the guard now knows the doc's true (over-cap) size — a 1-byte
  // update is refused. Without the stored() re-anchor its estimate would be 0
  // and this admit would pass.
  assert.equal(
    guard.admit(ROOM, 1, () => Y.encodeStateAsUpdate(doc).length),
    false,
  );
});

// ── beforeHandleMessage: ingest-side cap ────────────────────────────────────

test("beforeHandleMessage rejects when the guard rejects, passes small updates", async () => {
  const { hooks } = setup({ docGuard: new DocSizeGuard(10), maxDocBytes: 10 });
  const doc = new Y.Doc();
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: new Uint8Array(3) });
  await assert.rejects(
    () => hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: new Uint8Array(50) }),
    /update rejected — document is at the 10B cap/,
  );
});

test("beforeHandleMessage passes AWARENESS traffic even on an at-cap doc (#115 — a cursor move must never close the session)", async () => {
  const { hooks } = setup({ docGuard: new DocSizeGuard(10), maxDocBytes: 10 });
  const doc = new Y.Doc();
  // fill the guard to the cap with sync bytes …
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: new Uint8Array(10) });
  // … an awareness-framed message (varString "" + type 1) still passes —
  // Hocuspocus would CLOSE the connection on a rejection here, kicking even
  // read-only viewers off an at-cap doc for moving the pointer
  const awareness = new Uint8Array([0, 1, ...Array.from({ length: 60 }, (_, i) => i)]);
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: awareness });
  // sync bytes past the cap still reject — the guard itself is untouched
  await assert.rejects(
    () => hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: new Uint8Array(50) }),
    /update rejected — document is at the 10B cap/,
  );
});

test("beforeHandleMessage caps EPHEMERAL messages on their own (awareness broadcast amplification)", async () => {
  const { hooks } = setup();
  const doc = new Y.Doc();
  // awareness framing (varString "" + type 1) with an absurd payload — the
  // doc-cap exemption must not become an unbounded broadcast/memory vector
  const oversized = new Uint8Array(70_000);
  oversized.set([0, 1], 0);
  await assert.rejects(
    () => hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: oversized }),
    /ephemeral message rejected/,
  );
});

// ── beforeHandleAwareness ───────────────────────────────────────────────────

test("beforeHandleAwareness: only the server asserts kind:'agent' — a ws peer claiming it is downgraded", async () => {
  const { hooks } = setup();
  const impostor = {
    user: { name: "AI · petra", color: "#fff", kind: "agent" },
    canvas: { cursor: null, selection: [] },
  };
  const human = { user: { name: "kai", color: "#000" } };
  const anonymous = { selection: { anchor: 1 } }; // y-monaco's field only, no user yet
  const states = new Map<number, Record<string, unknown>>([
    [1, impostor],
    [2, human],
    [3, anonymous],
  ]);
  await hooks.beforeHandleAwareness({ states });
  assert.equal(impostor.user.kind, "human", "rewritten in place — the update peers receive carries it");
  assert.deepEqual(human, { user: { name: "kai", color: "#000" } }, "untouched");
  assert.deepEqual(anonymous, { selection: { anchor: 1 } }, "untouched");
});

// ── room migrations (#208) ──────────────────────────────────────────────────

test("a RETIRED room never writes through or persists again — its file was renamed away; unload forgets it", async () => {
  const migrations = new RoomMigrations();
  const { ws, deps, hooks } = setup({ migrations });
  const doc = new Y.Doc();
  doc.getText("content").insert(0, "<bpmn edited/>");
  migrations.retire(ROOM);
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(deps.lineage.load(ROOM), undefined, "no lineage row under the old name");
  assert.equal(
    await readFile(join(ws, "processes", "order", "order.bpmn"), "utf8").catch(() => null),
    null,
    "the old file is not recreated",
  );
  await hooks.afterUnloadDocument({ documentName: ROOM });
  assert.equal(migrations.isRetired(ROOM), false, "a file created at that path later is a new room");
});

test("a HELD room's load waits for its migration — no seed from a file that is not in place yet", async () => {
  const migrations = new RoomMigrations();
  const { ws, deps, hooks } = setup({ migrations });
  const release = migrations.hold([ROOM]);
  const loading = hooks.onLoadDocument({ document: new Y.Doc(), documentName: ROOM });
  let loaded = false;
  void loading.then(() => (loaded = true)).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(loaded, false, "still waiting");
  // the migration puts file + lineage in place, then releases the room
  const moved = new Y.Doc();
  moved.getText("content").insert(0, "<bpmn migrated/>");
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn migrated/>");
  deps.lineage.save(ROOM, Y.encodeStateAsUpdate(moved));
  release();
  const doc = await loading;
  assert.equal(doc.getText("content").toString(), "<bpmn migrated/>");
  assert.ok(deps.liveDocs.has(ROOM));
});
