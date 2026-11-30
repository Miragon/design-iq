/**
 * The heartbeat of the signed-in WebSockets (http/ws-heartbeat.ts): a client
 * whose network vanished sends no close, and its peers kept seeing the person
 * until the host's own timeouts ran out, 30 s and more (acceptance). Pinned
 * over real `ws` sockets: a client that answers no ping is ended within its
 * missed pings, one that answers (every browser does on its own) stays, a
 * socket is watched once however many rooms it joins, a closed one is let
 * go, and one still sending one large message on a slow uplink is no silent
 * one. The rooms it held close with it (Hocuspocus), and with them its
 * presence: test/collab.test.ts pins that the connected hook hands each
 * signed-in socket to the heartbeat.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { test } from "node:test";

import { WebSocket, WebSocketServer } from "ws";

import { wsHeartbeat } from "../src/http/ws-heartbeat.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function serverWith(heartbeat: ReturnType<typeof wsHeartbeat>) {
  const http = createServer();
  const wss = new WebSocketServer({ server: http });
  const accepted: WebSocket[] = [];
  const messages: number[] = [];
  wss.on("connection", (socket) => {
    accepted.push(socket);
    socket.on("message", (data: Buffer) => messages.push(data.length));
    // what Hocuspocus hands the connected hook: crossws's proxy of the `ws` socket
    const peer = new Proxy(socket, { get: (target, prop) => Reflect.get(target, prop) });
    heartbeat.watch(peer);
    heartbeat.watch(peer); // a second room on the same socket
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
    messages,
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

test("a client still sending one large message is alive: its bytes count, though it answers no ping until the message is out (review)", async (t) => {
  const lines: string[] = [];
  const heartbeat = wsHeartbeat({ intervalMs: 100, missed: 2, log: (line) => lines.push(line) });
  const server = await serverWith(heartbeat);
  t.after(() => server.close());
  // a browser answers a ping only after the frame it is sending: this client answers none
  const slow = await server.connect(false);
  const raw = (slow.client as unknown as { _socket: Socket })._socket;
  // one binary frame of 24 KB, masked as a client's must be (a zero key leaves the bytes as they are),
  // trickled over 1.2 s: four times the 300 ms in which a silent client is ended
  const size = 24_000;
  const header = Buffer.alloc(14);
  header[0] = 0x82; // the whole message, binary
  header[1] = 0x80 | 127; // masked, a 64-bit length follows
  header.writeBigUInt64BE(BigInt(size), 2);
  raw.write(header); // and a mask key of four zero bytes
  for (let sent = 0; sent < size; sent += 1_000) {
    await wait(50);
    raw.write(Buffer.alloc(1_000, 7));
  }
  await wait(30);
  assert.deepEqual(server.messages, [size], "the message arrived whole");
  assert.equal(slow.client.readyState, WebSocket.OPEN, "and its socket was not ended on the way");
  assert.deepEqual(lines, []);
  // silent once it is out, it is ended as any silent client
  const ended = await Promise.race([slow.closed, wait(1000).then(() => "still open")]);
  assert.equal(ended, 1006);
});

test("anything that is no WebSocket is not watched", () => {
  const heartbeat = wsHeartbeat({ intervalMs: 100 });
  heartbeat.watch(undefined);
  heartbeat.watch({ readyState: 1 });
  assert.equal(heartbeat.size(), 0);
  heartbeat.stop();
});
