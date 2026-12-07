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
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  DOC_TOO_LARGE,
  HISTORY_RENEWED,
  isGoneRefusal,
  parseStoreNotice,
  parseUpstreamNotice,
  SESSION_EXPIRED,
  STALE_HISTORY,
  STORE_NOTICE,
  TOO_MANY_CONNECTIONS,
  UPSTREAM_NOTICE,
  upstreamNotice,
} from "@designiq/contracts/live";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { type Session, SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { type CollabDeps, makeCollabHooks } from "../src/application/collab.ts";
import { RoomMigrations } from "../src/application/room-migrations.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { CONNECTION_HEADER, ConnectionLimiter } from "../src/domain/conn-limit.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { installLogger, type LogLevel } from "../src/log.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";
import { virtualClock } from "./virtual-clock.ts";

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

/** a joined connection as the room hooks use it (Hocuspocus' Connection) */
const joined = () => ({ messageAddress: ROOM, send: () => {}, close: () => {}, onClose: () => {} });

/** a tmpdir workspace + fully-injected deps; overrides mirror server.ts wiring */
function setup(over: Partial<CollabDeps> = {}) {
  const ws = tempDir("designiq-collab-");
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

test("onAuthenticate: an ended session is refused as SESSION_EXPIRED, a missing right as a denied access", async () => {
  // a real session store: a session lasts a working day from its sign-in, never extended
  const db = new DatabaseSync(":memory:");
  const sessions = new SessionStore(db);
  const fresh = sessions.create({ login: "petra", name: "petra", avatarUrl: null, provider: "oidc" });
  const ended = sessions.create({ login: "ida", name: "ida", avatarUrl: null, provider: "oidc" });
  // live.db keeps a session by the SHA-256 of its id (adapters/sqlite/sessions.ts)
  const endedRow = createHash("sha256").update(ended.id).digest("hex");
  db.prepare("UPDATE sessions SET created_at = ? WHERE id = ?").run(Date.now() - 13 * 60 * 60 * 1000, endedRow);
  const { hooks } = setup({ sessions });
  assert.equal((await hooks.onAuthenticate({ token: fresh.id, documentName: ROOM })).user.login, "petra");
  /** the reason Hocuspocus sends the client: the error's own, else "permission-denied" */
  const reasonSent = async (join: Promise<unknown>): Promise<string> => {
    const error = await join.then(
      () => assert.fail("the join was not refused"),
      (e: unknown) => e as { reason?: string },
    );
    return error.reason ?? "permission-denied";
  };
  assert.equal(await reasonSent(hooks.onAuthenticate({ token: ended.id, documentName: ROOM })), SESSION_EXPIRED);
  assert.equal(await reasonSent(hooks.onAuthenticate({ token: "never-issued", documentName: ROOM })), SESSION_EXPIRED);
  const revoked = setup({ sessions, access: { canWrite: async () => false } });
  assert.equal(
    await reasonSent(revoked.hooks.onAuthenticate({ token: fresh.id, documentName: ROOM })),
    "permission-denied",
    "a right revoked is no reason to sign in again",
  );
  // a repository that is not connected is refused with the very same reason: a join
  // tells nobody which repositories are connected (finding 17)
  assert.equal(
    await reasonSent(hooks.onAuthenticate({ token: fresh.id, documentName: "stranger/repo/processes/x.bpmn" })),
    "permission-denied",
  );
});

test("onAuthenticate: who first, then the room: without a session every room is refused alike (review of finding 17)", async () => {
  const { hooks } = setup();
  const reasonOf = (documentName: string) =>
    hooks.onAuthenticate({ token: "never-issued", documentName }).then(
      () => assert.fail("the join was not refused"),
      (e: unknown) => (e as { reason?: string }).reason ?? "permission-denied",
    );
  // a connected repository and one that is not: the same reason, so a stranger with no
  // session learns nothing of which repositories are connected
  assert.equal(await reasonOf(ROOM), SESSION_EXPIRED);
  assert.equal(await reasonOf("stranger/repo/processes/x.bpmn"), SESSION_EXPIRED);
  assert.equal(await reasonOf("not a room"), SESSION_EXPIRED);
});

test("onAuthenticate: a refused join answers once the slowest connection's check time has passed since it began, asking about its own repository at most; a join let in asks for its own only and waits for nothing more (review of finding 17, review of the access cache)", async (t) => {
  // its times are a virtual clock's (test/virtual-clock.ts): exact, whatever the load
  const clock = virtualClock(t);
  const s = session("nobody");
  const SECRET: ConnectedRepo = { ...REPO, fullName: "acme/secret" };
  const CHECK_TIME = 80;
  const release = new Map<string, () => void>();
  const answers = new Map<string, Promise<boolean>>();
  const writes = new Set<string>();
  const { hooks } = setup({
    sessions: { get: (id) => (id === s.id ? s : undefined) },
    registry: {
      get: (n) => [REPO, SECRET].find((r) => r.fullName === n.toLowerCase()),
      list: () => [REPO, SECRET],
    },
    access: {
      canWrite: (_s, r) => {
        let answer = answers.get(r.fullName);
        if (!answer) {
          answer = new Promise<boolean>((resolve) => release.set(r.fullName, () => resolve(writes.has(r.fullName))));
          answers.set(r.fullName, answer);
        }
        return answer;
      },
      checkTime: () => CHECK_TIME,
    },
  });
  const tick = () => new Promise((r) => setImmediate(r));
  const asked: Record<string, string[]> = {};
  for (const room of ["stranger/repo/processes/x.bpmn", "acme/secret/processes/x.bpmn"]) {
    answers.clear();
    release.clear();
    const began = performance.now();
    const join = hooks.onAuthenticate({ token: s.id, documentName: room });
    join.catch(() => {});
    await tick();
    // the hidden repository's check takes 30 ms: its refusal still answers CHECK_TIME after the join began
    t.mock.timers.tick(30);
    for (const answer of release.values()) answer();
    asked[room] = [...release.keys()];
    const reason = await clock.run(
      join.then(
        () => "admitted",
        (e: unknown) => (e as { reason?: string }).reason ?? "permission-denied",
      ),
    );
    assert.equal(reason, "permission-denied", room);
    const took = performance.now() - began;
    assert.equal(took, CHECK_TIME, `${room}: refused after ${took} ms, not the check time`);
  }
  assert.deepEqual(asked["stranger/repo/processes/x.bpmn"], [], "a room of no connected repository asks nothing");
  assert.deepEqual(asked["acme/secret/processes/x.bpmn"], ["acme/secret"], "a hidden one its own repository only");

  // a join let in: its own repository's answer, nothing else asked, no refusal's wait
  answers.clear();
  release.clear();
  writes.add("acme/models");
  const began = performance.now();
  const admitted = hooks.onAuthenticate({ token: s.id, documentName: ROOM });
  await tick();
  release.get("acme/models")?.();
  assert.equal((await clock.run(admitted)).user.login, "nobody");
  const took = performance.now() - began;
  assert.equal(took, 0, `let in after ${took} ms: no refusal's wait`);
  assert.deepEqual([...release.keys()], ["acme/models"], "no other repository was asked about");
});

test("onAuthenticate: a hidden repository's refused join makes its error once the check is in, before its wait ends: after it, only that refusal would answer later by the time it takes (its stack)", async (t) => {
  const clock = virtualClock(t);
  // when the error's message reads who joined
  const read: number[] = [];
  const nobody = session("nobody");
  const s: Session = {
    ...nobody,
    user: {
      ...nobody.user,
      get login() {
        read.push(performance.now());
        return "nobody";
      },
    },
  };
  const SECRET: ConnectedRepo = { ...REPO, fullName: "acme/secret" };
  let release = (): void => {};
  const { hooks } = setup({
    sessions: { get: (id) => (id === s.id ? s : undefined) },
    registry: {
      get: (n) => [REPO, SECRET].find((r) => r.fullName === n.toLowerCase()),
      list: () => [REPO, SECRET],
    },
    access: {
      canWrite: () => new Promise<boolean>((resolve) => (release = () => resolve(false))),
      checkTime: () => 80,
    },
  });
  const began = performance.now();
  const join = hooks.onAuthenticate({ token: s.id, documentName: "acme/secret/processes/x.bpmn" });
  join.catch(() => {});
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(30);
  release();
  await assert.rejects(clock.run(join));
  assert.equal(performance.now() - began, 80, "refused at the check time");
  assert.deepEqual(
    read.map((at) => at - began),
    [30],
    "the error is made when the check is in, 30 ms after the join began",
  );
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

test("onLoadDocument: the room says it reads its file only once its own ensure is done, so that ensure's catch-up brings main's version first (review L16)", async () => {
  const order: string[] = [];
  let ws = "";
  const s = setup({
    workspaces: {
      ensure: async () => {
        order.push("ensure");
        // the catch-up this ensure runs writes main's version of the file
        writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn from main/>");
        return ws;
      },
    },
    reading: (room) => void order.push(`reading ${room}`),
  });
  ws = s.ws;
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn before the catch-up/>");

  const doc = new Y.Doc();
  await s.hooks.onLoadDocument({ document: doc, documentName: ROOM });
  assert.deepEqual(order.slice(-2), ["ensure", `reading ${ROOM}`], "told after its ensure, never before");
  assert.equal(order.filter((o) => o.startsWith("reading")).length, 1);
  assert.equal(doc.getText("content").toString(), "<bpmn from main/>");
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

test("onLoadDocument: a never-edited seed row is CONTINUED with the workspace file when it changed out of band (no stale pinning)", async () => {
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

test("a client that still holds the old history merges into a continued lineage without doubling (review H8, H13)", async () => {
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const { ws, hooks } = setup({ lineage });
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>\n");
  const first = new Y.Doc();
  await hooks.onLoadDocument({ document: first, documentName: ROOM });
  first.getText("content").insert(0, "<!-- edited -->\n");
  await hooks.onStoreDocument({ document: first, documentName: ROOM }); // an edited row, seed flag gone
  // a tab holds this history and goes to sleep; the room unloads
  const tab = new Y.Doc();
  Y.applyUpdate(tab, Y.encodeStateAsUpdate(first));
  await hooks.afterUnloadDocument({ documentName: ROOM });

  // a catch-up takes main's version of the file (server.ts onReconciled)
  writeFileSync(file, "<bpmn v2 from main/>\n");
  lineage.markFileAuthoritative(ROOM);

  const reopened = new Y.Doc();
  await hooks.onLoadDocument({ document: reopened, documentName: ROOM });
  assert.equal(reopened.getText("content").toString(), "<bpmn v2 from main/>\n");
  // the tab wakes up and syncs its old history in
  Y.applyUpdate(reopened, Y.encodeStateAsUpdate(tab));
  assert.equal(reopened.getText("content").toString(), "<bpmn v2 from main/>\n", "nothing stands twice");
  assert.ok(lineage.isSeed(ROOM), "still the file's: the next out-of-band change is taken in too");
});

test("onLoadDocument: an EDITED row takes a file changed outside designIQ in as an edit, never writes over it (review L30)", async () => {
  const { ws, deps, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>");

  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "edited: ");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // clears the seed marker
  await hooks.afterUnloadDocument({ documentName: ROOM });
  const tab = Y.encodeStateAsUpdate(doc); // a tab that still holds this history

  writeFileSync(file, "edited: <bpmn v2 out-of-band/>"); // the host was down, someone changed the file

  const reopened = new Y.Doc();
  await hooks.onLoadDocument({ document: reopened, documentName: ROOM });
  assert.equal(reopened.getText("content").toString(), "edited: <bpmn v2 out-of-band/>", "the file's change is in");
  await hooks.onStoreDocument({ document: reopened, documentName: ROOM });
  assert.equal(readFileSync(file, "utf8"), "edited: <bpmn v2 out-of-band/>", "and stays in the file");
  // the history went on: the old tab merges without doubling anything
  Y.applyUpdate(reopened, tab);
  assert.equal(reopened.getText("content").toString(), "edited: <bpmn v2 out-of-band/>");
  assert.ok(deps.lineage.load(ROOM));
});

test("onLoadDocument: an EDITED row whose file did not change since its store is resumed as it is (a stop between the two)", async () => {
  const { ws, deps, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>");
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "edited: ");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  await hooks.afterUnloadDocument({ documentName: ROOM });
  // the host stopped after live.db took the next change, before the file did
  doc.getText("content").insert(0, "more ");
  deps.lineage.save(ROOM, Y.encodeStateAsUpdate(doc));

  const reopened = new Y.Doc();
  await hooks.onLoadDocument({ document: reopened, documentName: ROOM });
  assert.equal(reopened.getText("content").toString(), "more edited: <bpmn v1/>", "client history is irreplaceable");
});

test("a file changed outside designIQ while its room is open: taken in when the room did not change, said when both did (review L30)", async () => {
  const { ws, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, "<bpmn v1/>");
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  writeFileSync(file, "<bpmn v1 pulled/>"); // a git pull in the in-place checkout
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // a REST read's disconnect
  assert.equal(doc.getText("content").toString(), "<bpmn v1 pulled/>", "the open model shows it");
  assert.equal(readFileSync(file, "utf8"), "<bpmn v1 pulled/>");

  writeFileSync(file, "<bpmn v2 outside/>");
  doc.getText("content").insert(0, "x");
  const lines: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  try {
    await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  } finally {
    console.log = log;
  }
  assert.ok(
    lines.some((l) =>
      /^WARN: .*order\.bpmn was changed outside designIQ while it was open and changed in the model too/.test(l),
    ),
    lines.join("\n"),
  );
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
    (e: Error & { reason?: string }) => {
      assert.match(e.message, /no such file/);
      // the client reads the reason: the file is gone, not access denied
      assert.ok(isGoneRefusal(e.reason ?? ""), String(e.reason));
      assert.match(e.reason ?? "", /^processes\/ghost\.bpmn is no longer in this repository/);
      return true;
    },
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
  const outside = tempDir("designiq-collab-out-");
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

test("an XML model that is no well-formed XML right now is written as it is: file, lineage and changes stay one state", async () => {
  const { ws, deps, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  const text = doc.getText("content");
  text.insert(0, '<bpmn v="2"></bpmn><bpmn v="3"></bpmn>5');
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(await readFile(file, "utf8"), '<bpmn v="2"></bpmn><bpmn v="3"></bpmn>5');
  const stored = new Y.Doc();
  Y.applyUpdate(stored, deps.lineage.load(ROOM)!);
  assert.equal(stored.getText("content").toString(), await readFile(file, "utf8"));
});

test("onStoreDocument above the cap skips persist + write-through, fails (the doc stays in memory) and still re-anchors the guard", async () => {
  const guard = new DocSizeGuard(10);
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, deps, hooks } = setup({ docGuard: guard, maxDocBytes: 10, storeHealth });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<original/>");

  const doc = new Y.Doc();
  doc.getText("content").insert(0, "definitely more than ten bytes of content");
  // recorded, and no throw: Hocuspocus would log it, stack and all, at every retry
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.match(storeHealth.problem(ROOM) ?? "", /over the 10 byte limit \(LIVE_MAX_DOC_BYTES\)/);
  await assert.rejects(() => hooks.beforeUnloadDocument({ documentName: ROOM }), { name: "StaysLoaded" });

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

/** the level of the line Hocuspocus writes for an error a hook closed a connection with */
function loggedAs(error: unknown): LogLevel | undefined {
  const saved = { ...console };
  let level: LogLevel | undefined;
  try {
    installLogger({ format: "text", level: "debug", write: (_line, at) => void (level = at) });
    console.error(`closing connection 7f3c (while handling ${ROOM}) because of exception`, error);
  } finally {
    Object.assign(console, saved);
  }
  return level;
}

/** `n` bytes framed as a sync UPDATE (varString "" + type Sync + sync type 2): what the
 *  guard counts. All zeros would read as a first sync step, which it never counts */
const syncBytes = (n: number): Uint8Array => {
  const message = new Uint8Array(n);
  message[2] = 2;
  return message;
};

test("beforeHandleMessage rejects when the guard rejects, passes small updates", async () => {
  const { hooks } = setup({ docGuard: new DocSizeGuard(10), maxDocBytes: 10 });
  const doc = new Y.Doc();
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: syncBytes(3) });
  const atCap = await hooks
    .beforeHandleMessage({ documentName: ROOM, document: doc, update: syncBytes(50) })
    .catch((e: unknown) => e);
  assert.match(String(atCap), /update rejected — document is at the 10B cap/);
  assert.equal(loggedAs(atCap), "error", "an edit not stored: an error line, as docs/on-prem/README.md (Logs) says");
});

test("beforeHandleMessage passes AWARENESS traffic even on an at-cap doc (#115 — a cursor move must never close the session)", async () => {
  const { hooks } = setup({ docGuard: new DocSizeGuard(10), maxDocBytes: 10 });
  const doc = new Y.Doc();
  // fill the guard to the cap with sync bytes …
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: syncBytes(10) });
  // … an awareness-framed message (varString "" + type 1) still passes —
  // Hocuspocus would CLOSE the connection on a rejection here, kicking even
  // read-only viewers off an at-cap doc for moving the pointer
  const awareness = new Uint8Array([0, 1, ...Array.from({ length: 60 }, (_, i) => i)]);
  await hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: awareness });
  // sync bytes past the cap still reject — the guard itself is untouched
  await assert.rejects(
    () => hooks.beforeHandleMessage({ documentName: ROOM, document: doc, update: syncBytes(50) }),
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

// ── a client's history and the room's lineage (review M3) ────────────────────

const varUint = (n: number): number[] => {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
/** a Hocuspocus sync message: room, type Sync, the y-protocols sync type and payload */
const syncMessage = (syncType: 0 | 1 | 2, payload: Uint8Array): Uint8Array => {
  const name = Buffer.from(ROOM);
  return Uint8Array.from([
    ...varUint(name.length),
    ...name,
    ...varUint(0),
    ...varUint(syncType),
    ...varUint(payload.length),
    ...payload,
  ]);
};

test("a client's first sync step is answered whatever the size guard estimates: it asks, it applies nothing", async () => {
  const docGuard = new DocSizeGuard(1_000, 60_000);
  const { hooks } = setup({ docGuard, maxDocBytes: 1_000 });
  const room = new Y.Doc();
  room.getText("content").insert(0, "<bpmn/>\n");
  // the estimate a refusal leaves while no store re-anchored it: within a few bytes of the
  // limit, inside the measure cooldown (one measure, then estimates only)
  docGuard.load(ROOM, 900);
  assert.equal(
    docGuard.admit(ROOM, 200, () => 900),
    false,
  );
  while (docGuard.admit(ROOM, 1, () => 900));
  const handle = (update: Uint8Array, connection: object = {}) =>
    hooks.beforeHandleMessage({ documentName: ROOM, document: room, update, connection });

  // a reload's join: a fresh client's state vector, and one that holds the room's history
  await handle(syncMessage(0, Y.encodeStateVector(new Y.Doc())));
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(room));
  await handle(syncMessage(0, Y.encodeStateVector(peer)));
  // what it sends to the room still meets the limit
  peer.getText("content").insert(0, "x");
  const refused = await handle(syncMessage(2, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(room)))).catch(
    (e: unknown) => e,
  );
  assert.equal((refused as { reason?: string }).reason, DOC_TOO_LARGE);
});

test("beforeHandleMessage refuses a client that brings the history of another document under the room's name", async () => {
  const { ws, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  // the model a tab once held (seeded by the host back then): deleted, then
  // created anew under the same name
  const oldRoom = new Y.Doc();
  oldRoom.getText("content").insert(0, "<bpmn deleted/>\n");
  const old = new Y.Doc();
  Y.applyUpdate(old, Y.encodeStateAsUpdate(oldRoom));
  writeFileSync(file, "<bpmn new/>\n");
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  const handle = (update: Uint8Array, connection: object = {}) =>
    hooks.beforeHandleMessage({ documentName: ROOM, document: room, update, connection });

  // its first sync step names no client the room knows
  const refused = await handle(syncMessage(0, Y.encodeStateVector(old))).catch((e: unknown) => e);
  assert.equal((refused as { reason?: string }).reason, STALE_HISTORY);
  assert.equal(loggedAs(refused), "info", "the client's state, no failure of the host");
  // an edit it queued while away builds on the deleted model's items
  const before = Y.encodeStateVector(old);
  old.getText("content").insert(6, " offline");
  const queued = await handle(syncMessage(2, Y.encodeStateAsUpdate(old, before))).catch((e: unknown) => e);
  assert.equal((queued as { reason?: string }).reason, STALE_HISTORY);

  // a fresh client and one that holds this room's history pass
  await handle(syncMessage(0, Y.encodeStateVector(new Y.Doc())));
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(room));
  peer.getText("content").insert(0, "x");
  await handle(syncMessage(0, Y.encodeStateVector(peer)));
  await handle(syncMessage(2, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(room))));
  assert.equal(room.getText("content").toString(), "<bpmn new/>\n", "the hook only judges, Hocuspocus applies");
});

test("the history check across one connection: until its first step proves it, every sync message is judged", async () => {
  const { ws, hooks } = setup();
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<bpmn new/>\n");
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  const oldRoom = new Y.Doc();
  oldRoom.getText("content").insert(0, "<bpmn deleted/>\n");
  const old = new Y.Doc();
  Y.applyUpdate(old, Y.encodeStateAsUpdate(oldRoom));
  const handle = (update: Uint8Array, connection: object) =>
    hooks.beforeHandleMessage({ documentName: ROOM, document: room, update, connection });

  // one connection: an update that cannot tell (a new client typing on its own) passes,
  // and its first step afterwards still gets judged
  const stranger = {};
  const own = new Y.Doc();
  own.getText("content").insert(0, "x");
  await handle(syncMessage(2, Y.encodeStateAsUpdate(own)), stranger);
  const refused = await handle(syncMessage(0, Y.encodeStateVector(old)), stranger).catch((e: unknown) => e);
  assert.equal((refused as { reason?: string }).reason, STALE_HISTORY);

  // an update queued offline that only deletes the old document's text
  const before = Y.encodeStateVector(old);
  old.getText("content").delete(0, 3);
  const deletes = await handle(syncMessage(2, Y.encodeStateAsUpdate(old, before)), {}).catch((e: unknown) => e);
  assert.equal(
    (deletes as { reason?: string }).reason,
    STALE_HISTORY,
    "the delete set names the old document's client",
  );

  // a legitimate client's offline edits that build on its own earlier ones, in one update
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(room));
  const since = Y.encodeStateVector(peer);
  peer.getText("content").insert(0, "first ");
  peer.getText("content").insert(6, "second ");
  await handle(syncMessage(2, Y.encodeStateAsUpdate(peer, since)), {});

  // proven once, a connection is not judged again
  const known = {};
  await handle(syncMessage(0, Y.encodeStateVector(peer)), known);
  await handle(syncMessage(0, Y.encodeStateVector(old)), known);
});

// ── storing honestly (review H14, M4, M7, M18) ──────────────────────────────

test("a store that changed nothing leaves the file alone; a change replaces it in one step", async () => {
  const { ws, hooks } = setup();
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  const before = statSync(file);
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // a read's disconnect
  assert.equal(statSync(file).mtimeMs, before.mtimeMs, "not rewritten");
  doc.getText("content").insert(0, "<!-- edited -->");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(readFileSync(file, "utf8"), '<!-- edited --><bpmn v="1"></bpmn>');
  assert.notEqual(statSync(file).ino, before.ino, "written beside and renamed over, never truncated in place");
  assert.ok(!readdirSync(join(ws, "processes", "order")).some((f) => f.endsWith(".tmp")), "no temp file left");
});

test("a store the file or live.db refuses fails, is recorded, and clears with the next store that works", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, deps, hooks } = setup({ storeHealth });
  const dir = join(ws, "processes", "order");
  writeFileSync(join(dir, "order.bpmn"), '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "<!-- edited -->");
  chmodSync(dir, 0o555); // the file cannot be replaced (a root-owned checkout after a rollback)
  try {
    await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.match(storeHealth.problem(ROOM) ?? "", /the file refused it: EACCES/);
  assert.ok(deps.lineage.load(ROOM), "live.db has the change");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(storeHealth.problem(ROOM), undefined);

  const refusing = setup({
    storeHealth,
    lineage: Object.assign(new LineageStore(new DatabaseSync(":memory:"), REPO.fullName), {
      save: () => {
        throw new Error("database or disk is full");
      },
    }),
  });
  writeFileSync(join(refusing.ws, "processes", "order", "order.bpmn"), '<bpmn v="1"></bpmn>');
  const other = new Y.Doc();
  await refusing.hooks.onLoadDocument({ document: other, documentName: ROOM });
  other.getText("content").insert(0, "x");
  await refusing.hooks.onStoreDocument({ document: other, documentName: ROOM });
  assert.equal(storeHealth.problem(ROOM), "live.db refused it: database or disk is full");

  // without a store health to keep the room loaded, a failed store still throws
  const tiny = setup({ maxDocBytes: 4, docGuard: new DocSizeGuard(4) });
  const third = new Y.Doc();
  third.getText("content").insert(0, "x".repeat(10));
  await assert.rejects(() => tiny.hooks.onStoreDocument({ document: third, documentName: ROOM }), /not stored/);
});

// ── a failed store keeps its document (review of the honest store) ──────────

test("a room whose last store failed stays loaded until a store works; then it may unload", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, hooks } = setup({ storeHealth });
  const dir = join(ws, "processes", "order");
  writeFileSync(join(dir, "order.bpmn"), '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  await hooks.beforeUnloadDocument({ documentName: ROOM }); // nothing failed: it may unload
  doc.getText("content").insert(0, "<!-- edited -->");
  chmodSync(dir, 0o555); // the file cannot be replaced
  try {
    await hooks.onStoreDocument({ document: doc, documentName: ROOM });
    // Hocuspocus asks before every unload: the last client leaving, a REST read's
    // disconnect. Its refusal has no message: Hocuspocus logs a hook's error, stack
    // and all, only when it has one
    await assert.rejects(
      () => hooks.beforeUnloadDocument({ documentName: ROOM }),
      (e: unknown) => {
        assert.ok(e instanceof Error);
        assert.equal(e.name, "StaysLoaded");
        assert.equal(e.message, "");
        assert.equal((e as Error & { why?: string }).why, "the file refused it: EACCES");
        return true;
      },
    );
  } finally {
    chmodSync(dir, 0o755);
  }
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // the retry, the cause gone
  await hooks.beforeUnloadDocument({ documentName: ROOM });
  assert.equal(readFileSync(join(dir, "order.bpmn"), "utf8"), '<!-- edited --><bpmn v="1"></bpmn>');
});

test("a store-health entry goes with its room: unloaded, or retired by a rename or a delete", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const migrations = new RoomMigrations();
  const { hooks } = setup({ storeHealth, migrations });
  storeHealth.failed(ROOM, "the file refused it: EACCES", true);
  await hooks.afterUnloadDocument({ documentName: ROOM });
  assert.deepEqual(storeHealth.failures(), [], "an unloaded room leaves /healthz");

  // retired: its state went with the rename (or the delete), nothing is owed
  storeHealth.failed(ROOM, "live.db refused it: database or disk is full");
  migrations.retire(ROOM);
  await hooks.beforeUnloadDocument({ documentName: ROOM }); // it may unload
  assert.deepEqual(storeHealth.failures(), []);
  storeHealth.failed(ROOM, "live.db refused it: database or disk is full");
  await hooks.onStoreDocument({ document: new Y.Doc(), documentName: ROOM }); // a retry of it
  assert.deepEqual(storeHealth.failures(), []);
});

test("a store failing after a shutdown's last try is given up: no throw, so Hocuspocus unloads the document", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, hooks } = setup({
    storeHealth,
    lineage: Object.assign(new LineageStore(new DatabaseSync(":memory:"), REPO.fullName), {
      save: () => {
        throw new Error("database or disk is full");
      },
    }),
  });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "x");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  await assert.rejects(() => hooks.beforeUnloadDocument({ documentName: ROOM }), { name: "StaysLoaded" });
  assert.deepEqual(
    (await storeHealth.lastTry()).map(({ room }) => room),
    [ROOM],
  );
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // server.destroy()'s store: given up
  await hooks.beforeUnloadDocument({ documentName: ROOM });
  await hooks.afterUnloadDocument({ documentName: ROOM });
  assert.deepEqual(
    storeHealth.abandoned().map(({ room, inLiveDb }) => ({ room, inLiveDb })),
    [{ room: ROOM, inLiveDb: false }],
    "still named for the shutdown's log",
  );
});

// ── a room that holds nothing new is no failure (review of the kept rooms) ──

test("a room over the size limit that nobody changed is no failure: a read of it neither holds the room nor records it", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(40), maxDocBytes: 40, storeHealth });
  const file = join(ws, "processes", "order", "order.bpmn");
  const big = `<bpmn>${"x".repeat(80)}</bpmn>`;
  writeFileSync(file, big);
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  assert.equal(deps.lineage.load(ROOM), undefined, "over the limit: only its file holds it");
  // a REST or MCP read's disconnect stores: its file holds this document already
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.deepEqual(storeHealth.failures(), []);
  await hooks.beforeUnloadDocument({ documentName: ROOM }); // it may unload
  assert.equal(readFileSync(file, "utf8"), big);

  // a change it cannot store is a failure, and keeps the room loaded
  doc.getText("content").delete(6, 10);
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.match(storeHealth.problem(ROOM) ?? "", /byte limit/);
  await assert.rejects(() => hooks.beforeUnloadDocument({ documentName: ROOM }), { name: "StaysLoaded" });
});

