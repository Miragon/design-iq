/**
 * The live-document contract — how a client addresses a collaborative document
 * on the Live Host. Shared by the server-side collab hooks, the web editor,
 * the VS Code extension and headless test guests, so the literals can't drift.
 *
 * NB the ONLY value exports in @designiq/contracts live here, and all are
 * erasable-syntax-safe (plain const / arrow function) — the type-stripped
 * backends can import them at runtime.
 */

/** the ONE Y.Text field carrying a TEXT-shaped live document's content */
export const CONTENT_KEY = "content";

/**
 * The STRUCTURED doc shape (docShape: "structured", epic #118 step 8) — the
 * element-wise CRDT lane for canvas notations. ELEMENTS_KEY holds a
 * Y.Map<elementId, Y.Map<attr, value>> (attribute-level merge: two users
 * editing different attributes of one EXISTING element converge — concurrent
 * CREATION of the same element id resolves whole-element last-writer-wins,
 * and the losing client's retained Y.Map reference is orphaned: re-read the
 * element from ELEMENTS_KEY after syncs and use collision-safe ids),
 * META_KEY a flat
 * Y.Map of document-level values. At rest the doc IS its canonical text
 * (the notation's DocCodec) — git/PR review, CAS, history and the validator
 * all keep working on text. CONTENT_KEY stays untouched: the two shapes
 * coexist per room, selected by the notation's descriptor.
 */
export const ELEMENTS_KEY = "elements";
export const META_KEY = "meta";

/**
 * Beside CONTENT_KEY, the canvas write log of a text-shaped document: a Y.Map
 * the canvas bindings of @designiq/live-client write in the same transaction
 * as their text change, holding the canvas writes no canvas has built on yet
 * and what each of their canvases held. It lets every peer tell crossing
 * canvas exports apart from a person's typing or an agent's save, and agree on
 * the one writer that repairs a merge the crossing exports broke (#274). The
 * document's content stays CONTENT_KEY.
 */
export const CANVAS_WRITES_KEY = "canvasWrites";
/** the repairs' loss notices: a Y.Map of writer → its latest write a repair
 *  wrote over, kept until that writer's canvas has told its person (#274) */
export const CANVAS_LOSSES_KEY = "canvasLosses";

/** room name = "<repo-full-name>/<repo-relative-path>" (multi-repo contract) */
export const roomName = (repoFullName: string, path: string): string => `${repoFullName}/${path}`;

// ── editor sign-in (the VS Code extension) ───────────────────────────────────
// A login started with ?editor=<uri scheme>&editor_state=<nonce> lands in the
// editor: the callback bounces the browser to
// <scheme>://EDITOR_EXTENSION_ID EDITOR_LOGIN_PATH?code=…&state=… and the
// editor exchanges the one-time code for its session (POST /auth/exchange —
// EditorLoginExchangeBody in ./live-host.ts). The Live Host BUILDS this target
// (live-host http/editor-login.ts); the extension registers the URI handler
// under the same id — a literal shared here so the two cannot drift.

/** publisher.name of the VS Code extension (apps/vscode/package.json — the
 *  two are pinned together by apps/vscode/src/test/unit/manifest.test.ts) */
export const EDITOR_EXTENSION_ID = "miragon-gmbh.design-iq";
/** the path of the extension's sign-in URI handler */
export const EDITOR_LOGIN_PATH = "/auth";

/** every room of one repo starts with this — the trailing slash keeps
 *  "acme/models-2" from ever matching "acme/models" */
export const roomPrefix = (repoFullName: string): string => `${repoFullName}/`;

// ── repository images (#290) ─────────────────────────────────────────────────
// A Markdown document's relative images are files of its repository. The Live
// Host serves them on one route, under the content API's authorization; the
// web client's Markdown view points the document's images there. Only these
// types are served: a document that names another file shows a placeholder.

/** the image types the Live Host serves from a repository, by lower-case extension */
export const REPO_IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

/** the largest repository image the Live Host serves (10 MiB) */
export const REPO_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** the MIME type of a repository image path, undefined for any other file */
export const repoImageType = (path: string): string | undefined => {
  const dot = path.lastIndexOf(".");
  const extension = dot < 0 ? "" : path.slice(dot).toLowerCase();
  return Object.hasOwn(REPO_IMAGE_TYPES, extension) ? REPO_IMAGE_TYPES[extension] : undefined;
};

/** the Live Host route of a repository image (`path` repo-relative) */
export const repoImageRoute = (repoFullName: string, path: string): string =>
  `/api/repos/${repoFullName}/image?path=${encodeURIComponent(path)}`;

// ── presence (awareness) — ephemeral, NEVER in the Y.Doc ─────────────────────
// Awareness is scoped per room (a room IS one file), so no docPath rides in
// the payload. y-monaco owns the awareness field "selection" — the canvas
// presence uses its own key.

