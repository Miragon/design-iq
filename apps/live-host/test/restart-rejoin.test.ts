/**
 * A Live Host restarted the way a deploy restarts it (SIGTERM), under a live
 * session, the real server (src/server.ts) spawned twice on one port
 * (review of the connection state, finding 1):
 *
 * - the session hears its room close, then its socket end within seconds of
 *   the flush, not after the 25 s hard exit (the sockets used to stay open
 *   until then, every editor's "not taken back" timer running down);
 * - the host exits as soon as its connections are gone;
 * - the session reconnects to the next host on its own, and an edit made
 *   while the host was down is confirmed and reaches the file;
 * - tabs closed just before the signal leave no connection open, so the HTTP
 *   server closes at once while their rooms still store: the host exits only
 *   once the flush is done, and every edit the host confirmed is in its file;
 * - a host that dies without its shutdown (SIGKILL) right after it confirmed
 *   an edit comes back without it: the session counts that edit as not saved
 *   until its rejoin brings it back, so the editor asks before the tab goes.
 *   Nothing typed, or typed long before the drop: nothing held.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { type LiveSession, openLiveSession, STORE_WINDOW_MS } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import WebSocket from "ws";

import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
const FILE = '<definitions id="restart" />\n';

async function until(what: string, condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** a test's model folder and data directory, and the hosts and sessions it opens on them */
interface Fixture {
  content: string;
  data: string;
  hosts: ChildProcess[];
  sessions: LiveSession[];
}

/**
 * A model folder and a data directory, and the one after hook that closes what the test
 * opens on them: the sessions first (one left open reconnects on a timer and holds the
 * process), then every host, killed and its exit awaited, the directories last. A host told
 * to stop goes on after its sockets ended: live.db and the instance lock close last, and
 * instance.json is written into the data directory. node:test runs a test's after hooks in
 * the order they were added and skips the rest once one throws, so a removal in a hook of
 * its own, added first, could meet such a host (ENOTEMPTY) and skip the kills and the
 * session's destroy: the session went on reconnecting until the exit guard ended the run.
 */
function fixture(t: TestContext): Fixture {
  const open: Fixture = {
    content: tempDir("designiq-restart-content-"),
    data: tempDir("designiq-restart-data-"),
    hosts: [],
    sessions: [],
  };
  t.after(async () => {
    for (const session of open.sessions) session.destroy();
    for (const child of open.hosts) child.kill("SIGKILL");
    await Promise.all(open.hosts.map(exitOf));
    rmSync(open.content, { recursive: true, force: true });
    rmSync(open.data, { recursive: true, force: true });
  });
  mkdirSync(join(open.content, "processes"));
  writeFileSync(join(open.content, "designiq.yml"), "models: processes\n");
  return open;
}

/** the child's exit code once it has exited (null: a signal ended it), also when it already has */
function exitOf(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolve) => child.once("exit", resolve));
}

/** a session on `room` of the host on `port`, destroyed by the fixture's after hook */
function openRoom(open: Fixture, port: number, room: string): LiveSession {
  const session = openLiveSession({
    url: `ws://127.0.0.1:${port}`,
    room,
    token: "local",
    WebSocketPolyfill: WebSocket,
  });
  open.sessions.push(session);
  return session;
}

/** the real Live Host, LIVE_AUTH=none, serving the fixture's models in place; resolves once
 *  it is ready, and the fixture's after hook kills it */
function liveHost(open: Fixture, port: number): Promise<{ child: ChildProcess; log: string[] }> {
  const { content, data } = open;
  const log: string[] = [];
  const child = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      LIVE_AUTH: "none",
      LIVE_HOST_CONTENT_DIR: content,
      LIVE_DATA_DIR: data,
      LIVE_PUBLIC_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPO: "acme/models",
      // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
      GITHUB_APP_ID: "",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
    },
  });
  open.hosts.push(child);
  return new Promise((resolve, reject) => {
    const take = (chunk: Buffer): void => {
      for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
      if (log.some((line) => line.includes("Live Host ready"))) resolve({ child, log });
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.on("exit", (code) => reject(new Error(`the Live Host exited (${code}):\n${log.join("\n")}`)));
  });
}

test("SIGTERM: the room closes, the socket ends right after the flush, the session rejoins the next host with its edit", async (t) => {
  const open = fixture(t);
  const { content } = open;
  writeFileSync(join(content, "processes", "restart.bpmn"), FILE);
  const port = await freePort();

  const first = await liveHost(open, port);
  const session = openRoom(open, port, "acme/models/processes/restart.bpmn");
  const events: { at: number; what: string }[] = [];
  const at = (what: string): void => void events.push({ at: Date.now(), what });
  let syncs = 0;
  let unsynced = -1;
  let online = false;
  session.onSynced(() => {
    syncs++;
    at("synced");
  });
  session.onDocClose((reason) => at(`room closed (${reason})`));
  session.onOnline((up) => {
    online = up;
    at(up ? "online" : "offline");
  });
  session.onUnsynced((count) => (unsynced = count));
  await until("first sync", () => syncs === 1);
  assert.equal(session.content.toString(), FILE);

  const exited = exitOf(first.child);
  const sigterm = Date.now();
  first.child.kill("SIGTERM");
  await until("the socket ended", () => !online);
  const dropped = Date.now() - sigterm;
  assert.ok(
    events.some((e) => e.what.startsWith("room closed")),
    `the room was closed first: ${JSON.stringify(events)}`,
  );
  assert.ok(dropped < 5_000, `the socket ended ${dropped}ms after SIGTERM, long before the 25 s hard exit`);
  assert.equal(await exited, 0);
  const down = Date.now() - sigterm;
  assert.ok(down < 5_000, `the host exited ${down}ms after SIGTERM`);
  assert.ok(!first.log.some((line) => line.includes("hard exit")), first.log.join("\n"));

  // the host is down: an edit waits in the session
  updateText(session.content, '<definitions id="restart" v="during the restart" />\n');
  assert.ok(unsynced > 0, "an edit while the host is down is not confirmed");

  const second = await liveHost(open, port);
  await until("rejoined on its own", () => syncs === 2 && unsynced === 0);
  assert.match(session.content.toString(), /during the restart/);
  // the next restart flushes it to the file
  const secondExit = exitOf(second.child);
  second.child.kill("SIGTERM");
  assert.equal(await secondExit, 0);
  assert.match(readFileSync(join(content, "processes", "restart.bpmn"), "utf8"), /during the restart/);
});