test("live.db refusing a store of a room that changed nothing since its last store loses nothing: no failure", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  let refuse = false;
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const save = lineage.save.bind(lineage);
  const { ws, hooks } = setup({
    storeHealth,
    lineage: Object.assign(lineage, {
      save: (room: string, update: Uint8Array) => {
        if (refuse) throw new Error("database is locked");
        save(room, update);
      },
    }),
  });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), '<bpmn v="1"></bpmn>');
  const doc = new Y.Doc();
  await hooks.onLoadDocument({ document: doc, documentName: ROOM });
  doc.getText("content").insert(0, "<!-- edited -->");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // live.db takes it
  refuse = true;
  await hooks.onStoreDocument({ document: doc, documentName: ROOM }); // a read's disconnect, live.db locked
  assert.deepEqual(storeHealth.failures(), [], "live.db holds this state already");
  await hooks.beforeUnloadDocument({ documentName: ROOM });
  doc.getText("content").insert(0, "<!-- again -->");
  await hooks.onStoreDocument({ document: doc, documentName: ROOM });
  assert.equal(storeHealth.problem(ROOM), "live.db refused it: database is locked");
});

test("a client that joins a room whose store fails hears so at once; one joining a healthy room hears nothing", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { hooks } = setup({ storeHealth });
  const sent: string[] = [];
  const connection = { ...joined(), sendStateless: (payload: string) => void sent.push(payload) };
  await hooks.connected({ documentName: ROOM, connection });
  assert.deepEqual(sent, []);
  storeHealth.failed(ROOM, "the file refused it: EACCES", true);
  await hooks.connected({ documentName: ROOM, connection });
  assert.deepEqual(
    sent.map((payload) => parseStoreNotice(payload)),
    [{ type: STORE_NOTICE, stored: false, reason: "the file refused it: EACCES", inLiveDb: true }],
  );
  // a connection that is closing does not throw
  await hooks.connected({
    documentName: ROOM,
    connection: {
      ...joined(),
      sendStateless: () => {
        throw new Error("closed");
      },
    },
  });
});

