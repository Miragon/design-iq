/**
 * A modeler's record (docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 * what designIQ local keeps on this computer of one modeler, the view an open call
 * mounted, under the modeler id the open result names (@designiq/contracts/modeler).
 * The open call writes it, the modeler's own calls move it, and a modeler that
 * mounts again (a chat reload) reads it back, maybe in the host's other server
 * process; adapters/fs/modelers.ts keeps one JSON file per id.
 *
 * Schema version 2, paths and times only, never a file's text:
 * `{version: 2, modeler, root, notation, opened, openedAt, shows, reportedAt, back, visits}`.
 * `root` is the folder's absolute path as the open call resolved it, `opened` the
 * model the open call named and `notation` its notation, `shows` the model the
 * modeler showed last, `back` the models its Back returns to and `visits` the models
 * it showed, both newest first and at most twenty. Those are repo-relative,
 * "/"-separated paths of any notation a modeler opens: one modeler opens a model of
 * every such notation in place. Version 1 (every path of the record's notation, as
 * a designIQ before one modeler for every notation wrote it) still reads; every
 * write is version 2, which such an older designIQ reads as a newer designIQ's
 * record and leaves alone.
 *
 * What Open…'s Recent shows comes from the records too (recentPaths): the visits of
 * every modeler of one folder, newest first, each model once.
 *
 * What modeler_state tells Claude of a record (stateRow, stateLine): the id, what it
 * shows and its notation, what it was opened with (and that model's notation when it
 * is another), since when it shows it, a newer modeler of the same model that shows
 * another one (newerOf) and its folder, never a file's text.
 *
 * Pure: the bytes of a new id, the record's JSON, the path flavour (path.posix,
 * path.win32) and the times come in, so a test on Linux reads Windows roots too.
 */
import defaultPath from "node:path";

import {
  BACK_MAX,
  isModelerId,
  keepablePath,
  type ModelerVia,
  nextHistory,
  VISITS_MAX,
} from "@designiq/contracts/modeler";
import { MODELER_NOTATIONS, modelerNotationOf } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";
import { modelPathRefusal } from "@designiq/notations/paths";

import type { PlatformPath } from "./places.ts";

/** a record larger than this is none designIQ wrote: 42 paths of 1,000 units at up to 3 bytes each, and the root */
export const RECORD_MAX_BYTES = 262_144;
/** how many records the folder keeps: above it, the oldest by mtime go on the next mint */
export const MODELERS_MAX = 200;
/** a record not changed for this long goes on the next mint */
export const MODELER_MAX_AGE_DAYS = 90;
/** a record changed within this time is never pruned: the other process may just have renamed it into place */
export const PRUNE_SPARE_MS = 3_600_000;
/** a temp file older than this is one a write left behind */
export const TEMP_MAX_AGE_MS = 3_600_000;
/** the longest root a record keeps, in characters */
export const ROOT_MAX = 4096;

/** a record's file name: the id and `.json` */
export const RECORD_NAME = /^mdl-[A-Z2-7]{10}\.json$/;
/** a write's temp file beside it: `.<id>.json.<uuid>.tmp` */
export const TEMP_NAME =
  /^\.mdl-[A-Z2-7]{10}\.json\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** a modeler id from ten random bytes: `mdl-` and each byte's low five bits as an upper-case base32 character */
export function mintModelerId(bytes: Uint8Array): string {
  if (bytes.length < 10) throw new RangeError("a modeler id takes ten bytes");
  let id = "mdl-";
  for (let i = 0; i < 10; i++) id += BASE32[bytes[i]! & 31];
  return id;
}

/** the schema version designIQ writes; it reads this one and 1 */
export const RECORD_VERSION = 2;

/** one modeler as designIQ keeps it on this computer */
export interface ModelerRecord {
  readonly version: typeof RECORD_VERSION;
  readonly modeler: string;
  /** the folder's absolute path, as the open call resolved it */
  readonly root: string;
  /** the registry notation of `opened`, one a modeler opens */
  readonly notation: string;
  /** the model the open call named */
  readonly opened: string;
  /** when the open call answered (ISO) */
  readonly openedAt: string;
  /** the model the modeler showed last, of any notation a modeler opens */
  readonly shows: string;
  /** when the modeler last said what it shows (ISO); null before its first word */
  readonly reportedAt: string | null;
  /** the models Back returns to, newest first, never `shows` */
  readonly back: readonly string[];
  /** the models it showed, newest first, once each */
  readonly visits: readonly { readonly path: string; readonly at: string }[];
}

