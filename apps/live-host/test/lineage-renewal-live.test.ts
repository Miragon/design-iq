/**
 * A long editing run on the real server (src/server.ts) up to the size limit
 * (review M38). Every edit leaves its trace in the room's Yjs history, about 50
 * bytes for a canvas move, and nothing compacts a history while it stays the same
 * one; a model edited long enough took no edit any more ("doc-too-large") and stayed
 * so for good. Now, with a small LIVE_MAX_DOC_BYTES:
 *
 * - edits are taken until the history fills the limit; the edit that would pass it
 *   is refused and the room is closed for its editors;
 * - the next open renews the lineage: the same text, a history a fraction of the
 *   size, stored so in live.db; a fresh session edits again, and the edit reaches
 *   the file;
 * - below the limit nothing of this happens: the session reconnects to the same
 *   history after a restart (test/restart-rejoin.test.ts).
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DOC_TOO_LARGE } from "@designiq/contracts/live";
import { type LiveSession, openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import WebSocket from "ws";

import { teardown } from "./teardown.ts";
import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
const ROOM = "acme/models/processes/grown.bpmn";
const LIMIT = 40_000;

async function until(what: string, condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** a canvas move: one shape's coordinates change */
const moved = (i: number): string => {
  const shapes = Array.from({ length: 40 }, (_, k) => {
    const x = k === i % 40 ? 100 + (i % 997) : 100 + k;
    return `  <dc:Bounds id="s${k}" x="${x}" y="${200 + k}" width="100" height="80" />`;
  });
  return `<definitions id="grown">\n${shapes.join("\n")}\n</definitions>\n`;
};

