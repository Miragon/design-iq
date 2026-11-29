/**
 * The GitHub release adapter (src/adapters/github/provider.ts) against an in-process
 * stub: a refusal or no answer is a GitHostError a person can read (its reason, a
 * rate limit with its wait), and an open pull request is found by its branch
 * (review M69).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { createGitHubProvider, githubReason } from "../src/adapters/github/provider.ts";
import { GitHostError } from "../src/ports/git-provider.ts";

let api = "";
const seen: string[] = [];
let answer: { status: number; body: unknown; headers?: Record<string, string> } = { status: 201, body: {} };
const server = createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  if (req.method === "GET" && req.url?.startsWith("/repos/acme/models/pulls?")) {
    const head = new URL(req.url, "http://stub").searchParams.get("head");
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(head === "acme:release/x" ? [{ html_url: "https://gh/pr/9", number: 9 }] : []));
  }
  res.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
  res.end(JSON.stringify(answer.body));
});
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const pr = { branch: "release/x", base: "main", title: "T", body: "B" };

test("createPullRequest: a secondary rate limit is a GitHostError with the wait GitHub asked for", async () => {
  answer = {
    status: 403,
    body: { message: "You have exceeded a secondary rate limit." },
    headers: { "retry-after": "90" },
  };
  await assert.rejects(createGitHubProvider({ apiUrl: api }).createPullRequest("t", "acme/models", pr), (e) => {
    assert.ok(e instanceof GitHostError);
    assert.equal(e.status, 403);
    assert.equal(e.retryAfterMs, 90_000);
    assert.equal(e.reason, "You have exceeded a secondary rate limit.");
    return true;
  });
});

test("createPullRequest: a refusal names GitHub's reason; no answer is status 0", async () => {
  answer = {
    status: 422,
    body: {
      message: "Validation Failed",
      errors: [{ resource: "PullRequest", message: "No commits between main and x" }],
    },
  };
  await assert.rejects(
    createGitHubProvider({ apiUrl: api }).createPullRequest("t", "acme/models", pr),
    (e) =>
      e instanceof GitHostError &&
      e.status === 422 &&
      e.retryAfterMs === undefined &&
      e.reason === "Validation Failed: No commits between main and x",
  );
  await assert.rejects(
    createGitHubProvider({ apiUrl: "http://127.0.0.1:9" }).createPullRequest("t", "acme/models", pr),
    (e) => e instanceof GitHostError && e.status === 0 && e.host === "GitHub",
  );
});

test("findPullRequest: the open pull request from a branch, by owner:branch", async () => {
  const provider = createGitHubProvider({ apiUrl: api });
  assert.deepEqual(await provider.findPullRequest?.("t", "acme/models", "release/x"), {
    url: "https://gh/pr/9",
    number: 9,
  });
  assert.equal(await provider.findPullRequest?.("t", "acme/models", "release/y"), undefined);
});

test("githubReason: the message and its field errors, else the text", () => {
  assert.equal(githubReason('{"message":"Not Found"}'), "Not Found");
  assert.equal(githubReason("<html>bad gateway</html>"), "<html>bad gateway</html>");
  assert.equal(githubReason(""), "no reason given");
});
