/**
 * The Hocuspocus collaboration hooks — the room lifecycle, extracted from
 * server.ts so it is unit-testable (server.ts opens a listener on import).
 *
 *   onAuthenticate   → session (from OAuth login) + PER-REPO write permission
 *                      for the room being joined (AccessCache)
 *   onLoadDocument   → restore Yjs lineage from SQLite, else seed from the
 *                      repo's workspace tree (persisting the seed eagerly — #103);
 *                      a structured file its codec's strict reader refuses is
 *                      not opened at all (UnreadableDocumentError)
 *   onStoreDocument  → persist lineage + debounced write-through to the tree
 *   onChange         → the repo's last live edit (repo-activity.ts, #213)
 *
 * Every dependency is injected (no module state); the hook parameter types are
 * the MINIMAL structural surfaces each hook reads, so tests call them directly
 * with fake payloads while server.ts spreads them into `new Server({...})`
 * (a hook taking a narrower payload accepts Hocuspocus' full one).
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

import {
  AWARENESS_USER_KEY,
  CONTENT_KEY,
  ELEMENTS_KEY,
  META_KEY,
  TOO_MANY_CONNECTIONS,
} from "@designiq/contracts/live";
import { readSnapshot, reconcileSnapshot } from "@designiq/live-client/structured";
import { byExtension } from "@designiq/notations";
import { type DocCodec } from "@designiq/notations/codecs";
import { xmlProblem } from "@designiq/notations/elements";
import * as Y from "yjs";

import type { LineageStore } from "../adapters/sqlite/lineage-store.ts";
import type { Session } from "../adapters/sqlite/sessions.ts";
import { isCrossSite } from "../auth/none.ts";
import { CONNECTION_HEADER, type ConnectionLimiter } from "../domain/conn-limit.ts";
import type { DocSizeGuard } from "../domain/doc-size-guard.ts";
import {
  type ContentConfigLookup,
  docCodecForPath,
  NotAContentRepoError,
  type RegistryLookup,
  splitRoom,
  toDiskPath,
  UnreadableDocumentError,
  type WorkspaceEnsure,
} from "../domain/rooms.ts";
import { growsDocument } from "../domain/sync-message.ts";
import type { ConnectedRepo } from "../repos/registry.ts";
import { type AwarenessAnnouncement, tieAnnouncedClients } from "./awareness-ties.ts";
import type { RepoActivity } from "./repo-activity.ts";
import type { RoomMigrations } from "./room-migrations.ts";
import { modelFileRefusal } from "./workspace-paths.ts";

/** per-message cap for doc-exempt (awareness/stateless) traffic — a real
 *  cursor+selection state is < 2 KB, this is headroom, not a target */
export const MAX_EPHEMERAL_BYTES = 64_000;

