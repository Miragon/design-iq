/**
 * The WebSocket upgrade's gate: the connection cap (domain/conn-limit.ts) per client
 * address (./client-address.ts), before Hocuspocus takes the socket.
 *
 * A refused upgrade used to be destroyed without a byte. The browser saw a dropped
 * connection (close 1006), retried in silence, and the editor said "Still connecting…"
 * forever. A browser's WebSocket never shows the status of a failed handshake either,
 * so a 503 would read the same. The gate completes the handshake and closes at once
 * with 1013 (Try Again Later) and a reason, which the live client can show.
 *
 * An admitted socket's bytes are handled for its connection (src/log.ts forConnection):
 * until it signs in, what ws, crossws and Hocuspocus log of them (a frame ws refuses, a
 * message Hocuspocus cannot read, each an error line with its stack) is a stranger's
 * line, bounded and throttled (review M51).
 */
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

import { CONNECTION_CAP_CLOSE } from "@designiq/contracts/live";

import { CONNECTION_HEADER, type ConnectionLimiter } from "../domain/conn-limit.ts";
import { forConnection, newConnectionLog } from "../log.ts";
import type { ClientAddress } from "./client-address.ts";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const REASONS = {
  total: "the Live Host is at its connection limit",
  address: "too many connections from your network address",
  pending: "the Live Host is at its limit of connections waiting to sign in",
} as const;

export interface WsGateOptions {
  limiter: ConnectionLimiter;
  address: ClientAddress;
  /** hands an admitted upgrade to the WebSocket server (Hocuspocus's crossws) */
  upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
  /** a connection that has not signed in this long after its upgrade is ended;
   *  undefined: never (LIVE_AUTH=none, where no connection signs in) */
  signInWithinMs?: number;
  /** what a connection may send before it signs in; past it, it is ended */
  unsignedBytes?: number;
  /** true once a shutdown began (http/shutdown.ts): an upgrade is refused, the client
   *  retries and finds the next host. Absent: never */
  closing?: () => boolean;
  /** where a refused or ended connection is told (server.ts throttles it: a stranger
   *  causes these, review M51); default console.log */
  log?: (line: string) => void;
}

/** how often a waiting connection's bytes are looked at */
const UNSIGNED_CHECK_MS = 250;

/** how long a refused socket may take to read its close frame before it is destroyed */
const REFUSAL_GRACE_MS = 2000;

