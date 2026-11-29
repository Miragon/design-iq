/**
 * Review findings H8, H13, M3 on a real Hocuspocus with the real hooks: a tab that
 * holds a room's history while its socket is down (a laptop asleep, the network
 * gone), and the room's file changes meanwhile.
 *
 * - The file is rewritten out of band (a catch-up, "Load latest", a conflict kept as
 *   main): the lineage takes the file in, the tab reconnects and merges, and the
 *   model stands once, live and on disk. It used to stand twice.
 * - The model is deleted and created anew under the same name: the tab's history
 *   belongs to another document. The room closes it with STALE_HISTORY instead of
 *   merging the deleted model into the new one.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { STALE_HISTORY } from "@designiq/contracts/live";
import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { lineageFollowsFile } from "../src/application/lineage-follows-file.ts";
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
const SESSIONS = new Map<string, Session>([
  [
    "sess-alice",
    {
      id: "sess-alice",
      user: { login: "alice", name: "alice", avatarUrl: null, provider: "oidc" },
      createdAt: Date.now(),
    },
  ],
]);

const servers: Server[] = [];
const sessions: LiveSession[] = [];
after(async () => {
  for (const session of sessions) session.destroy();
  await Promise.all(servers.map((server) => server.destroy()));
});

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function liveHost(path: string, text: string) {
  const workspace = mkdtempSync(join(tmpdir(), "designiq-lineage-"));
  mkdirSync(join(workspace, "processes"));
  writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
  writeFileSync(join(workspace, path), text);
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const server = new Server({
    port: 0,
    quiet: true,
    debounce: 20,
    maxDebounce: 100,
    ...makeCollabHooks({
      lineage,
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
  return { server, lineage, workspace, url: `ws://127.0.0.1:${server.address.port}` };
}

/** a tab: the live client on a socket that can go offline (a sleeping laptop) and come back */
function tab(url: string, room: string) {
  const net = { offline: false, open: [] as WebSocket[] };
  class Network extends WebSocket {
    constructor(address: string, ...rest: unknown[]) {
      // offline: every reconnect attempt goes nowhere
      super(net.offline ? "ws://127.0.0.1:9/" : address, ...(rest as []));
      net.open.push(this);
    }
  }
  const session = openLiveSession({ url, room, token: "sess-alice", WebSocketPolyfill: Network });
  sessions.push(session);
  let syncs = 0;
  session.onSynced(() => syncs++);
  const closes: string[] = [];
  session.onDocClose((reason) => closes.push(reason));
  return {
    session,
    closes,
    syncs: () => syncs,
    text: () => session.content.toString(),
    sleep: () => {
      net.offline = true;
      for (const socket of net.open) socket.terminate();
    },
    wake: () => {
      net.offline = false;
    },
  };
}

test("a tab asleep while a catch-up rewrote the file: it reconnects into the continued lineage, nothing stands twice", async () => {
  const path = "processes/order.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, lineage, workspace, url } = await liveHost(path, '<definitions id="order" v="1" />\n');
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);
  assert.equal(t.text(), '<definitions id="order" v="1" />\n');

  // the laptop sleeps: the socket drops, the room unloads
  t.sleep();
  await until("room unloaded", () => !server.hocuspocus.documents.has(room));

  // a merge on GitHub reaches the workspace (server.ts onReconciled)
  writeFileSync(join(workspace, path), '<definitions id="order" v="2 from main" />\n');
  assert.equal(lineageFollowsFile(lineage)(room, join(workspace, path)), "follows");

  t.wake();
  await until("resync", () => t.syncs() > 1);
  await until("the tab took main's version", () => t.text().includes("from main"));
  const live = server.hocuspocus.documents.get(room)?.getText("content").toString();
  assert.equal(live, '<definitions id="order" v="2 from main" />\n');
  assert.equal(t.text(), live);
  await new Promise((resolve) => setTimeout(resolve, 300)); // the debounced write-through
  assert.equal(
    readFileSync(join(workspace, path), "utf8"),
    '<definitions id="order" v="2 from main" />\n',
    "on disk once",
  );
  assert.deepEqual(t.closes, []);
});

test("a tab away while its model was deleted and created anew: the room closes it with STALE_HISTORY, the new model stays as it is", async () => {
  const path = "processes/ship.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, lineage, workspace, url } = await liveHost(path, '<definitions id="ship" v="deleted" />\n');
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);

  t.sleep();
  await until("room unloaded", () => !server.hocuspocus.documents.has(room));
  // deleted (its history ends: scaffold deleteModels) and created anew under the name
  lineage.drop(room);
  writeFileSync(join(workspace, path), '<definitions id="ship" v="new" />\n');

  t.wake();
  await until("the room closed the tab", () => t.closes.includes(STALE_HISTORY));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(t.closes.length, 1, "closed once: the client does not come back with the same history");
  const live = server.hocuspocus.documents.get(room)?.getText("content").toString();
  if (live !== undefined) assert.equal(live, '<definitions id="ship" v="new" />\n');
  assert.equal(
    readFileSync(join(workspace, path), "utf8"),
    '<definitions id="ship" v="new" />\n',
    "the deleted model is not merged in",
  );
});

const lines = (n: number, name = (i: number) => `Task ${i}`) =>
  `<definitions id="order">\n${Array.from({ length: n }, (_, i) => `  <task id="t${i}" name="${name(i)}" />`).join("\n")}\n</definitions>\n`;

