/**
 * The heartbeat of the signed-in WebSockets: a socket whose client vanished
 * (a laptop whose network dropped, a closed lid, a VPN that went down) sends
 * no close, and the Live Host learned of it only from its own timeouts: the
 * presence of an awareness state after 30 s, crossws's heartbeat after 30 to
 * 60 s, Hocuspocus's idle check after a minute. Its peers kept seeing the
 * person meanwhile (acceptance: 37 s). Every `intervalMs` each watched
 * socket gets a ping (a WebSocket control frame: a browser answers it on its
 * own, a busy page or a background tab included, and proxies pass it through
 * end to end), and one that answered none of the last `missed` pings is
 * ended: Hocuspocus closes its rooms, and its people leave their peers' view.
 * A client whose network comes back reconnects and rejoins on its own.
 */

/** the slice of a `ws` WebSocket (crossws's peer socket) the heartbeat uses */
export interface HeartbeatSocket {
  readonly readyState: number;
  ping(): void;
  terminate(): void;
  on(event: "pong" | "message" | "close", listener: () => void): unknown;
}

/** how often a signed-in socket is pinged */
export const HEARTBEAT_INTERVAL_MS = 5_000;
/** how many pings in a row a socket may leave unanswered: a dead one is ended 10 to 15 s after it went */
export const HEARTBEAT_MISSED = 2;

const OPEN = 1;

export interface WsHeartbeat {
  /** watch a signed-in socket until it closes; one watched already, or no WebSocket, is left as it is */
  watch(socket: unknown): void;
  /** the sockets watched now */
  size(): number;
  stop(): void;
}

const isSocket = (value: unknown): value is HeartbeatSocket => {
  const socket = value as Partial<HeartbeatSocket> | null | undefined;
  return (
    typeof socket?.ping === "function" && typeof socket.terminate === "function" && typeof socket.on === "function"
  );
};

export function wsHeartbeat(
  opts: { intervalMs?: number; missed?: number; log?: (line: string) => void } = {},
): WsHeartbeat {
  const intervalMs = opts.intervalMs ?? HEARTBEAT_INTERVAL_MS;
  const missed = Math.max(1, opts.missed ?? HEARTBEAT_MISSED);
  const log = opts.log ?? ((line: string) => console.log(line));
  /** each watched socket and the pings it has left unanswered */
  const sockets = new Map<HeartbeatSocket, number>();
  const timer = setInterval(() => {
    for (const [socket, unanswered] of sockets) {
      if (socket.readyState !== OPEN) continue;
      if (unanswered >= missed) {
        sockets.delete(socket);
        log(`ws heartbeat: a socket answered none of ${missed} pings in ${(missed * intervalMs) / 1000} s, ended`);
        socket.terminate();
        continue;
      }
      sockets.set(socket, unanswered + 1);
      try {
        socket.ping();
      } catch {
        // closing: its close takes it off the list
      }
    }
  }, intervalMs);
  timer.unref?.();
  return {
    watch(socket) {
      if (!isSocket(socket) || sockets.has(socket) || socket.readyState !== OPEN) return;
      sockets.set(socket, 0);
      const alive = (): void => {
        if (sockets.has(socket)) sockets.set(socket, 0);
      };
      socket.on("pong", alive);
      socket.on("message", alive);
      socket.on("close", () => sockets.delete(socket));
    },
    size: () => sockets.size,
    stop() {
      clearInterval(timer);
      sockets.clear();
    },
  };
}