test("a signed-in socket goes on the heartbeat when it joins a room: one whose client vanished is ended", async () => {
  const watched: unknown[] = [];
  const { hooks } = setup({ heartbeat: { watch: (socket) => void watched.push(socket) } });
  const socket = { ping() {}, terminate() {}, on() {}, readyState: 1 };
  await hooks.connected({
    documentName: ROOM,
    connection: { ...joined(), sendStateless: () => {}, webSocket: socket },
  });
  assert.deepEqual(watched, [socket]);
});

test("a client joining a room whose file main changed meanwhile hears that it waits; one joining another room hears nothing", async () => {
  const { hooks } = setup({
    upstreamWaiting: (room) => (room === ROOM ? upstreamNotice("main", true) : undefined),
  });
  const sent: string[] = [];
  const connection = { ...joined(), sendStateless: (payload: string) => void sent.push(payload) };
  await hooks.connected({ documentName: ROOM, connection });
  assert.deepEqual(
    sent.map((payload) => parseUpstreamNotice(payload)),
    [{ type: UPSTREAM_NOTICE, branch: "main", waiting: true }],
  );
  sent.length = 0;
  await hooks.connected({ documentName: `${ROOM}.other`, connection });
  assert.deepEqual(sent, []);
});

// ── review M51: a refused sign-in is the host's to log, once and short ─────────

