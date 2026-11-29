/**
 * A repository renamed, transferred or moved on its git host (review M9): the
 * registry (src/repos/registry.ts) knows it by the provider's rename-stable id,
 * followRename (src/application/repo-renamed.ts) moves what the host keeps under
 * the old name (the checkout, live.db's rows) before the registry takes the new
 * one, and waits while a model of it is open. GitHub and a GitLab alike.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { SqliteActivityStore } from "../src/adapters/sqlite/activity-store.ts";
import { SqliteFavoritesStore } from "../src/adapters/sqlite/favorites-store.ts";
import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { moveRepoRows } from "../src/adapters/sqlite/repo-rename.ts";
import { SqliteTodoJobStore } from "../src/adapters/sqlite/todo-job-store.ts";
import { followRename, RenameWaits } from "../src/application/repo-renamed.ts";
import type { RepoConnectionSource, SourceRepo } from "../src/ports/connection-source.ts";
import { type ConnectedRepo, RepoRegistry } from "../src/repos/registry.ts";
import { WorkspaceManager } from "../src/repos/workspaces.ts";

const GITLAB = -1;

/** a source listing `repos` (all of one connection, fully enumerated) */
function source(repos: () => SourceRepo[], ref = 7): RepoConnectionSource {
  return {
    id: "test",
    canEnumerate: true,
    listConnectedRepos: async () => ({
      repos: repos(),
      knownRefs: new Set([ref]),
      enumeratedRefs: new Set([ref]),
      suspendedRefs: new Set(),
    }),
    cloneToken: async () => undefined,
    connectUrl: () => undefined,
    verifyWebhook: () => undefined,
  };
}

const listed = (fullName: string, providerId: number, ref = 7, defaultBranch = "main"): SourceRepo => ({
  fullName,
  defaultBranch,
  private: true,
  avatarUrl: null,
  connectionRef: ref,
  providerId,
});

for (const [host, ref] of [
  ["GitHub", 7],
  ["a GitLab", GITLAB],
] as const) {
  test(`registry (${host}): the same repository under a new name is renamed, not connected anew; the default branch is read fresh`, async () => {
    let now = [listed("acme/models", 4711, ref)];
    const registry = new RepoRegistry(
      new DatabaseSync(":memory:"),
      source(() => now, ref),
      undefined,
    );
    const moves: Array<[string, string]> = [];
    registry.renamed = async (from, to) => void moves.push([from.fullName, to]);
    await registry.sync();
    now = [listed("platform/process-models", 4711, ref, "trunk")];
    await registry.sync();
    assert.deepEqual(moves, [["acme/models", "platform/process-models"]]);
    assert.deepEqual(
      registry.list().map((r) => [r.fullName, r.providerId, r.defaultBranch]),
      [["platform/process-models", 4711, "trunk"]],
    );
  });
}

test("registry: a rename that waits keeps the old name connected and the new one out, until it goes through", async () => {
  let now = [listed("acme/models", 4711)];
  const registry = new RepoRegistry(
    new DatabaseSync(":memory:"),
    source(() => now),
    undefined,
  );
  let open = true;
  registry.renamed = async (from, to) => {
    if (open) throw new RenameWaits(from.fullName, to, 1);
  };
  await registry.sync();
  now = [listed("acme/flows", 4711)];
  await registry.sync();
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/models"],
    "nothing is pruned or cloned under the new name meanwhile",
  );
  open = false;
  await registry.sync();
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/flows"],
  );
});

test("registry: a name only another repository had is no rename; a case-only rename is one", async () => {
  let now = [listed("acme/models", 1), listed("acme/flows", 2)];
  const registry = new RepoRegistry(
    new DatabaseSync(":memory:"),
    source(() => now),
    undefined,
  );
  const moves: Array<[string, string]> = [];
  registry.renamed = async (from, to) => void moves.push([from.fullName, to]);
  await registry.sync();
  now = [listed("acme/Models", 1), listed("acme/flows", 2)];
  await registry.sync();
  assert.deepEqual(moves, [["acme/models", "acme/Models"]]);
  assert.deepEqual(
    registry.list().map((r) => r.fullName),
    ["acme/Models", "acme/flows"],
  );
});

