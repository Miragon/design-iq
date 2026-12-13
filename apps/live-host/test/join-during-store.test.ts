/**
 * A reload that joins a room whose store is still running (the flake of
 * lineage-renewal-live.test.ts, "synced after the reload"), on a real Hocuspocus with the
 * real room hooks and @designiq/live-client, the store held open by its workspace:
 *
 * - the last editor leaves: Hocuspocus stores the room, which stays loaded until the store
 *   is done; a session that joins meanwhile joins it;
 * - that session edits until the size guard refuses an edit on its estimate (DOC_TOO_LARGE):
 *   its close stores the room again, behind the store that still runs, so nothing
 *   re-anchors the guard's estimate (DocSizeGuard.stored);
 * - the next sessions join the same room. Each one's first sync step is a state vector,
 *   which Hocuspocus answers and never applies; counted against the estimate, it was
 *   refused, the session was closed before it ever synced, and a provider does not sync
 *   again after a doc-level close: the reload waited for good.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { DOC_TOO_LARGE } from "@designiq/contracts/live";
import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const ROOM = `${REPO.fullName}/processes/grown.bpmn`;
const MAX = 12_000;
const SESSION: Session = {
  id: "sess-petra",
  user: { login: "petra", name: "Petra", avatarUrl: null, provider: "github" },
  createdAt: Date.now(),
};

async function until(what: string, condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** a canvas move: one shape's coordinates change */
const moved = (i: number): string => {
  const shapes = Array.from({ length: 40 }, (_, k) => {
    const x = k === i % 40 ? 100 + (i % 997) : 100 + k;
    return `  <dc:Bounds id="s${k}" x="${x}" y="${200 + k}" width="100" height="80" />`;
  });
  return `<definitions id="grown">\n${shapes.join("\n")}\n</definitions>\n`;
};

test("a session that joins a room while its store still runs syncs, whatever the size guard estimates", async (t) => {
  const workspace = tempDir("designiq-join-store-");
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, "designiq.yml"), "models: processes\n");
  writeFileSync(join(workspace, "processes", "grown.bpmn"), moved(-1));
  // the workspace a store's write-through resolves the file in: held while `held` is open
  let held: Promise<void> = Promise.resolve();
  let release = (): void => {};
  const server = new Server({
    port: 0,
    quiet: true,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      // no measure within the test: every refusal after the first crossing is on the estimate
      docGuard: new DocSizeGuard(MAX, 60_000),
      maxDocBytes: MAX,
      sessions: { get: (id) => (id === SESSION.id ? SESSION : undefined) },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: {
        ensure: async () => {
          await held;
          return workspace;
        },
      },
      contentConfig: () => ({ processes: "processes" }),
      liveDocs: new Set<string>(),
    }),
  });
  await server.listen();
  // one hook: the sessions first (a session left open reconnects on a timer and holds the
  // process), then the store the test holds, the server last. In hooks of their own, added
  // after the server's, the sessions' destroy was skipped once the server's destroy threw
  const sessions: LiveSession[] = [];
  t.after(async () => {
    for (const session of sessions) session.destroy();
    release();
    await server.destroy();
  });
  const open = () => {
    const session: LiveSession = openLiveSession({
      url: `ws://127.0.0.1:${server.address.port}`,
      room: ROOM,
      token: SESSION.id,
      WebSocketPolyfill: WebSocket,
      network: null,
    });
    sessions.push(session);
    const state = { synced: false, unsynced: -1, closed: "" };
    session.onSynced(() => (state.synced = true));
    session.onUnsynced((n) => (state.unsynced = n));
    session.onDocClose((reason) => (state.closed = reason ?? "closed"));
    return { session, state };
  };
  const room = () => server.hocuspocus.documents.get(ROOM);
  const storing = () => server.hocuspocus.debouncer.isCurrentlyExecuting(`onStoreDocument-${ROOM}`);

  // the last editor leaves with an edit: its store starts, and is held in its write-through
  const first = open();
  await until("the first session synced", () => first.state.synced);
  held = new Promise((resolve) => (release = resolve));
  updateText(first.session.content, moved(123));
  await until("the edit was taken", () => first.state.unsynced === 0);
  first.session.destroy();
  await until("the room is being stored", () => storing() && room()?.getConnectionsCount() === 0);

  // a reload joins the loaded room and edits until the guard refuses on its estimate
  const second = open();
  await until("the second session synced", () => second.state.synced);
  for (let i = 124; i < 3_000 && second.state.closed === ""; i++) {
    updateText(second.session.content, moved(i));
    if (i % 25 === 0) await until("taken or closed", () => second.state.unsynced === 0 || second.state.closed !== "");
  }
  await until("the second session was refused", () => second.state.closed !== "");
  assert.equal(second.state.closed, DOC_TOO_LARGE);
  second.session.destroy();
  assert.ok(storing(), "the first store still runs: the second one waits behind it");

  // the reloads after it join the same room, with nothing stored in between: each one syncs
  // (a refusal after its sync closes it, and the editor reloads again)
  for (let reload = 1; reload <= 6; reload++) {
    const next = open();
    await until(`reload ${reload} synced or closed`, () => next.state.synced || next.state.closed !== "");
    assert.ok(next.state.synced, `reload ${reload} was closed before it synced: ${next.state.closed}`);
    next.session.destroy();
    await until(`reload ${reload} left`, () => room()?.getConnectionsCount() === 0);
  }
  assert.ok(room(), "the room stayed loaded throughout: its store was held");

  // once the store is done, the room unloads, and a new session syncs with the room stored
  release();
  await until("the room unloaded", () => room() === undefined);
  const last = open();
  await until("the last session synced", () => last.state.synced);
});
