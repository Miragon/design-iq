/**
 * GitHub's "slow down" (src/adapters/github/rate-limit.ts): how its three forms are
 * read, and the pause of the permission checks while GitHub asks them to wait (one
 * line when it begins, a doubled wait when the first check after it meets a limit
 * again, nothing for the checks that were on their way when it began, whatever GitHub
 * answers them), and a cell's control plane relaying a limit on its mint.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { createGitHubAppSource } from "../src/adapters/github/app-source.ts";
import { createRateLimitPause, namedWait, rateLimitWait } from "../src/adapters/github/rate-limit.ts";
import { ProviderUnreachable } from "../src/ports/connection-source.ts";
import { remoteMintFn, TokenService } from "../src/repos/token-minter.ts";

const res = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) });

test("rateLimitWait: retry-after, an exhausted quota, the secondary message and any 429 are waits; a plain 403 is not", () => {
  assert.equal(rateLimitWait(res(403, { "retry-after": "30" }), ""), 30_000);
  assert.equal(rateLimitWait(res(429), "You have exceeded a secondary rate limit"), 60_000);
  assert.equal(
    rateLimitWait(
      res(403),
      "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
    ),
    60_000,
    "the secondary limit as a 403 with neither header",
  );
  assert.equal(rateLimitWait(res(429), ""), 60_000, "a 429 is a rate limit whatever it carries");
  assert.equal(
    rateLimitWait(res(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1010" }), "", 1_000_000),
    10_000,
  );
  assert.equal(rateLimitWait(res(403, { "x-ratelimit-remaining": "0" }), ""), 60_000, "an exhausted quota, no reset");
  assert.equal(rateLimitWait(res(403), "Resource not accessible by integration"), undefined);
  assert.equal(rateLimitWait(res(500, { "retry-after": "5" }), ""), undefined);
  assert.equal(namedWait(res(403, { "retry-after": "5" })), true);
  assert.equal(namedWait(res(403, { "x-ratelimit-remaining": "0" })), true);
  assert.equal(namedWait(res(403)), false);
});

test("the pause: per installation, one line when it begins, the checks on their way ignored, doubled when the first check after it is limited again, over once GitHub answers", (t) => {
  const warns: string[] = [];
  const logs: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => void warns.push(args.join(" ")));
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  let clock = 1_000_000;
  const pause = createRateLimitPause({ what: "permission checks", now: () => clock });
  assert.equal(pause.waiting(3), 0);

  // a burst: eight checks sent together, all answered with the limit
  const sentAt = clock;
  clock += 200;
  for (let i = 0; i < 8; i++) pause.limited(3, 60_000, sentAt, false, "403: secondary");
  assert.equal(pause.waiting(3), 60_000);
  assert.equal(warns.length, 1, "one line for the burst");
  assert.equal(pause.waiting(4), 0, "another installation goes on");

  // after the minute the first check meets the limit again: 120 s, then 240 s ... up to 15 minutes
  for (const expected of [120_000, 240_000, 480_000, 900_000, 900_000]) {
    clock += pause.waiting(3);
    assert.equal(pause.waiting(3), 0);
    pause.limited(3, 60_000, clock, false, "403: secondary");
    assert.equal(pause.waiting(3), expected);
  }
  assert.equal(warns.length, 6, "a line per pause, none per check");

  // GitHub answers: the pause is over, said once; the next limit starts at the minute again
  pause.answered(3, clock);
  pause.answered(3, clock);
  assert.deepEqual(logs, ["GitHub answers the permission checks of installation 3 again"]);
  pause.limited(3, 60_000, clock, false, "403: secondary");
  assert.equal(pause.waiting(3), 60_000);

  // a wait GitHub names is kept as named (up to the hour), never doubled
  pause.answered(3, clock);
  pause.limited(3, 5_000, clock, true, "403: retry-after");
  assert.equal(pause.waiting(3), 5_000);
  clock += 5_000;
  pause.limited(3, 5_000, clock, true, "403: retry-after");
  assert.equal(pause.waiting(3), 5_000);
  pause.answered(3, clock);
  pause.limited(3, 3 * 60 * 60_000, clock, true, "403: retry-after");
  assert.equal(pause.waiting(3), 60 * 60_000);
});

test("a check on its way when the pause began ends no pause when GitHub answers it, so the next limit still doubles (review of the access cache)", (t) => {
  const logs: string[] = [];
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", (...args: unknown[]) => void logs.push(args.join(" ")));
  let clock = 1_000_000;
  const pause = createRateLimitPause({ what: "permission checks", now: () => clock });
  // eight checks sent together: GitHub refuses the first ones that land, takes a straggler
  const sentAt = clock;
  clock += 50;
  pause.limited(3, 60_000, sentAt, false, "403: secondary");
  clock += 300;
  pause.answered(3, sentAt);
  assert.ok(pause.waiting(3) > 0, "the straggler's 200 leaves the pause as it was");
  assert.deepEqual(logs, [], "and nobody is told GitHub answers again");
  // the first check after the pause meets the limit again: the wait doubles
  clock += pause.waiting(3);
  pause.limited(3, 60_000, clock, false, "403: secondary");
  assert.equal(pause.waiting(3), 120_000);
  // a check sent after the pause began and answered: over
  pause.answered(3, clock);
  assert.equal(pause.waiting(3), 0);
  assert.deepEqual(logs, ["GitHub answers the permission checks of installation 3 again"]);
});

test("a cell: the control plane's mint relaying a rate limit pauses the permission checks too, and its 5xx is no answer (review of the access cache)", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
  let answer: { status: number; headers?: Record<string, string>; body: string } = {
    status: 429,
    headers: { "retry-after": "30" },
    body: '{"error":"GitHub rate-limited the mint"}',
  };
  let posts = 0;
  const controlPlane = createServer((_req, res) => {
    posts++;
    res.writeHead(answer.status, { "content-type": "application/json", ...answer.headers }).end(answer.body);
  });
  await new Promise<void>((resolve) => controlPlane.listen(0, "127.0.0.1", resolve));
  t.after(() => controlPlane.close());
  const mintUrl = `http://127.0.0.1:${(controlPlane.address() as AddressInfo).port}/internal/mint`;
  const source = createGitHubAppSource({
    apiUrl: "http://127.0.0.1:9",
    baseUrl: "http://127.0.0.1:9",
    tokens: new TokenService(remoteMintFn(mintUrl, "cell-secret")),
    tenantInstallationId: 7,
  });
  await assert.rejects(source.checkUserPermission!(7, "carol", "acme/models"), { name: "GitHubRateLimited" });
  await assert.rejects(source.checkUserPermission!(7, "carol", "acme/models"), { name: "GitHubRateLimited" });
  assert.equal(posts, 1, "within the 30 s the control plane named, no mint is asked for");

  // a control plane that gives no token: no answer about anybody, not a plain error
  answer = { status: 503, body: "upstream unavailable" };
  const fresh = createGitHubAppSource({
    apiUrl: "http://127.0.0.1:9",
    baseUrl: "http://127.0.0.1:9",
    tokens: new TokenService(remoteMintFn(mintUrl, "cell-secret")),
    tenantInstallationId: 7,
  });
  await assert.rejects(fresh.checkUserPermission!(7, "carol", "acme/models"), (e: unknown) => {
    assert.ok(e instanceof ProviderUnreachable, String(e));
    assert.match((e as Error).message, /503 upstream unavailable/);
    return true;
  });
});
