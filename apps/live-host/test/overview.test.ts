/**
 * Overview read-models (src/application/overview.ts) — listProcesses/listRepos
 * assembly against a tmpdir workspace with injected fakes (registry, access,
 * changedPaths). A process is a .bpmn file under the designiq.yml processes
 * folder; the asserted object shapes ARE the wire format the web client
 * consumes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { NOTATIONS } from "@designiq/notations";

import { SqliteActivityStore } from "../src/adapters/sqlite/activity-store.ts";
import { SqliteFavoritesStore } from "../src/adapters/sqlite/favorites-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { addFavorite, recordVisit } from "../src/application/favorites.ts";
import {
  listAllModels,
  listChanges,
  listDecisions,
  listProcesses,
  listRepos,
  type OverviewDeps,
} from "../src/application/overview.ts";
import { RepoActivity } from "../src/application/repo-activity.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: "https://example.test/a.png",
  installationId: 1,
  suspended: false,
};

const session = (id: string, login = "petra"): Session => ({
  id,
  user: { login, name: login, avatarUrl: null, provider: "github" },
  createdAt: Date.now(),
});

/** a workspace with a designiq.yml, two processes (one nested) and noise */
function setup(over: Partial<OverviewDeps> = {}) {
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-"));
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  mkdirSync(join(ws, "processes", "sub"), { recursive: true });
  writeFileSync(join(ws, "processes", "order.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "sub", "check-credit.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "rabatt.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "strategy.owm"), "component Tea [0.5, 0.5]"); // another notation
  writeFileSync(join(ws, "processes", "notes.md"), "not a process"); // markdown IS a notation — a model, not a process
  writeFileSync(join(ws, "processes", "cases.tests.yaml"), "cases: []"); // unregistered extension → skipped
  mkdirSync(join(ws, "docs"));
  writeFileSync(join(ws, "docs", "stray.bpmn"), "<bpmn/>"); // outside the folder → skipped

  const changedPathsCalls: string[] = [];
  const deps: OverviewDeps = {
    registry: { list: () => [REPO] },
    workspaces: {
      dir: () => ws,
      changedPaths: async (_repo, pathspec) => {
        changedPathsCalls.push(pathspec);
        // the lists and listRepos ask ONCE with the processes root as pathspec
        return pathspec === "processes" ? ["processes/order.bpmn"] : [];
      },
      changedFiles: async () => [{ path: "processes/order.bpmn", status: "modified" as const }],
    },
    access: { canWrite: async () => true },
    liveDocs: () => [
      "acme/models/processes/order.bpmn",
      "acme/models/processes/order.bpmn", // second session on the same room
      "acme/models/processes/sub/check-credit.bpmn",
      "other/repo/processes/order.bpmn", // foreign repo — never counted here
    ],
    ...over,
  };
  return { ws, deps, changedPathsCalls };
}

// ── listProcesses ───────────────────────────────────────────────────────────

test("listProcesses: one row per .bpmn under the configured folder (recursive)", async () => {
  const { ws, deps, changedPathsCalls } = setup();
  const rows = await listProcesses(deps, REPO, ws);
  assert.deepEqual(
    rows.map((r) => r.id).sort(),
    ["check-credit", "order"],
    "only .bpmn files under the configured folder are processes",
  );

  const order = rows.find((r) => r.id === "order");
  assert.deepEqual(order, {
    repo: "acme/models",
    id: "order",
    name: "order",
    bpmn: "processes/order.bpmn",
    models: [{ notation: "bpmn", path: "processes/order.bpmn" }],
    folder: "", // directly inside the processes root
    dirty: true, // from the injected changedPaths (git stays behind the seam)
    liveSessions: 2, // exact room match, foreign repos never counted
  });
  assert.equal(changedPathsCalls.length, 1, "ONE git call for the whole list, not one per row");

  const nested = rows.find((r) => r.id === "check-credit");
  assert.equal(nested?.bpmn, "processes/sub/check-credit.bpmn");
  assert.equal(nested?.folder, "sub", "the folder is processes-root-relative");
  assert.equal(nested?.dirty, false);
  assert.equal(nested?.liveSessions, 1);
});

test("listProcesses: a workspace without a contract file lists nothing", async () => {
  const { deps } = setup();
  const empty = mkdtempSync(join(tmpdir(), "designiq-overview-empty-"));
  assert.deepEqual(await listProcesses(deps, REPO, empty), []);
});

test("listProcesses: a config pointing at a missing folder lists nothing", async () => {
  const { deps } = setup();
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-missing-"));
  writeFileSync(join(ws, "designiq.yml"), "models: not-there\n");
  assert.deepEqual(await listProcesses(deps, REPO, ws), []);
});

test("listProcesses: an invalid designiq.yml degrades to an empty listing, not a failure", async () => {
  const { deps } = setup();
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-invalid-"));
  writeFileSync(join(ws, "designiq.yml"), "models: [unclosed\n");
  assert.deepEqual(await listProcesses(deps, REPO, ws), []);
  writeFileSync(join(ws, "designiq.yml"), "models: ../outside\n");
  assert.deepEqual(await listProcesses(deps, REPO, ws), [], "traversal in the config is refused");
});

test("listProcesses: duplicate file names — the first (sorted) wins, the shadow is skipped", async () => {
  const { deps } = setup();
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-dup-"));
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  mkdirSync(join(ws, "processes", "a"), { recursive: true });
  mkdirSync(join(ws, "processes", "b"), { recursive: true });
  writeFileSync(join(ws, "processes", "a", "order.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "b", "order.bpmn"), "<bpmn/>");
  const rows = await listProcesses(deps, REPO, ws);
  assert.equal(rows.length, 1, "an id must stay unique");
  assert.equal(rows[0]?.bpmn, "processes/a/order.bpmn");
});

// ── listAllModels ───────────────────────────────────────────────────────────

test("listAllModels: every registered notation in one list — the full wire row is pinned", async () => {
  const { ws, deps } = setup();
  const rows = await listAllModels(deps, REPO, ws);
  assert.deepEqual(
    rows.map((r) => `${r.notation}:${r.id}`).sort(),
    ["bpmn:check-credit", "bpmn:order", "dmn:rabatt", "markdown:notes", "wardley:strategy"],
    "the registry-wide superset of the processes/decisions lists",
  );
  assert.deepEqual(
    rows.find((r) => r.notation === "wardley"),
    {
      repo: "acme/models",
      id: "strategy",
      name: "strategy",
      path: "processes/strategy.owm",
      notation: "wardley",
      folder: "",
      dirty: false,
      liveSessions: 0,
    },
  );
});

// ── listDecisions ───────────────────────────────────────────────────────────

test("listDecisions: the full wire row is pinned (the .dmn sibling of listProcesses)", async () => {
  const { ws, deps } = setup();
  const rows = await listDecisions(deps, REPO, ws);
  assert.deepEqual(rows, [
    {
      repo: "acme/models",
      id: "rabatt",
      name: "rabatt",
      path: "processes/rabatt.dmn",
      folder: "",
      dirty: false,
      liveSessions: 0,
    },
  ]);
});

test("listDecisions: a changed .dmn is dirty — the changed-set intersection covers decision paths", async () => {
  // the review's mutation probe showed the headline fix of #95 was unguarded:
  // dropping decisions from the dirty union kept every test green
  const base = setup();
  const dirtyDeps = {
    ...base.deps,
    workspaces: {
      dir: () => base.ws,
      changedPaths: async () => ["processes/rabatt.dmn"],
      changedFiles: async () => [],
    },
  };
  const rows = await listDecisions(dirtyDeps, REPO, base.ws);
  assert.equal(rows[0]?.dirty, true, "the decision's path is in the changed set");
});

test("listRepos: a repo whose ONLY change is a decision shows a dirty badge (the pre-#95 bug)", async () => {
  const base = setup();
  const deps = {
    ...base.deps,
    workspaces: {
      dir: () => base.ws,
      changedPaths: async () => ["processes/rabatt.dmn"],
      changedFiles: async () => [],
    },
  };
  const repos = await listRepos(deps, session("s1"));
  assert.equal(repos[0]?.dirtyCount, 1, "dirty decisions count — dirtyCount was process-only before #95");
  assert.equal(repos[0]?.processCount, 2, "counts stay discovery-based");
  assert.equal(repos[0]?.decisionCount, 1);
});

test("listRepos: a repo whose ONLY change is a non-BPMN/DMN model shows a dirty badge too", async () => {
  // the #95 bug again, one notation further: dirtyCount summed processes and
  // decisions only, so a lone changed wardley map or storm board read as clean
  const base = setup();
  writeFileSync(join(base.ws, "processes", "order-to-cash.storm"), "");
  for (const only of ["processes/strategy.owm", "processes/order-to-cash.storm"]) {
    const deps = {
      ...base.deps,
      workspaces: { dir: () => base.ws, changedPaths: async () => [only], changedFiles: async () => [] },
    };
    const repos = await listRepos(deps, session("s1"));
    assert.equal(repos[0]?.dirtyCount, 1, `${only} is a model with live changes`);
  }
});

test("listRepos: dirtyCount counts dirty MODELS of every notation — never a sidecar or non-model file", async () => {
  const base = setup();
  writeFileSync(join(base.ws, "processes", "order-to-cash.storm"), "");
  writeFileSync(join(base.ws, "processes", "data.json"), "{}");
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      dir: () => base.ws,
      changedPaths: async () => [
        "processes/order.bpmn",
        "processes/rabatt.dmn",
        "processes/order-to-cash.storm",
        "processes/notes.md",
        "processes/cases.tests.yaml", // the decision's test cases — a sidecar, not a model
        "processes/data.json", // no registered extension
      ],
      changedFiles: async () => [],
    },
  };
  const [r] = await listRepos(deps, session("s1"));
  assert.ok(r);
  assert.equal(r.dirtyCount, 4, "bpmn + dmn + storm + markdown; the sidecar and the .json do not count");
  const dirtyRows = (await listAllModels(deps, REPO, base.ws)).filter((m) => m.dirty);
  assert.equal(r.dirtyCount, dirtyRows.length, "the card's count is the dirty rows list_models shows");
});

test("listRepos: a changed non-model file alone leaves dirtyCount at 0, not null", async () => {
  const base = setup();
  const deps = {
    ...base.deps,
    workspaces: {
      dir: () => base.ws,
      changedPaths: async () => ["processes/cases.tests.yaml"],
      changedFiles: async () => [],
    },
  };
  const [r] = await listRepos(deps, session("s1"));
  assert.equal(r?.dirtyCount, 0, "a content repo with no dirty model — null stays reserved for 'not opened here'");
});

// ── listRepos ───────────────────────────────────────────────────────────────

test("listRepos: a session with write access sees every repo with write permission + counts", async () => {
  const { deps } = setup();
  const repos = await listRepos(deps, session("s1"));
  assert.equal(repos.length, 1);
  const r = repos[0];
  assert.ok(r);
  assert.equal(r.fullName, "acme/models");
  assert.equal(r.owner, "acme");
  assert.equal(r.name, "models");
  assert.equal(r.defaultBranch, "main");
  assert.equal(r.permission, "write");
  assert.equal(r.processCount, 2);
  assert.equal(r.decisionCount, 1, "the .dmn twin of processCount");
  assert.equal(r.modelCount, 5, "every notation counts — the wardley map and the markdown note too");
  assert.deepEqual(r.modelCounts, { bpmn: 2, dmn: 1, wardley: 1, markdown: 1 });
  assert.equal(
    r.dirtyCount,
    1,
    "only the order process differs from origin (a dirty model of ANY notation would count)",
  );
  assert.equal(r.liveSessions, 3, "every live room of the repo counts, foreign repos never");
});

test("listRepos: a repo the user cannot write is invisible (private by default)", async () => {
  const { deps } = setup({ access: { canWrite: async () => false } });
  assert.deepEqual(await listRepos(deps, session("sess-petra")), []);
});

test("listRepos: no contract file (workspace absent or plain repo) → null counts", async () => {
  const empty = mkdtempSync(join(tmpdir(), "designiq-overview-nows-"));
  const { deps } = setup({
    workspaces: { dir: () => empty, changedPaths: async () => [], changedFiles: async () => [] },
  });
  const repos = await listRepos(deps, session("sess-petra"));
  assert.equal(repos.length, 1);
  assert.equal(repos[0]?.processCount, null);
  assert.equal(repos[0]?.decisionCount, null);
  assert.equal(repos[0]?.modelCount, null, "null like processCount — not opened on this host yet");
  assert.equal(repos[0]?.modelCounts, null);
  assert.equal(repos[0]?.dirtyCount, null);
});

test("listRepos: modelCount/modelCounts cover every notation, keyed by registry id in registry order", async () => {
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-notations-"));
  writeFileSync(join(ws, "designiq.yml"), "models: models\n");
  mkdirSync(join(ws, "models", "board"), { recursive: true });
  // the sorted file order (storm, value chain, context map, bpmn …) is NOT the
  // registry order — the counts must follow the registry; no wardley map here
  writeFileSync(join(ws, "models", "readme.md"), "# notes");
  writeFileSync(join(ws, "models", "chain.vc.json"), "{}"); // compound suffix — a value chain, not a .json
  writeFileSync(join(ws, "models", "contexts.cm.json"), "{}");
  writeFileSync(join(ws, "models", "board", "order-to-cash.storm"), "");
  writeFileSync(join(ws, "models", "board", "returns.storm"), "");
  writeFileSync(join(ws, "models", "teams.tt"), "");
  writeFileSync(join(ws, "models", "teams-v2.ttm.json"), "{}"); // the notation's second extension
  writeFileSync(join(ws, "models", "rabatt.dmn"), "<dmn/>");
  writeFileSync(join(ws, "models", "order.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "models", "workshop.board"), ""); // the structured notation counts like any other
  writeFileSync(join(ws, "models", "rabatt.tests.yaml"), "cases: []"); // not a model
  writeFileSync(join(ws, "models", "data.json"), "{}"); // no registered extension → not a model
  // nor a standalone diagram (5.4.0 counted them; a diagram is a fence in a .md now)
  writeFileSync(join(ws, "models", "flow.mmd"), "flowchart LR");
  writeFileSync(join(ws, "models", "states.mermaid"), "stateDiagram-v2");
  const { deps } = setup({
    workspaces: { dir: () => ws, changedPaths: async () => [], changedFiles: async () => [] },
  });
  const [r] = await listRepos(deps, session("s1"));
  assert.ok(r);
  assert.equal(r.modelCount, 10);
  assert.deepEqual(r.modelCounts, {
    bpmn: 1,
    dmn: 1,
    "team-topology": 2,
    "event-storming": 2,
    "context-map": 1,
    "value-chain": 1,
    markdown: 1,
    board: 1,
  });
  assert.deepEqual(
    Object.keys(r.modelCounts ?? {}),
    NOTATIONS.map((n) => n.id).filter((id) => id !== "wardley"),
    "registry order, a notation without a model omitted",
  );
  assert.equal(r.processCount, 1, "the process/decision counts stay — older clients read them");
  assert.equal(r.decisionCount, 1);
});

test("listRepos: a listing that fails leaves every count null — modelCount included", async () => {
  const base = setup();
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      ...base.deps.workspaces,
      changedPaths: async () => {
        throw new Error("broken tree");
      },
    },
  };
  const [r] = await listRepos(deps, session("s1"));
  assert.ok(r, "one repo's broken tree never fails the overview");
  assert.equal(r.processCount, null);
  assert.equal(r.decisionCount, null);
  assert.equal(r.modelCount, null);
  assert.equal(r.modelCounts, null);
  assert.equal(r.dirtyCount, null);
});

test("listRepos: checks the repos in parallel, bounded, and keeps the registry order (#212)", async () => {
  const empty = mkdtempSync(join(tmpdir(), "designiq-overview-par-"));
  const registry = Array.from({ length: 20 }, (_, i): ConnectedRepo => ({ ...REPO, fullName: `acme/r${i}` }));
  let running = 0;
  let peak = 0;
  const { deps } = setup({
    registry: { list: () => registry },
    workspaces: { dir: () => empty, changedPaths: async () => [], changedFiles: async () => [] },
    access: {
      canWrite: async (_s, repo) => {
        running++;
        peak = Math.max(peak, running);
        const i = Number(repo.fullName.slice("acme/r".length));
        // later repos answer FIRST — the result must still follow the registry
        await new Promise((resolve) => setTimeout(resolve, 20 - i));
        running--;
        return i % 3 !== 0; // every third repo is invisible
      },
    },
  });
  const repos = await listRepos(deps, session("s1"));
  assert.deepEqual(
    repos.map((r) => r.fullName),
    registry.map((r) => r.fullName).filter((_, i) => i % 3 !== 0),
  );
  assert.ok(peak > 1, "the permission checks overlap instead of running one after another");
  assert.ok(peak <= 8, `at most 8 repos in flight, saw ${peak}`);
});

test("listRepos: the start page's fields (#213) — private, the caller's favorite + last visit, the last change", async () => {
  const other: ConnectedRepo = {
    ...REPO,
    fullName: "acme/claims",
    private: true,
    pushedAt: Date.parse("2026-09-01T00:00:00Z"),
  };
  const never = mkdtempSync(join(tmpdir(), "designiq-overview-never-")) + "/not-cloned";
  const db = new DatabaseSync(":memory:");
  const favorites = new SqliteFavoritesStore(db);
  const activity = new RepoActivity({
    store: new SqliteActivityStore(db),
    now: () => Date.parse("2026-10-09T08:00:00Z"),
  });
  activity.liveEdit("acme/models");
  activity.defaultBranchAt("acme/models", Date.parse("2026-10-01T00:00:00Z"));
  const base = setup();
  const deps: OverviewDeps = {
    ...base.deps,
    registry: { list: () => [REPO, other] },
    workspaces: { ...base.deps.workspaces, dir: (r) => (r.fullName === REPO.fullName ? base.ws : never) },
    favorites,
    activity,
  };
  const petra = session("s1", "petra");
  const authz = {
    ...deps,
    registry: { get: (n: string) => [REPO, other].find((r) => r.fullName === n), list: () => [REPO, other] },
    favorites,
  };
  await addFavorite(authz, petra, "acme/claims");
  await recordVisit({ ...authz, now: () => Date.parse("2026-10-09T07:00:00Z") }, petra, "acme/models");

  const [models, claims] = await listRepos(deps, petra);
  assert.equal(models?.private, false);
  assert.equal(models?.favorite, false);
  assert.equal(models?.lastOpenedAt, "2026-10-09T07:00:00.000Z");
  assert.equal(models?.lastChangeAt, "2026-10-09T08:00:00.000Z", "the live edit is newer than main");
  assert.equal(claims?.private, true);
  assert.equal(claims?.favorite, true);
  assert.equal(claims?.lastOpenedAt, null);
  assert.equal(claims?.lastChangeAt, "2026-09-01T00:00:00.000Z", "never cloned: the provider's push time");

  // the same rows for someone else: their own (empty) favorites and visits
  const [omarModels, omarClaims] = await listRepos(deps, session("s2", "omar"));
  assert.equal(omarModels?.lastOpenedAt, null);
  assert.equal(omarClaims?.favorite, false);
});

test("listRepos: a favorite the caller lost access to has no row — and comes back with the access", async () => {
  const favorites = new SqliteFavoritesStore(new DatabaseSync(":memory:"));
  let allowed = true;
  const { deps: base } = setup({ access: { canWrite: async () => allowed } });
  const deps: OverviewDeps = { ...base, favorites };
  const petra = session("s1", "petra");
  await addFavorite({ ...deps, registry: { get: () => REPO, list: () => [REPO] }, favorites }, petra, REPO.fullName);
  allowed = false;
  assert.deepEqual(await listRepos(deps, petra), [], "listRepos stays the one access filter");
  allowed = true;
  assert.equal((await listRepos(deps, petra))[0]?.favorite, true, "the favorite stayed stored");
});

test("listRepos: the new fields cost no git process or provider call per repo (#212, #213)", async () => {
  const registry = Array.from({ length: 6 }, (_, i): ConnectedRepo => ({ ...REPO, fullName: `acme/r${i}` }));
  const db = new DatabaseSync(":memory:");
  let accessCalls = 0;
  let storeReads = 0;
  const favorites = new SqliteFavoritesStore(db);
  const activityStore = new SqliteActivityStore(db);
  const { deps: base, changedPathsCalls } = setup({
    registry: { list: () => registry },
    access: {
      canWrite: async () => {
        accessCalls++;
        return true;
      },
    },
  });
  const deps: OverviewDeps = {
    ...base,
    favorites: {
      favorites: (u) => (storeReads++, favorites.favorites(u)),
      visits: (u) => (storeReads++, favorites.visits(u)),
    },
    activity: new RepoActivity({
      store: {
        all: () => (storeReads++, activityStore.all()),
        recordEdit: (r, at) => activityStore.recordEdit(r, at),
        recordDefaultCommit: (r, at) => activityStore.recordDefaultCommit(r, at),
      },
    }),
  };
  const rows = await listRepos(deps, session("s1"));
  assert.equal(rows.length, registry.length);
  assert.equal(accessCalls, registry.length, "one permission check per repo, as before");
  assert.equal(changedPathsCalls.length, registry.length, "one changedPaths per repo, as before");
  assert.equal(storeReads, 3, "favorites, visits and activity: one SQLite read each for the whole listing");
});

// ── listChanges ─────────────────────────────────────────────────────────────

test("listChanges: the release pool row carries live sessions and the catch-up conflict flag (#185)", async () => {
  const base = setup();
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      ...base.deps.workspaces,
      changedFiles: async () => [
        { path: "processes/order.bpmn", status: "modified" as const },
        { path: "processes/rabatt.dmn", status: "modified" as const },
      ],
      conflicts: async () => ["processes/rabatt.dmn", "README.md"], // out-of-pool flags never invent rows
    },
  };
  // the fixture's files are no models the validator reads (review M20: the dialog warns with that)
  const problem = (ruleId: string, message: string) => ({
    errors: 1,
    warnings: 0,
    findings: [{ severity: "ERROR", ruleId, message }],
  });
  assert.deepEqual(await listChanges(deps, REPO, base.ws), [
    {
      path: "processes/order.bpmn",
      status: "modified",
      liveSessions: 2,
      conflict: false,
      problems: problem("bpmn/structure", "no <bpmn:process> element"),
    },
    {
      path: "processes/rabatt.dmn",
      status: "modified",
      liveSessions: 0,
      conflict: true,
      problems: problem("dmn/structure", "no <decision> element"),
    },
  ]);
  // a workspace surface without the catch-up (fakes, older wiring) reports no conflicts
  const rows = await listChanges(base.deps, REPO, base.ws);
  assert.equal(rows[0]?.conflict, false);
});

