/**
 * The file the kit's own engine-level tests read, and the one way they read it:
 * by a name on this list, from fixtures/kit-toy/ in this package. It is the toy
 * engine's map, which the engine checks run the toy on (kit-conformance.test.ts,
 * and designIQ's host on the toy, engine-kit-toy.test.ts). The list is what the
 * kit's copy in Miragon/modeler-suite takes along with its tests (ADR 0011, S1).
 * The file began as a copy of the notations package's conference map but is the
 * kit's own: no test holds it to that original.
 */
import { readFileSync } from "node:fs";

/** the file of fixtures/kit-toy/, which a test reads */
export const INPUTS = ["conference.cm.json"] as const;

const FOLDER = new URL("fixtures/kit-toy/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of the kit's engine-level tests (kit-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
