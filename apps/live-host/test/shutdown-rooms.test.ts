/**
 * The shutdown's flush with rooms in every state, on a real Hocuspocus with the real
 * room hooks (src/application/collab.ts) and @designiq/live-client: the flush is
 * StoreHealth's last try, then Server.destroy, as server.ts runs it.
 *
 * Server.destroy closes every LOADED room's connections and waits until every
 * document has unloaded. A room still loading at that moment (a clone under way, a
 * catch-up fetch) is no document yet: when it finished loading while another room
 * was still storing, its connection joined after the close and kept the destroy
 * waiting, and with it the flush, until the hard exit (25 s), since the shutdown
 * ends the sockets only after the flush (review of #438). Now a connection that
 * joins once the shutdown began is closed at once, and the destroy ends.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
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

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("a room that finishes loading during the flush is closed at once: the flush ends, the edit before it is stored", async (t) => {
  const workspace = tempDir("designiq-shutdown-rooms-");
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(workspace, "processes", "open.bpmn"), '<definitions id="open" />\n');
  writeFileSync(join(workspace, "processes", "loading.bpmn"), '<definitions id="loading" />\n');
  // the checkout, as the workspace manager hands it out: while held, each call waits
  // until the test lets it through (a clone or a catch-up fetch under way)
  let held = false;
  const waiting: Array<() => void> = [];
  const storeHealth = new StoreHealth();
  const server = new Server({
    port: 0,
    quiet: true,
    // the open room's edit waits for the shutdown's flush to store it
    debounce: 60_000,
    maxDebounce: 120_000,
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
      workspaces: {
        ensure: async () => {
          if (held) await new Promise<void>((resolve) => waiting.push(resolve));
          return workspace;
        },
      },
      contentConfig: () => ({ processes: "processes" }),
      local: { login: "petra", name: "Petra", avatarUrl: null, provider: "local" },
      liveDocs: new Set<string>(),
      storeHealth,
    }),
  });
  await server.listen();
  const url = `ws://127.0.0.1:${server.address.port}`;
  const sessions: LiveSession[] = [];
  // one hook: the sessions first (a session left open reconnects on a timer and holds the
  // process), then the loads the test holds, the server (a test that failed before its
  // destroy left it listening), the workspace last. Removed in a hook of its own, added
  // first, a removal that threw skipped the sessions' destroy
  t.after(async () => {
    for (const session of sessions) session.destroy();
    held = false;
    for (const go of waiting.splice(0)) go();
    await server.destroy();
    rmSync(workspace, { recursive: true, force: true });
  });
  const join_ = (path: string) => {
    const session = openLiveSession({
      url,
      room: `${REPO.fullName}/${path}`,
      token: "local",
      WebSocketPolyfill: WebSocket,
    });
    sessions.push(session);
    const state = { synced: false, closed: "" };
    session.onSynced(() => (state.synced = true));
    session.onDocClose((reason) => (state.closed = reason ?? "closed"));
    return { session, state };
  };

  // one room open, its edit not stored yet
  const first = join_("processes/open.bpmn");
  await until("the open room synced", () => first.state.synced);
  updateText(first.session.content, '<definitions id="open" v="before the stop" />\n');
  await until("the host has the edit", () =>
    (
      server.hocuspocus.documents.get(`${REPO.fullName}/processes/open.bpmn`)?.getText("content").toString() ?? ""
    ).includes("before the stop"),
  );

  // a second room starts loading, and its load waits for the checkout
  held = true;
  const second = join_("processes/loading.bpmn");
  await until("the second room is loading", () => waiting.length === 1);

  // SIGTERM: the flush (store-health's last try, then destroy). The open room's store
  // waits for the checkout too
  await storeHealth.lastTry();
  let flushed = false;
  const destroyed = server.destroy().then(() => (flushed = true));
  await until("the open room's store waits for the checkout", () => waiting.length === 2);
  // the loading room gets its checkout first and finishes loading while the open
  // room still stores: it is a document now, joined after destroy closed every room
  held = false;
  waiting.shift()?.();
  const late = `${REPO.fullName}/processes/loading.bpmn`;
  await until("the late room loaded", () => server.hocuspocus.documents.has(late) || second.state.closed !== "");
  waiting.shift()?.();
  await until("the flush ended: every document unloaded, the room that loaded late too", () => flushed, 5000);
  await destroyed;

  assert.equal(server.hocuspocus.getDocumentsCount(), 0);
  assert.match(readFileSync(join(workspace, "processes", "open.bpmn"), "utf8"), /before the stop/);
  await until("the late room's client heard its room close", () => second.state.closed !== "");
});
