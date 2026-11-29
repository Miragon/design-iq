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
    "gone/repo is no longer connected, its data stays: 1 model history(ies) in live.db with edits that may not be " +
      "released. Connected again, it goes on with it; to remove it, see tools/forget-repo.ts (docs: on-prem, Data & backup)",
    "group/sub/project is no longer connected, its data stays: 1 other model history(ies) in live.db, a checkout in " +
      "/data/workspaces/group/sub/project. Connected again, it goes on with it; to remove it, see tools/forget-repo.ts " +
      "(docs: on-prem, Data & backup)",
  ]);
  assert.deepEqual(
    orphanedData({ connected: ["acme/models"], checkouts: ["acme/models"], rooms: [], workspacesDir: "/d" }),
    [],
  );
});
