/**
 * The data of repositories no longer connected (domain/orphaned-data.ts, review L39):
 * never deleted by the host, named at boot with what it holds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { orphanedData } from "../src/domain/orphaned-data.ts";

test("each repository no longer connected is named once, with its edited histories and its checkout", () => {
  const lines = orphanedData({
    connected: ["acme/models", "Acme/Other"],
    checkouts: ["acme/models", "acme/old", "group/sub/project"],
    rooms: [
      { name: "acme/models/processes/a.bpmn", edited: true },
      { name: "acme/other/processes/b.bpmn", edited: true },
      { name: "acme/old/processes/x.bpmn", edited: true },
      { name: "acme/old/processes/y.bpmn", edited: false },
      { name: "group/sub/project/processes/z.bpmn", edited: false },
      { name: "gone/repo/processes/w.bpmn", edited: true },
    ],
    workspacesDir: "/data/workspaces",
  });
  assert.deepEqual(lines, [
    "acme/old is no longer connected, its data stays: 1 model history(ies) in live.db with edits that may not be " +
      "released, 1 other model history(ies) in live.db, a checkout in /data/workspaces/acme/old. Connected again, it " +
      "goes on with it; to remove it, see tools/forget-repo.ts (docs: on-prem, Data & backup)",
    "group/sub/project is no longer connected, its data stays: 1 other model history(ies) in live.db, a checkout in " +
      "/data/workspaces/group/sub/project. Connected again, it goes on with it; to remove it, see tools/forget-repo.ts " +
      "(docs: on-prem, Data & backup)",
    "1 model history(ies) in live.db (1 with edits that may not be released) belong to no connected repository and " +
      "no checkout tells which: gone/repo/processes/w.bpmn. Each room name starts with its repository's full name; to " +
      "remove a repository's, see tools/forget-repo.ts (docs: on-prem, Data & backup)",
  ]);
  assert.deepEqual(
    orphanedData({ connected: ["acme/models"], checkouts: ["acme/models"], rooms: [], workspacesDir: "/d" }),
    [],
  );
});

test("a room of a GitLab subgroup with no checkout left is named by its path, never by its group", () => {
  // restored without the workspaces archive: no checkout says which part is the repository.
  // The first two parts named grp/sub, the group of a connected project, and forget-repo of
  // that name took the connected project's histories and checkout along (review of L39)
  const lines = orphanedData({
    connected: ["grp/sub/connected"],
    checkouts: ["grp/sub/connected"],
    rooms: [
      { name: "grp/sub/connected/processes/a.bpmn", edited: true },
      { name: "grp/sub/gone/processes/b.bpmn", edited: false },
    ],
    workspacesDir: "/data/workspaces",
  });
  assert.equal(lines.length, 1);
  assert.match(
    lines[0]!,
    /^1 model history\(ies\) in live\.db \(0 with edits that may not be released\) belong to no connected repository .*: grp\/sub\/gone\/processes\/b\.bpmn\./,
  );
  assert.ok(!lines.some((line) => line.startsWith("grp/sub is")), "no group is named a repository");
});
