/**
 * Lines a stranger can cause, bounded (domain/log-throttle.ts, review M51): a socket
 * that kept sending sign-ins with a bad token wrote about 870 bytes per try, a stack
 * trace each. Per kind, the first lines of a minute are written and the rest counted.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LogThrottle } from "../src/domain/log-throttle.ts";

test("the first lines of a window are written, the rest told in one line when it is over", () => {
  let now = 0;
  const lines: string[] = [];
  const throttle = new LogThrottle({
    limit: 3,
    windowMs: 60_000,
    now: () => now,
    write: (line) => void lines.push(line),
  });
  for (let i = 0; i < 1000; i++) throttle.line("refused ws sign-ins", `ws sign-in refused: try ${i}`);
  throttle.line("refused or ended ws connections", "ws upgrade refused: host at its connection cap");
  assert.deepEqual(lines, [
    "ws sign-in refused: try 0",
    "ws sign-in refused: try 1",
    "ws sign-in refused: try 2",
    "ws upgrade refused: host at its connection cap",
  ]);
  throttle.flush();
  assert.equal(lines.length, 4, "the window is not over yet");
  now = 60_000;
  throttle.flush();
  assert.equal(lines.at(-1), "997 more refused ws sign-ins within 60s, not logged one by one");
  // a new window writes again; a window that held nothing back says nothing
  throttle.line("refused ws sign-ins", "ws sign-in refused: later");
  assert.equal(lines.at(-1), "ws sign-in refused: later");
  now = 130_000;
  throttle.line("refused ws sign-ins", "ws sign-in refused: next window");
  assert.equal(lines.at(-1), "ws sign-in refused: next window");
  assert.equal(lines.filter((line) => line.includes("more")).length, 1);
});

test("at the exit, what a window that is not over yet held back is told too", () => {
  const lines: string[] = [];
  const throttle = new LogThrottle({
    limit: 2,
    windowMs: 60_000,
    now: () => 0,
    write: (line) => void lines.push(line),
  });
  for (let i = 0; i < 50; i++) throttle.line("ws connections not signed in", `try ${i}`);
  throttle.line("refused requests", "401 on GET /api/me");
  throttle.flush();
  assert.equal(lines.length, 3, "the minute's flush leaves a window that is not over");
  throttle.flush(true);
  assert.deepEqual(lines.slice(3), ["48 more ws connections not signed in within 60s, not logged one by one"]);
  throttle.flush(true);
  assert.equal(lines.length, 4, "told once");
});
