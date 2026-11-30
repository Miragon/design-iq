/**
 * The browser suite's Chromium runs with its sandbox (vitest.browser.config.ts):
 * Playwright's own default starts it with --no-sandbox. Only CI, where GitHub's
 * runners deny the sandbox its user namespaces, runs it as before. The checks run by
 * hand (test/*-chromium.ts, outside CI) launch it with its sandbox, always.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/** the config's Playwright launch options, the config read anew with `CI` as given */
async function launchOptions(ci: string | undefined): Promise<Record<string, unknown> | undefined> {
  const before = process.env.CI;
  if (ci === undefined) delete process.env.CI;
  else process.env.CI = ci;
  try {
    // a query of its own: the module is evaluated again with this environment
    const config = (await import(`../vitest.browser.config.ts?ci=${ci ?? ""}`)) as {
      default: { test?: { browser?: { provider?: { options?: { launchOptions?: Record<string, unknown> } } } } };
    };
    return config.default.test?.browser?.provider?.options?.launchOptions;
  } finally {
    if (before === undefined) delete process.env.CI;
    else process.env.CI = before;
  }
}

test("the browser suite's Chromium is sandboxed, on a developer's machine and wherever CI is not set", async () => {
  assert.equal((await launchOptions(undefined))?.chromiumSandbox, true);
  assert.equal((await launchOptions(""))?.chromiumSandbox, true);
  assert.equal((await launchOptions("false"))?.chromiumSandbox, true);
});

test("in CI (GitHub's runners deny it the user namespaces) it runs as before", async () => {
  assert.equal((await launchOptions("true"))?.chromiumSandbox, false);
  assert.equal((await launchOptions("1"))?.chromiumSandbox, false);
});

test("every check run by hand launches Chromium with its sandbox", () => {
  const dir = new URL("./", import.meta.url);
  const checks = readdirSync(dir).filter((name) => name.endsWith("-chromium.ts"));
  assert.ok(checks.length >= 8, `the checks the README names (${checks.join(", ")})`);
  for (const name of checks) {
    const source = readFileSync(new URL(name, dir), "utf8");
    // each launch call, its options one object literal without a brace of its own
    const calls = [...source.matchAll(/\.launch\(([^)]*)\)/g)].map((m) => m[1] ?? "");
    assert.ok(calls.length > 0, `${name}: launches a browser`);
    for (const options of calls) {
      assert.match(options, /^\{[^{}]*\bchromiumSandbox: true\b[^{}]*\}$/, `${name}: .launch(${options})`);
    }
  }
});