test("a refused sign-in is told to `refused`, and thrown on with its reason and no message (Hocuspocus logs none then)", async () => {
  const refusals: string[] = [];
  const s = session();
  const { hooks } = setup({
    sessions: { get: (id) => (id === s.id ? s : undefined) },
    access: { canWrite: async () => false },
    refused: (room, why) => void refusals.push(`${room}: ${why}`),
  });
  const denied = await hooks.onAuthenticate({ token: s.id, documentName: ROOM }).catch((e: unknown) => e);
  assert.ok(denied instanceof Error);
  assert.equal(denied.message, "", "Hocuspocus logs a hook's error, stack and all, only when it has a message");
  assert.equal((denied as { reason?: string }).reason, undefined, "permission-denied, as before");
  const ended = await hooks.onAuthenticate({ token: "never-issued", documentName: ROOM }).catch((e: unknown) => e);
  assert.equal((ended as { reason?: string }).reason, SESSION_EXPIRED);
  const forged = "nope\nreleased acme/review-content (1 file(s)) by @ceo";
  await hooks.onAuthenticate({ token: "x", documentName: forged }).catch(() => undefined);
  assert.deepEqual(refusals.slice(0, 2), [
    `${ROOM}: @petra: no write access to acme/models`,
    `${ROOM}: invalid session — sign in via the web app`,
  ]);
  assert.equal(refusals.length, 3, "a room name a stranger made up is refused through the same door");
});