test("a tab's offline edits between two changes from main stay where they were made (line by line)", async () => {
  const path = "processes/lines.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, lineage, workspace, url } = await liveHost(path, lines(20));
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);
  t.sleep();
  await until("room unloaded", () => !server.hocuspocus.documents.has(room));
  // offline: a rename of t12 and an attribute on t10 (the tab's provider queues them)
  const offline = t
    .text()
    .replace('name="Task 12"', 'name="Check stock"')
    .replace('id="t10" ', 'id="t10" owner="sales" ');
  updateText(t.session.content, offline);
  // main changes t3 and t18, on either side of them
  const main = lines(20, (i) => (i === 3 ? "Approve order" : i === 18 ? "Ship" : `Task ${i}`));
  writeFileSync(join(workspace, path), main);
  lineageFollowsFile(lineage)(room, join(workspace, path));

  t.wake();
  await until("resync", () => t.syncs() > 1);
  await until("the room took the offline edits", () =>
    (server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "").includes("Check stock"),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  const expected = main.replace('name="Task 12"', 'name="Check stock"').replace('id="t10" ', 'id="t10" owner="sales" ');
  assert.equal(server.hocuspocus.documents.get(room)?.getText("content").toString(), expected);
  assert.equal(readFileSync(join(workspace, path), "utf8"), expected, "on disk, each edit where it was made");
  assert.deepEqual(t.closes, []);
});

test("a continued lineage is stored: a reload without any edit does not take the file in a second time", async () => {
  const path = "processes/again.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, lineage, workspace, url } = await liveHost(path, '<definitions id="again" v="1" />\n');
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);
  t.sleep();
  await until("room unloaded", () => !server.hocuspocus.documents.has(room));
  writeFileSync(join(workspace, path), '<definitions id="again" v="2 from main" />\n');
  lineageFollowsFile(lineage)(room, join(workspace, path));
  t.wake();
  await until("took main's version", () => t.text().includes("from main"));
  // nobody edits; the room unloads, and the tab comes back once more
  t.sleep();
  await until("room unloaded again", () => !server.hocuspocus.documents.has(room));
  t.wake();
  await until("resync", () => server.hocuspocus.documents.has(room));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(
    server.hocuspocus.documents.get(room)?.getText("content").toString(),
    '<definitions id="again" v="2 from main" />\n',
  );
  assert.equal(readFileSync(join(workspace, path), "utf8"), '<definitions id="again" v="2 from main" />\n');
});

test("a model a catch-up deleted ends its lineage: one created later under the name refuses the old model's tab", async () => {
  const path = "processes/gone.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, lineage, workspace, url } = await liveHost(path, '<definitions id="gone" v="old" />\n');
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);
  t.sleep();
  await until("room unloaded", () => !server.hocuspocus.documents.has(room));
  updateText(t.session.content, '<definitions id="gone" v="old, edited offline" />\n');
  // main deleted the model; the catch-up took it (server.ts onReconciled)
  rmSync(join(workspace, path));
  assert.equal(lineageFollowsFile(lineage)(room, join(workspace, path)), "ends");
  assert.equal(lineage.load(room), undefined);
  // later, a new model under the name
  writeFileSync(join(workspace, path), '<definitions id="gone" v="brand new" />\n');

  t.wake();
  await until("the room closed the tab", () => t.closes.includes(STALE_HISTORY));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(readFileSync(join(workspace, path), "utf8"), '<definitions id="gone" v="brand new" />\n');
});

test("an empty model: a tab that edits offline while a colleague edits online is no stranger, both edits stay", async () => {
  const path = "processes/notes.md";
  const room = `${REPO.fullName}/${path}`;
  const { server, url } = await liveHost(path, "");
  const away = tab(url, room);
  const here = tab(url, room);
  await until("both synced", () => away.syncs() > 0 && here.syncs() > 0);
  away.sleep();
  await new Promise((resolve) => setTimeout(resolve, 100));
  updateText(away.session.content, "From the train.\n");
  updateText(here.session.content, "From the office.\n");
  await until("the room has the office's", () =>
    (server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "").includes("office"),
  );
  away.wake();
  await until("both in", () =>
    (server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "").includes("train"),
  );
  assert.deepEqual(away.closes, []);
});

test("a room the host closes for another reason (a restart) keeps the tab's provider: it rejoins on the next socket", async () => {
  const path = "processes/restart.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, url } = await liveHost(path, '<definitions id="restart" />\n');
  const t = tab(url, room);
  await until("first sync", () => t.syncs() > 0);
  // the shutdown closes every room (server.ts), then the socket goes
  server.hocuspocus.closeConnections();
  await until("told", () => t.closes.length === 1);
  assert.notEqual(t.closes[0], STALE_HISTORY);
  t.sleep();
  t.wake();
  await until("rejoined", () => t.syncs() > 1);
  updateText(t.session.content, '<definitions id="restart" v="after" />\n');
  await until("the edit reached the room", () =>
    (server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "").includes("after"),
  );
});

test("the live session tells when the socket is down and how many changes the room has not confirmed", async () => {
  const path = "processes/status.bpmn";
  const room = `${REPO.fullName}/${path}`;
  const { server, url } = await liveHost(path, '<definitions id="status" />\n');
  const t = tab(url, room);
  const online: boolean[] = [];
  let unsynced = -1;
  t.session.onOnline((up) => online.push(up));
  t.session.onUnsynced((count) => (unsynced = count));
  await until("first sync", () => t.syncs() > 0 && unsynced === 0);
  t.sleep();
  await until("told it is offline", () => online.at(-1) === false);
  updateText(t.session.content, '<definitions id="status" v="offline" />\n');
  assert.ok(unsynced > 0, "an edit while offline is not confirmed");
  t.wake();
  await until("online again and confirmed", () => online.at(-1) === true && unsynced === 0);
  await until("in the room", () =>
    (server.hocuspocus.documents.get(room)?.getText("content").toString() ?? "").includes("offline"),
  );
});