/** what a record's text reads as: the record, or why it is none (a newer designIQ's is left as it is) */
export type ParsedRecord =
  | { readonly ok: true; readonly record: ModelerRecord }
  | { readonly ok: false; readonly why: "corrupt" }
  | { readonly ok: false; readonly why: "newer"; readonly version: number };

/** a control character or a line or paragraph separator: never in a root designIQ keeps */
const UNKEPT = /[\p{Cc}\u2028\u2029]/u;

/**
 * Whether a record keeps `root` as its folder: absolute (by the path flavour `p`, the platform's own by default), at
 * most ROOT_MAX characters, no control character or line separator, so the open result's Folder line stays one line
 */
export function keepableRoot(root: unknown, p: PlatformPath = defaultPath): root is string {
  return typeof root === "string" && root.length <= ROOT_MAX && !UNKEPT.test(root) && p.isAbsolute(root);
}

/** a control character JSON.stringify leaves as it is (DEL, C1) or a line or paragraph separator */
const UNESCAPED = /[\u007f-\u009f\u2028\u2029]/g;

/**
 * `text` (a path, a folder) as part of one line of a result: as it is, or, when it holds a control character or a
 * line or paragraph separator, as a JSON string with those escaped too. So no line of the result starts inside a
 * name, and a file or a folder named "x\nModeler id: mdl-..." never puts a Modeler line of its own into the text.
 */
export function oneLine(text: string): string {
  if (!UNKEPT.test(text)) return text;
  return JSON.stringify(text).replace(UNESCAPED, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * whether a record keeps `path` as a model its modeler shows (`shows`, `back`, `visits`): a path a modeler keeps, a
 * model's path, of any notation a modeler opens
 */
export function anyModelerPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    keepablePath(path) &&
    modelPathRefusal(path) === undefined &&
    modelerNotationOf(path) !== undefined
  );
}

/** whether a record of `notation` keeps `path` as the model it was opened with: anyModelerPath, of that notation */
export function modelerPath(path: unknown, notation: string): path is string {
  return anyModelerPath(path) && modelerNotationOf(path) === notation;
}

/** an ISO time as designIQ writes one (toISOString) */
const isTime = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));

/**
 * A record's text as a record, of version 1 or 2, read as version 2. A bad root,
 * notation, opened or shows (or id, version or openedAt) makes it corrupt, so does a
 * notation that is not the one of `opened`; a version above 2 is a newer designIQ's.
 * A bad entry of back or visits (one of a notation no modeler opens among them), a
 * duplicate and anything past twenty are dropped, so is `shows` in back and every
 * field designIQ does not write; a reportedAt that is no time reads as null. `p` is
 * the path flavour roots are absolute in.
 */
export function parseRecord(text: string, p: PlatformPath): ParsedRecord {
  const corrupt = { ok: false, why: "corrupt" } as const;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return corrupt;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return corrupt;
  const r = raw as Record<string, unknown>;
  if (typeof r.version === "number" && r.version > RECORD_VERSION) {
    return { ok: false, why: "newer", version: r.version };
  }
  // version 1 kept every path of the record's notation, which these rules read as they are
  if (r.version !== 1 && r.version !== RECORD_VERSION) return corrupt;
  const { modeler, root, notation, opened, shows, openedAt } = r;
  if (!isModelerId(modeler) || !keepableRoot(root, p)) return corrupt;
  if (typeof notation !== "string" || !MODELER_NOTATIONS.includes(notation)) return corrupt;
  if (!modelerPath(opened, notation) || !anyModelerPath(shows) || !isTime(openedAt)) return corrupt;
  const back: string[] = [];
  for (const b of Array.isArray(r.back) ? r.back : []) {
    if (back.length === BACK_MAX) break;
    if (anyModelerPath(b) && b !== shows && !back.includes(b)) back.push(b);
  }
  const visits: { path: string; at: string }[] = [];
  for (const v of Array.isArray(r.visits) ? r.visits : []) {
    if (visits.length === VISITS_MAX) break;
    const { path, at } = (v ?? {}) as { path?: unknown; at?: unknown };
    if (anyModelerPath(path) && isTime(at) && !visits.some((x) => x.path === path)) visits.push({ path, at });
  }
  return {
    ok: true,
    record: {
      version: RECORD_VERSION,
      modeler,
      root,
      notation,
      opened,
      openedAt,
      shows,
      reportedAt: isTime(r.reportedAt) ? r.reportedAt : null,
      back,
      visits,
    },
  };
}