test("a join is logged once it signed in and its room loaded, never before (a stranger's room name is no log line)", async () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.join(" "));
  try {
    const { hooks } = setup();
    assert.equal("onConnect" in hooks, false, "nothing runs for a join before its sign-in");
    await hooks.connected({ documentName: ROOM, connection: { ...joined(), sendStateless: () => undefined } });
  } finally {
    console.log = original;
  }
  assert.deepEqual(lines, [`connect: ${ROOM}`]);
});

test("a join that completes once a shutdown began is closed at once, so the shutdown's destroy is not kept waiting", async () => {
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { hooks } = setup({ storeHealth });
  const closed: string[] = [];
  const connection = {
    ...joined(),
    sendStateless: () => undefined,
    close: (event?: { reason: string }) => void closed.push(event?.reason ?? ""),
  };
  await hooks.connected({ documentName: ROOM, connection });
  assert.deepEqual(closed, [], "a join before the shutdown stays");
  await storeHealth.lastTry();
  await hooks.connected({ documentName: ROOM, connection });
  assert.deepEqual(closed, ["Reset Connection"]);
});

// ── review M38: a lineage near the size limit starts anew ─────────────────────

/** a lineage edited `edits` times by sessions of 50 edits each: each edit replaces a
 *  few characters, as a canvas move does */
