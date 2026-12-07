/**
 * The Hocuspocus collaboration hooks — the room lifecycle, extracted from
 * server.ts so it is unit-testable (server.ts opens a listener on import).
 *
 *   onAuthenticate   → session (from OAuth login) + PER-REPO write permission
 *                      for the room being joined (AccessCache); the grant the
 *                      connection lasts as long as (live-grants.ts)
 *   onLoadDocument   → restore Yjs lineage from SQLite, else seed from the
 *                      repo's workspace tree (persisting the seed eagerly — #103);
 *                      a structured file its codec's strict reader refuses is
 *                      not opened at all (UnreadableDocumentError); a lineage
 *                      the size limit blocked is renewed (renewLineage)
 *   onStoreDocument  → persist lineage + debounced write-through to the tree;
 *                      a store that fails is recorded (store-health.ts); one
 *                      only the size limit refused renews the lineage in place
 *   beforeUnloadDocument → a room whose last store failed stays loaded
 *   connected        → a client joining a room whose store fails hears so; one
 *                      joining once a shutdown began is closed at once; the
 *                      connection ends with its grant from now on, and its
 *                      socket is on the heartbeat (http/ws-heartbeat.ts); one
 *                      joining a room whose file main changed meanwhile hears so
 *   beforeHandleMessage → nothing from a connection whose grant ended (a
 *                      sign-out, the session's end, a right taken away)
 *   beforeHandleAwareness → a client id's presence only from the person who
 *                      announced it (awareness-claims.ts); kind "agent" only
 *                      from the host
 *   onChange         → the repo's last live edit (repo-activity.ts, #213)
 *
 * Every dependency is injected (no module state); the hook parameter types are
 * the MINIMAL structural surfaces each hook reads, so tests call them directly
 * with fake payloads while server.ts spreads them into `new Server({...})`
 * (a hook taking a narrower payload accepts Hocuspocus' full one).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { replaceFile } from "@designiq/content-core/replace";
import {
  AWARENESS_USER_KEY,
  CONTENT_KEY,
  DOC_TOO_LARGE,
  ELEMENTS_KEY,
  goneReason,
  HISTORY_RENEWED,
  LINEAGE_KEY,
  META_KEY,
  SESSION_EXPIRED,
  STALE_HISTORY,
  storeNotice,
  TOO_MANY_CONNECTIONS,
} from "@designiq/contracts/live";
import { readSnapshot, reconcileSnapshot } from "@designiq/live-client/structured";
import { updateText } from "@designiq/live-client/text";
import { byExtension } from "@designiq/notations";
import { type DocCodec, docCodecForPath } from "@designiq/notations/codecs";
import { modelFileRefusal } from "@designiq/notations/content";
import { xmlProblem } from "@designiq/notations/elements";
import * as Y from "yjs";

import type { LineageStore } from "../adapters/sqlite/lineage-store.ts";
import type { Session } from "../adapters/sqlite/sessions.ts";
import { isCrossSite } from "../auth/none.ts";
import { CONNECTION_HEADER, type ConnectionLimiter } from "../domain/conn-limit.ts";
import type { DocSizeGuard } from "../domain/doc-size-guard.ts";
import {
  type ContentConfigLookup,
  NotAContentRepoError,
  type RegistryLookup,
  splitRoom,
  toDiskPath,
  UnreadableDocumentError,
  type WorkspaceEnsure,
} from "../domain/rooms.ts";
import { growsDocument, syncPayload } from "../domain/sync-message.ts";
import { asHost, expectedEnd, signedIn } from "../log.ts";
import type { ConnectedRepo } from "../repos/registry.ts";
import { refusalDeadline, refusalWait } from "./authz.ts";
import { awarenessClaims, type AwarenessRoom, type AwarenessSender } from "./awareness-claims.ts";
import { ConnectionEnded, type GrantedConnection, type LiveGrant, type LiveGrants } from "./live-grants.ts";
import type { RepoActivity } from "./repo-activity.ts";
import type { RoomMigrations } from "./room-migrations.ts";
import type { StoreHealth } from "./store-health.ts";

/** per-message cap for doc-exempt (awareness/stateless) traffic — a real
 *  cursor+selection state is < 2 KB, this is headroom, not a target */
export const MAX_EPHEMERAL_BYTES = 64_000;

export interface CollabDeps {
  lineage: Pick<LineageStore, "load" | "save" | "saveSeed" | "isSeed"> &
    // the hash of the text each room last wrote to its file (review L30); absent: no
    // file is checked for a change made outside designIQ
    Partial<Pick<LineageStore, "written" | "markWritten">>;
  docGuard: DocSizeGuard;
  maxDocBytes: number;
  sessions: { get(id: string | undefined): Session | undefined };
  /** `checkTime` (repos/access.ts): how long a refused join waits (application/authz.ts
   *  refusalWait); absent: it waits for nothing */
  access: {
    canWrite(session: Session, repo: ConnectedRepo): Promise<boolean>;
    checkTime?(repos: readonly ConnectedRepo[]): number;
  };
  /** `list`: every connected repository, whose connections' check time a refused join
   *  waits for (application/authz.ts refusalWait); absent (tests): a refusal waits for none */
  registry: RegistryLookup & { list?(): readonly ConnectedRepo[] };
  workspaces: WorkspaceEnsure;
  /** the repo's content config (designiq.yml) — rooms exist only inside its processes folder */
  contentConfig: ContentConfigLookup;
  /** LIVE_AUTH=none (auth/none.ts, ADR 0007): every ws join IS this principal,
   * whatever token the client sent — absent = authenticated mode (session id / ticket) */
  local?: Session["user"];
  /** the host's public origin — the Origin fallback of none mode's cross-site gate */
  publicUrl?: string;
  /** repo-qualified document names of live rooms (shared with reconcile + API) */
  liveDocs: Set<string>;
  /** a room's load is past its ensure, the catch-up that ensure ran included: from
   *  here until it is in liveDocs it reads and seeds from its file, which no catch-up
   *  may rewrite under it (review L16). Absent: not told */
  reading?: (documentName: string) => void;
  /** single-use ws tickets minted by the MCP-App widget's mint_ws_ticket tool
   * (application/ws-tickets.ts); absent: the ticket path is off. `by`: the
   * session that minted it, which the connection lasts no longer than */
  wsTickets?: {
    redeem(
      ticket: string,
      room: string,
    ): { login: string; provider: string; by?: Session; checked?: boolean } | undefined;
  };
  /** what admitted each open connection (live-grants.ts): it ends once its session
   *  ended or its right was taken away. Absent (LIVE_AUTH=none): it lasts as long
   *  as its socket */
  grants?: Pick<LiveGrants, "ofSession" | "ofTicket" | "refusal" | "track">;
  /** the STRUCTURED lane's codec per room path (epic #118 step 8) — defaults
   * to the registry resolution (@designiq/notations/codecs docCodecForPath: the board's
   * codec for a .board, undefined for every text notation); tests inject
   * their own */
  docCodec?: (path: string) => DocCodec | undefined;
  /** rename bookkeeping (#208): a retired room never persists again, a held
   *  room's load waits for its migration — absent = no renames in flight */
  migrations?: Pick<RoomMigrations, "isRetired" | "forget" | "settled"> &
    Partial<Pick<RoomMigrations, "awaitCheckout">>;
  /** the start page's "Updated X ago" (#213): a real edit in a room marks
   *  its repo as changed (throttled there) — absent = not recorded */
  activity?: Pick<RepoActivity, "liveEdit">;
  /** the connection cap (domain/conn-limit.ts): a connection that signs in leaves
   *  its network address's bucket for its user's. Absent = not counted per user */
  connections?: Pick<ConnectionLimiter, "signIn">;
  /** which rooms could not be stored (store-health.ts): recorded here, asked by
   *  a REST/MCP save and /healthz; such a room stays loaded and is retried until
   *  a store works. Absent = not recorded, nothing held (a failed store throws) */
  storeHealth?: Pick<StoreHealth, "failed" | "stored" | "forget" | "holds" | "failure" | "shuttingDown">;
  /** a refused sign-in, told here instead of through Hocuspocus, which logs each one
   *  with its stack (about 870 bytes for one message from a stranger, review M51):
   *  the error thrown on carries the reason the client gets and no message. Absent:
   *  the refusal is thrown as it is */
  refused?: (room: string, why: string) => void;
  /** the signed-in sockets' heartbeat (http/ws-heartbeat.ts): a socket whose client
   *  vanished is ended within seconds, and its people leave their peers' view. Absent:
   *  the host learns of it from its own timeouts, half a minute and more later */
  heartbeat?: { watch(socket: unknown): void };
  /** the notice a client joining `room` hears while main's newer version of its file
   *  waits until nobody has it open (UpstreamNotice), undefined when none waits */
  upstreamWaiting?: (room: string) => string | undefined;
}