test("listChanges: each changed model carries the validator's findings of the file a release ships; a clean, deleted or non-model file none (review M20)", async () => {
  const base = setup();
  const example = (name: string): string =>
    readFileSync(new URL(`../../../process-documentation/processes/${name}`, import.meta.url), "utf8");
  const valid = example("credit-limit-check.dmn");
  writeFileSync(join(base.ws, "processes", "rabatt.dmn"), valid);
  const rule = /\s*<rule id="Rule_blocked_customer">[\s\S]*?<\/rule>/.exec(valid)?.[0] ?? "";
  assert.ok(rule);
  writeFileSync(join(base.ws, "processes", "copied.dmn"), valid.replace(rule, rule + rule));
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      ...base.deps.workspaces,
      changedFiles: async () => [
        { path: "processes/cases.tests.yaml", status: "modified" as const },
        { path: "processes/copied.dmn", status: "added" as const },
        { path: "processes/gone.bpmn", status: "deleted" as const },
        { path: "processes/rabatt.dmn", status: "modified" as const },
      ],
    },
  };
  const rows = await listChanges(deps, REPO, base.ws);
  assert.deepEqual(
    rows.map((r) => [r.path, r.problems?.errors ?? 0, r.problems?.warnings ?? 0]),
    [
      ["processes/cases.tests.yaml", 0, 0],
      ["processes/copied.dmn", 5, 0],
      ["processes/gone.bpmn", 0, 0],
      ["processes/rabatt.dmn", 0, 0],
    ],
  );
  const copied = rows.find((r) => r.path === "processes/copied.dmn");
  assert.equal(copied?.problems?.findings[0]?.ruleId, "dmn/ids");
  assert.match(copied?.problems?.findings[0]?.message ?? "", /'Rule_blocked_customer' is used by 2 elements/);
  assert.ok(
    rows.every((r) => r.path === "processes/copied.dmn" || !("problems" in r)),
    "no empty problems on the wire",
  );
});

