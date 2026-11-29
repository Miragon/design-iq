/**
 * The live upgrade: mint a single-use ws ticket over the bridge, open the
 * SAME Hocuspocus/Yjs session the web SPA uses (openLiveSession + the
 * engine's own live-client binding), and hand the canvas over to CRDT sync —
 * remote edits appear live, local edits persist continuously, no autosave
 * round-trips.
 *
 * Strictly progressive: if the host CSP blocks the socket, the ticket tool is
 * absent (read-only host), or the sync never arrives, we resolve undefined and
 * the caller stays on the bridge-autosave path. The widget must never be
 * broken by a host that doesn't honour connectDomains.
 *
 * Two hooks keep the hand-over lossless: beforeBind flushes unsaved canvas
 * state BEFORE the first Yjs import replaces the canvas, and onDead reports a
 * post-upgrade death — the ticket is single-use, so the provider's automatic
 * reconnect re-sends a consumed token and can never re-authenticate; the
 * caller must re-mint a ticket or fall back to autosave.
 *
 * The host ends a ticket's room with what minted it: the MCP client's bearer
 * token at its expiry (minutes to an hour), a stored session at its sign-out.
 * Such an end (SESSION_EXPIRED over a socket that stays) is no death: the
 * widget mints a fresh ticket over the bridge, with the client's current
 * token, and signs the SAME session in again (reauthenticate), whose document
 * holds what the host refused meanwhile and sends it. Only a mint that fails
 * (the identity can no longer get a token) or a fresh ticket refused again is
 * the death, so the cut-off holds for whoever cannot sign in any more.
 *
 * Moved from mcp-app/live.ts (#156): the App became an injected mint(), the
 * session opener is injectable (the node --test suite fakes the socket), and
 * the one bpmn-specific line — bindBpmn — became the engine's bindLive.
 */
import { SESSION_EXPIRED } from "@designiq/contracts/live";
import { type AwarenessPeer, openLiveSession } from "@designiq/live-client";

import type { PresenceSurface, RemotePresence } from "../../lib/presence-canvas.ts";
import type { LiveEngine } from "./engine.ts";
import type { LiveHandle, LiveHooks, PeerLabel } from "./lifecycle.ts";

export const SYNC_TIMEOUT_MS = 6000;

export interface WsTicket {
  ticket: string;
  url: string;
  room: string;
  expiresInSeconds: number;
  /** the presence to announce — the human in the AI host, as the web app
   *  names and colors them (absent on an older Live Host: stay anonymous) */
  user?: { name: string; color: string };
}

/** what tryLive uses of a live-client session — the test fakes exactly this */
export type LiveSessionLike = Pick<
  ReturnType<typeof openLiveSession>,
  | "doc"
  | "content"
  | "awareness"
  | "onSynced"
  | "onDisconnect"
  | "onDocClose"
  | "destroy"
  | "setUser"
  | "setCanvasPresence"
  | "onAwarenessStates"
  | "reauthenticate"
>;

export interface LiveDeps {
  /** mint_ws_ticket over the bridge — a throw (tool absent on a read-only
   *  host, denied) means "stay on autosave" */
  mint(): Promise<WsTicket>;
  /** openLiveSession — injectable so the tests fake the socket */
  open?: (opts: Parameters<typeof openLiveSession>[0]) => LiveSessionLike;
  /** default SYNC_TIMEOUT_MS */
  syncTimeoutMs?: number;
}

export type TryLiveHooks = LiveHooks;

/** the pill's roster from the awareness states the session already receives:
 *  announced peers only (self is excluded upstream), agents flagged — the
 *  colour stays the peer's own (untrusted: the DOM sanitizes it) */
export function peerLabels(peers: readonly AwarenessPeer[]): PeerLabel[] {
  return peers.flatMap((p) =>
    p.user ? [{ name: p.user.name, color: p.user.color, kind: p.user.kind === "agent" ? "agent" : "human" }] : [],
  ) as PeerLabel[];
}

