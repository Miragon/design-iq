/**
 * The files the Value Chain engine's engine-level tests read, and the one way
 * they read them: by a name on this list, from fixtures/engine-in/value-chain/
 * in this package. The list is what the engine's copy in Miragon/modeler-suite
 * takes along with its tests (ADR 0011, S1), so no path of theirs leads out of
 * the package. Each file is a byte copy of a fixture of the notations package,
 * of the validator's content repository or of the web client's browser round
 * trip (porter.web.vc.json is the web client's porter.vc.json), which
 * engine-in.test.ts holds equal to its original.
 */
import { readFileSync } from "node:fs";

/** the files of fixtures/engine-in/value-chain/, each one a test reads */
export const INPUTS = [
  "porter.vc.json",
  "porter.web.vc.json",
  "value-chain.vc.json",
  "order-to-cash.vc.json",
  "order-to-cash.loose.vc.json",
  "order-to-cash.foreign.vc.json",
] as const;

const FOLDER = new URL("fixtures/engine-in/value-chain/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of the Value Chain engine-level tests (engine-value-chain-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
