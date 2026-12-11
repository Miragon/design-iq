/**
 * A modeler's record (docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 * what designIQ local keeps on this computer of one modeler, the view an open call
 * mounted, under the modeler id the open result names (@designiq/contracts/modeler).
 * The open call writes it, the modeler's own calls move it, and a modeler that
 * mounts again (a chat reload) reads it back, maybe in the host's other server
 * process; adapters/fs/modelers.ts keeps one JSON file per id.
 *
 * Schema version 1, paths and times only, never a file's text:
 * `{version: 1, modeler, root, notation, opened, openedAt, shows, reportedAt, back, visits}`.
 * `root` is the folder's absolute path as the open call resolved it, `opened` the
 * model the open call named, `shows` the model the modeler showed last (repo-relative,
 * "/"-separated, of the record's notation), `back` the models its Back returns to and
 * `visits` the models it showed, both newest first and at most twenty.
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
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byExtension } from "@designiq/notations";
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

/** one modeler as designIQ keeps it on this computer */
export interface ModelerRecord {
  readonly version: 1;
  readonly modeler: string;
  /** the folder's absolute path, as the open call resolved it */
  readonly root: string;
  /** the registry notation, one a modeler opens */
  readonly notation: string;
  /** the model the open call named */
  readonly opened: string;
  /** when the open call answered (ISO) */
  readonly openedAt: string;
  /** the model the modeler showed last */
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

/** the notations a designIQ modeler opens: the only ones a record names */
const MODELER_NOTATIONS: readonly string[] = MCP_APP_WIDGETS.map((w) => w.notation);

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

/** whether a record of `notation` keeps `path`: a path a modeler keeps, a model's path, of that notation */
export function modelerPath(path: unknown, notation: string): path is string {
  return (
    typeof path === "string" &&
    keepablePath(path) &&
    modelPathRefusal(path) === undefined &&
    byExtension(path)?.id === notation
  );
}

/** an ISO time as designIQ writes one (toISOString) */
const isTime = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));

/**
 * A record's text as a record. A bad root, notation, opened or shows (or id, version or
 * openedAt) makes it corrupt; a version above 1 is a newer designIQ's. A bad entry of
 * back or visits, a duplicate and anything past twenty are dropped, so is `shows` in
 * back and every field designIQ does not write; a reportedAt that is no time reads as
 * null. `p` is the path flavour roots are absolute in.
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
  if (typeof r.version === "number" && r.version > 1) return { ok: false, why: "newer", version: r.version };
  if (r.version !== 1) return corrupt;
  const { modeler, root, notation, opened, shows, openedAt } = r;
  if (!isModelerId(modeler) || !keepableRoot(root, p)) return corrupt;
  if (typeof notation !== "string" || !MODELER_NOTATIONS.includes(notation)) return corrupt;
  if (!modelerPath(opened, notation) || !modelerPath(shows, notation) || !isTime(openedAt)) return corrupt;
  const back: string[] = [];
  for (const b of Array.isArray(r.back) ? r.back : []) {
    if (back.length === BACK_MAX) break;
    if (modelerPath(b, notation) && b !== shows && !back.includes(b)) back.push(b);
  }
  const visits: { path: string; at: string }[] = [];
  for (const v of Array.isArray(r.visits) ? r.visits : []) {
    if (visits.length === VISITS_MAX) break;
    const { path, at } = (v ?? {}) as { path?: unknown; at?: unknown };
    if (modelerPath(path, notation) && isTime(at) && !visits.some((x) => x.path === path)) visits.push({ path, at });
  }
  return {
    ok: true,
    record: {
      version: 1,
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
    version: 1,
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
    version: 1,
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
