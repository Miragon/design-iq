/**
 * The release core (src/release.ts) against a real WorkspaceManager and a local
 * bare origin (no network): its git steps run in the repository's chain (two
 * releases at once both go through, review L16, L18), a pull request the host
 * refuses leaves no branch behind and says why in English, one whose answer got
 * lost is found instead of opened twice (M69), the release reads the files as the
 * editors have them (L17, L26), a file main changed while it was open is refused
 * (M68), and a rename released without its callers says what it leaves behind (L14).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { GitHostError, type GitProvider, type PullRequestRef } from "../src/ports/git-provider.ts";
import { gitReason, hostFailure, type ReleaseDeps, releaseFiles } from "../src/release.ts";
import type { ConnectedRepo, RepoRegistry } from "../src/repos/registry.ts";
import { WorkspaceManager } from "../src/repos/workspaces.ts";

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t.test",
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: GIT_ENV, stdio: "pipe" }).toString().trim();

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: true,
  avatarUrl: null,
  installationId: null,
  suspended: false,
};
const SESSION: Session = {
  id: "s1",
  user: { login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" },
  createdAt: Date.now(),
};

/** a bare origin with `files`, a workspace clone under a data dir, its manager */
function fixture(files: Record<string, string>) {
  const bare = mkdtempSync(join(tmpdir(), "designiq-rel-bare-"));
  git(bare, "init", "-q", "--bare", "-b", "main");
  const upstream = mkdtempSync(join(tmpdir(), "designiq-rel-up-"));
  git(upstream, "clone", "-q", bare, ".");
  const write = (root: string, changes: Record<string, string>) => {
    for (const [path, text] of Object.entries(changes)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  write(upstream, { "designiq.yml": "models: processes\n", ...files });
  git(upstream, "add", "-A");
  git(upstream, "commit", "-q", "-m", "initial");
  git(upstream, "push", "-q", "origin", "main");
  const data = mkdtempSync(join(tmpdir(), "designiq-rel-data-"));
  const ws = join(data, "workspaces", "acme", "models");
  mkdirSync(dirname(ws), { recursive: true });
  git(data, "clone", "-q", bare, ws);
  const wm = new WorkspaceManager({
    dataDir: data,
    hostRepo: "Miragon/design-iq",
    hostRoot: mkdtempSync(join(tmpdir(), "designiq-rel-host-")),
    registry: { tokenFor: async () => undefined } as unknown as RepoRegistry,
    githubBaseUrl: "https://github.com",
  });
  const live: string[] = [];
  wm.hooks = { livePaths: () => live };
  return {
    bare,
    ws,
    wm,
    live,
    edit: (changes: Record<string, string>) => write(ws, changes),
    push(changes: Record<string, string>) {
      git(upstream, "pull", "-q", "origin", "main");
      write(upstream, changes);
      git(upstream, "add", "-A");
      git(upstream, "commit", "-q", "-m", "upstream");
      git(upstream, "push", "-q", "origin", "main");
    },
    branches: () => git(bare, "branch", "--format=%(refname:short)").split("\n").filter(Boolean),
  };
}

/** a provider whose pull requests answer as `create` says */
function provider(
  create: (branch: string) => Promise<PullRequestRef>,
  find?: (branch: string) => Promise<PullRequestRef | undefined>,
): GitProvider & { bodies: string[] } {
  const bodies: string[] = [];
  return {
    id: "github",
    bodies,
    pushUrl: () => "unused",
    createPullRequest: async (_t, _r, args) => {
      bodies.push(args.body);
      return create(args.branch);
    },
    ...(find ? { findPullRequest: (_t: string, _r: string, branch: string) => find(branch) } : {}),
  };
}

/** run `fn` with the push going to the fixture's bare origin */
async function pushingTo<T>(bare: string, fn: () => Promise<T>): Promise<T> {
  const before = process.env.LIVE_PUSH_URL_OVERRIDE;
  process.env.LIVE_PUSH_URL_OVERRIDE = bare;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.LIVE_PUSH_URL_OVERRIDE;
    else process.env.LIVE_PUSH_URL_OVERRIDE = before;
  }
}

const deps = (f: ReturnType<typeof fixture>, over: Partial<ReleaseDeps> = {}): ReleaseDeps => ({
  workspaces: f.wm,
  ...over,
});

test("two releases at once, main moved meanwhile: both fetch in turn and both open their pull request (review L16, L18)", async () => {
  const f = fixture({ "processes/a.bpmn": "a0", "processes/b.bpmn": "b0", "processes/c.bpmn": "c0" });
  f.edit({ "processes/a.bpmn": "a1", "processes/b.bpmn": "b1" });
  await f.wm.ensure(REPO);
  f.push({ "processes/c.bpmn": "c-upstream" }); // both releases fetch a moved ref
  let n = 0;
  const p = provider(async (branch) => ({ url: `pr/${++n}/${branch}`, number: n }));
  const results = await pushingTo(f.bare, () =>
    Promise.allSettled([
      releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/a.bpmn"], title: "Release a" }),
      releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/b.bpmn"], title: "Release b" }),
    ]),
  );
  for (const r of results) assert.equal(r.status, "fulfilled", r.status === "rejected" ? String(r.reason) : "");
  // each branch starts at the fetched main: it carries main's c, never undoes it
  for (const branch of f.branches().filter((b) => b.startsWith("release/"))) {
    assert.equal(git(f.bare, "show", `${branch}:processes/c.bpmn`), "c-upstream", branch);
  }
});

test("a pull request the host refuses (a rate limit) removes the pushed branch and says when to try again (review M69)", async () => {
  const f = fixture({ "processes/a.bpmn": "a0" });
  f.edit({ "processes/a.bpmn": "a1" });
  const p = provider(async () => {
    throw new GitHostError("GitHub", 403, "You have exceeded a secondary rate limit", 120_000);
  });
  await pushingTo(f.bare, () =>
    assert.rejects(
      releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/a.bpmn"], title: "Offer tweak" }),
      (e: unknown) => {
        assert.ok(e instanceof AppError, String(e));
        assert.equal(e.code, "release/rate-limited");
        assert.equal(e.status, 429);
        assert.match(e.message, /nothing was released\. Try again in about 2 minutes\./);
        return true;
      },
    ),
  );
  assert.deepEqual(
    f.branches().filter((b) => b.startsWith("release/")),
    [],
    "no branch is left on origin",
  );
  // a retry after the wait goes through, with one branch
  const ok = provider(async (branch) => ({ url: `pr/${branch}`, number: 1 }));
  await pushingTo(f.bare, () =>
    releaseFiles(deps(f), SESSION, ok, REPO, { files: ["processes/a.bpmn"], title: "Offer tweak" }),
  );
  assert.equal(f.branches().filter((b) => b.startsWith("release/")).length, 1);
});

test("a pull request opened while its answer got lost is found, not opened twice, and its branch stays", async () => {
  const f = fixture({ "processes/a.bpmn": "a0" });
  f.edit({ "processes/a.bpmn": "a1" });
  const opened = new Map<string, PullRequestRef>();
  const p = provider(
    async (branch) => {
      opened.set(branch, { url: `pr/${branch}`, number: 7 });
      throw new GitHostError("GitHub", 0, "fetch failed (ECONNRESET)");
    },
    async (branch) => opened.get(branch),
  );
  const result = await pushingTo(f.bare, () =>
    releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/a.bpmn"], title: "Lost answer" }),
  );
  assert.match(result.pr, /^pr\/release\/lost-answer-/);
  assert.equal(p.bodies.length, 1, "one request, never a second");
  assert.deepEqual(
    f.branches().filter((b) => b.startsWith("release/")),
    [result.branch],
  );
});

test("hostFailure and gitReason: English, what happened to the release and what to do, no checkout path", () => {
  const gh = provider(async () => ({ url: "", number: 0 }));
  const gl = { ...gh, id: "gitlab" };
  const refused = hostFailure(new GitHostError("GitHub", 422, "Validation Failed: No commits between"), gh, REPO);
  assert.equal(refused.code, "release/request-refused");
  assert.match(
    refused.message,
    /^GitHub refused to open the pull request \(422: Validation Failed: No commits between\), so nothing was released\.$/,
  );
  const denied = hostFailure(new GitHostError("GitLab", 403, "403 Forbidden"), gl, REPO);
  assert.match(denied.message, /merge request.*lack the right to open merge requests in acme\/models/);
  const down = hostFailure(new TypeError("fetch failed"), gh, REPO);
  assert.equal(down.code, "release/host-unreachable");
  assert.match(down.message, /^GitHub did not answer \(fetch failed\), so the pull request was not opened/);
  const said = gitReason(
    new Error(
      "Command failed: git -C /data/workspaces/acme/models push https://x-access-token:tok@github.com/acme/models.git\n" +
        "remote: Permission to acme/models.git denied to bot.\nfatal: unable to access 'https://github.com/acme/models.git/': The requested URL returned error: 403\n",
    ),
    "tok",
  );
  assert.equal(said, "unable to access 'https://github.com/acme/models.git/': The requested URL returned error: 403");
  assert.doesNotMatch(said, /\/data\/workspaces/);
});

test("a release stores the open models first: an edit of a second ago is in the pool and in the pull request (review L17, L26)", async () => {
  const f = fixture({ "processes/a.bpmn": "a0" });
  let flushed = 0;
  // the editor's state reaches the file only when the host stores the room (the flush)
  const flush = async () => {
    flushed++;
    f.edit({ "processes/a.bpmn": "a-live" });
  };
  const p = provider(async (branch) => ({ url: `pr/${branch}`, number: 1 }));
  const result = await pushingTo(f.bare, () =>
    releaseFiles(deps(f, { flush }), SESSION, p, REPO, { files: ["processes/a.bpmn"], title: "Live" }),
  );
  assert.equal(flushed, 1);
  assert.equal(git(f.bare, "show", `${result.branch}:processes/a.bpmn`), "a-live");
});

test("a file main changed while it was open is refused in English, the rest releases (review M68)", async () => {
  const f = fixture({ "processes/a.bpmn": "a0", "processes/b.bpmn": "b0" });
  f.live.push("processes/a.bpmn");
  f.edit({ "processes/b.bpmn": "b1" });
  f.push({ "processes/a.bpmn": "a-upstream" });
  await f.wm.ensure(REPO); // the catch-up: a waits for its editor
  assert.deepEqual(await f.wm.pending(REPO), ["processes/a.bpmn"]);
  f.edit({ "processes/a.bpmn": "a-edited-in-the-open-editor" });
  const p = provider(async (branch) => ({ url: `pr/${branch}`, number: 1 }));
  await pushingTo(f.bare, () =>
    assert.rejects(
      releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/a.bpmn"] }),
      (e: unknown) =>
        e instanceof AppError &&
        e.code === "release/upstream-changed" &&
        /^These files changed on main while they were open here:\nprocesses\/a\.bpmn\n/.test(e.message),
    ),
  );
  const ok = await pushingTo(f.bare, () => releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/b.bpmn"] }));
  assert.deepEqual(ok.files, ["processes/b.bpmn"]);
});

test("a rename released without its callers says which still name the old id on main (review L14)", async () => {
  const caller = (id: string) =>
    `<definitions><process id="main"><callActivity id="c" calledElement="${id}"/></process></definitions>`;
  const f = fixture({
    "processes/main.bpmn": caller("check-credit"),
    "processes/check-credit.bpmn": '<definitions><process id="check-credit"/></definitions>',
  });
  await f.wm.ensure(REPO);
  // what renameModel leaves in the workspace: the new file, the old one gone, the caller rewritten
  execFileSync("mv", [join(f.ws, "processes/check-credit.bpmn"), join(f.ws, "processes/credit-check.bpmn")]);
  f.edit({ "processes/main.bpmn": caller("credit-check") });
  await f.wm.recordRenames(REPO, [{ from: "processes/check-credit.bpmn", to: "processes/credit-check.bpmn" }]);
  const p = provider(async (branch) => ({ url: `pr/${branch}`, number: 1 }));
  const result = await pushingTo(f.bare, () =>
    releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/credit-check.bpmn"], title: "Rename" }),
  );
  assert.match(
    git(f.bare, "show", "-M", "--name-status", "--format=", result.branch),
    /^R\d+\tprocesses\/check-credit\.bpmn\tprocesses\/credit-check\.bpmn$/,
    "the rename ships whole",
  );
  assert.deepEqual(result.warnings, [
    "processes/main.bpmn still names check-credit on main: its change to credit-check is not in this release, so " +
      "once it merges, that reference points nowhere. Release processes/main.bpmn with it.",
  ]);
  assert.match(p.bodies[0] ?? "", /### Not in this release\n\n- processes\/main\.bpmn still names check-credit/);
  // released together, nothing is left behind
  const both = await pushingTo(f.bare, () =>
    releaseFiles(deps(f), SESSION, p, REPO, { files: ["processes/credit-check.bpmn", "processes/main.bpmn"] }),
  );
  assert.equal(both.warnings, undefined);
});