/** a store that did not happen: why, and whether live.db took the change
 *  (then only the file lacks it) */
class NotStored extends Error {
  readonly reason: string;
  readonly inLiveDb: boolean;
  constructor(room: string, reason: string, inLiveDb: boolean, cause?: unknown) {
    super(`${room}: not stored: ${reason}`, cause === undefined ? undefined : { cause });
    this.reason = reason;
    this.inLiveDb = inLiveDb;
  }
}

/**
 * A refused unload. Hocuspocus logs the error of a hook, stack and all, when it
 * has a message, and asks before every unload (each REST or MCP read of the
 * room, the last editor leaving): this one has none. The failure itself is
 * logged once per reason (store-health.ts).
 */
class StaysLoaded extends Error {
  readonly room: string;
  readonly why: string;
  constructor(room: string, why: string) {
    super();
    this.name = "StaysLoaded";
    this.room = room;
    this.why = why;
  }
}

/** the grant onAuthenticate put into a connection's context (Hocuspocus types it unknown) */
const grantOf = (context: unknown): LiveGrant | undefined =>
  typeof context === "object" && context !== null && "grant" in context
    ? (context as { grant: LiveGrant }).grant
    : undefined;

/** a text's mark in live.db (LineageStore.written) */
const textHash = (text: string): string => createHash("sha256").update(text).digest("hex");

/** whether the file at `disk` already reads as `content` through `codec`
 *  (false when it cannot be read: the write-through then recreates it) */
async function holdsDocument(disk: string, content: string, codec: DocCodec): Promise<boolean> {
  let onDisk: string;
  try {
    onDisk = await readFile(disk, "utf8");
  } catch {
    return false;
  }
  return onDisk === content || codec.encode(codec.decode(onDisk)) === content;
}

/**
 * A lineage renewed (review M38): a new history that starts from the document's
 * content. Every change leaves its trace in a Yjs history (a deleted character
 * stays as a tombstone, about 50 bytes per canvas move), and no encoding drops them
 * while the history stays the same one: re-encoding the document or merging its
 * updates gives the same bytes. A model edited long enough reached the size limit
 * and took no edit any more. The renewed history holds what the document says now,
 * with the lineage's mark and the mark of its renewal, and nothing of the old one: a
 * client that still holds the old history (a tab that was away) is refused
 * (HISTORY_RENEWED) and reloads.
 */
function renewedLineage(old: Y.Doc, codec: DocCodec | undefined): Y.Doc {
  const renewed = new Y.Doc();
  if (codec) reconcileSnapshot(renewed, readSnapshot(old));
  else renewed.getText(CONTENT_KEY).insert(0, old.getText(CONTENT_KEY).toString());
  renewed.getMap(LINEAGE_KEY).set("seeded", true);
  renewed.getMap(LINEAGE_KEY).set(RENEWED, true);
  return renewed;
}

/** the entry of LINEAGE_KEY a renewed lineage carries: a foreign history in it is
 *  most likely the one it had before (HISTORY_RENEWED, not STALE_HISTORY) */
const RENEWED = "renewed";