export const AWARENESS_USER_KEY = "user";
export const AWARENESS_CANVAS_KEY = "canvas";

/** who a client is — the roster avatar and the cursor label */
export interface PresenceUser {
  name: string;
  color: string;
  avatarUrl?: string | null;
  /** "agent" = an AI client acting through the Live Host's /mcp on behalf of
   *  a person (the name says whom). SERVER-ASSERTED: the Live Host stamps it
   *  on the presence it publishes for agents and strips it from every
   *  ws-originated state, so a browser peer can never pose as one. Absent =
   *  human. */
  kind?: "human" | "agent";
}

/** The identity palette presenceColor hashes into (Miragon CI, #238). Every
 *  entry carries a WHITE name label at ≥ 4.5:1 — which also makes cursors and
 *  outlines ≥ 3:1 on the white canvas (pinned by test/live.test.ts).
 *  CI first: danger as it is, plus CI blau deepened toward schwarz. CI blau
 *  itself stays OUT — it is the LOCAL selection color (canvas outline, Monaco
 *  selection), and a peer outlined in it would read as your own selection. The
 *  CI green and amber carry no white text (CI §3.3). Seven people need more
 *  hues than the CI has: ochre, teal, deep green, magenta and brown are the
 *  documented exception (ochre and deep green are the CI warning and success
 *  before miragon-brand 1.8.0, kept so nobody's color changes) — no violet (CI
 *  anti-slop U9), no grey (the unknown-peer fallback, web presence-format).
 *  The length keys the hash: changing it reshuffles everyone's color, changing
 *  an entry recolors only the people on that slot. Five slots kept the hue
 *  family of the previous palette, whose orange and cyan carried white text
 *  at only 2.6 and 3.0:1. */
// Deliberately outside cd-tokens.generated.css: the Miragon CI defines no
// identity palette for collaborators, so these hues live here and only here.
// Every other colour in design-iq comes from the token copy.
// brand-lint exception: categorical identity hues (the reasoning above); every
// entry names its CI source or is one of the five exception hues
// brand-lint-disable
export const PRESENCE_COLORS = [
  "#92610a", // ochre
  "#0e7490", // teal
  "#29408b", // CI blau 55 % into schwarz (color-mix in srgb)
  "#0b7a55", // deep green
  "#b0207a", // magenta
  "#cd1839", // CI danger
  "#7b3f00", // brown
] as const;

/** the colour of a peer whose own is missing or no hex colour: the CI's
 *  neutral text-leise (pinned to the token by the web's presence test), so
 *  they read as "someone" rather than as a person's identity hue
 *  (presenceColor never hands out a grey). Not kontur: names sit on it in
 *  white, and kontur carries white text at only 3.4:1, text-leise at 5.6:1. */
export const FALLBACK_PRESENCE_COLOR = "#6b6666";
// brand-lint-enable

// The caps every presence publisher keeps and every reader enforces (the
// VS Code API's .d.ts names the same numbers): the Live Host refuses an
// awareness message over its ephemeral cap, and Hocuspocus then closes the
// document, so a canvas is capped at its SOURCE.
/** selected ids per canvas: nobody renders more outlines per peer */
export const PRESENCE_MAX_SELECTION = 50;
/** UTF-8 bytes of a JSON-encoded canvas, a quarter of the room's cap */
export const PRESENCE_MAX_CANVAS_BYTES = 16_000;
/** at most one cursor-only update per this many ms (about 30 a second) */
export const PRESENCE_CURSOR_INTERVAL_MS = 33;
/** UTF-16 units of a displayed peer name */
export const PRESENCE_MAX_NAME = 24;

/** a colour's slot in PRESENCE_COLORS, compared after lowercasing and
 *  dropping an alpha of ff; null for any other colour. A consumer on another
 *  theme draws its own variant of the slot's hue. Erasable-syntax-safe. */
export const presenceColorSlot = (color: string): number | null => {
  const lower = color.toLowerCase();
  const opaque = /^#[0-9a-f]{6}ff$/.test(lower) ? lower.slice(0, 7) : lower;
  const slot = (PRESENCE_COLORS as readonly string[]).indexOf(opaque);
  return slot < 0 ? null : slot;
};

/** presence color, DETERMINISTIC per principal — the same person shows up in
 *  the same color on every device, session and client (web, VS Code, the
 *  Live Host's agent presence). Erasable-syntax-safe on purpose: the
 *  type-stripped backend calls it at runtime. */
export const presenceColor = (principal: string): string => {
  let hash = 0;
  for (const ch of principal) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length] ?? PRESENCE_COLORS[0];
};