test("SIGTERM right after the last tabs closed: the host exits once their rooms are stored, every edit in its file", async (t) => {
  const open = fixture(t);
  const { content } = open;
  // big enough that storing them takes a moment
  const ROOMS = 20;
  const body = "x".repeat(200_000);
  const text = (i: number, v: string): string => `<definitions id="m${i}" v="${v}" a="${body}" />\n`;
  for (let i = 0; i < ROOMS; i++) writeFileSync(join(content, "processes", `m${i}.bpmn`), text(i, "first"));
  const port = await freePort();
  const host = await liveHost(open, port);
  const tabs: { session: LiveSession; syncs: number; unsynced: number }[] = [];
  for (let i = 0; i < ROOMS; i++) {
    const session = openRoom(open, port, `acme/models/processes/m${i}.bpmn`);
    const tab = { session, syncs: 0, unsynced: -1 };
    session.onSynced(() => tab.syncs++);
    session.onUnsynced((count) => (tab.unsynced = count));
    tabs.push(tab);
  }
  await until("every tab synced", () => tabs.every((tab) => tab.syncs >= 1));
  for (const [i, tab] of tabs.entries()) updateText(tab.session.content, text(i, "last edit"));
  await until("the host confirmed every edit", () => tabs.every((tab) => tab.unsynced === 0));

  const exited = exitOf(host.child);
  for (const tab of tabs) tab.session.destroy();
  host.child.kill("SIGTERM");
  assert.equal(await exited, 0);
  const missing = tabs
    .map((_, i) => i)
    .filter((i) => {
      return !readFileSync(join(content, "processes", `m${i}.bpmn`), "utf8").includes('v="last edit"');
    });
  assert.deepEqual(missing, [], "the exit cut the flush off: these files lack an edit the host confirmed");
  assert.ok(
    host.log.some((line) => / INFO {2}flush complete/.test(line)),
    `the flush ran to its end:\n${host.log.slice(-5).join("\n")}`,
  );
});

test("SIGKILL right after the host confirmed an edit: the session holds it until the rejoin brings it back", async (t) => {
  const open = fixture(t);
  const { content } = open;
  writeFileSync(join(content, "processes", "crash.bpmn"), '<definitions id="crash" />\n');
  const onDisk = (): string => readFileSync(join(content, "processes", "crash.bpmn"), "utf8");
  const port = await freePort();
  const start = async (): Promise<ChildProcess> => (await liveHost(open, port)).child;
  const crash = async (child: ChildProcess): Promise<void> => {
    child.kill("SIGKILL");
    await exitOf(child);
  };

  let host = await start();
  const session = openRoom(open, port, "acme/models/processes/crash.bpmn");
  let syncs = 0;
  let unsynced = -1;
  let online = false;
  session.onSynced(() => syncs++);
  session.onOnline((up) => (online = up));
  session.onUnsynced((count) => (unsynced = count));
  await until("first sync", () => syncs === 1 && unsynced === 0);

  // nothing typed: a host that dies leaves nothing in the tab that it does not have
  await crash(host);
  await until("the socket dropped", () => !online);
  assert.equal(unsynced, 0, "nothing typed, nothing held");
  host = await start();
  await until("rejoined", () => syncs === 2 && unsynced === 0);

  // typed, confirmed, and the host dies before its debounced store: only the tab has the edit now
  updateText(session.content, '<definitions id="crash" v="confirmed, not stored" />\n');
  await until("the host confirmed the edit", () => unsynced === 0);
  await crash(host);
  await until("the socket dropped", () => !online);
  assert.doesNotMatch(onDisk(), /confirmed, not stored/, "the host died before it stored the edit");
  assert.ok(unsynced > 0, "the edit the dead host had confirmed is the tab's again: leaving now would lose it");
  host = await start();
  await until("rejoined, and the next host confirmed the edit", () => syncs === 3 && unsynced === 0);

  // typed long before the drop: the host had stored it, a dropped socket holds nothing
  updateText(session.content, '<definitions id="crash" v="stored long ago" />\n');
  await until("the host confirmed the second edit", () => unsynced === 0);
  const exited = exitOf(host);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + STORE_WINDOW_MS });
  try {
    host.kill("SIGTERM");
    await until("the socket dropped", () => !online);
  } finally {
    t.mock.timers.reset();
  }
  assert.equal(unsynced, 0, "confirmed longer ago than the host takes to store it: nothing held");
  assert.match(onDisk(), /stored long ago/);
  // the socket drops before the shutdown is done: live.db and the instance lock close after it,
  // in the data directory, so the test ends once the host has exited
  assert.equal(await exited, 0, "the host stopped with every document stored");
});
