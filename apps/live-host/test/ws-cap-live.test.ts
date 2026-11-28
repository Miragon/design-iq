/**
 * The connection cap across the real boundary (src/http/ws-gate.ts → crossws →
 * Hocuspocus → src/application/collab.ts onAuthenticate): the id the gate puts on the
 * upgrade reaches the hook, so a signed-in connection leaves its address's bucket,
 * and a user over the per-user cap hears why. Three people from one address get in
 * where the address alone admits two.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { TOO_MANY_CONNECTIONS } from "@designiq/contracts/live";
import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { ConnectionLimiter } from "../src/domain/conn-limit.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { clientAddress } from "../src/http/client-address.ts";
import { wsGate } from "../src/http/ws-gate.ts";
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
const SESSIONS = new Map<string, Session>(
  ["alice", "bob", "carol"].map((login) => [
    `sess-${login}`,
    { id: `sess-${login}`, user: { login, name: login, avatarUrl: null, provider: "oidc" }, createdAt: Date.now() },
  ]),
);

const workspace = mkdtempSync(join(tmpdir(), "designiq-wscap-"));
mkdirSync(join(workspace, "processes"));
writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
writeFileSync(join(workspace, "processes", "order.bpmn"), '<definitions id="order" />\n');

// two connections per address before sign-in, one per user after
const limiter = new ConnectionLimiter({ total: 10, perAddress: 2, perUser: 1 });
const hocuspocus = new Server({
  quiet: true,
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
    connections: limiter,
  }),
});
// as server.ts wires it: the API's HTTP server, the gate, then Hocuspocus's crossws
const http = createServer();
http.on(
  "upgrade",
  wsGate({
    limiter,
    address: clientAddress({ trustedProxies: "", header: "x-forwarded-for" }),
    upgrade: (request, socket, head) =>
      (
        hocuspocus as unknown as { crossws: { handleUpgrade: (r: unknown, s: unknown, h: unknown) => void } }
      ).crossws.handleUpgrade(request, socket, head),
  }),
);
await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
const url = `ws://127.0.0.1:${(http.address() as { port: number }).port}`;

const open: LiveSession[] = [];
after(async () => {
  for (const s of open) s.destroy();
  http.close();
  await hocuspocus.destroy();
});

function enter(token: string, onAuthenticationFailed?: (reason: string) => void): LiveSession {
  const session = openLiveSession({ url, room: ORDER, token, WebSocketPolyfill: WebSocket, onAuthenticationFailed });
  open.push(session);
  return session;
}

test("three people from one address sync where the address alone admits two: signed in, each counts as themself", async () => {
  for (const login of ["alice", "bob", "carol"]) await enter(`sess-${login}`).whenSynced(5000);
  assert.equal(limiter.fromAddress("127.0.0.1"), 0, "the id reached onAuthenticate: nobody counts on the address");
  assert.deepEqual(
    ["alice", "bob", "carol"].map((login) => limiter.ofUser(login)),
    [1, 1, 1],
  );
});

test("a user over the per-user cap is refused with the reason the editor names", async () => {
  const reason = await new Promise<string>((resolve) => enter("sess-alice", resolve));
  assert.equal(reason, TOO_MANY_CONNECTIONS);
  assert.equal(limiter.ofUser("alice"), 1);
});
