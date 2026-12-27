/**
 * Presence payload sanitizers — awareness states arrive from REMOTE peers and
 * are UNTRUSTED input (a hostile or version-skewed client can put arbitrary
 * JSON into its fields). Every consumer shape-checks at its boundary through
 * these: the live session (session.ts) before a peer reaches the canvas, and
 * the Live Host before a room's presence is answered to an MCP client.
 * Dependency-free on purpose — importable without the Hocuspocus provider.
 *
 * Two kinds of rules live here. sanitizeUser and sanitizeCanvas check types
 * and keep a peer's fields for the render sites, which guard them again.
 * The closed-shape rules (safePresenceColor, safePresenceLabel, sanitizePeer,
 * normalizeCanvas) give a shape with nothing a peer chose beyond the known
 * fields, capped: what the web draws and what the VS Code extension hands to
 * other extensions (apps/vscode/api/design-iq-api.d.ts names the same rules).
 */
import {
  type CanvasPresence,
  FALLBACK_PRESENCE_COLOR,
  PRESENCE_MAX_CANVAS_BYTES,
  PRESENCE_MAX_NAME,
  PRESENCE_MAX_SELECTION,
  presenceColorSlot,
  type PresenceUser,
} from "@designiq/contracts/live";

export { FALLBACK_PRESENCE_COLOR };

/** the roster identity, or undefined when the peer has not announced one */
export function sanitizeUser(raw: unknown): PresenceUser | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  if (typeof u.name !== "string" || typeof u.color !== "string") return undefined;
  // kind is a closed enum ("agent" renders distinctly) — anything else is
  // dropped, on a COPY: the state object belongs to the awareness protocol
  const { kind, ...rest } = u;
  return { ...rest, ...(kind === "agent" || kind === "human" ? { kind } : {}) } as unknown as PresenceUser;
}

/** the canvas state normalized to the contract shape, or undefined when the
 *  field is not an object at all */
export function sanitizeCanvas(raw: unknown): CanvasPresence | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const c = raw as { cursor?: unknown; selection?: unknown };
  const selection = Array.isArray(c.selection) ? c.selection.filter((id): id is string => typeof id === "string") : [];
  return { cursor: finitePoint(c.cursor), selection };
}

// ── the closed shape ─────────────────────────────────────────────────────────

/** hex colours only: a colour lands in generated CSS text and SVG attributes,
 *  where anything else could smuggle a rule past them */
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** a hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa) as given, else the fallback */
export function safePresenceColor(color: unknown): string {
  return typeof color === "string" && HEX_COLOR.test(color) ? color : FALLBACK_PRESENCE_COLOR;
}

/** a display name: C0 control characters, DEL, backslash and double quote
 *  (the breakers of a CSS string) removed, trimmed, cut to PRESENCE_MAX_NAME
 *  UTF-16 units, "?" when nothing is left */
export function safePresenceLabel(name: unknown): string {
  if (typeof name !== "string") return "?";
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f\\"]/g, "").trim();
  if (clean === "") return "?";
  const cut = clean.slice(0, PRESENCE_MAX_NAME);
  // a cut through a surrogate pair leaves half a character: drop it
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** who a peer is, closed: no other field */
export interface PeerUser {
  name: string;
  color: string;
  /** the colour's slot in PRESENCE_COLORS, or null */
  colorSlot: number | null;
  /** set by the Live Host for its agents; no socket client can claim it */
  kind: "human" | "agent";
}

/** another client of the room in the closed shape */
export interface Peer {
  clientId: number;
  user: PeerUser;
  /** absent while the peer has published no canvas */
  canvas?: CanvasPresence;
}

const finitePoint = (raw: unknown): { x: number; y: number } | null => {
  if (raw === null || typeof raw !== "object") return null;
  const { x, y } = raw as { x?: unknown; y?: unknown };
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
};

const encoder = new TextEncoder();
const utf8Bytes = (text: string): number => encoder.encode(text).length;

/**
 * A canvas as it may go on the wire, a new object that keeps no reference to
 * the input: the selection keeps non-empty strings, deduped in first-seen
 * order, at most PRESENCE_MAX_SELECTION, then drops trailing ids until the
 * JSON-encoded canvas is at most PRESENCE_MAX_CANVAS_BYTES UTF-8 bytes; a
 * cursor with a non-finite x or y becomes null. Anything that is not an object
 * with a selection array is null ("not here"). Never throws, also not on a
 * hostile object whose getters do.
 */
export function normalizeCanvas(raw: unknown): CanvasPresence | null {
  try {
    if (raw === null || typeof raw !== "object") return null;
    const { selection: ids, cursor: point } = raw as { selection?: unknown; cursor?: unknown };
    if (!Array.isArray(ids)) return null;
    const cursor = finitePoint(point);
    const selection: string[] = [];
    const seen = new Set<string>();
    // the JSON of the canvas grows by each id's JSON and a comma between two
    let bytes = utf8Bytes(JSON.stringify({ cursor, selection: [] }));
    for (const id of ids as unknown[]) {
      if (selection.length >= PRESENCE_MAX_SELECTION) break;
      if (typeof id !== "string" || id === "" || seen.has(id)) continue;
      seen.add(id);
      bytes += utf8Bytes(JSON.stringify(id)) + (selection.length > 0 ? 1 : 0);
      if (bytes > PRESENCE_MAX_CANVAS_BYTES) break;
      selection.push(id);
    }
    return { cursor, selection };
  } catch {
    return null;
  }
}

/**
 * A peer's awareness state in the closed shape, or undefined when it has
 * announced no user. The name and colour follow safePresenceLabel and
 * safePresenceColor, the slot is the colour's in PRESENCE_COLORS, kind is
 * "agent" only as the state says so (the Live Host strips it from every
 * socket client's state), and the canvas is normalizeCanvas's, absent when
 * that is null. Nothing else of the state is copied.
 */
export function sanitizePeer(clientId: number, state: unknown): Peer | undefined {
  try {
    if (!Number.isFinite(clientId) || state === null || typeof state !== "object") return undefined;
    const { user: rawUser, canvas: rawCanvas } = state as { user?: unknown; canvas?: unknown };
    if (rawUser === null || typeof rawUser !== "object" || Array.isArray(rawUser)) return undefined;
    const { name, color: rawColor, kind } = rawUser as { name?: unknown; color?: unknown; kind?: unknown };
    const color = safePresenceColor(rawColor);
    const user: PeerUser = {
      name: safePresenceLabel(name),
      color,
      colorSlot: presenceColorSlot(color),
      kind: kind === "agent" ? "agent" : "human",
    };
    const canvas = normalizeCanvas(rawCanvas);
    return canvas ? { clientId, user, canvas } : { clientId, user };
  } catch {
    return undefined;
  }
}
