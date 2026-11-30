/**
 * The repo gate of REST and MCP (src/application/authz.ts): a name that is not
 * connected and a connected repository the person cannot reach get the same answer
 * (finding 17), and after the same wait (its review). Both refusals wait for the
 * person's access to every connected repository; a request let in waits for its own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { GitLabTokenRefused } from "../src/adapters/gitlab/source.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { authorizeRepo } from "../src/application/authz.ts";
import type { RepoConnectionSource } from "../src/ports/connection-source.ts";
import { AccessCache } from "../src/repos/access.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const repo = (fullName: string): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: true,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
});
const MODELS = repo("acme/models");
const SECRET = repo("acme/secret");
const NOBODY: Session = {
  id: "sess-nobody",
  user: { login: "nobody", name: "Nobody", avatarUrl: null, provider: "oidc" },
  createdAt: 0,
};

/** a provider whose answers come when the test says, one round trip per repository (as the cache) */
function slowProvider(rights: Record<string, boolean>) {
  const answers = new Map<string, Promise<boolean>>();
  const release = new Map<string, () => void>();
  const access = {
    canWrite: (_s: Session, r: ConnectedRepo): Promise<boolean> => {
      let answer = answers.get(r.fullName);
      if (!answer) {
        answer = new Promise<boolean>((resolve) => release.set(r.fullName, () => resolve(rights[r.fullName] ?? false)));
        answers.set(r.fullName, answer);
      }
      return answer;
    },
  };
  const registry = {
    get: (name: string) => [MODELS, SECRET].find((r) => r.fullName === name),
    list: () => [MODELS, SECRET],
  };
  const answer = (fullName: string) => release.get(fullName)?.();
  return { deps: { registry, access }, answer, asked: () => [...release.keys()].sort() };
}

/** whether `p` has settled after the event loop had its turn */
async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((r) => setImmediate(r));
  return done;
}

const notConnected = (name: string) => (e: unknown) =>
  e instanceof AppError && e.status === 404 && e.code === "repo/not-connected" && e.message.endsWith(name);

test("a name that is not connected is refused after the person's access to every connected repository (review of finding 17)", async () => {
  const { deps, answer, asked } = slowProvider({ "acme/models": true });
  const unknown = authorizeRepo(deps, NOBODY, "acme/nope");
  assert.equal(await settled(unknown), false, "no answer before the provider's");
  assert.deepEqual(asked(), ["acme/models", "acme/secret"], "every connected repository is asked");
  answer("acme/secret");
  assert.equal(await settled(unknown), false);
  answer("acme/models");
  await assert.rejects(unknown, notConnected("acme/nope"));
});

test("a connected repository without access is refused after the very same wait, and so answered alike", async () => {
  const { deps, answer } = slowProvider({ "acme/models": true });
  const hidden = authorizeRepo(deps, NOBODY, "acme/secret");
  answer("acme/secret");
  assert.equal(await settled(hidden), false, "its own answer alone does not end the wait");
  answer("acme/models");
  await assert.rejects(hidden, notConnected("acme/secret"));
});

test("a request let in waits for its own repository's answer only", async () => {
  const { deps, answer } = slowProvider({ "acme/models": true });
  const allowed = authorizeRepo(deps, NOBODY, "acme/models");
  answer("acme/models");
  assert.equal(await allowed, MODELS, "acme/secret has not answered yet");
  answer("acme/secret");
});

test("a provider that fails for one repository delays no refusal for good", async () => {
  const deps = {
    registry: { get: () => undefined, list: () => [MODELS, SECRET] },
    access: {
      canWrite: async (_s: Session, r: ConnectedRepo) => {
        if (r.fullName === SECRET.fullName) throw new Error("provider unreachable");
        return true;
      },
    },
  };
  await assert.rejects(authorizeRepo(deps, NOBODY, "acme/nope"), notConnected("acme/nope"));
});

test("a provider that cannot answer (GitLab refusing the platform's token) is asked once per repository: the hidden repository's refusal ends with an unknown name's", async (t) => {
  t.mock.method(console, "log", () => {});
  // every permission check waits until the test lets GitLab refuse the token; the cache
  // keeps no answer of a check that could not be answered
  const asked: Array<{ repo: string; refuse: () => void }> = [];
  const source = {
    checkUserPermission: (_installation: number, _login: string, fullName: string) =>
      new Promise<never>((_resolve, reject) => {
        asked.push({ repo: fullName, refuse: () => reject(new GitLabTokenRefused("401 Unauthorized", null)) });
      }),
  } as unknown as RepoConnectionSource;
  const deps = {
    registry: {
      get: (name: string) => [MODELS, SECRET].find((r) => r.fullName === name),
      list: () => [MODELS, SECRET],
    },
    access: new AccessCache(source),
  };
  /** GitLab answers every check asked so far; how many there were */
  const refuseAll = (): number => asked.splice(0).map((a) => a.refuse()).length;

  const unknown = authorizeRepo(deps, NOBODY, "acme/nope");
  assert.equal(refuseAll(), 2, "one check per connected repository");
  await assert.rejects(unknown, notConnected("acme/nope"));

  const hidden = authorizeRepo(deps, NOBODY, "acme/secret");
  assert.deepEqual(
    asked.map((a) => a.repo),
    ["acme/models", "acme/secret"],
    "its own check is the one every repository's read asked",
  );
  refuseAll();
  assert.equal(await settled(hidden), true, "no second round trip for acme/secret");
  assert.deepEqual(asked, [], "acme/secret was asked once");
  await assert.rejects(hidden, notConnected("acme/secret"));
});
