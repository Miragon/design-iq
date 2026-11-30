/**
 * Main's newer version of a file open in a live session (src/application/upstream.ts,
 * acceptance): a commit made in the git host while the model was open waited, unseen,
 * until nobody had it open. Taken in now, main's change goes into the live document,
 * merged with the edits made there since, and the file waits no more; where those edits
 * changed the same lines nothing changes and it keeps waiting. Against a REAL Hocuspocus
 * (a direct connection, the store's write-through to the file), the workspace's git
 * side faked (its mechanics: workspaces.test.ts).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { Server } from "@hocuspocus/server";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { getContent, putContent } from "../src/application/content.ts";
import { takeUpstream, type UpstreamDeps } from "../src/application/upstream.ts";
import { newBpmnXml } from "../src/domain/bpmn-template.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE, loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const PATH = "processes/order.bpmn";

const servers: Server[] = [];
after(async () => {
  setTimeout(() => process.exit(), 5000).unref();
  await Promise.all(servers.map((s) => s.destroy()));
});

const BASE = newBpmnXml("order", "Order");
/** main renamed the process in git while the model was open here */
const MAIN = BASE.replace('name="Order"', 'name="Order handling"');

function setup() {
  const ws = mkdtempSync(join(tmpdir(), "designiq-upstream-"));
  mkdirSync(join(ws, "processes"), { recursive: true });
  writeFileSync(join(ws, CONTENT_CONFIG_FILE), "processes: processes\n");
  writeFileSync(join(ws, PATH), BASE);
  const registry = { get: (n: string) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) };
  const taken: Array<string | null> = [];
  let waiting = true;
  const workspaces = {
    ensure: async () => ws,
    upstreamVersions: async () => (waiting ? { base: BASE, main: MAIN, mainBlob: "b1" } : undefined),
    upstreamTaken: async (_repo: ConnectedRepo, _path: string, blob: string | null) => {
      taken.push(blob);
      waiting = false;
      return true;
    },
  };
  const hp: Server = new Server({
    ...makeCollabHooks({
      lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry,
      workspaces,
      contentConfig: loadContentConfig,
      liveDocs: new Set(),
    }),
  });
  servers.push(hp);
  const deps: UpstreamDeps = {
    registry,
    workspaces,
    openDoc: (room) => hp.hocuspocus.openDirectConnection(room),
    maxDocBytes: 8_000_000,
  };
  return { ws, deps, taken };
}

/** an edit in the live document, as an editor makes it */
async function editLive(deps: UpstreamDeps, change: (text: string) => string): Promise<void> {
  const { content, baseVersion } = await getContent(deps, REPO, PATH);
  const outcome = await putContent(deps, REPO, PATH, { content: change(content), baseVersion });
  assert.ok(outcome.ok);
}

test("main's newer version goes into the open model, merged with the edits made there, and the file waits no more", async () => {
  const { ws, deps, taken } = setup();
  await editLive(deps, (text) => text.replace('x="232"', 'x="300"')); // moved here meanwhile
  const result = await takeUpstream(deps, REPO, PATH);
  assert.deepEqual(result, { path: PATH, merged: true });
  const text = (await getContent(deps, REPO, PATH)).content;
  assert.match(text, /name="Order handling"/, "main's change is in the live model");
  assert.match(text, /x="300"/, "and so is the edit made here");
  assert.equal(readFileSync(join(ws, PATH), "utf8"), text, "the store wrote it to the file");
  assert.deepEqual(taken, ["b1"], "the file waits no more");
  // asked again: nothing waits
  await assert.rejects(takeUpstream(deps, REPO, PATH), (e: unknown) => {
    assert.ok(e instanceof AppError && e.code === "upstream/not-waiting" && e.status === 404);
    return true;
  });
});

test("where the edits made here changed the same lines as main, nothing changes and the file keeps waiting", async () => {
  const { deps, taken } = setup();
  await editLive(deps, (text) => text.replace('name="Order"', 'name="Orders"'));
  await assert.rejects(takeUpstream(deps, REPO, PATH), (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, "upstream/conflict");
    assert.equal(e.status, 409);
    return true;
  });
  assert.match((await getContent(deps, REPO, PATH)).content, /name="Orders"/, "the edit made here stays");
  assert.deepEqual(taken, [], "it keeps waiting");
});