/** the record an open call writes: it shows what it opened, has said nothing yet and has no Back */
export function newRecord(o: { id: string; root: string; notation: string; path: string; at: string }): ModelerRecord {
  return {
    version: RECORD_VERSION,
    modeler: o.id,
    root: o.root,
    notation: o.notation,
    opened: o.path,
    openedAt: o.at,
    shows: o.path,
    reportedAt: null,
    back: [],
    visits: [{ path: o.path, at: o.at }],
  };
}

/** the record after the modeler moved to `move.path` (nextHistory), said at `move.at` */
export function applyMove(record: ModelerRecord, move: { via: ModelerVia; path: string; at: string }): ModelerRecord {
  const next = nextHistory(record, move);
  return { ...record, shows: next.shows, back: [...next.back], visits: [...next.visits], reportedAt: move.at };
}

/** a record's file text: its fields in a fixed order and nothing else */
export function recordText(r: ModelerRecord): string {
  const fields: ModelerRecord = {
    version: RECORD_VERSION,
    modeler: r.modeler,
    root: r.root,
    notation: r.notation,
    opened: r.opened,
    openedAt: r.openedAt,
    shows: r.shows,
    reportedAt: r.reportedAt,
    back: r.back,
    visits: r.visits.map((v) => ({ path: v.path, at: v.at })),
  };
  return `${JSON.stringify(fields, null, 2)}\n`;
}

