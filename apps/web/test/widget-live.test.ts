/**
 * tryLive (src/mcp-app/core/live.ts) against a fake session: the progressive
 * upgrade must resolve undefined on every failure path and hand out exactly
 * one death per established session.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SESSION_EXPIRED } from "@designiq/contracts/live";
import type { AwarenessPeer } from "@designiq/live-client";
import * as Y from "yjs";

import type { LiveEngine } from "../src/mcp-app/core/engine.ts";
import type { LiveHooks } from "../src/mcp-app/core/lifecycle.ts";
import { type LiveDeps, type LiveSessionLike, peerLabels, tryLive } from "../src/mcp-app/core/live.ts";
import { fakeEngine, tick } from "./fakes.ts";

function fakeSession() {
  const doc = new Y.Doc();
  const content = doc.getText("content");
  content.insert(0, "v1");
  const synced: Array<() => void> = [];
  const disconnected: Array<() => void> = [];
  const closed: Array<() => void> = [];
  let authFailed: ((reason: string) => void) | undefined;
  let token: (() => string) | string = "";
  const s = {
    destroyed: 0,
    reauths: 0,
    /** the credential the session signs in with now */
    token: () => (typeof token === "function" ? token() : token),
    users: [] as Array<{ name: string; color: string }>,
    published: [] as unknown[],
    peers: undefined as ((peers: AwarenessPeer[]) => void) | undefined,
    session: {
      doc,
      content,
      awareness: { on: () => {}, off: () => {} } as unknown as LiveSessionLike["awareness"],
      setUser: (user: { name: string; color: string }) => void s.users.push(user),
      setCanvasPresence: (p: unknown) => void s.published.push(p),
      onAwarenessStates: (cb: (peers: AwarenessPeer[]) => void) => {
        s.peers = cb;
        return () => {};
      },
      onSynced: (cb: () => void) => {
        synced.push(cb);
        return () => {};
      },
      onDisconnect: (cb: () => void) => {
        disconnected.push(cb);
        return () => {};
      },
      onDocClose: (cb: (reason: string) => void) => {
        closed.push(() => cb(""));
        return () => {};
      },
      destroy: () => {
        s.destroyed++;
      },
      reauthenticate: () => {
        s.reauths++;
      },
    } satisfies LiveSessionLike,
    sync: () => synced.forEach((cb) => cb()),
    drop: () => disconnected.forEach((cb) => cb()),
    close: () => closed.forEach((cb) => cb()),
    failAuth: (reason = "permission-denied") => authFailed?.(reason),
    open: (opts: { token: (() => string) | string; onAuthenticationFailed?: (reason: string) => void }) => {
      authFailed = opts.onAuthenticationFailed;
      token = opts.token;
      return s.session;
    },
  };
  return s;
}

function hooks(o: { beforeBind?: () => Promise<boolean> } = {}) {
  const h = {
    deaths: 0,
    conflicts: [] as string[],
    hooks: {
      onConflict: (m: string) => void h.conflicts.push(m),
      onImportError: () => {},
      beforeBind: o.beforeBind ?? (async () => true),
      onDead: () => {
        h.deaths++;
      },
    } satisfies LiveHooks,
  };
  return h;
}

const TICKET = { ticket: "t", url: "ws://live.test", room: "acme/models/processes/a.owm", expiresInSeconds: 60 };
const deps = (s: ReturnType<typeof fakeSession>, over: Partial<LiveDeps> = {}): LiveDeps => ({
  mint: async () => TICKET,
  open: s.open as never,
  syncTimeoutMs: 30,
  ...over,
});
const liveEngine = (): LiveEngine & ReturnType<typeof fakeEngine> =>
  fakeEngine() as LiveEngine & ReturnType<typeof fakeEngine>;

test("mint rejects → undefined, the session is never opened", async () => {
  const s = fakeSession();
  let opened = 0;
  const out = await tryLive(
    {
      mint: async () => {
        throw new Error("Tool mint_ws_ticket not found");
      },
      open: () => {
        opened++;
        return s.session;
      },
    },
    liveEngine(),
    hooks().hooks,
  );
  assert.equal(out, undefined);
  assert.equal(opened, 0);
});