export function makeCollabHooks(deps: CollabDeps) {
  const {
    lineage,
    docGuard,
    maxDocBytes,
    sessions,
    access,
    registry,
    workspaces,
    contentConfig,
    local,
    publicUrl,
    liveDocs,
    reading,
    wsTickets,
    migrations,
    activity,
    connections,
    storeHealth,
    grants,
    refused,
    heartbeat,
    upstreamWaiting,
  } = deps;
  /** when an edit refused at the size limit last had its room measured, and when a
   *  room at the limit last had its connections closed (closeAtLimit) */
  const measuredAtLimit = new Map<string, number>();
  const closedAtLimit = new Map<string, number>();
  /** who may speak for each awareness client id of a loaded room */
  const claims = awarenessClaims();

  /** count this connection against `login` from now on; a user holding too many is refused */
  const signIn = (login: string, requestHeaders: { get(name: string): string | null } | undefined): void => {
    if (connections && !connections.signIn(requestHeaders?.get(CONNECTION_HEADER), login)) {
      // the reason reaches the client (permission-denied message): the editor names it
      throw Object.assign(new Error(`@${login}: too many live connections`), { reason: TOO_MANY_CONNECTIONS });
    }
  };

  /** rooms whose text is no well-formed XML right now, with the reason last logged */
  const notWellFormed = new Map<string, string>();
  /** the text each loaded room last wrote to (or found in) its file */
  const written = new Map<string, string>();
  /** each loaded room's state as live.db holds it (or, for a document over the
   *  size limit, its file): taken at the load and at every store live.db took */
  const durable = new Map<string, Y.Snapshot>();

  /**
   * A file-authoritative lineage meets its file: when the file differs, its content
   * goes into the document as an edit of this lineage (the smallest text change, or
   * a structured document's element-wise reconcile) and the row is stored again,
   * still file-authoritative. A structured file its strict reader refuses closes
   * the room, as a seed from it would. False when the file said nothing new.
   */
  const continueWithFile = async (document: Y.Doc, documentName: string, disk: string): Promise<boolean> => {
    const codec = codecOf(documentName);
    const onDisk = await readFile(disk, "utf8");
    if (codec) {
      const refused = codec.check?.(onDisk);
      if (refused !== undefined) throw new UnreadableDocumentError(pathOf(documentName), refused);
      // a valid file in another form (an empty board, other key order) is the same document
      if (codec.encode(readSnapshot(document)) === codec.encode(codec.decode(onDisk))) return false;
      reconcileSnapshot(document, codec.decode(onDisk));
    } else {
      const text = document.getText(CONTENT_KEY);
      if (text.toString() === onDisk) return false;
      updateText(text, onDisk);
    }
    const continued = Y.encodeStateAsUpdate(document);
    if (continued.length <= maxDocBytes) lineage.saveSeed(documentName, continued);
    lineage.markWritten?.(documentName, textHash(onDisk));
    console.log(`lineage continued: ${documentName} (took in the workspace file, changed since the last store)`);
    return true;
  };

  /**
   * A file changed outside designIQ (review L30: an operator's edit in the workspace,
   * a pull in the in-place checkout) under a lineage with edits: the file no longer
   * hashes to what the room last wrote there. Its text goes into the document as an
   * edit, as for a file-authoritative row, instead of the next store writing the
   * lineage's state back over it without a word. A row without a hash (written by an
   * older host) is not checked. A file that hashes otherwise but says the same (the
   * lineage got ahead of its file when a host stopped between the two) changes nothing.
   */
  const takeInOutside = async (document: Y.Doc, documentName: string, disk: string): Promise<void> => {
    const mark = lineage.written?.(documentName);
    if (mark === undefined) return;
    const onDisk = await readFile(disk, "utf8").catch(() => undefined);
    if (onDisk === undefined || textHash(onDisk) === mark) return;
    if (await continueWithFile(document, documentName, disk)) {
      console.log(`WARN: ${documentName} was changed outside designIQ since its last store: taken into the model`);
    }
    lineage.markWritten?.(documentName, textHash(onDisk));
  };

  /** connections whose first sync step showed a history of this room's document */
  const historyChecked = new WeakSet<object>();

  /**
   * Whose history a client's sync message carries. "ours": its state vector shares a
   * client with the room's document (every client that ever synced with this
   * lineage holds the seed's) or is empty (a fresh client). "foreign": it shares
   * none, or an update builds on items of a client the room has never seen. A room
   * with an empty document cannot tell ("unknown"), and nothing in it could be
   * doubled either.
   */
  const historyOf = (document: Y.Doc, message: Uint8Array): "ours" | "foreign" | "unknown" => {
    try {
      return historyIn(document, message);
    } catch {
      return "unknown"; // a message Yjs cannot read: Hocuspocus refuses it on its own
    }
  };
  const historyIn = (document: Y.Doc, message: Uint8Array): "ours" | "foreign" | "unknown" => {
    const payload = syncPayload(message);
    if (!payload) return "unknown";
    const room = Y.decodeStateVector(Y.encodeStateVector(document));
    if (payload.kind === "state") {
      const client = Y.decodeStateVector(payload.data);
      if (client.size === 0 || room.size === 0) return "ours";
      for (const id of client.keys()) if (room.has(id)) return "ours";
      return "foreign";
    }
    if (room.size === 0) return "unknown";
    // an update sent before the first sync step (queued while the client was
    // offline): its items may only build on the room's clients or its own
    const { structs, ds } = Y.decodeUpdate(payload.data);
    const own = new Set(structs.map((struct) => struct.id.client));
    const known = (id: unknown): boolean => !(id instanceof Y.ID) || room.has(id.client) || own.has(id.client);
    for (const struct of structs) {
      const item = struct as { origin?: unknown; rightOrigin?: unknown; parent?: unknown };
      if (!known(item.origin) || !known(item.rightOrigin) || !known(item.parent)) return "foreign";
    }
    for (const client of ds.clients.keys()) if (!room.has(client) && !own.has(client)) return "foreign";
    return "unknown";
  };

  /** room → its repo's fullName, for onChange: it runs on EVERY applied
   *  update, and splitRoom pays a registry read per path segment — resolved
   *  once per loaded room, dropped on unload (the map stays bounded) */
  const roomRepos = new Map<string, string>();

  /** the repo-relative path of a room */
  const pathOf = (documentName: string): string =>
    documentName.slice(splitRoom(documentName, registry).repo.fullName.length + 1);

  const codecOf = (documentName: string): DocCodec | undefined =>
    (deps.docCodec ?? docCodecForPath)(pathOf(documentName));

  /**
   * Resolve a room to disk AND reject symlinks. toDiskPath (pure domain) does
   * the lexical containment; resolve() is blind to symlinks, so a *.bpmn
   * symlink to .git/config or out of the checkout would otherwise be read and
   * written through, by the load and by every write-through. The model file
   * guard every lane shares (@designiq/notations/content modelFileRefusal) runs here in
   * the application layer, so the domain module stays pure.
   */
  const resolveRoom = async (documentName: string): Promise<string> => {
    const disk = await toDiskPath(documentName, registry, workspaces, contentConfig);
    const { repo } = splitRoom(documentName, registry);
    const workspace = await workspaces.ensure(repo);
    const cfg = contentConfig(workspace);
    if (!cfg) throw new NotAContentRepoError(repo.fullName);
    const refusal = modelFileRefusal(disk, workspace, cfg.processes);
    if (refusal !== undefined) throw new Error(`${documentName} ${refusal}: it is never read or written`);
    return disk;
  };

  /**
   * Persist a room: its lineage into live.db, then its text into its file. Throws
   * NotStored when storage failed: over the size limit or refused by live.db (the
   * change is in memory only), or the file refused the write (live.db has it). A
   * room whose file the guard refuses (a symlink, a way out of the models folder)
   * throws its refusal as before.
   *
   * A room that has not changed since it was loaded or live.db last took it
   * loses nothing when the size limit or live.db keeps it out: live.db holds it
   * already (for a document over the limit, its file does, and the next load
   * reads it from there again). Such a store is no failure, and the room does not
   * stay loaded for it: a REST or MCP read of a model over the limit (its
   * disconnect always stores) held the room until a restart, which then logged a
   * loss of a change nobody made.
   */
  const storeRoom = async (
    document: Y.Doc,
    documentName: string,
    instance: { closeConnections(name?: string): void } | undefined,
  ): Promise<void> => {
    const state = Y.snapshot(document);
    const before = durable.get(documentName);
    const unchanged = before !== undefined && Y.equalSnapshots(before, state);
    const update = Y.encodeStateAsUpdate(document);
    docGuard.stored(documentName, update.length); // re-anchor the ingest guard's estimate
    if (update.length > maxDocBytes) {
      // an oversized room never reaches SQLite or the file: the cap keeps the
      // durable footprint bounded; a changed one stays in memory, told as a failure
      if (unchanged) {
        console.log(
          `skip persist: ${documentName} is ${update.length}B (> ${maxDocBytes}B cap), unchanged since its load or last store: not written`,
        );
        return;
      }
      // its history passed the limit while the room was loaded (the ingest guard counts
      // a message's bytes, Yjs may add a few to split an item): stored under a new
      // history instead, so nothing is lost and the room is not held until a restart
      if (await renewInPlace(document, documentName, update.length, state, instance)) return;
      throw new NotStored(
        documentName,
        `the document is ${update.length} bytes, over the ${maxDocBytes} byte limit (LIVE_MAX_DOC_BYTES)`,
        false,
      );
    }
    try {
      lineage.save(documentName, update);
      durable.set(documentName, state);
    } catch (e) {
      const why = `live.db refused it: ${(e as Error).message.split("\n")[0]}`;
      if (!unchanged) throw new NotStored(documentName, why, false, e);
      // live.db holds this state already; the file may still be behind it
      console.log(`${documentName}: ${why}; unchanged since its load or last store, so nothing is lost`);
    }
    await writeThrough(document, documentName);
  };

  /** the room's text into its file, when it changed (live.db already has it);
   *  NotStored when the file refused the write */
  const writeThrough = async (document: Y.Doc, documentName: string): Promise<void> => {
    const codec = codecOf(documentName);
    const content = codec ? codec.encode(readSnapshot(document)) : document.getText(CONTENT_KEY).toString();
    // the checkout waits behind whatever the repository's chain runs: a rename, a move
    // or a delete there retires the room without waiting for this store (it would wait
    // for the chain this store waits for), and its state went with the retire. Found
    // retired, the store writes nothing, or the old file would come back. Retired, a
    // failure on its way there (the checkout's fetch, the file guard that found the file
    // renamed under it) fails nothing either: thrown, it failed the store, and Hocuspocus
    // kept the retired room loaded for good
    const checkedOut = migrations?.awaitCheckout?.(documentName);
    let disk: string;
    try {
      disk = await resolveRoom(documentName);
    } catch (e) {
      if (migrations?.isRetired(documentName)) return;
      throw e;
    } finally {
      checkedOut?.();
    }
    if (migrations?.isRetired(documentName)) return;
    // a structured file that already holds this document, as its codec reads
    // it, keeps its bytes: merely opening or reading a board (a REST read's
    // direct connection always stores on disconnect) must not turn an empty
    // or otherwise valid but non-canonical file into a changed one
    if (codec && (await holdsDocument(disk, content, codec))) return;
    // an XML model (BPMN, DMN) that is no well-formed XML right now (a merge
    // that crossed, a tag half typed in the source view) is written as it is:
    // the file, the lineage and the workspace's changes stay one state, which
    // the catch-up and "Load latest" rely on. The log says so once per state;
    // the canvases' repair or the next edit heals it, the release refuses it
    const broken = byExtension(documentName)?.mediaKind === "xml" ? xmlProblem(content) : undefined;
    if (broken !== undefined && notWellFormed.get(documentName) !== broken) {
      console.log(`WARN: ${documentName} is written while it is no well-formed XML (${broken})`);
    }
    if (broken === undefined) notWellFormed.delete(documentName);
    else notWellFormed.set(documentName, broken);
    const last = written.get(documentName);
    const onDisk = await readFile(disk, "utf8").catch(() => undefined);
    // the file changed outside designIQ while the room is loaded (review L30)
    if (last !== undefined && onDisk !== undefined && onDisk !== last && onDisk !== content) {
      if (content === last) {
        // nothing changed in the room since: the file's version goes into it, as an edit
        await continueWithFile(document, documentName, disk);
        written.set(documentName, onDisk);
        console.log(`WARN: ${documentName} was changed outside designIQ while it was open: taken into the model`);
        return;
      }
      console.log(
        `WARN: ${documentName} was changed outside designIQ while it was open and changed in the model too: ` +
          "the model's version replaces the file's",
      );
    }
    // a store that changed nothing (every REST or MCP read stores on disconnect)
    // leaves the file alone: no write, no reader ever sees it half written
    if (last === content) return;
    if (onDisk !== content) {
      try {
        await replaceFile(disk, content);
      } catch (e) {
        const why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
        throw new NotStored(documentName, `the file refused it: ${why}`, true, e);
      }
      console.log(`write-through: ${documentName} (${content.length} chars)`);
    }
    written.set(documentName, content);
    lineage.markWritten?.(documentName, textHash(content));
  };

  /**
   * A stored lineage the size limit blocked (DocSizeGuard.blocked) or one past it, at
   * its load (nobody has synced with the room yet): a new history from what it says,
   * the file taken in first as at every load of a file-authoritative row, stored under the same
   * flag (renewedLineage). Undefined (the lineage is resumed as it is) when the new
   * history would not be less than half the size: the content itself is that large.
   */
  const renewLineage = async (
    documentName: string,
    stored: Uint8Array,
    seedRow: boolean,
    disk: string,
  ): Promise<Uint8Array | undefined> => {
    const old = new Y.Doc();
    try {
      Y.applyUpdate(old, new Uint8Array(stored));
      if (seedRow) await continueWithFile(old, documentName, disk);
      const renewed = renewedLineage(old, codecOf(documentName));
      const update = Y.encodeStateAsUpdate(renewed);
      renewed.destroy();
      const share = `${Math.round((100 * stored.length) / maxDocBytes)}% of LIVE_MAX_DOC_BYTES`;
      if (update.length * 2 > stored.length) {
        console.log(
          `WARN: ${documentName}'s history is ${stored.length}B (${share}), and its content alone ${update.length}B`,
        );
        return undefined;
      }
      try {
        if (seedRow) lineage.saveSeed(documentName, update);
        else lineage.save(documentName, update);
      } catch (e) {
        console.log(`${documentName}: lineage not renewed, live.db refused it: ${(e as Error).message.split("\n")[0]}`);
        return undefined;
      }
      console.log(
        `lineage renewed: ${documentName} (its history was ${stored.length}B, ${share}; now ${update.length}B): ` +
          "a client that still holds the old history reloads the model",
      );
      return update;
    } finally {
      old.destroy();
    }
  };

  /**
   * A room whose history passed the size limit while it was loaded, its content still
   * well under it (storeRoom): its content is stored under a new history (renewedLineage)
   * and written through, and its editors are closed, so it unloads (each store until
   * then finds it unchanged) and its next load reads the renewed lineage. A client that
   * still holds the old history is refused (HISTORY_RENEWED) and reloads. False when
   * the content alone does not fit: the store fails as before. Before, such a room
   * stayed loaded until a restart, which then dropped what changed since its last store.
   */
  const renewInPlace = async (
    document: Y.Doc,
    documentName: string,
    bytes: number,
    state: Y.Snapshot,
    instance: { closeConnections(name?: string): void } | undefined,
  ): Promise<boolean> => {
    const renewed = renewedLineage(document, codecOf(documentName));
    const update = Y.encodeStateAsUpdate(renewed);
    renewed.destroy();
    if (update.length > maxDocBytes) return false;
    try {
      lineage.save(documentName, update);
    } catch (e) {
      throw new NotStored(documentName, `live.db refused it: ${(e as Error).message.split("\n")[0]}`, false, e);
    }
    await writeThrough(document, documentName);
    durable.set(documentName, state);
    docGuard.renewsAtLoad(documentName); // renewed now: not again at its next load
    console.log(
      `lineage renewed in place: ${documentName} (its history was ${bytes}B, past LIVE_MAX_DOC_BYTES; now ` +
        `${update.length}B): its editors are closed and reload the model`,
    );
    if (instance) setTimeout(() => instance.closeConnections(documentName), 0);
    return true;
  };

  /**
   * An edit refused at the size limit in a room whose own size is at RENEW_AT_SHARE
   * (domain/doc-size-guard.ts) of it or more: every edit is refused there from now on,
   * and the room stays as it is while anyone is in it. It is marked for renewal
   * (DocSizeGuard.blocked) and its connections are closed (each editor is told to
   * reload; the refused edit was not applied anyway), so it unloads after its last
   * store and its next load renews it; a room held for a store that fails unloads once
   * one works. The guard may refuse on its estimate alone, so the room is measured
   * here: at most once every 5 s per room (a full encode), closed at most once every
   * half minute.
   */
  const closeAtLimit = (
    documentName: string,
    document: Y.Doc,
    instance: { closeConnections(name?: string): void } | undefined,
  ): void => {
    const now = Date.now();
    const since = (at: number | undefined): number => (at === undefined ? Number.POSITIVE_INFINITY : now - at);
    if (!instance || since(measuredAtLimit.get(documentName)) < 5_000) return;
    if (since(closedAtLimit.get(documentName)) < 30_000) return;
    measuredAtLimit.set(documentName, now);
    if (!docGuard.blocked(documentName, Y.encodeStateAsUpdate(document).length)) return;
    closedAtLimit.set(documentName, now);
    // a room a failed store holds does not unload when its editors go: it loads renewed
    // only once a store worked (store-health.ts retries it)
    const held = storeHealth?.holds(documentName) === true;
    console.log(
      `${documentName} is at the size limit (LIVE_MAX_DOC_BYTES): its editors are closed, it loads renewed` +
        (held ? " once a store of it works (its last store failed)" : ""),
    );
    // after the refusal reached the client whose message is being handled
    setTimeout(() => instance.closeConnections(documentName), 0);
  };

  /** who a join is: a session, a widget ticket or the local principal, else a refusal */
  /**
   * The room's repository for a join of `session`, which may write it, or the refusal.
   * A repository that is not connected and one the person cannot write are refused
   * alike, and after the same wait (application/authz.ts refusalDeadline: from the
   * join's start, as long as the slowest connection's access checks take, read before
   * the join asks anything), so neither the
   * reason nor the time tells which repositories are connected (finding 17 and its
   * review). A join that is let in asks for its own repository only.
   */
  const everyRepo =
    registry.list === undefined ? undefined : { list: (): readonly ConnectedRepo[] => registry.list?.() ?? [] };
  const writableRoom = async (session: Session, documentName: string): Promise<ConnectedRepo> => {
    // when a refusal may answer, read before anything is asked
    const refuseAt = everyRepo ? refusalDeadline({ registry: everyRepo, access }) : 0;
    let repo: ConnectedRepo;
    try {
      repo = splitRoom(documentName, registry).repo;
    } catch (e) {
      await refusalWait(refuseAt);
      throw e;
    }
    if (!(await access.canWrite(session, repo))) {
      // made before the wait, as a room of no connected repository's was: after it, only
      // this refusal would answer later by the time it takes (its stack)
      const refusal = new Error(`@${session.user.login}: no write access to ${repo.fullName}`);
      await refusalWait(refuseAt);
      throw refusal;
    }
    return repo;
  };

  const authenticate = async ({
    token,
    documentName,
    requestHeaders,
  }: {
    token: string;
    documentName: string;
    requestHeaders?: { get(name: string): string | null };
  }) => {
    // LIVE_AUTH=none: the local principal, whatever token was sent (ADR 0007), once the
    // room is one (malformed and unknown rooms refused first). Not so when the browser
    // says the page is from another site (auth/none.ts): such a join can only get in on
    // a widget ticket, below
    if (local && !isCrossSite((n) => requestHeaders?.get(n), publicUrl)) {
      splitRoom(documentName, registry);
      return { user: local, documentName };
    }
    // who first, then the room: a join without a session or a ticket is refused as one
    // whatever room it names, so it learns nothing of which repositories are connected.
    // The ws token is a session id (issued by the login) …
    const session = sessions.get(token);
    if (session) {
      const repo = await writableRoom(session, documentName);
      // the connection lasts as long as the session and its right (beforeHandleMessage,
      // connected); a sign-out while the right was asked refuses the join
      const grant = grants?.ofSession(session, repo.fullName, documentName);
      if (grants && !grant) {
        throw Object.assign(new Error("the session ended while its join was checked"), { reason: SESSION_EXPIRED });
      }
      signIn(session.user.login, requestHeaders);
      return { user: session.user, documentName, ...(grant ? { grant } : {}) };
    }
    // … or a single-use ticket (room-bound; a widget's write access was checked at
    // mint time, seconds ago; a page's is asked now: application/ws-tickets.ts)
    const ticket = wsTickets?.redeem(token, documentName);
    if (ticket) {
      const { by, checked, ...ticketUser } = ticket;
      // a page's ticket (POST /api/ws-ticket) is its session: the join is that session's.
      // A widget's was minted for a room whose write right was checked then
      let repo: ConnectedRepo;
      if (checked === false) {
        if (!by) throw new Error(`@${ticketUser.login}: a page's ticket names no session`);
        repo = await writableRoom(by, documentName);
      } else {
        repo = splitRoom(documentName, registry).repo;
      }
      // it lasts as long as the session that minted it, which may have ended since
      const grant = by && grants ? grants.ofTicket(by, repo.fullName, documentName) : undefined;
      if (by && grants && !grant) {
        throw Object.assign(new Error("the session that minted this ticket ended"), { reason: SESSION_EXPIRED });
      }
      signIn(ticketUser.login, requestHeaders);
      return { user: ticketUser, documentName, ...(grant ? { grant } : {}) };
    }
    // no session (it ended or was signed out) and no ticket: its own reason, not
    // "permission-denied", so the editor asks the person to sign in again
    throw Object.assign(new Error("invalid session — sign in via the web app"), { reason: SESSION_EXPIRED });
  };

  return {
    async onAuthenticate(payload: {
      token: string;
      documentName: string;
      /** the upgrade request's headers (Hocuspocus hands a WHATWG Headers) */
      requestHeaders?: { get(name: string): string | null };
    }) {
      // the host's own work, though a stranger's message led to it: an access check's
      // or a clone's lines are logged as any (src/log.ts)
      const who = await asHost(async () => {
        if (!refused) return authenticate(payload);
        try {
          return await authenticate(payload);
        } catch (e) {
          refused(payload.documentName, e instanceof Error ? e.message : String(e));
          // Hocuspocus logs a hook's error only when it has a message, and sends the
          // client nothing but its reason
          throw Object.assign(new Error(), { reason: (e as { reason?: unknown }).reason });
        }
      });
      // signed in: from now on this connection's lines are no stranger's
      signedIn();
      return who;
    },

    async onLoadDocument({ document, documentName }: { document: Y.Doc; documentName: string }) {
      // a rename is moving this document here right now (#208) — wait for its
      // file + lineage instead of seeding a second history from a half state
      await migrations?.settled(documentName);
      const disk = await resolveRoom(documentName);
      // past its own ensure: a catch-up counts the room as open from here on, not
      // before, so the one its ensure ran brought main's version of its file first
      reading?.(documentName);
      // renamed, moved or deleted while no one had it open: the client says so
      // instead of "permission-denied" (the reason is what it receives)
      if (!existsSync(disk)) {
        throw Object.assign(new Error(`no such file: ${documentName}`), { reason: goneReason(pathOf(documentName)) });
      }
      // NB docGuard.load() below must stay AFTER every throw site in this hook (the
      // last one drops it again): a failed load never fires afterUnloadDocument (no
      // document registered), so a guard entry registered before a throw would leak
      // forever.
      const stored = lineage.load(documentName);
      if (stored) {
        const seedRow = lineage.isSeed(documentName);
        // a lineage the size limit blocks starts anew from what it says (renewLineage):
        // an edit was refused at the limit there (closeAtLimit), or it is past the limit
        // (LIVE_MAX_DOC_BYTES lowered). Any other is resumed, near the limit too: a tab
        // that was away still merges what it changed
        const renew = docGuard.renewsAtLoad(documentName) || stored.length > maxDocBytes;
        const renewed = renew ? await renewLineage(documentName, stored, seedRow, disk) : undefined;
        if (renewed) {
          Y.applyUpdate(document, renewed);
        } else {
          // resume the persisted lineage: never re-seed on top of it
          Y.applyUpdate(document, new Uint8Array(stored));
          if (seedRow) {
            // A file-authoritative row (a seed no client edited since, or a file
            // rewritten out of band: a catch-up, "Load latest", a conflict kept as
            // main). If the file now differs, the lineage takes it in as an edit and
            // goes on. Dropping it and seeding afresh let any client that still held
            // the old history (a tab asleep, a dropped socket) merge that history
            // into the new seed: the whole model twice, on disk too (review H8, H13).
            await continueWithFile(document, documentName, disk);
          } else {
            // an edited row's file changed outside designIQ meanwhile (review L30)
            await takeInOutside(document, documentName, disk);
          }
        }
        const bytes = Y.encodeStateAsUpdate(document).length;
        docGuard.load(documentName, bytes);
        if (bytes > maxDocBytes) {
          // its content alone is past the limit (renewing it gained nothing): every edit
          // session on it is refused at ingest until LIVE_MAX_DOC_BYTES is raised
          console.log(`WARN: ${documentName} restored at ${bytes}B (> ${maxDocBytes}B cap): ws edits will be refused`);
        }
        const size = codecOf(documentName)
          ? `${document.getMap(ELEMENTS_KEY).size} elements`
          : `${document.getText(CONTENT_KEY).length} chars`;
        console.log(`restored: ${documentName} (${size} from live.db)`);
      } else {
        const codec = codecOf(documentName);
        const unseeded = codec
          ? document.getMap(ELEMENTS_KEY).size === 0 && document.getMap(META_KEY).size === 0
          : document.getText(CONTENT_KEY).length === 0;
        if (unseeded) {
          const content = await readFile(disk, "utf8");
          // a structured file is read as strictly as its codec writes it back:
          // the total decode skips what it cannot read (a line that is no
          // JSON, a repeated id), and the first store would write exactly that
          // loss to disk, a REST read included (its direct connection stores
          // on disconnect). The room stays closed and the file untouched; the
          // error tells the client which line (UnreadableDocumentError)
          const refused = codec?.check?.(content);
          if (refused !== undefined) throw new UnreadableDocumentError(pathOf(documentName), refused);
          if (codec) reconcileSnapshot(document, codec.decode(content));
          else document.getText(CONTENT_KEY).insert(0, content);
          // the lineage's mark, written by this seed: every client that syncs with
          // it shares this client, also where the file was empty and the seed
          // inserted nothing (the history check in beforeHandleMessage)
          document.getMap(LINEAGE_KEY).set("seeded", true);
          // Persist the seed EAGERLY, not only via the debounced onStoreDocument
          // (2s/10s): a host dying inside that window loses the row while every
          // connected client still holds the seed's history — the next start
          // seeds AGAIN and Yjs merges both inserts, duplicating every character
          // (#103). Seed-marked: if the file changes before any client edit, the
          // next load continues this lineage with it. Same cap rule as
          // onStoreDocument: an over-cap doc never reaches SQLite, so the
          // durable footprint stays bounded.
          const seeded = Y.encodeStateAsUpdate(document);
          if (seeded.length <= maxDocBytes) {
            lineage.saveSeed(documentName, seeded);
            lineage.markWritten?.(documentName, textHash(content));
          }
          docGuard.load(documentName, seeded.length); // the blob IS the encoded size
          if (!codec) written.set(documentName, content); // the file holds what the seed read
          console.log(`seeded: ${documentName} (${content.length} chars from workspace)`);
        }
      }
      // renamed, moved or deleted while it loaded (its file was read before the
      // operation looked for the room, which was not loaded yet): loaded now, its
      // first store would write the old file back beside the moved one, or bring
      // the deleted one back. The operation holds the room's loads until its file
      // moved or went (RoomMigrations.hold): asked once that is done
      await migrations?.settled(documentName);
      if (!existsSync(disk)) {
        docGuard.drop(documentName);
        written.delete(documentName);
        throw Object.assign(new Error(`no such file: ${documentName}`), { reason: goneReason(pathOf(documentName)) });
      }
      // what live.db (or a document over the size limit's file) holds of it now
      durable.set(documentName, Y.snapshot(document));
      // track the room as live ONLY here: onAuthenticate has passed, splitRoom +
      // toDiskPath + existsSync validated it, and a Document IS being created so
      // afterUnloadDocument will symmetrically remove it. (Doing this in the pre-auth
      // onConnect leaked unauthenticated/garbage names forever — no Document means no
      // unload — an unauth DoS of the liveDocs-gated sync/reconcile paths.)
      liveDocs.add(documentName);
      return document;
    },

    // ingest-side size cap (M3): reject an update that would push the doc past
    // MAX_DOC_BYTES *before* it is applied. NB Hocuspocus CLOSES the connection
    // whose beforeHandleMessage rejects (code 4205; the client auto-reconnects and
    // hits the cap again) — so an at-cap doc can't be edited over ws at all, only
    // read via the REST/portal paths. A room whose own history filled the limit is
    // closed for everyone and loads renewed (closeAtLimit, review M38); one whose
    // content alone is that large needs a higher LIVE_MAX_DOC_BYTES. The measure
    // cooldown in the guard bounds the cost of reconnect hammering to ~1 encode /
    // 5s / doc.
    async beforeHandleMessage({
      documentName,
      document,
      update,
      connection,
      context,
      instance,
    }: {
      documentName: string;
      document: Y.Doc;
      update: Uint8Array;
      /** the client's connection to this room (absent in unit tests: checked each time) */
      connection?: object;
      /** what onAuthenticate returned, with the connection's grant */
      context?: unknown;
      /** Hocuspocus, to close a room at the size limit (absent in unit tests) */
      instance?: { closeConnections(name?: string): void };
    }) {
      const grows = growsDocument(update);
      // a connection whose session ended (a sign-out, its end, its row gone) or whose
      // right was taken away: nothing more lands, and the client hears why
      // (live-grants.ts ends the connection; the socket stays). A message that
      // arrives before the join completed tracks its connection (Hocuspocus' own)
      const grant = grantOf(context);
      const ended = grant && grants?.refusal(grant, grows, connection as GrantedConnection | undefined);
      if (ended !== undefined) throw new ConnectionEnded(documentName, ended);
      // awareness/ping/stateless traffic is never applied to the doc — with
      // live cursors (#115) it is CONSTANT, and counting it would both bloat
      // the guard's estimate and kill at-cap sessions on a pointer move. It
      // still gets ITS OWN cap: awareness re-broadcasts to every peer and the
      // server retains the last state per client, so an unbounded payload
      // would be a memory/amplification vector. A real cursor+selection state
      // is < 2 KB; 64 KB is generous headroom, not a workaround target.
      if (!grows) {
        if (update.length > MAX_EPHEMERAL_BYTES) {
          throw new Error(`${documentName}: ephemeral message rejected — ${update.length}B > ${MAX_EPHEMERAL_BYTES}B`);
        }
        return;
      }
      // a client that brings the history of ANOTHER document under this name (the
      // model was deleted and created anew, or its lineage was lost, while the
      // client was away) would merge the old content into this one a second time.
      // Checked until the client's first sync step said what it holds
      if (!connection || !historyChecked.has(connection)) {
        const verdict = historyOf(document, update);
        if (verdict === "foreign") {
          // the history the document had before the host renewed it, most likely
          // the client's state, not the host's failure: Hocuspocus' lines about the close
          // are `info` ones (src/log.ts expectedEnd), like the line here
          if (document.getMap(LINEAGE_KEY).get(RENEWED) === true) {
            console.log(`${documentName}: a client brought the history it had before its renewal: closed`);
            throw expectedEnd(
              Object.assign(new Error(`${documentName}: history before its renewal`), { reason: HISTORY_RENEWED }),
            );
          }
          console.log(`${documentName}: a client brought the history of another document under this name — closed`);
          throw expectedEnd(
            Object.assign(new Error(`${documentName}: history of another document`), { reason: STALE_HISTORY }),
          );
        }
        if (verdict === "ours" && connection) historyChecked.add(connection);
      }
      // a first sync step is a state vector: Hocuspocus answers it and applies nothing
      // (y-protocols readSyncStep1), so it never grows the document. Counted, a join was
      // refused on an estimate at the limit (one no store had re-anchored yet: a second
      // close's store waits behind one that still runs) and closed before it ever synced,
      // and a provider does not sync again after a doc-level close: the reload waited for good
      if (syncPayload(update)?.kind === "state") return;
      if (!docGuard.admit(documentName, update.length, () => Y.encodeStateAsUpdate(document).length)) {
        closeAtLimit(documentName, document, instance);
        throw Object.assign(new Error(`${documentName}: update rejected — document is at the ${maxDocBytes}B cap`), {
          reason: DOC_TOO_LARGE,
        });
      }
    },

    // ws-originated awareness is PEER INPUT. A client id's state and its removal
    // come from the person whose connection announced it first, nobody else
    // (awareness-claims.ts: a replay of a colleague's client id is dropped here,
    // whatever its clock). kind:"agent" is the ONE presence field with a trust
    // meaning (the roster and the canvas render agents distinctly, "AI · name"),
    // and only the Live Host asserts it, for the leases
    // application/agent-presence.ts publishes, which never pass through here
    // (they are applied to the room's awareness directly). A browser peer
    // claiming it is downgraded in place.
    async beforeHandleAwareness({
      document,
      connection,
      states,
      removedClients,
    }: {
      /** the room (absent in unit tests: no claims checked) */
      document?: AwarenessRoom;
      /** the ws connection the update came over; absent for the host's own (a direct connection) */
      connection?: AwarenessSender;
      states: Map<number, Record<string, unknown>>;
      /** the client ids the update removes (Hocuspocus 4.9) */
      removedClients?: Set<number>;
    }) {
      if (document && connection) claims.admit(document, connection, states, removedClients);
      for (const state of states.values()) {
        const user = state[AWARENESS_USER_KEY];
        if (user !== null && typeof user === "object" && (user as { kind?: unknown }).kind === "agent") {
          (user as { kind?: string }).kind = "human";
        }
      }
    },

    // Debounced by Hocuspocus itself (default: 2s after last change, max 10s).
    async onStoreDocument({
      document,
      documentName,
      instance,
    }: {
      document: Y.Doc;
      documentName: string;
      /** Hocuspocus, to close a room renewed in place (absent in unit tests) */
      instance?: { closeConnections(name?: string): void };
    }) {
      // renamed away (#208) or deleted: its state moved to the new room or went
      // with the file. Writing it through would recreate the old file, persisting
      // it the old lineage row; and nothing is left to retry
      if (migrations?.isRetired(documentName)) return void storeHealth?.forget(documentName);
      try {
        await storeRoom(document, documentName, instance);
      } catch (e) {
        // a shutdown gave up on it (StoreHealth.lastTry): Hocuspocus unloads a
        // document only after a store that did not throw, and server.destroy()
        // waits until every document has unloaded
        if (storeHealth?.shuttingDown()) {
          if (e instanceof NotStored) storeHealth.failed(documentName, e.reason, e.inLiveDb);
          const lost = !(e instanceof NotStored)
            ? (e as Error).message
            : e.inLiveDb
              ? `not stored (${e.reason}); live.db has its changes, its file does not`
              : `not stored (${e.reason}); what changed since its last store is in neither live.db nor its file`;
          // an error line: a level-keyed alert or LIVE_LOG_LEVEL=warn must not miss a loss
          console.error(`shutdown: gave up on ${documentName}: ${lost}`);
          return;
        }
        // recorded: a REST/MCP save answers 503, /healthz, the log and the room's
        // editors hear of it (store-health.ts), and the room stays loaded
        // (beforeUnloadDocument) and is stored again until a store works. No
        // throw: Hocuspocus would log it, stack and all, at every retry
        if (e instanceof NotStored && storeHealth) return void storeHealth.failed(documentName, e.reason, e.inLiveDb);
        // a refusal of the model file guard, or no store health to keep the room
        // loaded: Hocuspocus logs it and skips the unload after it
        throw e;
      }
      storeHealth?.stored(documentName);
    },

    // Hocuspocus unloads a document when its last connection closes (a REST or
    // MCP call's direct one too) without asking whether its last store worked: a
    // room whose store failed held changes that were then nowhere (live.db had
    // refused them) or only in live.db, its file behind. It stays loaded until a
    // store works (StoreHealth retries it); a throw here makes Hocuspocus keep
    // it (StaysLoaded: one Hocuspocus does not log). A retired room's state went
    // with its rename, delete or reset
    async beforeUnloadDocument({ documentName }: { documentName: string }) {
      if (migrations?.isRetired(documentName)) return void storeHealth?.forget(documentName);
      const failure = storeHealth?.holds(documentName) ? storeHealth.failure(documentName) : undefined;
      if (failure) throw new StaysLoaded(documentName, failure.reason);
    },

    // a client that joins while the room's store fails hears so at once (the
    // others heard it when it started, server.ts StoreHealth notify): its
    // unsynced count says only that the room has its changes. From now on the
    // connection ends with its grant (live-grants.ts). Never throws
    async connected({
      documentName,
      connection,
      context,
    }: {
      documentName: string;
      connection: GrantedConnection & {
        sendStateless(payload: string): void;
        close?(event?: { reason: string }): void;
        /** the socket the room was joined over (a group's carries several rooms) */
        webSocket?: unknown;
      };
      /** what onAuthenticate returned, with the connection's grant */
      context?: unknown;
    }) {
      // a room that finished loading after a shutdown began joined after the shutdown
      // closed every room (Hocuspocus destroy): left open, its connection kept the
      // destroy, which waits for every document to unload, waiting until the hard exit
      if (storeHealth?.shuttingDown() && connection.close) {
        console.log(`shutdown: closed ${documentName}, which finished loading after the shutdown began`);
        connection.close({ reason: "Reset Connection" });
        return;
      }
      // only now: the join passed its sign-in and the room loaded (a name a stranger
      // sends before that is no line of the log, review M51)
      console.log(`connect: ${documentName}`);
      // a signed-in socket is watched from now on: one whose client vanished is ended
      heartbeat?.watch(connection.webSocket);
      const grant = grantOf(context);
      if (grant && grants) {
        grants.track(connection, grant);
        if (grant.ended !== undefined) return; // ended before it joined: it hears nothing more
      }
      const notices = [
        ...[storeHealth?.failure(documentName)].filter((f) => f !== undefined).map((f) => storeNotice(f)),
        // main changed the file while it was open: it waits, and the editor offers to take it in
        ...[upstreamWaiting?.(documentName)].filter((n) => n !== undefined),
      ];
      for (const notice of notices) {
        try {
          connection.sendStateless(notice);
        } catch {
          // the connection is closing: it hears it again when it rejoins
        }
      }
    },

    // Hocuspocus registers this only AFTER onLoadDocument, and Yjs emits an
    // update only when a transaction changed the document — so a seed, a
    // restored lineage, awareness traffic, a peer re-syncing state the room
    // already has, and a REST/MCP write of identical text never get here.
    // What does is an edit: a person's, an agent's save, a restore.
    async onChange({ documentName }: { documentName: string }) {
      if (!activity || migrations?.isRetired(documentName)) return;
      let repo = roomRepos.get(documentName);
      if (repo === undefined) {
        try {
          repo = splitRoom(documentName, registry).repo.fullName;
        } catch {
          return; // the repo was disconnected under an open room — nothing to stamp
        }
        roomRepos.set(documentName, repo);
      }
      activity.liveEdit(repo);
    },

    async onDisconnect({ documentName }: { documentName: string }) {
      console.log(`disconnect: ${documentName}`);
    },
    // fires when the LAST connection closed and Hocuspocus dropped the document —
    // without this, liveDocs only ever grows and the live counters stay wrong forever
    async afterUnloadDocument({ documentName }: { documentName: string }) {
      liveDocs.delete(documentName);
      migrations?.forget(documentName);
      docGuard.drop(documentName); // symmetric with load() — the guard map must not grow
      notWellFormed.delete(documentName);
      written.delete(documentName);
      durable.delete(documentName);
      roomRepos.delete(documentName);
      measuredAtLimit.delete(documentName);
      closedAtLimit.delete(documentName);
      // it unloads only once a store worked (beforeUnloadDocument), it was
      // retired, or a shutdown gave up on it: no entry may outlive the room
      storeHealth?.forget(documentName);
      console.log(`unloaded: ${documentName}`);
    },
  };
}