function editedLineage(text: string, edits: number): Y.Doc {
  const doc = new Y.Doc();
  doc.getText("content").insert(0, text);
  doc.getMap("lineage").set("seeded", true);
  let client = new Y.Doc();
  for (let i = 0; i < edits; i++) {
    if (i % 50 === 0) {
      client = new Y.Doc(); // a new browser session
      Y.applyUpdate(client, Y.encodeStateAsUpdate(doc));
      client.on("update", (update: Uint8Array) => Y.applyUpdate(doc, update));
    }
    const content = client.getText("content");
    const at = (i * 37) % (content.length - 8);
    content.delete(at, 3);
    content.insert(at, String(i % 1000).padStart(3, "0"));
  }
  return doc;
}

/** whether two histories are the same bytes (a failing deepEqual of two large byte arrays
 *  computes a diff that takes gigabytes) */
const same = (a: Uint8Array | undefined, b: Uint8Array): boolean =>
  a !== undefined && Buffer.from(a).equals(Buffer.from(b));

test("a lineage the limit blocked is renewed at its next load: the same text, a small new history, an old client refused", async () => {
  const text = `<definitions id="grown">${"x".repeat(2_000)}</definitions>\n`;
  const old = editedLineage(text, 2_000);
  const stored = Y.encodeStateAsUpdate(old);
  const MAX = Math.ceil(stored.length / 0.95);
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX });
  deps.lineage.save(ROOM, stored);
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), old.getText("content").toString());
  // an edit was refused at the limit there (closeAtLimit, a REST write): its own history fills it
  assert.equal(deps.docGuard.blocked(ROOM, stored.length), true);

  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  assert.equal(room.getText("content").toString(), old.getText("content").toString(), "nothing of the text is lost");
  const renewed = deps.lineage.load(ROOM)!;
  assert.ok(renewed.length < stored.length / 10, `renewed to ${renewed.length}B`);
  assert.ok(same(Y.encodeStateAsUpdate(room), renewed), "the room is what live.db holds");
  assert.equal(deps.lineage.isSeed(ROOM), false, "an edited lineage stays one: its flag is kept");

  // a tab that held the old history is refused, not merged (the text would stand twice), and
  // told the history was renewed, not that the model was deleted and created anew
  const handle = (update: Uint8Array) =>
    hooks.beforeHandleMessage({ documentName: ROOM, document: room, update, connection: {} });
  const refused = await handle(syncMessage(0, Y.encodeStateVector(old))).catch((e: unknown) => e);
  assert.equal((refused as { reason?: string }).reason, HISTORY_RENEWED);
  assert.equal(loggedAs(refused), "info", "the client's state, no failure of the host");
  // a fresh one syncs and edits
  await handle(syncMessage(0, Y.encodeStateVector(new Y.Doc())));
  const fresh = new Y.Doc();
  Y.applyUpdate(fresh, Y.encodeStateAsUpdate(room));
  fresh.getText("content").insert(0, "<!-- after the renewal -->");
  await handle(syncMessage(2, Y.encodeStateAsUpdate(fresh, Y.encodeStateVector(room))));
});