/** whether two roots name one folder: by their spelling, without case where the file system compares so (APFS, NTFS) */
export function sameRoot(a: string, b: string, caseInsensitive: boolean): boolean {
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** how many models Open…'s Recent holds at most: the five the modeler shows, and the one it shows now, left out there */
export const RECENT_MAX = 6;
/** how many of the folder's records Recent reads its visits from, those changed most recently (never another's) */
export const RECENT_RECORDS = 50;
/**
 * how many of their paths widget_list_folder looks for in its listing: more than RECENT_MAX, so a model that is gone
 * or no longer in the models folder leaves its place to the next
 */
export const RECENT_CANDIDATES = 20;

/**
 * Open…'s Recent (widget_list_folder): the models the modelers of the folder `root` showed, from the visits of
 * `records`, newest first by the time of each visit (a tie keeps the order of `records`, the newest record first),
 * each once, at most `max`, of every notation a modeler opens. A record of another folder never counts.
 * `caseInsensitive` (APFS, NTFS) compares the roots without case, as sameRoot does; a path keeps each of its
 * spellings, since a case-sensitive volume on macOS or Windows can hold two files that differ only in case, and the
 * listing tells which file a spelling is (listWidgetFolder). Derived from the records alone: no list of its own on
 * disk, so no second file and no second race.
 */
export function recentPaths(
  records: readonly ModelerRecord[],
  root: string,
  caseInsensitive: boolean,
  max: number = RECENT_MAX,
): string[] {
  const visits = records
    .filter((r) => sameRoot(r.root, root, caseInsensitive))
    .flatMap((r) => r.visits.map((v) => ({ path: v.path, at: Date.parse(v.at) })));
  // Array.prototype.sort is stable: a tie keeps the records' order
  visits.sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { path } of visits) {
    if (out.length >= max) break;
    if (seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

/** what modeler_state tells Claude of one record, in its text and as a row of its structuredContent */
export interface ModelerStateRow {
  readonly id: string;
  readonly known: true;
  /** the notation of the model the modeler shows (`shows`) */
  readonly notation: string;
  /** that notation's label ("BPMN 2.0") */
  readonly label: string;
  /** the notation of `opened`, only when it is not `notation`: the user opened a model of another notation since */
  readonly openedNotation?: string;
  /** that notation's label, beside openedNotation */
  readonly openedLabel?: string;
  /** the folder's absolute path */
  readonly root: string;
  /**
   * the folder now, when it is no content repository to read from: `gone` when it or its designiq.yml is missing
   * (renamed, moved, its designiq.yml removed), `unreadable` when a stat of it failed otherwise; absent while it holds
   * its designiq.yml
   */
  readonly folder?: "gone" | "unreadable";
  /** the model the open call named */
  readonly opened: string;
  /** the model the modeler showed last */
  readonly shows: string;
  /** whether the modeler said what it shows since the open: one that never did is still loading or may not show */
  readonly reported: boolean;
  /**
   * since when it shows `shows` as far as designIQ knows (ISO): its last move, else the open. Not its last use: an
   * edit or a save touches no record, and a remount's landing on the same model writes none (adapters/fs/modelers.ts)
   */
  readonly shownSince: string;
  /**
   * a newer modeler of the same model that shows another one (newerOf): after a chat reload that called the open
   * again, the user may see that one in this one's place
   */
  readonly newer?: { readonly id: string; readonly shows: string; readonly openedAt: string };
}

/** since when a record's modeler shows what it shows (ISO): its last move, else the open */
const shownSinceOf = (record: ModelerRecord): string => record.reportedAt ?? record.openedAt;

/**
 * The newest of `others` that was opened with the same model of the same folder (by its spelling, `caseInsensitive`
 * as sameRoot) after `record` last moved, when it shows another model than `record` does. A host that calls the
 * open again on a chat reload mounts such a modeler in this one's place while the conversation still holds this
 * one's id, so what this record shows may not be what the user sees. One opened before this one's last move is no
 * reload of it (this one moved after it), and one that shows the same model leaves no doubt which model it is.
 */
export function newerOf(
  record: ModelerRecord,
  others: readonly ModelerRecord[],
  caseInsensitive: boolean,
): ModelerRecord | undefined {
  const since = Date.parse(shownSinceOf(record));
  let newest: ModelerRecord | undefined;
  for (const o of others) {
    if (o.modeler === record.modeler || o.notation !== record.notation || o.opened !== record.opened) continue;
    if (!sameRoot(o.root, record.root, caseInsensitive) || !(Date.parse(o.openedAt) > since)) continue;
    if (newest === undefined || Date.parse(o.openedAt) > Date.parse(newest.openedAt)) newest = o;
  }
  return newest !== undefined && newest.shows !== record.shows ? newest : undefined;
}

/** a notation's label ("BPMN 2.0"), its id when the registry has none */
const labelOf = (notation: string): string => byId(notation)?.label ?? notation;

/**
 * modeler_state's row of `record`; `newer` the newer modeler newerOf found, `folder` its folder's state when it is no
 * content repository now (ModelerStateRow.folder). Its notation is the one of the model the modeler shows, and the one
 * it was opened with stands beside it when that is another
 */
export function stateRow(
  record: ModelerRecord,
  newer?: ModelerRecord,
  folder?: ModelerStateRow["folder"],
): ModelerStateRow {
  const notation = modelerNotationOf(record.shows) ?? record.notation;
  return {
    id: record.modeler,
    known: true,
    notation,
    label: labelOf(notation),
    ...(notation !== record.notation ? { openedNotation: record.notation, openedLabel: labelOf(record.notation) } : {}),
    root: record.root,
    ...(folder !== undefined ? { folder } : {}),
    opened: record.opened,
    shows: record.shows,
    reported: record.reportedAt !== null,
    shownSince: shownSinceOf(record),
    ...(newer !== undefined ? { newer: { id: newer.modeler, shows: newer.shows, openedAt: newer.openedAt } } : {}),
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * how long after its open a modeler that has said nothing yet is still taken to be loading: its first word comes
 * only once the host has mounted it, maybe in the other server process, it has asked for its record (up to 5 s) and
 * loaded and drawn the model, while Claude asks right after the open, as the open's Modeler line tells it
 */
export const LOADING_MS = 2 * MINUTE_MS;

/**
 * how long ago, in words: "just now" (below a minute, or a time ahead of the clock), "N min ago" (below an hour),
 * "N h ago" (below 48 hours), "N days ago"
 */
export function ageWords(ms: number): string {
  if (!(ms >= MINUTE_MS)) return "just now";
  if (ms < HOUR_MS) return `${Math.floor(ms / MINUTE_MS)} min ago`;
  if (ms < 48 * HOUR_MS) return `${Math.floor(ms / HOUR_MS)} h ago`;
  return `${Math.floor(ms / (24 * HOUR_MS))} days ago`;
}

/**
 * modeler_state's line on one modeler, its ages measured at `now`: what it shows and what it was opened with (with
 * that model's notation when it is another), since when it shows it, a newer modeler of the same model that shows
 * another one (newerOf) and its folder. One that has said nothing since its open shows what it was opened with, if
 * anything: below LOADING_MS after the open it may still be loading it, from then on it may not show in that client at
 * all. A folder that is gone (ModelerStateRow.folder) is named as one that holds no content repository any more, never
 * as a folder to pass as root: get_outline would search upward from it to a parent folder's designiq.yml.
 */
export function stateLine(row: ModelerStateRow, now: Date): string {
  const at = now.getTime();
  const ms = at - Date.parse(row.shownSince);
  const age = ageWords(ms);
  const head = `${row.id} (${row.label})`;
  const newer =
    row.newer !== undefined
      ? ` Since then, ${row.newer.id} was opened with the same model in the same folder ` +
        `(${ageWords(at - Date.parse(row.newer.openedAt))}) and shows ${row.newer.shows}: if a chat reload opened ` +
        "it in this one's place, the user sees that, so ask the user which model they see."
      : "";
  const where =
    row.folder === "gone"
      ? ` Its folder ${row.root} no longer holds a designIQ content repository (renamed, moved or its designiq.yml ` +
        "removed), so do not pass it as root; ask the user where the model is now."
      : row.folder === "unreadable"
        ? ` designIQ could not check its folder ${row.root} just now.`
        : ` Folder: ${row.root}`;
  const folder = `${newer}${where}`;
  if (!row.reported && row.shows === row.opened) {
    // unreported, shownSince is the open; a time ahead of the clock counts as just opened
    if (!(ms >= LOADING_MS)) {
      return `${head} shows ${row.opened}, the model it was opened with ${age}; it may still be loading it.${folder}`;
    }
    return (
      `${head} was opened with ${row.opened} ${age} and has not shown a model since: it may not show in this ` +
      `client, so ask the user what they see.${folder}`
    );
  }
  if (row.shows === row.opened) {
    return `${head} shows ${row.shows}, the model it was opened with. Shown since ${age}.${folder}`;
  }
  // a model of another notation than the one it was opened with: Claude reads both notations, never the open tool's
  const opened = row.openedLabel !== undefined ? `${row.opened} (${row.openedLabel})` : row.opened;
  return (
    `${head} shows ${row.shows}; it was opened with ${opened}, and the user opened the other model since. ` +
    `Shown since ${age}.${folder}`
  );
}

/**
 * modeler_state's line on an id this computer keeps no readable record of: none (another computer's, or pruned as
 * old: unused for MODELER_MAX_AGE_DAYS or the oldest above MODELERS_MAX), or one it cannot read (corrupt, too large,
 * unreadable, a newer designIQ's)
 */
export const unknownLine = (id: string): string =>
  `${id} is not known on this computer: it was opened on another computer, its record was removed as old, or the ` +
  "record cannot be read. Ask the user which model they mean.";

/**
 * modeler_state's answer without ids when it has no record to list: `kept` whether the folder holds records at all,
 * which then all cannot be read
 */
export const noModelerLine = (kept: boolean): string =>
  kept
    ? "designIQ keeps records of modelers on this computer, but none of them can be read."
    : `designIQ keeps no record of a modeler on this computer: none was opened here in the last ` +
      `${MODELER_MAX_AGE_DAYS} days, or none could be recorded.`;