export interface CollabDeps {
  lineage: Pick<LineageStore, "load" | "save" | "saveSeed" | "isSeed" | "drop">;
  docGuard: DocSizeGuard;
  maxDocBytes: number;
  sessions: { get(id: string | undefined): Session | undefined };
  access: { canWrite(session: Session, repo: ConnectedRepo): Promise<boolean> };
  registry: RegistryLookup;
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
  /** single-use ws tickets minted by the MCP-App widget's mint_ws_ticket tool
   * (application/ws-tickets.ts) — absent = the ticket path is off */
  wsTickets?: { redeem(ticket: string, room: string): { login: string; provider: string } | undefined };
  /** the STRUCTURED lane's codec per room path (epic #118 step 8) — defaults
   * to the registry resolution (domain/rooms.ts docCodecForPath: the board's
   * codec for a .board, undefined for every text notation); tests inject
   * their own */
  docCodec?: (path: string) => DocCodec | undefined;
  /** rename bookkeeping (#208): a retired room never persists again, a held
   *  room's load waits for its migration — absent = no renames in flight */
  migrations?: Pick<RoomMigrations, "isRetired" | "forget" | "settled">;
  /** the start page's "Updated X ago" (#213): a real edit in a room marks
   *  its repo as changed (throttled there) — absent = not recorded */
  activity?: Pick<RepoActivity, "liveEdit">;
  /** the connection cap (domain/conn-limit.ts): a connection that signs in leaves
   *  its network address's bucket for its user's. Absent = not counted per user */
  connections?: Pick<ConnectionLimiter, "signIn">;
}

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
    wsTickets,
    migrations,
    activity,
    connections,
  } = deps;

  /** count this connection against `login` from now on; a user holding too many is refused */
  const signIn = (login: string, requestHeaders: { get(name: string): string | null } | undefined): void => {
    if (connections && !connections.signIn(requestHeaders?.get(CONNECTION_HEADER), login)) {
      // the reason reaches the client (permission-denied message): the editor names it
      throw Object.assign(new Error(`@${login}: too many live connections`), { reason: TOO_MANY_CONNECTIONS });
    }
  };

  /** rooms whose write-through is held back (not well-formed XML), with the reason last logged */
  const heldBack = new Map<string, string>();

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
   * guard every lane shares (workspace-paths.ts modelFileRefusal) runs here in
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

  return {
    async onAuthenticate({
      token,
      documentName,
      requestHeaders,
    }: {
      token: string;
      documentName: string;
      /** the upgrade request's headers (Hocuspocus hands a WHATWG Headers) */
      requestHeaders?: { get(name: string): string | null };
    }) {
      const { repo } = splitRoom(documentName, registry); // reject malformed/unknown rooms first
      // LIVE_AUTH=none: the local principal, whatever token was sent (ADR 0007) —
      // unless the browser says the page is from another site (auth/none.ts);
      // such a join can only get in on a widget ticket, below
      if (local && !isCrossSite((n) => requestHeaders?.get(n), publicUrl)) return { user: local, documentName };
      // ws token = session id (issued by the login) …
      const session = sessions.get(token);
      if (session) {
        if (!(await access.canWrite(session, repo))) {
          throw new Error(`@${session.user.login}: no write access to ${repo.fullName}`);
        }
        signIn(session.user.login, requestHeaders);
        return { user: session.user, documentName };
      }
      // … or a single-use widget ticket (room-bound; write access was checked
      // at mint time, seconds ago — see application/ws-tickets.ts)
      const ticketUser = wsTickets?.redeem(token, documentName);
      if (ticketUser) {
        signIn(ticketUser.login, requestHeaders);
        return { user: ticketUser, documentName };
      }
      throw new Error("invalid session — sign in via the web app");
    },

    async onLoadDocument({ document, documentName }: { document: Y.Doc; documentName: string }) {
      // a rename is moving this document here right now (#208) — wait for its
      // file + lineage instead of seeding a second history from a half state
      await migrations?.settled(documentName);
      const disk = await resolveRoom(documentName);
      if (!existsSync(disk)) throw new Error(`no such file: ${documentName}`);
      // NB docGuard.load() below must stay AFTER every throw site in this hook: a
      // failed load never fires afterUnloadDocument (no document registered), so a
      // guard entry registered before a throw would leak forever.
      let stored = lineage.load(documentName);
      if (stored && lineage.isSeed(documentName)) {
        // A seed-marked row was written by the eager persist below and NO client
        // ever edited it (the first real store clears the marker). If the
        // workspace file has since changed out of band — git pull / editor on the
        // in-place host checkout, a reconcile racing this load — the row is a
        // stale snapshot of a dead file state: drop it and seed freshly from the
        // file, exactly as if the row never existed. A row WITH edits is never
        // dropped here — the client history it anchors exists nowhere else.
        const seedDoc = new Y.Doc();
        Y.applyUpdate(seedDoc, new Uint8Array(stored));
        const codec = codecOf(documentName);
        const seedContent = codec ? codec.encode(readSnapshot(seedDoc)) : seedDoc.getText(CONTENT_KEY).toString();
        seedDoc.destroy();
        const onDisk = await readFile(disk, "utf8");
        // a structured file is compared as its codec reads it: a valid file in
        // another form (an empty board, other key order) is the same document,
        // not a changed one. A file the strict reader refuses always counts as
        // changed, so the seed below refuses it instead of resuming a seed
        const current = codec && codec.check?.(onDisk) === undefined ? codec.encode(codec.decode(onDisk)) : onDisk;
        if (seedContent !== current) {
          lineage.drop(documentName);
          stored = undefined;
          console.log(`stale seed dropped: ${documentName} (workspace file changed since the seed)`);
        }
      }
      if (stored) {
        // resume the persisted lineage — never re-seed on top of it
        Y.applyUpdate(document, new Uint8Array(stored));
        docGuard.load(documentName, stored.length); // the blob IS the encoded size
        if (stored.length > maxDocBytes) {
          // pre-cap legacy blob: every edit session on it will be rejected at ingest.
          // Recovery: delete the row (reseeds from the workspace file) or raise the cap.
          console.log(
            `WARN: ${documentName} restored at ${stored.length}B (> ${maxDocBytes}B cap) — ws edits will be refused`,
          );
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
          // Persist the seed EAGERLY, not only via the debounced onStoreDocument
          // (2s/10s): a host dying inside that window loses the row while every
          // connected client still holds the seed's history — the next start
          // seeds AGAIN and Yjs merges both inserts, duplicating every character
          // (#103). Seed-marked, so the stale-seed check above may replace it if
          // the file changes before any client edit. Same cap rule as
          // onStoreDocument: an over-cap doc never reaches SQLite, so the
          // durable footprint stays bounded.
          const seeded = Y.encodeStateAsUpdate(document);
          if (seeded.length <= maxDocBytes) lineage.saveSeed(documentName, seeded);
          docGuard.load(documentName, seeded.length); // the blob IS the encoded size
          console.log(`seeded: ${documentName} (${content.length} chars from workspace)`);
        }
      }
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
    // read via the REST/portal paths. Operator recovery for an over-cap doc:
    // delete its live.db `documents` row (it reseeds from the ≤cap workspace
    // file) or temporarily raise LIVE_MAX_DOC_BYTES. The measure cooldown in the
    // guard bounds the cost of reconnect hammering to ~1 encode / 5s / doc.
    async beforeHandleMessage({
      documentName,
      document,
      update,
    }: {
      documentName: string;
      document: Y.Doc;
      update: Uint8Array;
    }) {
      // awareness/ping/stateless traffic is never applied to the doc — with
      // live cursors (#115) it is CONSTANT, and counting it would both bloat
      // the guard's estimate and kill at-cap sessions on a pointer move. It
      // still gets ITS OWN cap: awareness re-broadcasts to every peer and the
      // server retains the last state per client, so an unbounded payload
      // would be a memory/amplification vector. A real cursor+selection state
      // is < 2 KB; 64 KB is generous headroom, not a workaround target.
      if (!growsDocument(update)) {
        if (update.length > MAX_EPHEMERAL_BYTES) {
          throw new Error(`${documentName}: ephemeral message rejected — ${update.length}B > ${MAX_EPHEMERAL_BYTES}B`);
        }
        return;
      }
      if (!docGuard.admit(documentName, update.length, () => Y.encodeStateAsUpdate(document).length)) {
        throw new Error(`${documentName}: update rejected — document is at the ${maxDocBytes}B cap`);
      }
    },

    // ws-originated awareness is PEER INPUT. kind:"agent" is the ONE presence
    // field with a trust meaning (the roster and the canvas render agents
    // distinctly, "AI · name"), and only the Live Host asserts it — for the
    // leases application/agent-presence.ts publishes, which never pass through
    // here (they are applied to the room's awareness directly). A browser peer
    // claiming it is downgraded in place; the update is otherwise untouched.
    async beforeHandleAwareness({ states }: { states: Map<number, Record<string, unknown>> }) {
      for (const state of states.values()) {
        const user = state[AWARENESS_USER_KEY];
        if (user !== null && typeof user === "object" && (user as { kind?: unknown }).kind === "agent") {
          (user as { kind?: string }).kind = "human";
        }
      }
    },

    // Hocuspocus ties a peer to its connection only the first time it sees
    // the peer; a reconnected one must be tied again, or closing its
    // connection leaves it in the room for the 30 s awareness timeout and
    // get_presence without its login (awareness-ties.ts, #310). Hocuspocus
    // does not await this hook, so it must never throw.
    async onAwarenessUpdate(announcement: AwarenessAnnouncement) {
      tieAnnouncedClients(announcement);
    },

    // Debounced by Hocuspocus itself (default: 2s after last change, max 10s).
    async onStoreDocument({ document, documentName }: { document: Y.Doc; documentName: string }) {
      // renamed away (#208): its state moved to the new room — writing it
      // through would recreate the old file, persisting it the old lineage row
      if (migrations?.isRetired(documentName)) return;
      const update = Y.encodeStateAsUpdate(document);
      docGuard.stored(documentName, update.length); // re-anchor the ingest guard's estimate
      if (update.length > maxDocBytes) {
        // refuse to persist an oversized room — bounds disk + restart-reload memory.
        // The in-memory doc is left as-is; the cap keeps the DURABLE footprint bounded.
        console.log(`skip persist: ${documentName} is ${update.length}B (> ${maxDocBytes}B cap) — not written`);
        return;
      }
      lineage.save(documentName, update);
      const codec = codecOf(documentName);
      const content = codec ? codec.encode(readSnapshot(document)) : document.getText(CONTENT_KEY).toString();
      const disk = await resolveRoom(documentName);
      // a structured file that already holds this document, as its codec reads
      // it, keeps its bytes: merely opening or reading a board (a REST read's
      // direct connection always stores on disconnect) must not turn an empty
      // or otherwise valid but non-canonical file into a changed one. A text
      // room's write-through is its bytes, written as always
      if (codec && (await holdsDocument(disk, content, codec))) return;
      // an XML model (BPMN, DMN) that is no well-formed XML right now (a merge
      // that crossed, a tag half typed in the source view) stays in the room and
      // in live.db, where the canvases' repair or the next edit heals it; the
      // file keeps its last well-formed state, which is what git, a release and
      // the next seed read (review H22)
      const broken = byExtension(documentName)?.mediaKind === "xml" ? xmlProblem(content) : undefined;
      if (broken !== undefined) {
        if (heldBack.get(documentName) !== broken) {
          console.log(
            `write-through held back: ${documentName} (${broken}); the file keeps its last well-formed state`,
          );
        }
        heldBack.set(documentName, broken);
        return;
      }
      if (heldBack.delete(documentName)) console.log(`write-through resumed: ${documentName} is well-formed again`);
      await writeFile(disk, content);
      console.log(`write-through: ${documentName} (${content.length} chars)`);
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

    async onConnect({ documentName }: { documentName: string }) {
      // do NOT touch liveDocs here — onConnect runs BEFORE onAuthenticate, so
      // documentName is unauthenticated + unvalidated (attacker-controlled). liveDocs
      // is populated post-auth in onLoadDocument and cleared in afterUnloadDocument.
      console.log(`connect: ${documentName}`);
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
      heldBack.delete(documentName);
      roomRepos.delete(documentName);
      console.log(`unloaded: ${documentName}`);
    },
  };
}