export async function tryLive(
  deps: LiveDeps,
  engine: LiveEngine,
  hooks: TryLiveHooks,
): Promise<LiveHandle | undefined> {
  let ticket: WsTicket;
  try {
    ticket = await deps.mint();
  } catch {
    return undefined; // tool absent (read-only host) or denied — stay on autosave
  }
  const open = deps.open ?? openLiveSession;
  const syncTimeoutMs = deps.syncTimeoutMs ?? SYNC_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    let established = false; // a handle was handed out — deaths go to onDead
    let dead = false;
    let upgrading = false; // onSynced fires on every (re)sync — upgrade once
    let brokenDuringUpgrade = false; // drop/doc-close between sync and bind
    function die(): void {
      if (dead) return;
      dead = true;
      hooks.onDead();
    }
    // a break between sync and bind must abort the upgrade, not establish a
    // handle on a dead transport (the "sync arrived, the ws works" assumption
    // is stale once the flush round-trips have run)
    function broke(): void {
      if (established) die();
      else if (upgrading) brokenDuringUpgrade = true;
    }
    /** the ticket the session signs in with: a renewal's is the next sign-in's */
    let current = ticket;
    /** a fresh ticket is being minted, or signs in: a refusal now is the death */
    let renewing = false;
    // the host ended the room with the token that minted the ticket: mint a fresh
    // one with the client's current token, then sign the same session in again
    function renew(): void {
      renewing = true;
      deps.mint().then(
        (fresh) => {
          if (dead) return; // dropped or torn down meanwhile
          current = fresh;
          session.reauthenticate();
        },
        () => die(),
      );
    }
    const session = open({
      url: ticket.url,
      room: ticket.room,
      // read at every sign-in: a renewal signs in with its fresh ticket
      token: () => current.ticket,
      onAuthenticationFailed: (reason) => {
        if (!established) {
          finish(undefined);
          return;
        }
        if (reason === SESSION_EXPIRED && !renewing && !dead) {
          renew();
          return;
        }
        die();
      },
    });
    // presence: the web roster shows who is in the room, and a widget user
    // without a user field is nobody there (#115 filters them) — announce
    // the human the ticket was minted for
    if (ticket.user) session.setUser({ name: ticket.user.name, color: ticket.user.color });
    // post-upgrade, a drop IS the death — don't wait for the reconnect to
    // reach the server and be refused; if it never reaches it (host down,
    // user offline), the auth failure would never fire and the widget would
    // keep claiming live sync while edits pile up in the local doc only.
    // Pre-sync drops are the provider's normal retry dance — ignored.
    session.onDisconnect(broke);
    // the server can also close just THIS document over a live socket (e.g.
    // it rejected an oversized update) — no reconnect follows, so it is a
    // death too, not a drop
    session.onDocClose(broke);
    const timer = setTimeout(() => finish(undefined), syncTimeoutMs);

    function finish(handle: LiveHandle | undefined): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!handle) session.destroy();
      resolve(handle);
    }

    session.onSynced(() => {
      renewing = false; // signed in again (a renewal): the next end renews again
      if (settled || upgrading) return;
      upgrading = true;
      // sync arrived, the ws works — don't let the flush (bridge save
      // round-trips) race the connect timeout
      clearTimeout(timer);
      void (async () => {
        const proceed = await hooks.beforeBind().catch(() => false);
        if (settled) return; // auth died during the flush — session is gone
        if (!proceed || brokenDuringUpgrade) {
          finish(undefined);
          return;
        }
        // the Y.Text is the source of truth from here on — the engine's
        // binding imports it and keeps both directions in sync (the web
        // SPA's exact mechanism)
        // presence rides the same session: the human's pointer/selection for
        // the web co-editors, theirs (and the agents') on this canvas — the
        // web shell's exact fan-out (live-editor.tsx), peers without a user
        // field have not announced themselves yet
        const presence: PresenceSurface = {
          setLocal: (p) => session.setCanvasPresence(p),
          onRemote: (cb) =>
            session.onAwarenessStates((peers) => cb(peers.filter((p): p is RemotePresence => p.user !== undefined))),
        };
        const unbind = engine.bindLive(session.content, session.doc, {
          onConflict: hooks.onConflict,
          onImportError: hooks.onImportError,
          presence,
          sync: { awareness: session.awareness, onUnrenderable: hooks.onUnrenderable, onLossy: hooks.onLossy },
        });
        established = true;
        // the roster rides the same awareness — from establish on, so a failed
        // upgrade never shows people the widget is not editing with
        // (the states change on every remote cursor move — only a roster change reports)
        let roster: string | undefined;
        const offPeers = hooks.onPeers
          ? session.onAwarenessStates((peers) => {
              const labels = peerLabels(peers);
              const key = JSON.stringify(labels);
              if (key === roster) return;
              roster = key;
              hooks.onPeers?.(labels);
            })
          : undefined;
        finish({
          snapshot: () => session.content.toString(),
          destroy() {
            dead = true; // a deliberate teardown must not report a death
            offPeers?.();
            unbind();
            session.destroy();
          },
        });
      })();
    });
  });
}
