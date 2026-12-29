/**
 * What importing a module loads, for the tests that hold what a notation's reading brings along
 * (context-map-golden.test.ts, board-golden.test.ts, value-chain-golden.test.ts,
 * team-topology-golden.test.ts). Not a test file itself.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

/** what importing the module at `url` in a fresh process loads, as file URLs */
export function loadedBy(url: string | URL): string[] {
  const code = `
    import { registerHooks } from "node:module";
    const seen = new Set();
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        seen.add(resolved.url);
        return resolved;
      },
    });
    await import(${JSON.stringify(String(url))});
    process.stdout.write(JSON.stringify([...seen]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval", code], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as string[];
}