test("listChanges: a changed decision carries its test cases' count and failures, on its .dmn and its tests' row (acceptance: the dialog showed none)", async () => {
  const base = setup();
  const example = (name: string): string =>
    readFileSync(new URL(`../../../process-documentation/processes/${name}`, import.meta.url), "utf8");
  writeFileSync(join(base.ws, "processes", "credit-limit-check.dmn"), example("credit-limit-check.dmn"));
  writeFileSync(
    join(base.ws, "processes", "credit-limit-check.tests.yaml"),
    example("credit-limit-check.tests.yaml").replace(
      "expect:\n      value: reject\n      rules: [Rule_blocked_customer]",
      "expect:\n      value: approve\n      rules: [Rule_blocked_customer]",
    ),
  );
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      ...base.deps.workspaces,
      changedFiles: async () => [
        { path: "processes/credit-limit-check.dmn", status: "modified" as const },
        { path: "processes/credit-limit-check.tests.yaml", status: "modified" as const },
        { path: "processes/order.bpmn", status: "modified" as const },
      ],
    },
  };
  const rows = await listChanges(deps, REPO, base.ws);
  assert.deepEqual(
    rows.map((r) => [r.path, r.decisionTests]),
    [
      ["processes/credit-limit-check.dmn", { cases: 7, failed: 1 }],
      ["processes/credit-limit-check.tests.yaml", { cases: 7, failed: 1 }],
      ["processes/order.bpmn", undefined],
    ],
  );
});

