/**
 * The file the Board engine's engine-level tests read, and the one way they
 * read it: by a name on this list, from fixtures/engine-in/board/ in this
 * package. The list is what the engine's copy in Miragon/modeler-suite takes
 * along with its tests (ADR 0011, S1), so no path of theirs leads out of the
 * package. The file is a byte copy of the notations package's fixture, which
 * engine-in.test.ts holds equal to its original.
 */
import { readFileSync } from "node:fs";

/** the file of fixtures/engine-in/board/, which a test reads */
export const INPUTS = ["overview.board"] as const;

const FOLDER = new URL("fixtures/engine-in/board/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of the Board engine-level tests (engine-board-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