/** where a client is on the CANVAS. The cursor is in the diagram
 *  coordinates of the notation's ROOT view (BPMN DI of the root plane, the
 *  DMN DRD, a Miragon renderer's diagram space, a board's flow position),
 *  zoom/pan-independent; null when the pointer is off-canvas or the client
 *  shows another view (a drill-down plane, a decision table). */
export interface CanvasPresence {
  cursor: { x: number; y: number } | null;
  /** selected element ids */
  selection: string[];
}

// ── room migration (#208) — a stateless message, NEVER in the Y.Doc ──────────
// A rename gives an open model a new file, and rooms are keyed by path: the
// Live Host tells every peer of the old room where the document went, then
// closes the room. A client reopens the document at `to` (same Yjs history —
// the lineage moved along); an older client simply sees its document close.

// FROZEN — the value never follows a product rename. Clients are deployed
// independently of the Live Host (installed VS Code extension builds, browser
// tabs left open across a deploy, widgets open in a chat) and match on exactly
// this string: under any other value they no longer follow a moved document
// to its new path, it just closes on them. Pinned by test/live.test.ts.
export const MOVED_NOTICE = "bpmiq/moved"; // legacy-name-ok: wire value older clients match on

/** the document of this room now lives at `to` */
export interface MovedNotice {
  type: typeof MOVED_NOTICE;
  /** the new repo-relative path of the document */
  to: string;
  /** the new room — what a client that addresses rooms (VS Code) reopens */
  room: string;
  /** who renamed it (display name) */
  by: string;
}

/** The words a Live Host refuses a room with when the file on disk is a
 *  structured document (a board) its strict reader would not write back
 *  whole: "<path> is not a board this host can open without losing content:
 *  line 3 is no JSON". The refusal reaches a client as its authentication
 *  failure's reason, so a client tells it from a denied access by this phrase:
 *  the web shows the reason as text, with no "access denied" before it; VS
 *  Code shows a fixed sentence with the room and the line, since its
 *  notifications read link syntax in the reason (an element id it quotes). */
export const UNREADABLE_DOCUMENT = "this host can open without losing content";

/** whether a room's refusal reason says its file cannot be opened without
 *  losing content (UNREADABLE_DOCUMENT), not that access was denied */
export const isUnreadableRefusal = (reason: string): boolean => reason.includes(UNREADABLE_DOCUMENT);

/** The words a Live Host refuses a room with when its file is gone: renamed,
 *  moved or deleted while the room was closed (a tab offline, asleep), so no
 *  moved notice reached the client. Like UNREADABLE_DOCUMENT it reaches a client
 *  as its authentication failure's reason: "processes/order.bpmn is no longer in
 *  this repository: …". */
export const GONE_DOCUMENT = "is no longer in this repository";

/** the refusal reason for a room whose file `path` is gone */
export const goneReason = (path: string): string => `${path} ${GONE_DOCUMENT}: it was renamed, moved or deleted`;

/** whether a room's refusal reason says its file is gone (GONE_DOCUMENT), not that access was denied */
export const isGoneRefusal = (reason: string): boolean => reason.includes(GONE_DOCUMENT);

/** the stateless payload the Live Host broadcasts into the old room */
export const movedNotice = (repoFullName: string, to: string, by: string): string =>
  JSON.stringify({ type: MOVED_NOTICE, to, room: roomName(repoFullName, to), by });

/** a stateless payload read as a MovedNotice — undefined for anything else
 *  (other stateless traffic, malformed JSON). The payload is server-sent, but
 *  the shape is still checked: `to` becomes a navigation target. */
export const parseMovedNotice = (payload: string): MovedNotice | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  const p = parsed as Partial<MovedNotice> | null;
  if (p?.type !== MOVED_NOTICE || typeof p.to !== "string" || p.to === "" || p.to.includes("..")) return undefined;
  if (typeof p.room !== "string" || !p.room.endsWith(`/${p.to}`)) return undefined;
  return { type: MOVED_NOTICE, to: p.to, room: p.room, by: typeof p.by === "string" ? p.by : "" };
};

// ── main changed a file open here: a stateless message, NEVER in the Y.Doc ──

/**
 * The default branch has a newer version of this room's file than the room holds
 * (a commit made in the git host while the file was open): the catch-up writes it
 * only once nobody has the file open, since the editors' write-through would put
 * the room's version right back. The room hears so when the catch-up finds it and
 * when someone joins while it waits; `waiting: false` once it is taken in. An editor
 * says so and offers to take it in now (POST …/upstream).
 */
export const UPSTREAM_NOTICE = "designiq/upstream";

export interface UpstreamNotice {
  type: typeof UPSTREAM_NOTICE;
  /** the default branch's name */
  branch: string;
  waiting: boolean;
}

