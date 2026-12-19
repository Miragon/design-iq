/**
 * The files the Context Map engine's engine-level tests read, and the one way
 * they read them: by a name on this list, from fixtures/engine-in/context-map/
 * in this package. The list is what the engine's copy in Miragon/modeler-suite
 * takes along with its tests (ADR 0011, S1), so no path of theirs leads out of
 * the package. Each file is a byte copy of a fixture of the notations package
 * or of the web client's browser round trip, which engine-in.test.ts holds
 * equal to its original.
 */
import { readFileSync } from "node:fs";

/** the files of fixtures/engine-in/context-map/, each one a test reads */
export const INPUTS = [
  "conference.cm.json",
  "conference-planner.cm",
  "conference-planner.loose.cm",
  "order-fulfilment.cm",
  "order-fulfilment.foreign.cm",
  "order-fulfilment.loose.cm",
] as const;

const FOLDER = new URL("fixtures/engine-in/context-map/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of the Context Map engine-level tests (engine-context-map-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
