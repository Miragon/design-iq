/**
 * The guard's latency budget (docs/local-designiq-design.md#guard-hook): an
 * account-installed plugin runs it before every Read, Edit, Write, Grep and Bash call in
 * every session, so a guard that loads modules, scans folders or waits on anything
 * slows every one of them. The design names a budget without a number; this test fixes
 * it: over 21 runs each, the median wall time of one guard run stays within 50 ms of a
 * bare `node -e ""` start on the same machine, and under 300 ms in all. The bare starts
 * and the guard runs alternate, so both medians see the same load: the root `pnpm test`
 * runs every package's tests at once, and a bare median taken before a burst of load
 * and a guard median taken during it failed the budget by load alone.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { contentRepo, fixture, GUARD, GUARD_NODE, guardEnv, hookInput } from "./guard-harness.ts";

const RUNS = 21;
const OVERHEAD_MS = 50;
const ABSOLUTE_MS = 300;

const repo = contentRepo("designiq-guard-latency-");
const outside = fixture("designiq-guard-latency-outside-", { "notes.txt": "plain\n" });

function time(run: () => void): number {
  const start = process.hrtime.bigint();
  run();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function median(times: number[]): number {
  return [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
}

/** the medians of `RUNS` bare starts and `RUNS` runs of `run`, taken in turn */
function medians(bare: () => void, run: () => void): { bare: number; ms: number } {
  const bareTimes: number[] = [];
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    bareTimes.push(time(bare));
    times.push(time(run));
  }
  return { bare: median(bareTimes), ms: median(times) };
}

const env = guardEnv();
const guard = (input: unknown) => () => {
  spawnSync(GUARD_NODE, [GUARD], { input: JSON.stringify(input), env, encoding: "utf8" });
};

test(`the guard stays within ${OVERHEAD_MS} ms of a bare Node start (median of ${RUNS})`, () => {
  // warm the file system cache and Node's compile cache before measuring
  guard(hookInput("Read", { file_path: join(repo.root, "processes", "order.bpmn") }, repo.root))();
  const bareStart = () => {
    spawnSync(GUARD_NODE, ["-e", ""], { env });
  };
  const cases = {
    "a Read of a model file": hookInput("Read", { file_path: join(repo.root, "processes", "order.bpmn") }, repo.root),
    "a Bash command with git and a search": hookInput(
      "Bash",
      { command: "git diff --stat && rg Order src -g '*.ts' | head -n 5 && cat README.md" },
      repo.root,
    ),
    "a content Grep over the repository": hookInput("Grep", { pattern: "a", output_mode: "content" }, repo.root),
    "a Read outside any content repository": hookInput(
      "Read",
      { file_path: join(outside.root, "notes.txt") },
      outside.root,
    ),
  };
  for (const [name, input] of Object.entries(cases)) {
    const { bare, ms } = medians(bareStart, guard(input));
    assert.ok(ms <= ABSOLUTE_MS, `${name}: median ${ms.toFixed(1)} ms, budget ${ABSOLUTE_MS} ms`);
    assert.ok(
      ms - bare <= OVERHEAD_MS,
      `${name}: median ${ms.toFixed(1)} ms against ${bare.toFixed(1)} ms for a bare start, budget +${OVERHEAD_MS} ms`,
    );
  }
});