test("the ticket's user is announced on the session (the web roster shows the widget's human)", async () => {
  const s = fakeSession();
  const user = { name: "Petra Muster", color: "#fa8100" };
  const p = tryLive(deps(s, { mint: async () => ({ ...TICKET, user }) }), liveEngine(), hooks().hooks);
  await tick(1);
  s.sync();
  assert.ok(await p);
  assert.deepEqual(s.users, [user]);

  // an older Live Host mints no user — stay anonymous, never throw
  const s2 = fakeSession();
  const p2 = tryLive(deps(s2), liveEngine(), hooks().hooks);
  await tick(1);
  s2.sync();
  assert.ok(await p2);
  assert.deepEqual(s2.users, []);
});

test("the engine is bound WITH a presence surface riding the session's awareness", async () => {
  const s = fakeSession();
  const engine = liveEngine();
  const notices: Array<string | null> = [];
  const h = hooks();
  const p = tryLive(deps(s), engine, { ...h.hooks, onUnrenderable: (message) => void notices.push(message) });
  await tick(1);
  s.sync();
  assert.ok(await p);
  assert.equal(engine.bound?.sync?.awareness, s.session.awareness, "the binding sees who leaves the room (#296)");
  engine.bound?.sync?.onUnrenderable?.("cannot render");
  engine.bound?.sync?.onUnrenderable?.(null);
  assert.deepEqual(notices, ["cannot render", null], "its notice reaches the lifecycle (#296)");
  const presence = engine.bound?.presence;
  assert.ok(presence, "bindLive received the presence surface");
  presence.setLocal({ cursor: { x: 1, y: 2 }, selection: ["Task_1"] });
  assert.deepEqual(s.published, [{ cursor: { x: 1, y: 2 }, selection: ["Task_1"] }]);
  const seen: unknown[][] = [];
  presence.onRemote((peers) => void seen.push(peers));
  // peers without a user field have not announced themselves — filtered
  s.peers?.([
    { clientId: 1, user: { name: "petra", color: "#fff" }, canvas: { cursor: null, selection: [] } },
    { clientId: 2, canvas: { cursor: null, selection: [] } },
  ]);
  assert.equal(seen.length, 1);
  assert.deepEqual(
    seen[0]!.map((p) => (p as { clientId: number }).clientId),
    [1],
  );
});

test("no sync within the timeout → undefined and the session is destroyed", async () => {
  const s = fakeSession();
  const out = await tryLive(deps(s), liveEngine(), hooks().hooks);
  assert.equal(out, undefined);
  assert.equal(s.destroyed, 1);
});

test("sync, then beforeBind refuses → undefined; a drop DURING the flush aborts too", async () => {
  const s = fakeSession();
  const p = tryLive(deps(s), liveEngine(), hooks({ beforeBind: async () => false }).hooks);
  await tick(1); // the mint resolves first — only then is the session opened
  s.sync();
  assert.equal(await p, undefined);
  assert.equal(s.destroyed, 1);

  const s2 = fakeSession();
  const h = hooks({
    beforeBind: async () => {
      s2.drop();
      return true;
    },
  });
  const p2 = tryLive(deps(s2), liveEngine(), h.hooks);
  await tick(1);
  s2.sync();
  assert.equal(await p2, undefined);
  assert.equal(h.deaths, 0, "a pre-establish break is an abort, not a death");
});

test("happy path: the engine is bound after the flush; deaths fire once; destroy is silent", async () => {
  const s = fakeSession();
  const engine = liveEngine();
  const h = hooks();
  const p = tryLive(deps(s), engine, h.hooks);
  await tick(1); // the mint resolves first — only then is the session opened
  s.sync();
  const handle = await p;
  assert.ok(handle);
  assert.ok(engine.bound, "bindLive received the session's hooks");
  assert.equal(handle.snapshot(), "v1");
  engine.bound?.onConflict("overlap");
  assert.deepEqual(h.conflicts, ["overlap"]);
  // a second sync (the provider re-syncing) never re-binds
  s.sync();
  await tick(5);
  // any drop after establish IS the death — exactly once
  s.drop();
  s.drop();
  s.close();
  assert.equal(h.deaths, 1);
  // a deliberate teardown unbinds and never reports a death
  const s3 = fakeSession();
  const e3 = liveEngine();
  const h3 = hooks();
  const p3 = tryLive(deps(s3), e3, h3.hooks);
  await tick(1);
  s3.sync();
  const handle3 = await p3;
  handle3!.destroy();
  assert.equal(e3.unbound, 1);
  assert.equal(s3.destroyed, 1);
  s3.drop();
  assert.equal(h3.deaths, 0);
});

