/**
 * What designIQ local tells an open modeler about its agent: which model files the
 * agent works on, which elements it changed or would change, and for how long that
 * shows (docs/local-designiq-design.md#agent-records). The record's form and how a
 * modeler reads it are the contract, api/design-iq-agents.ts, which the modelers
 * copy. Here is the writer's half, which can change without them:
 *
 * - After any call on a file the agent shows for SHOW_MS.
 * - A dry run that would change something is a proposal: it shows until the agent
 *   saves a change to the file, makes a new dry run, withdraws it or its session
 *   ends, at most PROPOSAL_MS (a forgotten one). designIQ cannot see the person's
 *   answer, so the agent withdraws a proposal the person refused.
 * - An entry never says it shows for more than SHOW_MS from now, and one that
 *   shows longer is renewed every RENEW_MS. So the record of a process that was
 *   killed runs out within SHOW_MS, with nobody to clean up.
 *
 * Pure: the time comes in, as Unix time in ms.
 */
import { PRESENCE_COLORS, presenceColor } from "@designiq/contracts/live";

import type { AgentFile, PeerUser } from "../../api/design-iq-agents.ts";

/** how long the agent shows on a file after a call on it, and how far ahead an entry's time lies at most */
export const SHOW_MS = 60_000;
/** how often an entry that shows longer is renewed: twice within SHOW_MS, so one late write loses nothing */
export const RENEW_MS = 30_000;
/** how long a dry run the agent neither saves nor withdraws shows */
export const PROPOSAL_MS = 60 * 60_000;
/** the contract's caps: files per record, ids per file, bytes of a file's ids in JSON */
export const FILES_MAX = 20;
export const IDS_MAX = 50;
const IDS_MAX_BYTES = 15_000;
const NAME_MAX = 24;

/** one model file the agent works on */
export interface AgentWork {
  /** the content repository's real path */
  readonly root: string;
  /** repo-relative, "/"-separated */
  readonly path: string;
  /** the elements to mark */
  readonly ids: readonly string[];
  /** the agent shows until then because of its last call */
  readonly shownUntil: number;
  /** a dry run is open until then */
  readonly proposedUntil?: number;
}

export type AgentWorks = readonly AgentWork[];

/** the file a call was on */
export type WorkedFile = Pick<AgentWork, "root" | "path">;

const same = (a: WorkedFile, b: WorkedFile): boolean => a.root === b.root && a.path === b.path;

/** when the agent stops showing on the file, unless another call comes */
const until = (work: AgentWork): number => Math.max(work.shownUntil, work.proposedUntil ?? 0);

/**
 * the files the agent shows on. No time lies further ahead than a call at `now` would put it: a clock that was
 * set back meanwhile would show the agent for as long as it was ahead
 */
export function live(works: AgentWorks, now: number): AgentWork[] {
  return works
    .filter((w) => until(w) > now)
    .map(({ shownUntil, proposedUntil, ...work }) => ({
      ...work,
      shownUntil: Math.min(shownUntil, now + SHOW_MS),
      ...(proposedUntil !== undefined ? { proposedUntil: Math.min(proposedUntil, now + PROPOSAL_MS) } : {}),
    }));
}

/** `works` with `work` in place of the entry of its file; past FILES_MAX the one that ends first goes */
function put(works: AgentWorks, work: AgentWork, now: number): AgentWorks {
  const others = live(works, now).filter((w) => !same(w, work));
  while (others.length >= FILES_MAX) {
    const first = others.reduce((a, b) => (until(b) < until(a) ? b : a));
    others.splice(others.indexOf(first), 1);
  }
  return [...others, work];
}

const find = (works: AgentWorks, file: WorkedFile, now: number): AgentWork | undefined =>
  live(works, now).find((w) => same(w, file));

/** a call that changed nothing: a read, a refused change. The marks and an open dry run stay */
export function seen(works: AgentWorks, { root, path }: WorkedFile, now: number): AgentWorks {
  const before = find(works, { root, path }, now);
  return put(works, { root, path, ids: [], ...before, shownUntil: now + SHOW_MS }, now);
}

/** a change is in the file: its marks replace the ones before, and no dry run is open any more */
export function saved(works: AgentWorks, { root, path }: WorkedFile, ids: readonly string[], now: number): AgentWorks {
  return put(works, { root, path, ids: cappedIds(ids), shownUntil: now + SHOW_MS }, now);
}

/** a dry run that would change something: it replaces the one before */
export function proposed(
  works: AgentWorks,
  { root, path }: WorkedFile,
  ids: readonly string[],
  now: number,
): AgentWorks {
  const work = { root, path, ids: cappedIds(ids), shownUntil: now + SHOW_MS, proposedUntil: now + PROPOSAL_MS };
  return put(works, work, now);
}

/** the open dry run on the file is off the table: nothing is marked. undefined when none is open */
export function withdrawn(works: AgentWorks, file: WorkedFile, now: number): AgentWorks | undefined {
  const before = find(works, file, now);
  return (before?.proposedUntil ?? 0) > now ? saved(works, file, [], now) : undefined;
}

/** what the record says now, and when it has to be written again: undefined when nothing shows */
export function recordNow(
  works: AgentWorks,
  now: number,
): { readonly files: readonly AgentFile[]; readonly again: number } | undefined {
  const shown = live(works, now);
  if (shown.length === 0) return undefined;
  return {
    files: shown.map((w) => ({
      root: w.root,
      path: w.path,
      selection: w.ids,
      expiresAt: new Date(Math.min(until(w), now + SHOW_MS)).toISOString(),
    })),
    // an entry that shows longer than it says is renewed, any other one leaves the record when it runs out
    again: Math.min(...shown.map((w) => (until(w) > now + SHOW_MS ? now + RENEW_MS : until(w)))),
  };
}

const encoder = new TextEncoder();

/** the first ids within the contract's caps, so that no model makes a record too large to be read */
function cappedIds(ids: readonly string[]): string[] {
  const kept: string[] = [];
  let bytes = 0;
  for (const id of ids.slice(0, IDS_MAX)) {
    bytes += encoder.encode(JSON.stringify(id)).length + 1;
    if (bytes > IDS_MAX_BYTES) break;
    kept.push(id);
  }
  return kept;
}

// ── who the agent is ─────────────────────────────────────────────────────────

/** the MCP client, as it named itself (clientInfo) */
export interface AgentClient {
  readonly name: string;
  readonly title?: string;
}

/** Claude Desktop's clients: its chat, and one per local server it starts for an agent */
const CLAUDE_DESKTOP = /^(?:claude-ai|local-agent-mode-.*)$/s;
/** clients whose own name is none to show */
const KNOWN_CLIENTS: ReadonlyMap<string, string> = new Map([
  ["claude-ai", "Claude"],
  ["claude-code", "Claude Code"],
  ["codex-mcp-client", "Codex"],
]);

/** the name and colour a modeler shows; one client looks the same in every session */
export function agentUser(client: AgentClient | undefined): PeerUser {
  const key = client === undefined ? "" : CLAUDE_DESKTOP.test(client.name) ? "claude-ai" : client.name;
  const color = presenceColor(`agent:local:${key}`);
  return {
    name: shownName(`AI · ${KNOWN_CLIENTS.get(key) ?? (client?.title || client?.name || "Agent")}`),
    color,
    colorSlot: PRESENCE_COLORS.findIndex((c) => c === color),
    kind: "agent",
  };
}

/** the contract's name: no control characters, quotes or backslashes, 24 UTF-16 units, no half character */
function shownName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f\\"]/g, "").trim();
  return clean.slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, "");
}
