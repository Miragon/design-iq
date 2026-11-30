/**
 * What the HTTP API says about the host's git connections (src/http/api.ts): a webhook
 * refused for its secret leaves a (throttled) line, an authentic one asks the registry
 * for a sync that is not swallowed by the coalescing window, /healthz keeps its status
 * for what a restart or an image can break while a connection is broken (a liveness
 * probe must not restart a host a restart does not mend, a fleet upgrade must not take
 * such a cell for a broken one) and shows the connections' state only behind the
 * health secret, and GET /api/me tells a signed-in person.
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
  const gitConnections = {
    connectionsDegraded: true,
    connections: [
      { source: "gitlab", reason: "fetch failed (connect ECONNREFUSED 127.0.0.1:9443)", since: "2026-11-30T13:17:35Z" },
    ],
    gitlabToken: { state: "refused", reason: "invalid_token", since: "2026-11-30T13:17:35Z" },
  };
  // the live connections against their caps (finding 38): for the secret's holder only
  const websockets = {
    open: 23,
    signedIn: 23,
    waitingToSignIn: 0,
    peakOpen: 60,
    peakWaitingFromOneAddress: 41,
    limits: { LIVE_MAX_WS: 400, LIVE_MAX_WS_PER_IP: 100, LIVE_MAX_WS_PENDING: 100, LIVE_MAX_WS_PER_USER: 40 },
    refused: { LIVE_MAX_WS: 0, LIVE_MAX_WS_PER_IP: 4, LIVE_MAX_WS_PENDING: 0, LIVE_MAX_WS_PER_USER: 0 },
    since: "2026-11-30T10:00:00.000Z",
  };
  let health: Awaited<ReturnType<NonNullable<ApiOptions["deepHealth"]>>> = {
    ok: true,
    checks: { tenant: null, sqlite: "ok" },
    gitConnections,
    websockets,
  };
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

  // the connection is broken, the host serves and stores: its status stays ok (a liveness
  // probe, and a fleet upgrade that reads the status, take nothing for broken), and a
  // public detail (no secret set) says nothing of the token or of addresses inside
  const open = await fetch(`${base}/healthz`);
  assert.equal(open.status, 200);
  assert.deepEqual(await open.json(), { status: "ok", tenant: null, sqlite: "ok" });
  // behind the health secret (CELL_SECRET, or LIVE_HEALTH_SECRET standalone): only its holder reads the detail
  opts.healthAuth = "health-secret";
  assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { status: "ok" });
  const behind = await fetch(`${base}/healthz`, { headers: { authorization: "Bearer health-secret" } });
  assert.equal(behind.status, 200);
  assert.deepEqual(await behind.json(), { status: "ok", tenant: null, sqlite: "ok", ...gitConnections, websockets });
  // the host cannot store: 503 and degraded, as before
  health = { ok: false, checks: { sqlite: "attempt to write a readonly database" }, gitConnections };
  const broken = await fetch(`${base}/healthz`);
  assert.equal(broken.status, 503);
  assert.deepEqual(await broken.json(), { status: "degraded" });
  opts.healthAuth = undefined;

  // a signed-in person is told, by an editor's bearer and by the start page's cookie
  // (whose answer carries no session id since it is split by credential)
  const me = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${petra.id}` } });
  assert.equal(me.status, 200);
  assert.deepEqual((await me.json()).notices, [
    "designIQ's connection to GitLab is broken: GitLab refused its access token.",
  ]);
  const page = await fetch(`${base}/api/me`, { headers: { cookie: `designiq_sid=${petra.id}` } });
  assert.equal(page.status, 200);
  const byCookie = (await page.json()) as { user: { login: string }; notices?: string[]; wsToken?: string };
  assert.equal(byCookie.user.login, "petra");
  assert.equal("wsToken" in byCookie, false, "page script gets no credential");
  assert.deepEqual(byCookie.notices, ["designIQ's connection to GitLab is broken: GitLab refused its access token."]);
});
