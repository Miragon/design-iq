/**
 * The record of this process's agent on disk (ports/agent-records.ts): one file
 * `<id>.json` in the folder every modeler reads (agentsFolder of
 * api/design-iq-agents.ts: ~/.designiq/agents), paths, times, the client's name and
 * element ids only.
 *
 * - Write: beside the agent's call, never in its way. One write at a time; a newer
 *   record replaces one that still waits. A temp file `.<id>.json.<uuid>.tmp` (`wx`,
 *   mode 0600) renamed over the record, in a folder created with mode 0700; no modes
 *   on Windows, where a file another program holds is tried again after pauses that
 *   do not block. The last entry gone removes the file.
 * - Failure: one log line per process, and lastWrite says it.
 * - The end: `close` removes the temp file first, then the record, at once, so that a
 *   rename under way finds no temp file or is undone by the second removal. A write
 *   that goes on after it removes what it made. Only a process that exits in the very
 *   moment its temp file is created can leave that one, empty, to the next clean up.
 * - Clean up: the first write of a process removes what a killed one left: records
 *   and temp files not changed for STALE_MS, each stat'ed right before. A record in
 *   use is written every 30 s. Only names designIQ gives are touched.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { isBusyError, WINDOWS_RENAME_DELAYS_MS } from "@designiq/content-core/replace";

import type { AgentRecords } from "../../ports/agent-records.ts";
import { unlinkSyncQuietly } from "./held-file.ts";

/** a record or temp file this old belongs to no running process */
export const STALE_MS = 10 * 60_000;

/** the names designIQ local gives its records and their temp files */
const OWN_NAME = /^(?:agent-[0-9a-f]{16}\.json|\.agent-[0-9a-f]{16}\.json\.[0-9a-f-]{36}\.tmp)$/;

export interface FsAgentRecordsOptions {
  /** process.platform: on win32 no modes, and a held file is tried again */
  readonly platform?: string;
  /** Unix time in ms, which the clean up measures from (tests) */
  readonly now?: () => number;
}

export function fsAgentRecords(
  dir: string,
  log: (line: string) => void,
  { platform = process.platform, now = Date.now }: FsAgentRecordsOptions = {},
): AgentRecords {
  const windows = platform === "win32";
  const id = `agent-${randomBytes(8).toString("hex")}`;
  const file = join(dir, `${id}.json`);
  /** the record's text to write next, null to remove the file, undefined when there is nothing to do */
  let waiting: string | null | undefined;
  let temp: string | undefined;
  let running = false;
  /** a write was tried: there may be a file to remove */
  let started = false;
  let closed = false;
  let warned = false;
  let last: ReturnType<AgentRecords["lastWrite"]>;

  /** `run()`, tried again on Windows while another program holds the file, unless the session is over */
  const whileHeld = async (run: () => Promise<void>): Promise<void> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (e) {
        const delay = windows && !closed ? WINDOWS_RENAME_DELAYS_MS[attempt] : undefined;
        if (delay === undefined || !isBusyError(e)) throw e;
        await sleep(delay, undefined, { ref: false });
      }
    }
  };

  const put = async (text: string): Promise<void> => {
    const first = !started;
    started = true;
    // every time: a folder someone removed meanwhile comes back
    await mkdir(dir, windows ? { recursive: true } : { recursive: true, mode: 0o700 });
    if (first) await removeStale(dir, now);
    const mine = join(dir, `.${id}.json.${randomUUID()}.tmp`);
    temp = mine;
    let renamed = false;
    try {
      await writeFile(mine, text, windows ? { flag: "wx" } : { flag: "wx", mode: 0o600 });
      await whileHeld(async () => {
        if (closed) return;
        await rename(mine, file);
        renamed = true;
      });
    } finally {
      temp = undefined;
      if (!renamed) await rm(mine, { force: true }).catch(() => undefined);
      // the session ended while the rename was under way
      if (closed) await rm(file, { force: true }).catch(() => undefined);
    }
  };

  const run = async (): Promise<void> => {
    running = true;
    while (waiting !== undefined && !closed) {
      const next = waiting;
      waiting = undefined;
      try {
        if (next !== null) await put(next);
        else if (started) await whileHeld(() => rm(file, { force: true }));
        last = { ok: true };
      } catch (e) {
        // close() took the temp file away: no failure
        if (closed) break;
        const code = (e as { code?: unknown } | null)?.code;
        const why = typeof code === "string" ? code : "error";
        if (!warned) log(`agent record in ${dir} not written (${why}); modelers do not show the agent until it can be`);
        warned = true;
        last = { ok: false, code: why };
      }
    }
    running = false;
  };

  return {
    dir,
    id,
    write(record) {
      if (closed) return;
      waiting = record === undefined ? null : `${JSON.stringify(record)}\n`;
      if (!running) void run();
    },
    close() {
      closed = true;
      if (!started) return;
      if (temp !== undefined) unlinkSyncQuietly(temp, platform);
      unlinkSyncQuietly(file, platform);
    },
    lastWrite: () => last,
  };
}

/** removes what killed processes left in `dir`; errors are swallowed: the next process tries again */
async function removeStale(dir: string, now: () => number): Promise<void> {
  const names = await readdir(dir).catch(() => []);
  for (const name of names.filter((n) => OWN_NAME.test(n))) {
    const path = join(dir, name);
    try {
      // asked right before: a process that slept with its computer may just have written it again
      if (now() - (await stat(path)).mtimeMs > STALE_MS) await rm(path, { force: true });
    } catch {
      /* gone meanwhile, or held */
    }
  }
}