export function wsGate(opts: WsGateOptions): (request: IncomingMessage, socket: Duplex, head: Buffer) => void {
  let shown = false;
  /** the admitted sockets by connection id: an eviction ends one */
  const sockets = new Map<string, Duplex>();
  const log = opts.log ?? ((line: string) => console.log(line));
  return (request, socket, head) => {
    // an upgrade on a keep-alive connection that outlived the listener: no room is
    // loaded into a host that is going away
    if (opts.closing?.()) {
      refuseUpgrade(request, socket, "the Live Host is restarting");
      return;
    }
    const address = opts.address.of(request.socket.remoteAddress, request.headers);
    if (!shown) {
      // once per boot: what the cap counts per, so an operator can check LIVE_TRUSTED_PROXIES
      shown = true;
      console.log(
        `ws client address: ${address} (peer ${request.socket.remoteAddress ?? "unknown"}; ${opts.address.describe})`,
      );
    }
    const admission = opts.limiter.admit(address);
    if ("refused" in admission) {
      log(
        `ws upgrade refused: ${admission.refused === "address" ? "address" : "host"} at its ` +
          `${admission.refused === "pending" ? "cap of connections waiting to sign in" : "connection cap"} ` +
          `(active ${opts.limiter.active}, address ${address}, peer ${request.socket.remoteAddress ?? "unknown"})`,
      );
      refuseUpgrade(request, socket, REASONS[admission.refused]);
      return;
    }
    // the connection's id for onAuthenticate, which signs it in (moves it from the
    // address's bucket to the user's); whatever a client sent in this header is gone
    request.headers[CONNECTION_HEADER] = admission.id;
    if (admission.evict !== undefined) {
      log(`ws connection ended: it waited to sign in and made room for one from ${address}`);
      sockets.get(admission.evict)?.destroy();
      sockets.delete(admission.evict);
    }
    sockets.set(admission.id, socket);
    socket.once("close", () => {
      sockets.delete(admission.id);
      opts.limiter.release(admission.id);
    });
    if (opts.signInWithinMs !== undefined) {
      // a client sends its token right after the socket opens; one that does not
      // only holds a slot (and pongs every ping, so Hocuspocus never times it out)
      const deadline = setTimeout(() => {
        if (opts.limiter.signedIn(admission.id)) return;
        log(`ws connection ended: no sign-in within ${opts.signInWithinMs} ms (address ${address})`);
        socket.destroy();
      }, opts.signInWithinMs);
      deadline.unref();
      socket.once("close", () => clearTimeout(deadline));
      // and what it may send meanwhile: frames up to the document limit are buffered
      // whole, before anyone looks at them (review of H2)
      const budget = opts.unsignedBytes;
      if (budget !== undefined && "bytesRead" in socket) {
        const watch = setInterval(() => {
          if (opts.limiter.signedIn(admission.id)) return clearInterval(watch);
          if ((socket as unknown as { bytesRead: number }).bytesRead <= budget) return;
          clearInterval(watch);
          log(`ws connection ended: more than ${budget} bytes before a sign-in (address ${address})`);
          socket.destroy();
        }, UNSIGNED_CHECK_MS);
        watch.unref();
        socket.once("close", () => clearInterval(watch));
      }
    }
    handledFor(socket);
    opts.upgrade(request, socket, head);
  };
}

/** every 'data' event of `socket` (what ws parses, and all it leads to) runs for one
 *  connection of the log's: a stranger's until it signs in (src/log.ts) */
function handledFor(socket: Duplex): void {
  const of = newConnectionLog();
  const emit = socket.emit;
  socket.emit = function (this: Duplex, event: string | symbol, ...args: unknown[]): boolean {
    return event === "data"
      ? forConnection(of, () => emit.call(this, event, ...args))
      : emit.call(this, event, ...args);
  } as Duplex["emit"];
}

/**
 * Complete the handshake and close at once with 1013 and `reason` (ASCII, at most 123
 * bytes). The socket is the gate's to end: after an upgrade Node's HTTP server no
 * longer reads it, watches it for errors or closes it. So a reset from the client is
 * swallowed (unhandled, it would stop the process), what the client sends is
 * discarded, and the socket is destroyed once the client had time to read the frame
 * (or never needed one), or it would hold its file descriptor outside every cap.
 */
export function refuseUpgrade(request: IncomingMessage, socket: Duplex, reason: string): void {
  socket.on("error", () => socket.destroy());
  socket.resume();
  const grace = setTimeout(() => socket.destroy(), REFUSAL_GRACE_MS);
  grace.unref();
  socket.once("close", () => clearTimeout(grace));
  const key = request.headers["sec-websocket-key"];
  if (typeof key !== "string" || key.length === 0) {
    socket.end("HTTP/1.1 503 Service Unavailable\r\nRetry-After: 5\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  const accept = createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
  const text = Buffer.from(reason.replace(/[^\x20-\x7e]/g, "?"), "ascii").subarray(0, 123);
  const payload = Buffer.alloc(2 + text.length);
  payload.writeUInt16BE(CONNECTION_CAP_CLOSE, 0);
  text.copy(payload, 2);
  socket.end(
    Buffer.concat([
      Buffer.from(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      ),
      // a server's frame is unmasked: FIN + close opcode, then the payload length
      Buffer.from([0x88, payload.length]),
      payload,
    ]),
  );
}
