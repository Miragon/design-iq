#!/usr/bin/env node
/**
 * CLI entry for the platform validator, on top of the CLI's module (cli/run.ts).
 * A dedicated entry file (instead of an is-this-the-main-module guard in a
 * module the library exports) because Node realpaths the ESM entry while
 * argv[1] keeps a bin shim's symlink path — a guard comparing the two silently
 * no-ops under `npx`/pnpm bin shims.
 *
 * Usage:  node src/cli.ts                     # validate this repo
 *         node src/cli.ts <process>           # one process id (file stem)
 *         node src/cli.ts --root <dir> [<id>] # validate ANOTHER checkout
 *         node src/cli.ts --format json       # one JSON object (rule ids included)
 *         node src/cli.ts --sanitize          # findings without their messages (no model source)
 *         node src/cli.ts --help | --version
 *
 * --root makes this the PLATFORM validator: the target checkout is pure data —
 * no code from the target is ever executed.
 *
 * Exit code 0 = no errors (warnings allowed), 1 = errors found, 2 = wrong usage.
 */
import manifest from "../package.json" with { type: "json" };
import { runCli } from "./cli/run.ts";

// the version is the package's own: the build inlines it into dist/cli.js
await runCli({ version: manifest.version });
