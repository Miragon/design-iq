/**
 * The element ids a model's outline shows (domain/sanitize.ts outlineIds), read
 * where the server reads them. They are the only ids a sanitized finding keeps,
 * so every use-case that sanitizes findings or an engine's words reads them for
 * the text the findings are of: edit_model and layout_model for the text before
 * the change and every text they hand the save gate, a save for what it wrote or
 * what the gate refused, import_model for the file, validate for a file one of the
 * findings it shows is of, the BPMN outline for what it read. A save, validate, a
 * create and an import read them only when there are findings to sanitize.
 *
 * Reading them is reading the model's graph (@designiq/model-engines graphIdsOf),
 * which near the size cap took the server's thread 0.7 to 0.9 s for a process,
 * 0.55 to 0.75 s for a decision and 0.15 to 0.2 s for a board or a team topology
 * (docs/local-designiq-phase-2.md, G9). So a text over IDS_OFF_THREAD_CHARS goes
 * to the reader the server hands in (RepoContext.ids, src/server.ts: the store's
 * worker, WorkerRunner.graphIds), and only a smaller one is read here, where a
 * worker's round trip would cost more than the read. A reader that fails (its
 * worker stopped) is answered here instead: the same ids, on this thread.
 * Without a reader (the tests, a context built by hand) every text is read here.
 *
 * Either way the ids are the same (outline-ids.test.ts holds both to the code
 * this replaced): only where they are read moved. Host-internal, never part of
 * a result but inside the finding lines the sanitizer keeps them in.
 */
import { type GraphIds, graphIdsOf } from "@designiq/model-engines";

import { outlineIdsOf } from "../domain/sanitize.ts";
import type { RepoContext } from "./context.ts";

/** the outline ids of `text` at `path`; never rejects */
export type IdsReader = (path: string, text: string) => Promise<ReadonlySet<string>>;

/**
 * A text of more characters than this has its ids read off the server's thread. Up to it a read here
 * takes under about 0.1 s: a process of bare tasks and a Wardley map are the densest, about 0.4 µs a
 * character at a low load (75 and 71 ms at the threshold, 100 and 118 ms at a load of 9), a decision
 * about 0.25 µs, an Event Storming board 0.1 µs, a board and the JSON notations under 0.05 µs. That is
 * well within G9's 2 s, and less than waiting for the worker can take (to start, or behind a save it checks)
 */
export const IDS_OFF_THREAD_CHARS = 200_000;

/** the outline ids of `text`, read on this thread */
export function idsOf(path: string, text: string): Set<string> {
  return outlineIdsOf(graphIdsOf(path, text));
}

/** every text read here */
const inlineReader: IdsReader = async (path, text) => idsOf(path, text);

/**
 * A reader that reads a text of more than `threshold` characters with `offThread` (a worker's graphIdsOf)
 * and any other text, and any `offThread` fails on, with `inline` here
 */
export function idsReader(
  offThread: (path: string, text: string) => Promise<GraphIds | undefined>,
  {
    threshold = IDS_OFF_THREAD_CHARS,
    inline = idsOf,
  }: { threshold?: number; inline?: (path: string, text: string) => Set<string> } = {},
): IdsReader {
  return async (path, text) => {
    if (text.length <= threshold) return inline(path, text);
    try {
      return outlineIdsOf(await offThread(path, text));
    } catch {
      return inline(path, text);
    }
  };
}

/** the reader of `ctx`: the one the server handed in, else every text read here */
export const readerOf = (ctx: RepoContext): IdsReader => ctx.ids ?? inlineReader;

/**
 * `reader`, reading each text once (by its path and its content): what one change reads more than once,
 * the text a dry run checks and then reports on, the text a save hands the gate and the same text it
 * wrote, is read once. One per change: it keeps the texts it read until the change is done.
 */
export function eachOnce(reader: IdsReader): IdsReader {
  const read: { path: string; text: string; ids: Promise<ReadonlySet<string>> }[] = [];
  return (path, text) => {
    const known = read.find((r) => r.path === path && r.text === text);
    if (known) return known.ids;
    const ids = reader(path, text);
    read.push({ path, text, ids });
    return ids;
  };
}