test("authentication failure: before establish → undefined; after → one death", async () => {
  const s = fakeSession();
  const p = tryLive(deps(s), liveEngine(), hooks().hooks);
  await tick(1);
  s.failAuth();
  assert.equal(await p, undefined);

  const s2 = fakeSession();
  const h = hooks();
  const p2 = tryLive(deps(s2), liveEngine(), h.hooks);
  await tick(1);
  s2.sync();
  await p2;
  s2.failAuth();
  s2.failAuth();
  assert.equal(h.deaths, 1);
});

test("the host ends the room at its bearer token's expiry: a fresh ticket signs the same session in again, no death", async () => {
  const s = fakeSession();
  const h = hooks();
  const minted: string[] = [];
  const mint = async () => {
    const ticket = `t${minted.length + 1}`;
    minted.push(ticket);
    return { ...TICKET, ticket };
  };
  const p = tryLive(deps(s, { mint }), liveEngine(), h.hooks);
  await tick(1);
  s.sync();
  assert.ok(await p);
  assert.equal(s.token(), "t1");

  // the token that minted the ticket expired: the host ends the room (its socket stays)
  s.failAuth(SESSION_EXPIRED);
  await tick(1);
  assert.deepEqual(minted, ["t1", "t2"], "a fresh ticket over the bridge");
  assert.equal(s.reauths, 1, "the SAME session signs in again: its document holds what was refused meanwhile");
  assert.equal(s.token(), "t2", "with the fresh ticket");
  assert.equal(h.deaths, 0, "no 'Live sync was interrupted'");
  assert.equal(s.destroyed, 0);

  // signed in and synced again: the next expiry renews again
  s.sync();
  s.failAuth(SESSION_EXPIRED);
  await tick(1);
  assert.equal(s.reauths, 2);
  assert.equal(s.token(), "t3");
  assert.equal(h.deaths, 0);

  // the fresh ticket is refused as well: whoever minted it can no longer sign in
  s.failAuth(SESSION_EXPIRED);
  assert.equal(h.deaths, 1);
});

test("a ticket that cannot be renewed (the bridge refuses the mint) is the death; a right taken away renews nothing", async () => {
  const s = fakeSession();
  const h = hooks();
  let mints = 0;
  const mint = async () => {
    if (++mints > 1) throw new Error("401: the session that would mint it ended");
    return TICKET;
  };
  const p = tryLive(deps(s, { mint }), liveEngine(), h.hooks);
  await tick(1);
  s.sync();
  assert.ok(await p);
  s.failAuth(SESSION_EXPIRED);
  await tick(1);
  assert.equal(mints, 2, "it tried");
  assert.equal(s.reauths, 0);
  assert.equal(h.deaths, 1, "the caller falls back to the bridge");

  const s2 = fakeSession();
  const h2 = hooks();
  let mints2 = 0;
  const p2 = tryLive(deps(s2, { mint: async () => (mints2++, TICKET) }), liveEngine(), h2.hooks);
  await tick(1);
  s2.sync();
  assert.ok(await p2);
  s2.failAuth("permission-denied");
  await tick(1);
  assert.equal(mints2, 1, "no fresh ticket for a right taken away");
  assert.equal(h2.deaths, 1);

  // torn down while the fresh ticket is minted: no sign-in, no death
  const s3 = fakeSession();
  const h3 = hooks();
  const p3 = tryLive(deps(s3), liveEngine(), h3.hooks);
  await tick(1);
  s3.sync();
  const handle = await p3;
  s3.failAuth(SESSION_EXPIRED);
  handle!.destroy();
  await tick(1);
  assert.equal(s3.reauths, 0);
  assert.equal(h3.deaths, 0);
});

