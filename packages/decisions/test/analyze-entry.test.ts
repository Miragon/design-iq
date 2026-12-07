/**
 * `@designiq/decisions/analyze`, the analysis without the simulator: what a
 * stdio server's editing engine checks a decision with. stdout is the MCP
 * protocol there, and the package index loads the simulator, whose inferno
 * announces its development build on stdout ("Inferno is in development
 * mode."). The subexport loads analyze.ts and model.ts, which import feelin
 * and the engine's shapes as types only: no inferno, nothing on stdout. A
 * child process imports each entry with resolve hooks that record every
 * module it loads, and reports them on stderr.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const PACKAGE = join(import.meta.dirname, "..");

/** what importing `specifier` in a fresh process loads, and what it prints on stdout */
function load(specifier: string): { stdout: string; urls: string[]; exports: string[] } {
  const script = `
    import { registerHooks } from "node:module";
    const urls = [];
    registerHooks({
      resolve(specifier, context, next) {
        const resolved = next(specifier, context);
        urls.push(resolved.url);
        return resolved;
      },
    });
    const module = await import(${JSON.stringify(specifier)});
    process.stderr.write("\\n" + JSON.stringify({ urls, exports: Object.keys(module) }) + "\\n");
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: PACKAGE,
    encoding: "utf8",
  });
  assert.equal(child.status, 0, `importing ${specifier} failed: ${child.stderr}`);
  const report = JSON.parse(child.stderr.trim().split("\n").at(-1)!) as { urls: string[]; exports: string[] };
  return { stdout: child.stdout, ...report };
}

const INFERNO = /\/node_modules\/inferno(?:-[a-z-]+)?\//;

test("@designiq/decisions/analyze loads no inferno and prints nothing on stdout", () => {
  const { stdout, urls, exports } = load("@designiq/decisions/analyze");
  assert.equal(stdout, "", "stdout stays empty");
  assert.deepEqual(
    urls.filter((url) => INFERNO.test(url)),
    [],
    "no inferno module is loaded",
  );
  assert.ok(
    urls.some((url) => url.includes("/node_modules/feelin/")),
    "the analysis loads feelin",
  );
  assert.ok(exports.includes("analyzeDecision"), "analyzeDecision is exported");
});

test("the probe sees inferno where it is loaded: the package index, through the simulator", () => {
  const { stdout, urls } = load("@designiq/decisions");
  assert.ok(
    urls.some((url) => INFERNO.test(url)),
    "the index loads inferno",
  );
  assert.notEqual(stdout, "", "and inferno announces itself on stdout");
});
