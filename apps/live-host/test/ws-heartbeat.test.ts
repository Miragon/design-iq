/**
 * The heartbeat of the signed-in WebSockets (http/ws-heartbeat.ts): a client
 * whose network vanished sends no close, and its peers kept seeing the person
 * until the host's own timeouts ran out, 30 s and more (acceptance). Pinned
 * over real `ws` sockets: a client that answers no ping is ended within its
 * missed pings, one that answers (every browser does on its own) stays, a
 * socket is watched once however many rooms it joins, and a closed one is let
 * go. The rooms it held close with it (Hocuspocus), and with them its
 * presence: test/collab.test.ts pins that the connected hook hands each
 * signed-in socket to the heartbeat.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { WebSocket, WebSocketServer } from "ws";

import { wsHeartbeat } from "../src/http/ws-heartbeat.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function serverWith(heartbeat: ReturnType<typeof wsHeartbeat>) {
  const http = createServer();
  const wss = new WebSocketServer({ server: http });
  const accepted: WebSocket[] = [];
  wss.on("connection", (socket) => {
    accepted.push(socket);
    heartbeat.watch(socket);
    heartbeat.watch(socket); // a second room on the same socket
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const connect = async (autoPong: boolean) => {
    const client = new WebSocket(url, { autoPong });
    await new Promise((resolve, reject) => client.once("open", resolve).once("error", reject));
    const closed = new Promise<number>((resolve) => client.once("close", (code) => resolve(code)));
    return { client, closed };
  };
  return {
    accepted,
    connect,
    async close() {
      heartbeat.stop();
      for (const socket of wss.clients) socket.terminate();
      await new Promise((resolve) => wss.close(resolve));
      await new Promise((resolve) => http.close(resolve));
    },
  };
}

test("a client that answers no ping is ended within its missed pings; one that answers stays", async (t) => {
  const lines: string[] = [];
  const heartbeat = wsHeartbeat({ intervalMs: 100, missed: 2, log: (line) => lines.push(line) });
  const server = await serverWith(heartbeat);
  t.after(() => server.close());
  const gone = await server.connect(false);
  const alive = await server.connect(true);
  await wait(50);
  assert.equal(heartbeat.size(), 2, "each socket watched once");

  const ended = await Promise.race([gone.closed, wait(1000).then(() => "still open")]);
  assert.equal(ended, 1006, "the silent client's socket was ended (no close handshake)");
  assert.match(lines.join("\n"), /answered none of 2 pings/);
  await wait(400);
  assert.equal(alive.client.readyState, WebSocket.OPEN, "the client that answers stays");
  assert.equal(heartbeat.size(), 1, "the ended socket is let go");

  alive.client.close();
  await alive.closed;
  await wait(50);
  assert.equal(heartbeat.size(), 0, "a closed socket is let go");
});

test("traffic counts as an answer: a client that keeps sending stays though its pongs are late", async (t) => {
  const heartbeat = wsHeartbeat({ intervalMs: 100, missed: 2, log: () => {} });
  const server = await serverWith(heartbeat);
  t.after(() => server.close());
  const busy = await server.connect(false);
  const sending = setInterval(() => busy.client.send("awareness"), 60);
  await wait(800);
  clearInterval(sending);
  assert.equal(busy.client.readyState, WebSocket.OPEN);
  busy.client.close();
});

test("anything that is no WebSocket is not watched", () => {
  const heartbeat = wsHeartbeat({ intervalMs: 100 });
  heartbeat.watch(undefined);
  heartbeat.watch({ readyState: 1 });
  assert.equal(heartbeat.size(), 0);
  heartbeat.stop();
});
