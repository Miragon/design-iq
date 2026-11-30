/**
 * tools/forget-repo.ts (review L39): what the Live Host keeps of a repository no
 * longer connected goes only when an operator says so. A connected repository is
 * refused; without --yes the tool only lists; with it, the histories, the per-repo
 * rows and the checkout go, and nothing of any other repository.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SqliteFavoritesStore } from "../src/adapters/sqlite/favorites-store.ts";
import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import { RepoRegistry } from "../src/repos/registry.ts";

const TOOL = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "tools", "forget-repo.ts");

test("forget-repo: refuses a connected repository, lists first, removes only the one named", (t) => {
  const data = mkdtempSync(join(tmpdir(), "designiq-forget-repo-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const db = openLiveDb(join(data, "live.db"));
  new RepoRegistry(db, undefined, "acme/models");
  const lineage = new LineageStore(db, "acme/models");
  lineage.save("acme/models/processes/a.bpmn", new Uint8Array([1]));
  lineage.save("acme/old/processes/b.bpmn", new Uint8Array([2]));
  lineage.saveSeed("acme/old/processes/c.bpmn", new Uint8Array([3]));
  lineage.save("acme/old-two/processes/d.bpmn", new Uint8Array([4]));
  const stars = new SqliteFavoritesStore(db);
  stars.addFavorite("oidc:petra", "acme/old", null, Date.now());
  stars.addFavorite("oidc:petra", "acme/models", null, Date.now());
  // the id a sync remembered of it when it disconnected it
  db.prepare("INSERT INTO repos_gone (full_name, provider_id, installation_id, at) VALUES (?, ?, ?, ?)").run(
    "acme/old",
    4711,
    7,
    Date.now(),
  );
  db.close();
  for (const repo of ["acme/models", "acme/old"]) {
    mkdirSync(join(data, "workspaces", ...repo.split("/"), ".git"), { recursive: true });
    writeFileSync(join(data, "workspaces", ...repo.split("/"), "designiq.yml"), "models: processes\n");
  }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [TOOL, ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, LIVE_DATA_DIR: data },
    });

  const connected = run("acme/models", "--yes");
  assert.equal(connected.status, 1);
  assert.match(connected.stderr, /acme\/models is still connected/);

  const listed = run("acme/old");
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(
    listed.stdout,
    /^would remove of acme\/old: 2 documents, 1 favorites, 1 repos_gone, the checkout .*acme\/old\. Run again with --yes/,
  );
  assert.ok(existsSync(join(data, "workspaces", "acme", "old")));

  const removed = run("acme/old", "--yes");
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /^removed of acme\/old: 2 documents/);
  assert.equal(existsSync(join(data, "workspaces", "acme", "old")), false);
  assert.ok(existsSync(join(data, "workspaces", "acme", "models")), "the connected repository's checkout stays");
  const after = openLiveDb(join(data, "live.db"));
  const rooms = new LineageStore(after, "acme/models").rooms().map((r) => r.name);
  const favorites = new SqliteFavoritesStore(after).favorites("oidc:petra");
  const remembered = after.prepare("SELECT count(*) AS n FROM repos_gone").get() as { n: number };
  after.close();
  assert.equal(remembered.n, 0, "a repository that comes back with its id finds nothing of it");
  assert.deepEqual(favorites, ["acme/models"]);
  assert.deepEqual(
    rooms,
    ["acme/models/processes/a.bpmn", "acme/old-two/processes/d.bpmn"],
    "a prefix is no repository",
  );
  assert.match(run("acme/old").stdout, /^nothing kept of acme\/old/);
  assert.equal(run("../etc").status, 1, "a path is no repository");
});

test("forget-repo: never a group of a connected repository, a path inside one, or other checkouts", (t) => {
  // review of L39: forget-repo grp/sub took the histories and the checkout of the connected
  // grp/sub/connected along, and grp/sub/connected/processes passed its check
  const data = mkdtempSync(join(tmpdir(), "designiq-forget-repo-"));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const db = openLiveDb(join(data, "live.db"));
  new RepoRegistry(db, undefined, "grp/sub/connected");
  const lineage = new LineageStore(db, "grp/sub/connected");
  lineage.save("grp/sub/connected/processes/a.bpmn", new Uint8Array([1]));
  lineage.save("grp/sub/gone/processes/b.bpmn", new Uint8Array([2]));
  lineage.save("grp/old/one/processes/c.bpmn", new Uint8Array([3]));
  db.close();
  for (const repo of ["grp/sub/connected", "grp/old/one", "grp/old/two"]) {
    mkdirSync(join(data, "workspaces", ...repo.split("/"), ".git"), { recursive: true });
  }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [TOOL, ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, LIVE_DATA_DIR: data },
    });

  const group = run("GRP/sub", "--yes");
  assert.equal(group.status, 1, group.stdout);
  assert.match(group.stderr, /GRP\/sub holds the connected repository grp\/sub\/connected/);
  const inside = run("grp/sub/connected/processes", "--yes");
  assert.equal(inside.status, 1, inside.stdout);
  assert.match(inside.stderr, /lies inside the connected repository grp\/sub\/connected/);
  const others = run("grp/old", "--yes");
  assert.equal(others.status, 1, others.stdout);
  assert.match(others.stderr, /grp\/old holds the checkouts of other repositories \(grp\/old\/one, grp\/old\/two\)/);
  const path = run("grp/old/one/processes", "--yes");
  assert.equal(path.status, 1, path.stdout);
  assert.match(path.stderr, /lies inside the checkout of grp\/old\/one/);

  const after = openLiveDb(join(data, "live.db"));
  const rooms = new LineageStore(after, "grp/sub/connected").rooms().map((r) => r.name);
  after.close();
  assert.deepEqual(rooms, [
    "grp/old/one/processes/c.bpmn",
    "grp/sub/connected/processes/a.bpmn",
    "grp/sub/gone/processes/b.bpmn",
  ]);
  assert.ok(existsSync(join(data, "workspaces", "grp", "sub", "connected", ".git")));
  assert.ok(existsSync(join(data, "workspaces", "grp", "old", "two", ".git")));

  // the repository itself goes, and nothing of another
  const gone = run("grp/sub/gone", "--yes");
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(gone.stdout, /^removed of grp\/sub\/gone: 1 documents/);
  const one = run("grp/old/one", "--yes");
  assert.equal(one.status, 0, one.stderr);
  assert.equal(existsSync(join(data, "workspaces", "grp", "old", "one")), false);
  assert.ok(existsSync(join(data, "workspaces", "grp", "old", "two", ".git")));
  assert.ok(existsSync(join(data, "workspaces", "grp", "sub", "connected", ".git")));
});