test("moveRepoRows: lineages, activity, favorites, visits, access answers and todo jobs follow; another repo's rows stay", () => {
  const db = new DatabaseSync(":memory:");
  const lineage = new LineageStore(db, "Miragon/design-iq");
  const favorites = new SqliteFavoritesStore(db);
  const activity = new SqliteActivityStore(db);
  const jobs = new SqliteTodoJobStore(db);
  db.exec(
    "CREATE TABLE access_answers (user TEXT NOT NULL, repo TEXT NOT NULL COLLATE NOCASE, ok INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, repo))",
  );
  lineage.save("acme/models/processes/a.bpmn", new Uint8Array([1]));
  lineage.save("acme/models-old/processes/b.bpmn", new Uint8Array([2]));
  lineage.save("acme/flows/processes/taken.bpmn", new Uint8Array([3]));
  lineage.save("acme/models/processes/taken.bpmn", new Uint8Array([4]));
  favorites.addFavorite("oidc:petra", "acme/models", 4711, 1000);
  activity.recordEdit("acme/models", 1000);
  jobs.put({ repo: "acme/models", kind: "close", notation: "bpmn", from: "a", by: "petra" });
  db.prepare("INSERT INTO access_answers VALUES ('oidc:petra', 'acme/models', 1, 5)").run();

  const moved = moveRepoRows(db, "acme/models", "acme/flows");

  assert.deepEqual(moved, { rooms: 1, left: 1 });
  assert.deepEqual(
    lineage.rooms().map((r) => r.name),
    [
      "acme/flows/processes/a.bpmn",
      "acme/flows/processes/taken.bpmn",
      "acme/models-old/processes/b.bpmn",
      "acme/models/processes/taken.bpmn",
    ],
  );
  assert.deepEqual(favorites.favorites("oidc:petra"), ["acme/flows"]);
  assert.deepEqual(
    activity.all().map((a) => a.repo),
    ["acme/flows"],
  );
  assert.deepEqual(
    jobs.list().map((j) => j.repo),
    ["acme/flows"],
  );
  assert.deepEqual(
    db
      .prepare("SELECT repo FROM access_answers")
      .all()
      .map((r) => ({ ...r })),
    [{ repo: "acme/flows" }],
  );
});

test("followRename: the checkout and live.db's rows move to the new name, unreleased edits included; an open model makes it wait", async () => {
  const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const data = mkdtempSync(join(tmpdir(), "designiq-rename-"));
  const ws = join(data, "workspaces", "acme", "models");
  mkdirSync(join(ws, "processes"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", ws], { env: GIT_ENV });
  writeFileSync(join(ws, "processes", "a.bpmn"), "unreleased");
  const wm = new WorkspaceManager({
    dataDir: data,
    hostRepo: "Miragon/design-iq",
    hostRoot: mkdtempSync(join(tmpdir(), "designiq-host-")),
    registry: {} as RepoRegistry,
    githubBaseUrl: "https://github.com",
  });
  const db = new DatabaseSync(":memory:");
  const lineage = new LineageStore(db, "Miragon/design-iq");
  lineage.save("acme/models/processes/a.bpmn", new Uint8Array([1, 2, 3]));
  const from: ConnectedRepo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: 7,
    suspended: false,
    providerId: 4711,
  };
  const live = ["acme/models/processes/a.bpmn"];
  let forgot = 0;
  const deps = {
    liveDocs: () => live,
    workspaces: wm,
    moveRows: (a: string, b: string) => moveRepoRows(db, a, b),
    forgetAccess: () => void forgot++,
  };
  await assert.rejects(followRename(deps, from, "platform/models"), RenameWaits);
  assert.ok(existsSync(join(ws, "processes", "a.bpmn")), "nothing moved while it is open");
  live.splice(0);
  await followRename(deps, from, "platform/models");
  const target = join(data, "workspaces", "platform", "models");
  assert.equal(readFileSync(join(target, "processes", "a.bpmn"), "utf8"), "unreleased");
  assert.equal(existsSync(dirname(ws)), false, "the old owner folder is gone with it");
  assert.deepEqual([...(lineage.load("platform/models/processes/a.bpmn") ?? [])], [1, 2, 3]);
  assert.equal(forgot, 1);
});
