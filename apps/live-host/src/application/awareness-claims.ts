/**
 * Who may speak for an awareness client id in a live room (the review of the
 * presence replay fix). Hocuspocus (4.9) takes any newer state for any client
 * id from any connection and ties the id to the connection that sent it. A
 * writer of the same repo could replay a colleague's client id: the room then
 * held his state under her id, and her own answer (@designiq/live-client,
 * keepOwnPresence, a newer clock) cannot outbid a replay at a clock of 2^53 or
 * more, where adding 1 gives the same number. Nor can it while her tab holds no
 * state (a page hide) or after the room dropped hers (a background tab's late
 * renewal): she stayed out of the room, and out of get_presence `you`, until a
 * reload gave her a new client id.
 *
 * So the room decides it, whatever the clock: a client id belongs to the person
 * whose connection first announced a state for it while the room is loaded,
 * and only that person's connections (a second one after a half-open
 * reconnect, another tab) may send its state or remove it. Everything else in
 * an inbound update is dropped before Hocuspocus applies it, and nobody else
 * hears of it:
 *
 *   - a state or removal for a client id another person announced;
 *   - a state for a client id the room holds a state for that no connection
 *     announced (an AI client's lease, application/agent-presence.ts) or for
 *     the room's own client id;
 *   - a removal for a client id nobody announced: it would only raise the
 *     room's clock for that id, so that its owner's next states read as old.
 *
 * A peer's removal of a colleague is routine and dropped quietly: y-protocols
 * forwards the removal of every peer it timed out to the room. A state for
 * someone else's client id is no editor's doing; it is logged once per
 * connection.
 *
 * A limit: the claims live as long as the loaded room (a Hocuspocus Document).
 * A writer who announces a colleague's client id first after the room emptied
 * and unloaded (her tab offline meanwhile, nobody else in the room) holds it,
 * and her tab, when it is back, stays out of the room until a reload.
 */

/** the part of a Hocuspocus Document the claims read */
export interface AwarenessRoom {
  /** the room (Hocuspocus Document.name), for the log */
  name?: string;
  awareness: { clientID: number; getStates(): Map<number, unknown> };
}

/** the part of a Hocuspocus Connection the claims read: what onAuthenticate returned */
export interface AwarenessSender {
  context?: unknown;
}

/** the person behind a connection: the provider and login onAuthenticate admitted */
function personOf(connection: AwarenessSender): string {
  const user = (connection.context as { user?: { login?: unknown; provider?: unknown } } | undefined)?.user;
  const provider = typeof user?.provider === "string" ? user.provider : "";
  const login = typeof user?.login === "string" ? user.login : "";
  return `${provider}\n${login}`;
}

/** the login onAuthenticate admitted on a connection, for the log */
function loginOf(connection: AwarenessSender): string {
  return personOf(connection).split("\n")[1] || "(no login)";
}

export interface AwarenessClaims {
  /**
   * Drops from an inbound update of `connection` every state (from `states`)
   * and every removal (from `removed`) it may not send, in place, as
   * Hocuspocus' beforeHandleAwareness hook allows. Returns the client ids whose
   * STATE it dropped (a removal it dropped is routine, see above).
   */
  admit(
    room: AwarenessRoom,
    connection: AwarenessSender,
    states: Map<number, unknown>,
    removed: Set<number> | undefined,
  ): number[];
}

export function awarenessClaims(log: (line: string) => void = console.log): AwarenessClaims {
  /** per loaded room: each client id and the person who announced it first */
  const rooms = new WeakMap<AwarenessRoom, Map<number, string>>();
  /** connections that sent a state for someone else's client id, logged once each */
  const logged = new WeakSet<AwarenessSender>();

  return {
    admit(room, connection, states, removed) {
      let claims = rooms.get(room);
      if (claims === undefined) rooms.set(room, (claims = new Map()));
      const sender = personOf(connection);
      const held = room.awareness.getStates();
      const refused: number[] = [];
      for (const clientId of [...states.keys()]) {
        const owner = claims.get(clientId);
        if (owner === sender) continue;
        // unclaimed and unknown to the room: the sender announces it now
        if (owner === undefined && clientId !== room.awareness.clientID && !held.has(clientId)) {
          claims.set(clientId, sender);
          continue;
        }
        states.delete(clientId);
        refused.push(clientId);
      }
      for (const clientId of [...(removed ?? [])]) {
        if (claims.get(clientId) !== sender) removed!.delete(clientId);
      }
      if (refused.length > 0 && !logged.has(connection)) {
        logged.add(connection);
        log(
          `WARN: ${room.name ?? "a room"}: @${loginOf(connection)} sent a presence for a client id another ` +
            `person or the host announced there: not taken (logged once per connection)`,
        );
      }
      return refused;
    },
  };
}
