/**
 * The file designIQ's tests run the kit's toy engine on (the toy is the kit's,
 * from its ./conformance), and the one way they read it: by a name on this
 * list, from fixtures/kit-toy/ in this package. It is the toy engine's map,
 * which designIQ's host runs the toy on (engine-kit-toy.test.ts) and the toy's
 * reading is held to designIQ's on (engine-kit-direct.test.ts). The kit's own
 * engine-level tests went with the kit to Miragon/modeler-suite (ADR 0011, S1),
 * with a copy of this list and its file. The file began as a copy of the
 * notations package's conference map but is the toy's own: no test holds it to
 * that original.
 */
import { readFileSync } from "node:fs";

/** the file of fixtures/kit-toy/, which a test reads: the folder holds no other (engine-kit-toy.test.ts) */
export const INPUTS = ["conference.cm.json"] as const;

const FOLDER = new URL("fixtures/kit-toy/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of designIQ's tests on the kit's toy engine (kit-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