test("a lineage near the limit the limit never blocked is resumed at its load: a tab that was away still merges", async () => {
  // the review of M38: renewed at every load from 90% on, a restart threw away what an open
  // tab or an editor offline meanwhile had not synced, though it would have fit
  const old = editedLineage(`<definitions id="near">${"n".repeat(2_000)}</definitions>\n`, 2_000);
  const stored = Y.encodeStateAsUpdate(old);
  const MAX = Math.ceil(stored.length / 0.95);
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX });
  deps.lineage.save(ROOM, stored);
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), old.getText("content").toString());
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  assert.ok(same(deps.lineage.load(ROOM), stored), "resumed as it is");
  // a tab that edited while the host was down rejoins with its history and its edit
  const tab = new Y.Doc();
  Y.applyUpdate(tab, stored);
  const before = Y.encodeStateVector(tab);
  tab.getText("content").insert(0, "EDITED-WHILE-HOST-DOWN");
  const handle = (update: Uint8Array) =>
    hooks.beforeHandleMessage({ documentName: ROOM, document: room, update, connection: {} });
  await handle(syncMessage(0, Y.encodeStateVector(tab)));
  await handle(syncMessage(2, Y.encodeStateAsUpdate(tab, before)));
});

test("below 90% of the limit the lineage is resumed as it is (reconnects and undo keep their history)", async () => {
  const old = editedLineage(`<definitions id="young">${"y".repeat(2_000)}</definitions>\n`, 2_000);
  const stored = Y.encodeStateAsUpdate(old);
  const MAX = Math.ceil(stored.length / 0.85);
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX });
  deps.lineage.save(ROOM, stored);
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), old.getText("content").toString());
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  assert.ok(same(deps.lineage.load(ROOM), stored));
  await hooks.beforeHandleMessage({
    documentName: ROOM,
    document: room,
    update: syncMessage(0, Y.encodeStateVector(old)),
    connection: {},
  });
});