export const upstreamNotice = (branch: string, waiting: boolean): string =>
  JSON.stringify({ type: UPSTREAM_NOTICE, branch, waiting });

/** a stateless payload read as an UpstreamNotice; undefined for anything else */
export const parseUpstreamNotice = (payload: string): UpstreamNotice | undefined => {
  let p: { type?: unknown; branch?: unknown; waiting?: unknown } | undefined;
  try {
    p = JSON.parse(payload) as typeof p;
  } catch {
    return undefined;
  }
  if (p?.type !== UPSTREAM_NOTICE || typeof p.branch !== "string" || typeof p.waiting !== "boolean") return undefined;
  return { type: UPSTREAM_NOTICE, branch: p.branch.slice(0, 255), waiting: p.waiting };
};

// ── store state: a stateless message, NEVER in the Y.Doc ────────────────────
// An editor's unsynced count reaches 0 once the room has its change, whether or
// not the Live Host could then store it (live.db refused it, the file did, the
// document is over LIVE_MAX_DOC_BYTES). The host tells the room's editors when
// its store starts failing (and a client that joins while it fails), and again
// once a store worked; a client that loses its connection no longer knows and
// hears it anew after it rejoins.

export const STORE_NOTICE = "designiq/store";

/** the room's last store worked (`stored`), or why it failed */
export interface StoreNotice {
  type: typeof STORE_NOTICE;
  stored: boolean;
  /** why the store failed (absent when stored) */
  reason?: string;
  /** live.db holds the change and only the model's file lacks it, so a restart
   *  keeps it; false: the change is in the host's memory only */
  inLiveDb?: boolean;
}

/** the stateless payload the Live Host sends: a failure, or none (stored) */
export const storeNotice = (failure?: { reason: string; inLiveDb: boolean }): string =>
  JSON.stringify(
    failure
      ? { type: STORE_NOTICE, stored: false, reason: failure.reason, inLiveDb: failure.inLiveDb }
      : { type: STORE_NOTICE, stored: true },
  );

/** a stateless payload read as a StoreNotice; undefined for anything else */
export const parseStoreNotice = (payload: string): StoreNotice | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  const p = parsed as Partial<StoreNotice> | null;
  if (p?.type !== STORE_NOTICE || typeof p.stored !== "boolean") return undefined;
  if (p.stored) return { type: STORE_NOTICE, stored: true };
  return {
    type: STORE_NOTICE,
    stored: false,
    reason: typeof p.reason === "string" ? p.reason : "",
    inLiveDb: p.inLiveDb === true,
  };
};

/** the reason the Live Host gives when a signed-in user already holds as many live
 *  connections as one user may (LIVE_MAX_WS_PER_USER): an authentication refusal the
 *  editor names instead of "access denied" */
export const TOO_MANY_CONNECTIONS = "too-many-connections";

/** the close code (RFC 6455: Try Again Later) of a WebSocket the Live Host refused at
 *  its connection cap before sign-in; its close reason says which cap. The client
 *  keeps retrying, and says why it is not live yet */
export const CONNECTION_CAP_CLOSE = 1013;

/** the reason the Live Host closes a room with when a client brings the history of
 *  another document under the same name: the model was deleted and created anew, or
 *  its history was lost, while the client was away. Merging that history would put
 *  the old content into the new document a second time; the client reopens the room
 *  with an empty document instead */
export const STALE_HISTORY = "stale-history";

/** the reason the Live Host closes a room with when a client brings the history the
 *  document had before the host renewed it: a history that grew to the size limit
 *  (LIVE_MAX_DOC_BYTES) starts anew from the same content. Merging the old one would
 *  put the content in a second time; as with STALE_HISTORY the client reopens the room,
 *  and what it changed since its last sync was not applied */
export const HISTORY_RENEWED = "history-renewed";

/** the Y.Map the Live Host marks a lineage's start in, with an entry no client ever
 *  writes or reads: every client that synced with the lineage then shares its
 *  client, an empty document's too, which the history check (STALE_HISTORY) needs
 *  to tell it from a client of another document */
export const LINEAGE_KEY = "lineage";

/** the reason the Live Host closes a room for a session whose update would push the
 *  document past its size limit (LIVE_MAX_DOC_BYTES): that update was not applied */
export const DOC_TOO_LARGE = "doc-too-large";

/** the reason the Live Host refuses a room with when the token is no session it
 *  knows: the session ended (a session lasts a working day from its sign-in) or was
 *  signed out, and it is no widget ticket either. Told apart from a denied access
 *  ("permission-denied", a revoked right), so a client asks the person to sign in
 *  again instead of saying access was denied. Pinned by test/live.test.ts */
export const SESSION_EXPIRED = "session-expired";