test("a long editing run fills the limit; the next open renews the lineage and edits are taken again", async (t) => {
  // the sessions, then the host (killed and awaited), the folders last: one hook (test/teardown.ts)
  const close = teardown(t);
  const content = close.dir(tempDir("designiq-renew-content-"));
  const data = close.dir(tempDir("designiq-renew-data-"));
  mkdirSync(join(content, "processes"));
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, "processes", "grown.bpmn"), moved(-1));
  const port = await freePort();
  const log: string[] = [];
  const child: ChildProcess = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      LIVE_AUTH: "none",
      LIVE_HOST_CONTENT_DIR: content,
      LIVE_DATA_DIR: data,
      LIVE_PUBLIC_URL: `http://127.0.0.1:${port}`,
      LIVE_MAX_DOC_BYTES: String(LIMIT),
      GITHUB_REPO: "acme/models",
      GITHUB_APP_ID: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
    },
  });
  close.child(child);
  const take = (chunk: Buffer): void => {
    for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
  };
  child.stdout!.on("data", take);
  child.stderr!.on("data", take);
  await until("the host is ready", () => log.some((line) => line.includes("Live Host ready")));

  const open = () => {
    const session: LiveSession = openLiveSession({
      url: `ws://127.0.0.1:${port}`,
      room: ROOM,
      token: "local",
      WebSocketPolyfill: WebSocket,
    });
    close.session(session);
    const state = { synced: false, unsynced: -1, closed: "" };
    session.onSynced(() => (state.synced = true));
    session.onUnsynced((n) => (state.unsynced = n));
    session.onDocClose((reason) => (state.closed = reason ?? "closed"));
    return { session, state };
  };

  // the long run: canvas moves until the host closes the room at the limit. The guard
  // may refuse an edit on its estimate before that (domain/doc-size-guard.ts): the
  // editor says "reload", and a reload goes on
  const atLimit = (): boolean => log.some((line) => line.includes(`${ROOM} is at the size limit (LIVE_MAX_DOC_BYTES)`));
  // the host logs "disconnect" for each connection it closed, after the line of the limit
  const disconnects = (): number => log.filter((line) => line.endsWith(`disconnect: ${ROOM}`)).length;
  let first = open();
  await until("synced", () => first.state.synced);
  let edits = 0;
  let reloads = 0;
  /** the sessions the host closed so far, one at a time */
  let closes = 0;
  let lastTaken = moved(-1);
  for (; edits < 20_000 && !atLimit(); edits++) {
    if (first.state.closed !== "") {
      assert.equal(first.state.closed, DOC_TOO_LARGE, log.slice(-5).join("\n"));
      // whether this close was the one at the limit only its log says, which reaches this
      // process over a pipe while the close came over the socket, often first. Decided
      // before the log has caught up with it, a close at the limit passed for a refusal on
      // the estimate: the reload joined the renewed lineage, its edits were taken, and the
      // run waited for a close that has no reason to come
      closes++;
      await until("the host logged the close", () => disconnects() >= closes);
      if (atLimit()) break;
      first.session.destroy();
      reloads++;
      first = open();
      // a reload syncs before anything of it can be refused (a first sync step is never
      // counted): one closed before its sync fails here, with its reason, not 20 s later
      await until("synced or closed after the reload", () => first.state.synced || first.state.closed !== "");
      assert.ok(
        first.state.synced,
        `the reload was closed before it synced: ${first.state.closed}\n${log.slice(-10).join("\n")}`,
      );
      lastTaken = first.session.content.toString();
    }
    updateText(first.session.content, moved(edits));
    if (edits % 25 === 24) {
      await until(
        "the host took the edits or closed the room",
        () => first.state.unsynced === 0 || first.state.closed !== "",
      );
      if (first.state.closed === "") lastTaken = moved(edits);
    }
  }
  assert.ok(atLimit(), `no close at the limit after ${edits} edits: ${log.slice(-5).join("\n")}`);
  await until("the editor heard its room close", () => first.state.closed !== "");
  assert.ok(edits > 200, `the limit came after ${edits} edits (${reloads} reloads)`);
  console.log(`the limit came after ${edits} canvas moves (${reloads} reload(s) after a refusal on the estimate)`);
  // the unload after the close at the limit: a reload's earlier unload says nothing about this
  // one, and opening the room before it would join the loaded, unrenewed document
  const closedAt = log.findLastIndex((line) => line.includes(`${ROOM} is at the size limit (LIVE_MAX_DOC_BYTES)`));
  first.session.destroy();
  await until("the room unloaded", () => log.slice(closedAt + 1).some((line) => line.includes(`unloaded: ${ROOM}`)));

  // the next open: renewed, the same text, a small history; edits are taken again
  const unloadedAt = log.findIndex((line, i) => i > closedAt && line.includes(`unloaded: ${ROOM}`));
  const second = open();
  await until("synced again", () => second.state.synced);
  // the load logs its renewal before the host answers the sync, on the pipe, not the socket
  await until("the host logged the load", () =>
    log.slice(unloadedAt + 1).some((line) => line.includes(`restored: ${ROOM}`)),
  );
  assert.ok(
    log.some((line) =>
      /lineage renewed: acme\/models\/processes\/grown\.bpmn \(its history was \d+B, \d+% of LIVE_MAX_DOC_BYTES; now \d+B\)/.test(
        line,
      ),
    ),
    log.slice(-10).join("\n"),
  );
  const text = second.session.content.toString();
  assert.ok(text === lastTaken || text.length === lastTaken.length, "the text the host had taken is all there");
  const db = new DatabaseSync(join(data, "live.db"), { readOnly: true });
  const row = db.prepare("SELECT length(state) AS bytes FROM documents WHERE name = ?").get(ROOM) as { bytes: number };
  db.close();
  assert.ok(row.bytes < LIMIT / 5, `the renewed history is ${row.bytes}B`);
  console.log(log.find((line) => line.includes("lineage renewed")));
  updateText(second.session.content, moved(123_456));
  await until("the edit after the renewal was taken", () => second.state.unsynced === 0 && second.state.closed === "");

  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  assert.equal(await exited, 0);
  assert.equal(readFileSync(join(content, "processes", "grown.bpmn"), "utf8"), moved(123_456));
});