test("the flush runs BEFORE the bind, a refused flush never binds, and a doc close after establish is a death", async () => {
  const s = fakeSession();
  const engine = liveEngine();
  const order: string[] = [];
  const bind = engine.bindLive;
  engine.bindLive = (ytext, doc, hooks) => {
    order.push("bind");
    return bind(ytext, doc, hooks);
  };
  const h = hooks({
    beforeBind: async () => {
      order.push("flush");
      return true;
    },
  });
  const p = tryLive(deps(s), engine, h.hooks);
  await tick(1);
  s.sync();
  assert.ok(await p);
  assert.deepEqual(order, ["flush", "bind"]);
  s.close();
  assert.equal(h.deaths, 1, "onDocClose after establish is the death");

  const s2 = fakeSession();
  const e2 = liveEngine();
  let binds = 0;
  e2.bindLive = () => {
    binds++;
    return () => {};
  };
  const p2 = tryLive(deps(s2), e2, hooks({ beforeBind: async () => false }).hooks);
  await tick(1);
  s2.sync();
  assert.equal(await p2, undefined);
  assert.equal(binds, 0);
});

test("an authentication failure DURING the flush: no bind, no phantom death", async () => {
  const s = fakeSession();
  const engine = liveEngine();
  let binds = 0;
  engine.bindLive = () => {
    binds++;
    return () => {};
  };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const h = hooks({
    beforeBind: async () => {
      await gate;
      return true;
    },
  });
  const p = tryLive(deps(s), engine, h.hooks);
  await tick(1);
  s.sync();
  s.failAuth();
  release();
  assert.equal(await p, undefined);
  await tick(1);
  assert.equal(binds, 0);
  s.drop();
  assert.equal(h.deaths, 0);
});

test("a slow flush outlives the connect timeout, and a pre-sync drop is the provider's business", async () => {
  const s = fakeSession();
  const h = hooks({ beforeBind: async () => (await tick(80), true) });
  const p = tryLive(deps(s, { syncTimeoutMs: 30 }), liveEngine(), h.hooks);
  await tick(1);
  s.sync();
  assert.ok(await p, "the timer was cleared on sync — the flush may take longer");
  assert.equal(s.destroyed, 0);

  const s2 = fakeSession();
  const p2 = tryLive(deps(s2), liveEngine(), hooks().hooks);
  await tick(1);
  s2.drop(); // the provider's normal retry dance before the first sync
  s2.sync();
  assert.ok(await p2);
});

test("onPeers: the roster from awareness after establish — announced peers only, agents flagged, cursor moves silent", async () => {
  const s = fakeSession();
  const seen: unknown[] = [];
  const h = hooks();
  const p = tryLive(deps(s), liveEngine(), { ...h.hooks, onPeers: (peers) => void seen.push(peers) });
  await tick(1);
  s.sync();
  const handle = await p;
  assert.ok(handle);
  const petra = { name: "Petra Muster", color: "#fa8100" };
  const agent = { name: "Claude for Anna Berg", color: "#0b7a55", kind: "agent" as const };
  s.peers?.([
    { clientId: 1, user: petra, canvas: { cursor: null, selection: [] } },
    { clientId: 2, canvas: { cursor: null, selection: [] } }, // not announced yet
    { clientId: 3, user: agent },
  ]);
  assert.deepEqual(seen, [
    [
      { name: "Petra Muster", color: "#fa8100", kind: "human" },
      { name: "Claude for Anna Berg", color: "#0b7a55", kind: "agent" },
    ],
  ]);
  // a remote cursor move changes the awareness, not the roster
  s.peers?.([
    { clientId: 1, user: petra, canvas: { cursor: { x: 5, y: 5 }, selection: [] } },
    { clientId: 3, user: agent },
  ]);
  assert.equal(seen.length, 1);
  handle.destroy();
});

test("peerLabels: a peer without a user is skipped, an unknown kind reads human", () => {
  assert.deepEqual(peerLabels([{ clientId: 1, user: { name: "a", color: "#000" } }, { clientId: 2 }]), [
    { name: "a", color: "#000", kind: "human" },
  ]);
});
