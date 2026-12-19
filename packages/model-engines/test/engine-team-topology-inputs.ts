/**
 * The files the Team Topology engine's engine-level tests read, and the one way
 * they read them: by a name on this list, from fixtures/engine-in/team-topology/
 * in this package. The list is what the engine's copy in Miragon/modeler-suite
 * takes along with its tests (ADR 0011, S1), so no path of theirs leads out of
 * the package. Each file is a byte copy of a fixture of the notations package,
 * of the validator's content repository or of the web client's browser round
 * trip, which engine-in.test.ts holds equal to its original.
 */
import { readFileSync } from "node:fs";

/** the files of fixtures/engine-in/team-topology/, each one a test reads */
export const INPUTS = [
  "sample.tt",
  "team-topology.corridor.tt",
  "team-topology.tt",
  "online-shop.tt",
  "online-shop.v2.tt",
  "online-shop.loose.tt",
  "online-shop.foreign.tt",
  "ride-hailing.tt",
] as const;

const FOLDER = new URL("fixtures/engine-in/team-topology/", import.meta.url);

/** an input's text; a name off the list is refused */
export function input(name: (typeof INPUTS)[number]): string {
  if (!(INPUTS as readonly string[]).includes(name)) {
    throw new Error(`${name} is not an input of the Team Topology engine-level tests (engine-team-topology-inputs.ts)`);
  }
  return readFileSync(new URL(name, FOLDER), "utf8");
}