test("listChanges: a file an open release ships is in review with its request, the newest open one; a closed request no longer counts", async () => {
  const base = setup();
  const asked: string[] = [];
  const deps: OverviewDeps = {
    ...base.deps,
    workspaces: {
      ...base.deps.workspaces,
      changedFiles: async () => [
        { path: "processes/order.bpmn", status: "modified" as const },
        { path: "processes/rabatt.dmn", status: "modified" as const },
        { path: "processes/notes.md", status: "modified" as const },
      ],
      openReleases: async () =>
        new Map([
          [
            "processes/order.bpmn",
            [
              { url: "https://git.test/acme/models/-/merge_requests/3", number: 3, branch: "r3", edited: true },
              { url: "https://git.test/acme/models/-/merge_requests/1", number: 1, branch: "r1", edited: false },
            ],
          ],
          [
            "processes/rabatt.dmn",
            [{ url: "https://git.test/acme/models/-/merge_requests/2", number: 2, branch: "r2", edited: false }],
          ],
        ]),
    },
    // r3 was closed without a merge; r2 cannot be asked about now, so it counts as open
    requestOpen: async (_repo, branch) => {
      asked.push(branch);
      return branch === "r3" ? false : branch === "r2" ? undefined : true;
    },
  };
  const rows = await listChanges(deps, REPO, base.ws);
  assert.deepEqual(
    rows.map((r) => [r.path, r.inReview]),
    [
      ["processes/order.bpmn", { url: "https://git.test/acme/models/-/merge_requests/1", number: 1, edited: false }],
      ["processes/rabatt.dmn", { url: "https://git.test/acme/models/-/merge_requests/2", number: 2, edited: false }],
      ["processes/notes.md", undefined],
    ],
  );
  assert.deepEqual(asked.sort(), ["r1", "r2", "r3"], "each request asked about once");
  // without a way to ask, a recorded request counts as open
  const unasked = await listChanges({ ...deps, requestOpen: undefined }, REPO, base.ws);
  assert.equal(unasked[0]?.inReview?.number, 3);
});

