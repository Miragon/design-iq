/**
 * What the HTTP API says about the host's git connections (src/http/api.ts): a webhook
 * refused for its secret leaves a (throttled) line, an authentic one asks the registry
 * for a sync that is not swallowed by the coalescing window, /healthz is degraded with
 * 200 while a connection is broken (a liveness probe must not restart a host a restart
 * does not mend), and GET /api/me tells a signed-in person.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";

test("webhooks, /healthz and /api/me on a host whose GitLab connection is broken", async (t) => {
  const sessions = new SessionStore(new DatabaseSync(":memory:"));
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const strangers: string[] = [];
  const syncs: Array<[boolean | undefined, boolean | undefined]> = [];
  let invalidated = 0;
  const webDist = mkdtempSync(join(tmpdir(), "designiq-webdist-"));
  t.after(() => rmSync(webDist, { recursive: true, force: true }));
  let health = { ok: true, degraded: true, checks: { gitlabToken: { state: "refused" } } as Record<string, unknown> };
  const opts: ApiOptions = {
    webDist,
    publicUrl: "http://live.test",
    github: {} as ApiOptions["github"],
    sessions,
    registry: {
      list: () => [],
      get: () => undefined,
      requestSync: async (force?: boolean, trailing?: boolean) => void syncs.push([force, trailing]),
    } as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: {
      canWrite: async () => false,
      invalidate: () => void invalidated++,
    } as unknown as ApiOptions["access"],
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: async () => {
      throw new Error("no rooms here");
    },
    maxDocBytes: 8_000_000,
    connectionSource: {
      id: "gitlab",
      canEnumerate: true,
      listConnectedRepos: async () => {
        throw new Error("not here");
      },
      cloneToken: async () => undefined,
      connectUrl: () => undefined,
      verifyWebhook: (headers) =>
        headers["x-gitlab-token"] === "right"
          ? { authentic: true, membershipChanged: true }
          : {
              authentic: false,
              membershipChanged: false,
              refusal: "X-Gitlab-Token does not match GITLAB_WEBHOOK_SECRET (event System Hook)",
            },
    },
    deepHealth: async () => health,
    connectionNotices: () => ["designIQ's connection to GitLab is broken: GitLab refused its access token."],
    strangerLine: (line) => void strangers.push(line),
  };
  const server = startApi(0, opts);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  // a wrong secret: refused, and the operator finds a line naming why
  const wrong = await fetch(`${base}/webhook/gitlab`, {
    method: "POST",
    headers: { "x-gitlab-token": "wrong", "x-gitlab-event": "System Hook" },
    body: "{}",
  });
  assert.equal(wrong.status, 401);
  assert.deepEqual(strangers, [
    "webhook refused on /webhook/gitlab: X-Gitlab-Token does not match GITLAB_WEBHOOK_SECRET (event System Hook)",
  ]);
  assert.deepEqual(syncs, [], "a refused delivery drives no sync");

  // an authentic one: a sync the coalescing window does not swallow, then the access answers go
  const right = await fetch(`${base}/webhook/gitlab`, {
    method: "POST",
    headers: { "x-gitlab-token": "right" },
    body: "{}",
  });
  assert.equal(right.status, 202);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(syncs, [[false, true]]);
  assert.equal(invalidated, 1);

  // the connection is broken: degraded, yet 200 (the host serves and stores)
  const degraded = await fetch(`${base}/healthz`);
  assert.equal(degraded.status, 200);
  assert.deepEqual(await degraded.json(), { status: "degraded", gitlabToken: { state: "refused" } });
  // the host cannot store: 503 as before
  health = { ok: false, degraded: false, checks: { sqlite: "attempt to write a readonly database" } };
  assert.equal((await fetch(`${base}/healthz`)).status, 503);

  // a signed-in person is told
  const me = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${petra.id}` } });
  assert.equal(me.status, 200);
  assert.deepEqual((await me.json()).notices, [
    "designIQ's connection to GitLab is broken: GitLab refused its access token.",
  ]);
});
