/**
 * designIQ local's open gate (docs/local-designiq-design.md "Widget changes"
 * 10): when a modeler opens. The Live Host's widget loads its tool input at
 * once; a local modeler waits for its open result too, because the result
 * names the modeler id (@designiq/contracts/modeler modelerIdOf), and the id
 * decides which model shows: after a chat reload the one the modeler showed
 * last (core/restore.ts). Claude is expected to replay the stored result on
 * a reload, and only its text reliably (not probed in Claude Desktop yet), so
 * the gate reads what wireApp hands it of the result (openResultOf), the text
 * first, never `structuredContent` alone. Beside the modeler id it names the
 * folder the model was opened in, which a modeler without a record reads from,
 * that folder only (`exactRoot`), so one renamed or without its designiq.yml
 * opens nothing (`structuredContent.root`, else the text's Folder line).
 *
 *  - A result with an id opens at once, with the input when it came first.
 *  - A result without an id (none, or ids that disagree) waits for the input
 *    and opens with it; alone it holds nothing.
 *  - An input waits RESULT_GRACE_MS for the result, then opens alone: its
 *    read names no folder unless Claude passed one.
 *  - The first input after an open that had none joins it (onJoin); a
 *    re-delivered input is ignored. The first result after an open that had
 *    none is a late result (onLate), at most once: it may restore a record,
 *    or read a lone input that loaded nothing, or landed from another
 *    folder, again from the folder it names (core/restore.ts).
 *  - A refused open opens nothing, then or later.
 *
 * `holds()` is wireApp's: while an input waits for its result, or an open
 * runs (the state call, up to core/restore.ts STATE_TIMEOUT_MS), the
 * no-input card waits too; once the open settled, `onSettled` lets it show
 * when the open loaded nothing. Timers are injected (node --test moves them).
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import { modelerIdOf } from "@designiq/contracts/modeler";

import type { ModelInput } from "./lifecycle.ts";
import { openedFolder, openedRepo } from "./local.ts";

/** how long an input waits for its open result: a first open's roots answer (4 s) and a cold second process */
export const RESULT_GRACE_MS = 5000;

/** the clock the gate, the restore and wireApp run on; the real one by default */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** the global timers, looked up at each call (a test's mocked clock counts) */
export const realTimers: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** what an open result names: the modeler id (or that its ids disagree), the root id of its `_meta` and its folder */
export interface OpenResult {
  modeler?: string;
  conflict?: true;
  repo?: string;
  /** the folder Claude opened the model in, an absolute root (openedFolder: structuredContent.root, else the
   *  text's Folder line) */
  folder?: string;
}

/** what the gate opens with: the tool input, the result, or both */
export interface Opening {
  input?: ModelInput;
  result?: OpenResult;
}

/** what wireApp hands the gate of a delivered open result (a refused one names nothing) */
export function openResultOf(
  result: { content?: unknown; structuredContent?: unknown; _meta?: unknown; isError?: boolean } | undefined,
): OpenResult {
  const found = modelerIdOf(result);
  const repo = openedRepo(result);
  const folder = openedFolder(result);
  return {
    ...(found.id !== undefined ? { modeler: found.id } : {}),
    ...(found.conflict ? { conflict: true as const } : {}),
    ...(repo !== undefined ? { repo } : {}),
    ...(folder !== undefined ? { folder } : {}),
  };
}

export interface OpenGate {
  /** a tool input wireApp accepted (core/local.ts acceptToolInput) */
  input(input: ModelInput): void;
  /** the open result, as openResultOf reads it */
  result(result: OpenResult): void;
  /** the open call was refused: nothing opens, then or later */
  refused(): void;
  /** an input waits for its result, or an open runs */
  holds(): boolean;
  /** after each time the gate stops holding: an open settled, or a refusal */
  onSettled(cb: () => void): void;
}

export interface OpenGateDeps {
  graceMs?: number;
  timers?: Timers;
  /** the open (core/restore.ts open): the gate holds until what it returns settles */
  onOpen(opening: Opening): Promise<void> | void;
  /** the first input after an open that had none */
  onJoin?(input: ModelInput): void;
  /** the first result after an open that had none */
  onLate(result: OpenResult): void;
}

export function openGate(deps: OpenGateDeps): OpenGate {
  const timers = deps.timers ?? realTimers;
  const grace = deps.graceMs ?? RESULT_GRACE_MS;
  let phase: "waiting" | "opening" | "open" | "refused" = "waiting";
  let held: Opening = {};
  let opened: Opening = {};
  let timer: unknown;
  let joined = false;
  let late = false;
  const settled: Array<() => void> = [];
  const settle = (): void => {
    for (const cb of settled) cb();
  };
  const stopTimer = (): void => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  };

  function open(): void {
    stopTimer();
    phase = "opening";
    opened = held;
    held = {};
    let running: Promise<void> | void;
    try {
      running = deps.onOpen(opened);
    } catch {
      running = undefined;
    }
    void Promise.resolve(running)
      .catch(() => undefined)
      .then(() => {
        if (phase !== "opening") return;
        phase = "open";
        settle();
      });
  }

  return {
    input(input) {
      if (phase === "refused") return;
      if (phase === "waiting") {
        if (held.input) return; // re-delivered before the result: the first one stays
        held = { ...held, input };
        if (held.result) open();
        else timer = timers.setTimeout(() => (phase === "waiting" && held.input ? open() : undefined), grace);
        return;
      }
      if (opened.input || joined) return;
      joined = true;
      deps.onJoin?.(input);
    },
    result(result) {
      if (phase === "refused") return;
      if (phase === "waiting") {
        if (held.result) return;
        held = { ...held, result };
        if (result.modeler !== undefined || held.input) open();
        return;
      }
      if (opened.result || late) return;
      late = true;
      deps.onLate(result);
    },
    refused() {
      if (phase === "refused") return;
      stopTimer();
      phase = "refused";
      held = {};
      settle();
    },
    holds: () => phase === "opening" || (phase === "waiting" && held.input !== undefined),
    onSettled: (cb) => void settled.push(cb),
  };
}
