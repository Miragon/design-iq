/**
 * The lines that report a lost or unstored change are error lines (review of the operations
 * theme): "not stored", "shutdown: gave up on", a flush given up, failed or cut off by the
 * hard exit were info lines, so LIVE_LOG_LEVEL=warn, or an alert keyed on the level (JSON
 * lines), hid every one of them. Here the log is installed at warn, as an operator who wants
 * only what needs a look would run it, and each such line is still written.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { gracefulShutdown, type ShutdownDeps } from "../src/http/shutdown.ts";
import { installLogger, type LogLevel } from "../src/log.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const written: Array<[LogLevel, string]> = [];
installLogger({ format: "text", level: "warn", write: (line, level) => void written.push([level, line]) });
const errors = (): string[] => written.filter(([level]) => level === "error").map(([, line]) => line);

const ROOM = "acme/models/processes/order.bpmn";

test("a store that fails is an error line, and so is its reminder", () => {
  written.length = 0;
  let now = 0;
  const health = new StoreHealth({ now: () => now, remindEveryMs: 1000 });
  health.failed(ROOM, "the file refused it: EACCES", true);
  now = 2000;
  health.failed(ROOM, "the file refused it: EACCES", true);
  assert.equal(errors().length, 2, written.join("\n"));
  assert.match(errors()[0]!, / ERROR not stored: acme\/models\/processes\/order\.bpmn: the file refused it/);
  assert.match(errors()[1]!, / ERROR still not stored: /);
});

test("a document the shutdown gives up on is an error line", async (t) => {
  written.length = 0;
  const repo: ConnectedRepo = {
    fullName: "acme/models",
    defaultBranch: "main",
    private: false,
    avatarUrl: null,
    installationId: 1,
    suspended: false,
  };
  const ws = mkdtempSync(join(tmpdir(), "designiq-loss-lines-"));
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  mkdirSync(join(ws, "processes"));
  writeFileSync(join(ws, "processes", "order.bpmn"), "<definitions />\n");
  const lineage = new LineageStore(new DatabaseSync(":memory:"), repo.fullName);
  const storeHealth = new StoreHealth({ log: () => undefined });
  const hooks = makeCollabHooks({
    lineage,
    docGuard: new DocSizeGuard(8_000_000),
    maxDocBytes: 8_000_000,
    sessions: { get: () => undefined },
    access: { canWrite: async () => true },
    registry: { get: (name) => (name.toLowerCase() === repo.fullName ? repo : undefined) },
    workspaces: { ensure: async () => ws },
    contentConfig: () => ({ processes: "processes" }),
    liveDocs: new Set<string>(),
    storeHealth,
  });
  const document = new Y.Doc();
  await hooks.onLoadDocument({ document, documentName: ROOM });
  document.getText("content").insert(0, "<!-- an edit -->");
  lineage.save = () => {
    throw new Error("database or disk is full");
  };
  await storeHealth.lastTry();
  await hooks.onStoreDocument({ document, documentName: ROOM });
  assert.equal(errors().length, 1, written.join("\n"));
  assert.match(errors()[0]!, / ERROR shutdown: gave up on acme\/models\/processes\/order\.bpmn: not stored/);
});

/** the shutdown as server.ts wires it: its lines through the log (no `log` of its own) */
function shutdownWith(flush: ShutdownDeps["flush"]): { exits: number[]; run: () => void } {
  const exits: number[] = [];
  const shutdown = gracefulShutdown({
    flush,
    closeSockets: () => undefined,
    closeHttp: (closed) => closed(),
    closeIdle: () => undefined,
    exit: (code) => void exits.push(code),
    hardExitMs: 25_000,
  });
  return { exits, run: () => shutdown("SIGTERM") };
}

test("a flush that gave up on a document, failed, or did not finish before the hard exit: error lines", async (t) => {
  written.length = 0;
  const givenUp = shutdownWith(async () => ({ givenUp: [ROOM] }));
  givenUp.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(givenUp.exits, [1]);
  assert.match(errors()[0]!, / ERROR flush complete in \d+ms, except 1 document\(s\) given up: acme\/models/);
  assert.match(errors()[1]!, / ERROR shutdown complete in \d+ms$/, "an exit with 1 says so at error");

  written.length = 0;
  const failed = shutdownWith(async () => {
    throw new Error("live.db is gone");
  });
  failed.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(failed.exits, [1]);
  assert.match(errors()[0]!, / ERROR shutdown flush failed: live\.db is gone/);

  written.length = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const cut = shutdownWith(() => new Promise(() => undefined));
  cut.run();
  t.mock.timers.tick(25_000);
  assert.deepEqual(cut.exits, [1]);
  assert.match(errors()[0]!, / ERROR shutdown: hard exit after 25000ms before the flush finished/);
});

test("a shutdown that stored everything writes nothing at warn", async () => {
  written.length = 0;
  const clean = shutdownWith(async () => ({ givenUp: [] }));
  clean.run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(clean.exits, [0]);
  assert.deepEqual(written, []);
});