test("listRepos: each row names its git host: a GitLab's repository says gitlab, every other github", async () => {
  const { deps } = setup();
  assert.equal((await listRepos(deps, session("s1")))[0]?.provider, undefined, "no host known: none named");
  assert.equal((await listRepos({ ...deps, gitHostOf: () => "github" }, session("s1")))[0]?.provider, "github");
  const gitlab = await listRepos({ ...deps, gitHostOf: () => "gitlab" }, session("s1"));
  assert.equal(gitlab[0]?.provider, "gitlab");
});

// ── duplicate stems ─────────────────────────────────────────────────────────

test("listAllModels: a model another file shadows names it in duplicates (review M11)", async () => {
  const { deps } = setup();
  const ws = mkdtempSync(join(tmpdir(), "designiq-overview-dup-"));
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  mkdirSync(join(ws, "processes", "hr"), { recursive: true });
  mkdirSync(join(ws, "processes", "sales"), { recursive: true });
  writeFileSync(join(ws, "processes", "hr", "onboarding.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "sales", "onboarding.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "sales", "onboarding.md"), "# its own id space");
  const rows = await listAllModels(deps, REPO, ws);
  assert.deepEqual(
    rows.map((r) => [r.path, r.duplicates]),
    [
      ["processes/hr/onboarding.bpmn", ["processes/sales/onboarding.bpmn"]],
      ["processes/sales/onboarding.md", undefined],
    ],
  );
  assert.ok(!("duplicates" in (rows[1] ?? {})), "absent, not empty, where there are none");
});