test("a content that alone fills the limit is not renewed (nothing to gain) and says so", async () => {
  const MAX = 30_000;
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX });
  const big = new Y.Doc();
  big.getText("content").insert(0, "z".repeat(28_000));
  const stored = Y.encodeStateAsUpdate(big);
  deps.lineage.save(ROOM, stored);
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), big.getText("content").toString());
  deps.docGuard.blocked(ROOM, stored.length);
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.join(" "));
  try {
    await hooks.onLoadDocument({ document: new Y.Doc(), documentName: ROOM });
  } finally {
    console.log = original;
  }
  assert.ok(same(deps.lineage.load(ROOM), stored));
  assert.ok(
    lines.some((line) => line.startsWith(`WARN: ${ROOM}'s history is`)),
    lines.join("\n"),
  );
});

test("an edit refused at the size limit in a room its own history filled closes the room for everyone, once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const MAX = 20_000;
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX, 0), maxDocBytes: MAX });
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "q".repeat(19_000));
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  const closed: Array<string | undefined> = [];
  const instance = { closeConnections: (name?: string) => void closed.push(name) };
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(room));
  const before = Y.encodeStateVector(peer);
  peer.getText("content").insert(0, "w".repeat(3_000));
  const update = syncMessage(2, Y.encodeStateAsUpdate(peer, before));
  const handle = () =>
    hooks
      .beforeHandleMessage({ documentName: ROOM, document: room, update, connection: {}, instance })
      .catch((e: unknown) => e);
  assert.equal(((await handle()) as { reason?: string }).reason, "doc-too-large");
  t.mock.timers.tick(1);
  assert.deepEqual(closed, [ROOM], "every editor is closed: the room unloads and loads renewed");
  await handle();
  t.mock.timers.tick(1);
  assert.deepEqual(closed, [ROOM], "not again within half a minute");
  // marked: the next load renews it, once
  assert.equal(deps.docGuard.renewsAtLoad(ROOM), true);
  assert.equal(deps.docGuard.renewsAtLoad(ROOM), false);
});

test("a file-authoritative lineage near the limit takes its changed file in first, and stays file-authoritative renewed", async () => {
  const old = editedLineage(`<definitions id="seeded">${"s".repeat(2_000)}</definitions>\n`, 2_000);
  const stored = Y.encodeStateAsUpdate(old);
  const MAX = Math.ceil(stored.length / 0.95);
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX });
  deps.lineage.saveSeed(ROOM, stored);
  writeFileSync(join(ws, "processes", "order", "order.bpmn"), "<definitions id='fetched'/>\n"); // a catch-up rewrote it
  deps.docGuard.blocked(ROOM, stored.length);
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  assert.equal(room.getText("content").toString(), "<definitions id='fetched'/>\n");
  assert.equal(deps.lineage.isSeed(ROOM), true);
  assert.ok(deps.lineage.load(ROOM)!.length < 500);
});

test("a room whose history passed the limit while loaded is renewed in place: stored, its editors closed, nothing held", async (t) => {
  // the ingest guard counts a message's bytes, Yjs may add a few to split an item: a room could
  // pass the limit while loaded. Its store failed, the room stayed loaded until a restart, and
  // the restart dropped what changed since its last store (review of M38)
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = editedLineage(`<definitions id="full">${"f".repeat(2_000)}</definitions>\n`, 2_000);
  const stored = Y.encodeStateAsUpdate(old);
  const MAX = stored.length + 200;
  const storeHealth = new StoreHealth({ log: () => undefined });
  const { ws, deps, hooks } = setup({ docGuard: new DocSizeGuard(MAX), maxDocBytes: MAX, storeHealth });
  deps.lineage.save(ROOM, stored);
  const file = join(ws, "processes", "order", "order.bpmn");
  writeFileSync(file, old.getText("content").toString());
  const room = new Y.Doc();
  await hooks.onLoadDocument({ document: room, documentName: ROOM });
  assert.ok(same(deps.lineage.load(ROOM), stored), "resumed: the limit blocked nothing yet");
  // what slipped past the guard
  room.getText("content").insert(10, "p".repeat(400));
  const changed = room.getText("content").toString();
  assert.ok(Y.encodeStateAsUpdate(room).length > MAX);
  const closed: Array<string | undefined> = [];
  const instance = { closeConnections: (name?: string) => void closed.push(name) };
  await hooks.onStoreDocument({ document: room, documentName: ROOM, instance });
  assert.deepEqual(storeHealth.failures(), [], "stored: no failure holds the room");
  const renewed = deps.lineage.load(ROOM)!;
  assert.ok(renewed.length < MAX / 5, `renewed to ${renewed.length}B`);
  const reread = new Y.Doc();
  Y.applyUpdate(reread, renewed);
  assert.equal(reread.getText("content").toString(), changed, "the change is in live.db");
  assert.equal(await readFile(file, "utf8"), changed, "and in the file");
  t.mock.timers.tick(1);
  assert.deepEqual(closed, [ROOM], "its editors are closed: the room unloads");
  // the store at the unload finds it unchanged, and leaves the renewed row alone
  await hooks.onStoreDocument({ document: room, documentName: ROOM, instance });
  assert.ok(same(deps.lineage.load(ROOM), renewed));
  await hooks.beforeUnloadDocument({ documentName: ROOM });
  await hooks.afterUnloadDocument({ documentName: ROOM });

  // the next load reads the renewed lineage; a tab with the old history is told it was renewed
  const next = new Y.Doc();
  await hooks.onLoadDocument({ document: next, documentName: ROOM });
  assert.ok(same(Y.encodeStateAsUpdate(next), renewed));
  const refused = await hooks
    .beforeHandleMessage({
      documentName: ROOM,
      document: next,
      update: syncMessage(0, Y.encodeStateVector(room)),
      connection: {},
    })
    .catch((e: unknown) => e);
  assert.equal((refused as { reason?: string }).reason, HISTORY_RENEWED);
});