// ── a board's previews: loaded rooms nobody is in ───────────────────────────

test("liveSessions: a room a board holds only as a preview is no live session of the model or repo rows", async () => {
  const base = setup();
  // order.bpmn is shown on Petra's open board, nobody else is in it (room-presence.ts
  // attendedDocument); Kai has check-credit open himself
  const asked: string[] = [];
  const deps: OverviewDeps = {
    ...base.deps,
    attended: (room) => {
      asked.push(room);
      return room === "acme/models/processes/sub/check-credit.bpmn";
    },
  };
  const rows = await listAllModels(deps, REPO, base.ws);
  assert.equal(rows.find((m) => m.path === "processes/order.bpmn")?.liveSessions, 0, "loaded, yet nobody's");
  assert.equal(rows.find((m) => m.path === "processes/sub/check-credit.bpmn")?.liveSessions, 1);
  const processes = await listProcesses(deps, REPO, base.ws);
  assert.equal(processes.find((p) => p.bpmn === "processes/order.bpmn")?.liveSessions, 0);
  const [repo] = await listRepos(deps, session("s1"));
  assert.equal(repo?.liveSessions, 1, "the repo counts the rooms people are in");
  assert.ok(asked.includes("acme/models/processes/order.bpmn"), "asked of the loaded rooms");
  // the release pool counts the rooms people are in, too: "use main's version"
  // retires a loaded room nobody is in (application/conflicts.ts)
  const changes = await listChanges(deps, REPO, base.ws);
  assert.equal(changes.find((c) => c.path === "processes/order.bpmn")?.liveSessions, 0);
});

test("a model whose room the host could not store is dirty: Load latest asks first and lists it", async () => {
  const base = setup();
  const failing = new Set(["acme/models/processes/sub/check-credit.bpmn"]);
  const deps: OverviewDeps = {
    ...base.deps,
    storeHealth: {
      failure: (room) =>
        failing.has(room) ? { reason: "live.db refused it: disk I/O error", since: 0, inLiveDb: false } : undefined,
    },
  };
  const rows = await listAllModels(deps, REPO, base.ws);
  assert.equal(rows.find((m) => m.path === "processes/sub/check-credit.bpmn")?.dirty, true, "its change is in no file");
  assert.equal(rows.find((m) => m.path === "processes/order.bpmn")?.dirty, true, "its file changed");
  assert.equal(rows.find((m) => m.path === "processes/strategy.owm")?.dirty, false);
  const [repo] = await listRepos(deps, session("s1"));
  assert.equal(repo?.dirtyCount, 2);
});
