/**
 * Content use-case (src/application/content.ts) against a REAL Hocuspocus
 * server (no listen(), no websocket): openDoc is a genuine direct connection,
 * so the tests exercise the actual load/store hook lifecycle — seed from disk,
 * CAS in one transact, disconnect-forced write-through, liveDocs symmetry.
 *
 * The heart of it: the content-derived baseVersion. A DELETE-ONLY remote edit
 * leaves the Yjs state vector byte-identical (deletions live in the DeleteSet),
 * so a state-vector token would silently resurrect deleted content — the exact
 * lost-update class the CAS exists to prevent. The content hash catches it, and
 * unlike the vector it survives doc unload/reseed cycles between read and save.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { CONTENT_KEY, ELEMENTS_KEY } from "@designiq/contracts/live";
import { AppError } from "@designiq/http-kit";
import { readSnapshot } from "@designiq/live-client/structured";
import { docCodecFor } from "@designiq/notations/codecs";
import { retargetMovedPaths } from "@designiq/notations/retarget";
import { Server } from "@hocuspocus/server";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { checkContent, type ContentDeps, editContent, getContent, putContent } from "../src/application/content.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { newBpmnXml } from "../src/domain/bpmn-template.ts";
import { newDmnXml } from "../src/domain/dmn-template.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { CONTENT_CONFIG_FILE, loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const PATH = "processes/order.bpmn";
const ROOM = `${REPO.fullName}/${PATH}`;

// Hocuspocus keeps event-loop handles until destroyed — without this teardown
// the suite passes but the node:test process never exits
const servers: Server[] = [];
after(async () => {
  // WATCHDOG: Hocuspocus can leave a poisoned debounce/save-mutex handle behind
  // after its async-unload race (docs: content.ts roomQueues) — a PASSED suite
  // must never hang the runner on it, and a destroy() that waits for a document
  // that never unloads must not hide the failed test. unref'd: a clean exit
  // ignores it.
  setTimeout(() => process.exit(), 5000).unref();
  await Promise.all(servers.map((s) => s.destroy()));
});

/** tmpdir content repo + real Hocuspocus (hooks wired like server.ts); `retrying`:
 *  a StoreHealth that stores a failed room again, as server.ts wires it, after
 *  20 ms (or the ms given); `refuse.on`: live.db refuses every lineage save
 *  meanwhile (a full disk) */
function setup(
  over: {
    contentRepo?: boolean;
    configFile?: string;
    maxDocBytes?: number;
    storeHealth?: StoreHealth;
    retrying?: true | number;
    refuse?: { on: boolean };
  } = {},
) {
  const ws = tempDir("designiq-content-");
  mkdirSync(join(ws, "processes"), { recursive: true });
  if (over.contentRepo !== false) {
    writeFileSync(join(ws, over.configFile ?? CONTENT_CONFIG_FILE), "processes: processes\n");
  }
  const liveDocs = new Set<string>();
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const refuse = over.refuse;
  if (refuse) {
    const save = lineage.save.bind(lineage);
    lineage.save = (room, state) => {
      if (refuse.on) throw new Error("database or disk is full");
      save(room, state);
    };
  }
  const registry = { get: (n: string) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) };
  const workspaces = { ensure: async () => ws };
  const storeHealth =
    over.storeHealth ??
    (over.retrying
      ? new StoreHealth({
          retry: (room) => storeAgain(hp, room),
          firstRetryMs: over.retrying === true ? 20 : over.retrying,
          maxRetryMs: over.retrying === true ? 40 : over.retrying,
        })
      : undefined);
  const hp: Server = new Server({
    ...makeCollabHooks({
      lineage,
      docGuard: new DocSizeGuard(8_000_000),
      maxDocBytes: 8_000_000,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry,
      workspaces,
      contentConfig: loadContentConfig,
      liveDocs,
      storeHealth,
    }),
  });
  servers.push(hp);
  const deps: ContentDeps = {
    registry,
    workspaces,
    openDoc: (room) => hp.hocuspocus.openDirectConnection(room),
    maxDocBytes: over.maxDocBytes ?? 8_000_000,
    storeHealth,
  };
  return { ws, deps, hp, liveDocs, lineage, storeHealth };
}

/** server.ts storeAgain: run Hocuspocus' store of a loaded room now */
async function storeAgain(hp: Server, room: string): Promise<boolean> {
  const document = hp.hocuspocus.documents.get(room);
  if (!document) return false;
  await hp.hocuspocus.storeDocumentHooks(
    document,
    {
      instance: hp.hocuspocus,
      clientsCount: document.getConnectionsCount(),
      document,
      documentName: room,
      lastContext: {},
      lastTransactionOrigin: { source: "local" },
    },
    true,
  );
  return true;
}

/** wait until `done` holds (a retry runs on a timer), at most 3 s */
async function until(done: () => boolean, what: string): Promise<void> {
  for (const started = Date.now(); !done(); await new Promise((r) => setTimeout(r, 10))) {
    if (Date.now() - started > 3000) throw new Error(`timed out waiting until ${what}`);
  }
}

const VALID = newBpmnXml("order", "Order");
const VALID_V2 = newBpmnXml("order", "Order v2");
const VALID_V3 = newBpmnXml("order", "Order v3");
/** the blank-decision template — validator-clean, like its BPMN sibling */
const VALID_DMN = newDmnXml("price", "Price");

/** peer-open with the same open-during-unload retry the use-case applies —
 *  Hocuspocus can hand out a doc whose async unload is still in flight */
async function openPeer(hp: Server, room: string) {
  for (let i = 0; ; i++) {
    const conn = await hp.hocuspocus.openDirectConnection(room);
    if (!conn.document?.isDestroyed) return conn;
    await conn.disconnect().catch(() => undefined);
    if (i >= 3) throw new Error(`room is stuck unloading: ${room}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ── GET ─────────────────────────────────────────────────────────────────────

test("getContent seeds from disk, returns a stable token, and unloads the doc (liveDocs symmetry)", async () => {
  const { ws, deps, liveDocs } = setup();
  writeFileSync(join(ws, PATH), VALID);

  const a = await getContent(deps, REPO, PATH);
  assert.equal(a.content, VALID);
  assert.equal(a.repo, REPO.fullName);
  assert.equal(a.path, PATH);
  assert.ok(a.baseVersion.length > 20, "opaque content-derived token");

  const b = await getContent(deps, REPO, PATH);
  assert.equal(b.baseVersion, a.baseVersion, "no edit → same token");
  assert.equal(liveDocs.size, 0, "direct connection released the room");
});

test("getContent: missing file → 404, bad extension → 400, no contract file → 422", async () => {
  const { deps } = setup();
  await assert.rejects(
    () => getContent(deps, REPO, "processes/ghost.bpmn"),
    (e: AppError) => e.code === "content/not-found" && e.status === 404,
  );
  await assert.rejects(
    () => getContent(deps, REPO, "processes/evil.exe"),
    (e: AppError) => e.code === "content/invalid-path" && e.status === 400,
  );
  const bare = setup({ contentRepo: false });
  writeFileSync(join(bare.ws, PATH), VALID);
  await assert.rejects(
    () => getContent(bare.deps, REPO, PATH),
    (e: AppError) => e.code === "content/not-a-content-repo" && e.status === 422,
  );
});

test("getContent: 422 is decided by the error's TYPE — a path that merely reads like the message stays a 400", async () => {
  // the rejection text quotes the room, so this one contains the very words
  // the status used to be matched on; it is a bad path in a perfectly fine repo
  const { deps } = setup();
  await assert.rejects(
    () => getContent(deps, REPO, "docs/not a content repo.bpmn"),
    (e: AppError) =>
      e.code === "content/invalid-path" &&
      e.status === 400 &&
      /outside the configured processes folder/.test(e.message),
  );
});

test("getContent: a repo whose contract file is the legacy name alone is still a content repo", async () => {
  const { ws, deps } = setup({ configFile: "bpmiq.yml" }); // legacy-name-ok: pins the legacy path
  writeFileSync(join(ws, PATH), VALID);
  assert.equal((await getContent(deps, REPO, PATH)).content, VALID);
});

// ── PUT: happy path + CAS ───────────────────────────────────────────────────

test("putContent with a fresh token writes through to disk BEFORE returning (disconnect-forced store)", async () => {
  const { ws, deps, lineage } = setup();
  writeFileSync(join(ws, PATH), VALID);

  const got = await getContent(deps, REPO, PATH);
  const out = await putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion });
  assert.ok(out.ok);
  assert.notEqual(out.result.baseVersion, got.baseVersion, "token moved");
  // the texts around the write ride the outcome (the agent presence diffs
  // them) — never the wire result
  assert.equal(out.previous, VALID);
  assert.equal(out.next, VALID_V2);
  assert.ok(!("previous" in out.result) && !("next" in out.result));
  assert.deepEqual(out.result.warnings, []);
  // the write-through is complete when the PUT returns — no debounce window
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2);
  assert.ok(lineage.load(ROOM), "lineage persisted");
});

test("a save whose room cannot store it answers 503, not 200 (review H14); a retry writes the file", async () => {
  const { ws, deps, hp, storeHealth } = setup({ retrying: true });
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  chmodSync(join(ws, "processes"), 0o555); // the file cannot be replaced
  try {
    await assert.rejects(
      () => putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion }),
      (e: AppError) =>
        e.code === "content/not-stored" &&
        e.status === 503 &&
        /EACCES/.test(e.message) &&
        /database has the change, but the file does not/.test(e.message),
    );
    assert.equal(await readFile(join(ws, PATH), "utf8"), VALID, "the file keeps what it had");
    assert.ok(hp.hocuspocus.documents.has(ROOM), "the room stays loaded while its store fails");
  } finally {
    chmodSync(join(ws, "processes"), 0o755);
  }
  await until(() => !hp.hocuspocus.documents.has(ROOM), "the retry stored it and the room unloaded");
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2, "the retry wrote the file");
  assert.deepEqual(storeHealth?.failures(), []);
});

test("a save live.db refuses keeps its document loaded, and a retry stores it once live.db takes it again", async () => {
  const refuse = { on: false };
  const { ws, deps, hp, liveDocs, lineage, storeHealth } = setup({ retrying: true, refuse });
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  refuse.on = true; // a full disk under live.db
  await assert.rejects(
    () => putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion }),
    (e: AppError) =>
      e.code === "content/not-stored" &&
      e.status === 503 &&
      /live\.db refused it: database or disk is full/.test(e.message) &&
      /only in the Live Host's memory/.test(e.message),
  );
  // the direct connection's disconnect would have unloaded it: the change was in
  // neither live.db nor the file, and gone with the room
  assert.ok(hp.hocuspocus.documents.has(ROOM), "the room stays loaded");
  assert.ok(liveDocs.has(ROOM));
  await new Promise((r) => setTimeout(r, 100)); // retries in vain meanwhile
  assert.ok(hp.hocuspocus.documents.has(ROOM), "still loaded while live.db refuses");
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID);
  refuse.on = false; // the disk has room again
  await until(() => !hp.hocuspocus.documents.has(ROOM), "the retry stored it and the room unloaded");
  assert.deepEqual(storeHealth?.failures(), []);
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2, "the file has the change");
  const stored = new Y.Doc();
  Y.applyUpdate(stored, lineage.load(ROOM)!);
  assert.equal(stored.getText(CONTENT_KEY).toString(), VALID_V2, "live.db has the change");
  assert.equal(liveDocs.has(ROOM), false);
});

test("a shutdown tries a failing room once more, then gives it up so server.destroy() does not hang", async () => {
  const refuse = { on: false };
  const { ws, deps, hp, storeHealth } = setup({ retrying: true, refuse });
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  refuse.on = true;
  await assert.rejects(() => putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion }));
  assert.ok(hp.hocuspocus.documents.has(ROOM));
  const lost = await storeHealth!.lastTry(); // server.ts, on SIGTERM
  assert.deepEqual(
    lost.map(({ room, inLiveDb }) => ({ room, inLiveDb })),
    [{ room: ROOM, inLiveDb: false }],
  );
  const destroyed = await Promise.race([
    hp.destroy().then(() => "destroyed"),
    new Promise((r) => setTimeout(() => r("still waiting"), 2000)),
  ]);
  assert.equal(destroyed, "destroyed", "nothing is held any more");
  assert.equal(hp.hocuspocus.documents.size, 0);
});

test("a shutdown's last try stores a failing room whose cause is gone", async () => {
  const refuse = { on: false };
  const { ws, deps, hp, storeHealth } = setup({ retrying: 60_000, refuse }); // no scheduled retry gets in first
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  refuse.on = true;
  await assert.rejects(() => putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion }));
  refuse.on = false; // the admin freed the disk, then restarts the host
  assert.deepEqual(await storeHealth!.lastTry(), []);
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2);
  await hp.destroy();
});

test("putContent with a stale token that changes the same lines conflicts and writes NOTHING", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, PATH), VALID);

  const got = await getContent(deps, REPO, PATH);
  const first = await putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion });
  assert.ok(first.ok);

  // with the CONSUMED token, a name change of its own: the line the first save
  // changed → conflict carrying the current content
  const stale = await putContent(deps, REPO, PATH, { content: VALID_V3, baseVersion: got.baseVersion });
  assert.ok(!stale.ok);
  assert.equal(stale.conflict.code, "content/conflict");
  assert.equal(stale.conflict.currentContent, VALID_V2);
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2, "no write on conflict");
});

test("a save against an older version merges its lines into the document as it is now (review M6)", async () => {
  const { ws, deps, hp } = setup();
  const lines = VALID.split("\n");
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);

  // a person renames the process while the agent thinks
  const peer = await openPeer(hp, ROOM);
  await peer.transact((doc) => {
    const text = doc.getText(CONTENT_KEY);
    const at = text.toString().indexOf('name="Order"');
    text.delete(at, 'name="Order"'.length);
    text.insert(at, 'name="Order intake"');
  });
  await peer.disconnect();

  // the agent saves against what it read: a documentation line of its own
  const close = lines.findIndex((line) => line.includes("</bpmn:process>"));
  const agent = [...lines.slice(0, close), "    <!-- reviewed by the assistant -->", ...lines.slice(close)].join("\n");
  const put = await putContent(deps, REPO, PATH, { content: agent, baseVersion: got.baseVersion });
  assert.ok(put.ok, "no conflict: the two changed different lines");
  assert.equal(put.result.merged, true);
  const now = await readFile(join(ws, PATH), "utf8");
  assert.match(now, /name="Order intake"/, "the person's rename stays");
  assert.match(now, /reviewed by the assistant/, "and the agent's line goes in");
  assert.equal(put.result.baseVersion, baseVersionOf(agent), "the token names the text the agent holds");

  // a version this host never handed out cannot be merged: the conflict as before
  const unknown = await putContent(deps, REPO, PATH, { content: agent, baseVersion: baseVersionOf("never read") });
  assert.ok(!unknown.ok);
});

test("a stale save merged: a retry inserts once, the token names the caller's text, merge:false keeps the conflict", async () => {
  const { ws, deps, hp } = setup();
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  const lines = VALID.split("\n");
  const close = lines.findIndex((line) => line.includes("</bpmn:process>"));
  const withLine = (text: string, line: string) => {
    const at = text.split("\n").findIndex((l) => l.includes("</bpmn:process>"));
    const parts = text.split("\n");
    return [...parts.slice(0, at), line, ...parts.slice(at)].join("\n");
  };
  const agent = withLine(VALID, "    <!-- note A -->");
  assert.ok(close > 0);

  // the same save twice with the read token (a retry): the line goes in once
  assert.ok((await putContent(deps, REPO, PATH, { content: agent, baseVersion: got.baseVersion })).ok);
  const retry = await putContent(deps, REPO, PATH, { content: agent, baseVersion: got.baseVersion });
  assert.ok(retry.ok);
  assert.equal((await readFile(join(ws, PATH), "utf8")).match(/note A/g)?.length, 1, "inserted once");

  // a person renames the process; the agent saves its next edit against the token it holds
  const peer = await openPeer(hp, ROOM);
  await peer.transact((doc) => {
    const text = doc.getText(CONTENT_KEY);
    const at = text.toString().indexOf('name="Order"');
    text.delete(at, 'name="Order"'.length);
    text.insert(at, 'name="Order intake"');
  });
  await peer.disconnect();
  const second = withLine(agent, "    <!-- note B -->");
  const merged = await putContent(deps, REPO, PATH, { content: second, baseVersion: retry.result.baseVersion });
  assert.ok(merged.ok);
  assert.equal(merged.result.merged, true);
  assert.equal(merged.result.baseVersion, baseVersionOf(second), "the token names the text the agent holds");
  // and once more against that token: the person's rename must survive
  const third = withLine(second, "    <!-- note C -->");
  const again = await putContent(deps, REPO, PATH, { content: third, baseVersion: merged.result.baseVersion });
  assert.ok(again.ok);
  const now = await readFile(join(ws, PATH), "utf8");
  assert.match(now, /name="Order intake"/, "the co-editor's rename is not written over");
  assert.match(now, /note C/);

  // merge:false (edit_process re-applies its operations itself): the conflict as before
  const refused = await putContent(deps, REPO, PATH, {
    content: withLine(VALID, "    <!-- note D -->"),
    baseVersion: got.baseVersion,
    merge: false,
  });
  assert.ok(!refused.ok);
});

test("a stale save whose insertion sits at the edge of a block a person deleted is a conflict, not a guess", async () => {
  const { ws, deps, hp } = setup();
  const base = [
    "<a>",
    "  <block1>",
    "    <x/>",
    "  </block1>",
    "  <block2>",
    "    <y/>",
    "  </block2>",
    "</a>",
    "",
  ].join("\n");
  const path = "processes/notes.md";
  writeFileSync(join(ws, path), base);
  const got = await getContent(deps, REPO, path);
  // a person deletes block2
  const peer = await openPeer(hp, `${REPO.fullName}/${path}`);
  await peer.transact((doc) => {
    const text = doc.getText(CONTENT_KEY);
    const at = text.toString().indexOf("  <block2>");
    text.delete(at, "  <block2>\n    <y/>\n  </block2>\n".length);
  });
  await peer.disconnect();
  // the agent, on the old text, adds a child at the end of block2
  const agent = base.replace("    <y/>\n  </block2>", "    <y/>\n    <z/>\n  </block2>");
  const put = await putContent(deps, REPO, path, { content: agent, baseVersion: got.baseVersion });
  assert.ok(!put.ok, "a conflict: the anchor of the insertion is gone");
});

test("REGRESSION: a DELETE-ONLY remote edit invalidates the token (a state-vector token would be blind to it)", async () => {
  const { ws, deps, hp } = setup();
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);

  // a co-editor deletes characters — nothing inserted, so a state-vector token
  // would not move; only a content-derived token can catch this
  const peer = await openPeer(hp, ROOM);
  await peer.transact((doc) => {
    doc.getText(CONTENT_KEY).delete(0, 10);
  });
  await peer.disconnect();

  const put = await putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion });
  assert.ok(!put.ok, "stale read must NOT overwrite the deletion");
  assert.equal(put.conflict.currentContent, VALID.slice(10));
});

test("putContent broadcasts into a shared live doc and keeps a co-holder's room alive", async () => {
  const { ws, deps, hp, liveDocs } = setup();
  writeFileSync(join(ws, PATH), VALID);

  // the co-editor holds the room FIRST (like a ws client would) — it pins the
  // doc, so every subsequent REST/MCP op joins the SAME live instance. (Holding
  // a raw direct connection ACROSS op open/close boundaries instead would race
  // Hocuspocus' async unload — a lifecycle the product paths never enter.)
  const peer = await openPeer(hp, ROOM);
  const got = await getContent(deps, REPO, PATH);
  const out = await putContent(deps, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion });
  assert.ok(out.ok);
  // the peer sees the edit in the SAME doc, and its hold keeps the room live
  let seen = "";
  await peer.transact((doc) => {
    seen = doc.getText(CONTENT_KEY).toString();
  });
  assert.equal(seen, VALID_V2);
  assert.ok(liveDocs.has(ROOM), "room stays live while a peer holds it");
  await peer.disconnect();
  assert.ok(!liveDocs.has(ROOM), "released after the last holder");
});

// ── PUT: gates ──────────────────────────────────────────────────────────────

test("putContent gates: baseVersion required, validation 422 (BPMN and DMN), size cap 413", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);

  await assert.rejects(
    () => putContent(deps, REPO, PATH, { content: VALID_V2 } as never),
    (e: AppError) => e.code === "content/base-version-required" && e.status === 400,
  );
  await assert.rejects(
    () => putContent(deps, REPO, PATH, { content: "<not-bpmn/>", baseVersion: got.baseVersion }),
    (e: AppError) => e.code === "content/invalid-model" && e.status === 422 && /validation failed/.test(e.message),
  );
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID, "rejected writes never touch the doc");

  const capped = { ...deps, maxDocBytes: 50 };
  await assert.rejects(
    () => putContent(capped, REPO, PATH, { content: VALID_V2, baseVersion: got.baseVersion }),
    (e: AppError) => e.code === "content/too-large" && e.status === 413,
  );

  // .dmn goes through the DMN validator on the same write path as BPMN
  writeFileSync(join(ws, "processes", "price.dmn"), VALID_DMN);
  const dmn = await getContent(deps, REPO, "processes/price.dmn");
  await assert.rejects(
    () => putContent(deps, REPO, "processes/price.dmn", { content: "<definitions/>", baseVersion: dmn.baseVersion }),
    (e: AppError) => e.code === "content/invalid-model" && /no <decision> element/.test(e.message),
  );
  const saved = await putContent(deps, REPO, "processes/price.dmn", {
    content: VALID_DMN.replace('name="Price"', 'name="Price v2"'),
    baseVersion: dmn.baseVersion,
  });
  assert.ok(saved.ok);
  assert.deepEqual(saved.result.warnings, []);

  // markdown IS a registered notation, but one without a check — checkModel
  // returns [] and the save passes through untouched
  writeFileSync(join(ws, "processes", "notes.md"), "# notes");
  const md = await getContent(deps, REPO, "processes/notes.md");
  const note = await putContent(deps, REPO, "processes/notes.md", { content: "# more", baseVersion: md.baseVersion });
  assert.ok(note.ok);
});

test("putContent gates EVERY notation through checkModel — the save path and `pnpm validate` agree", async () => {
  const { ws, deps } = setup();
  // (a) a broken .tt is refused exactly like the CLI errors it (baseline gate)
  writeFileSync(join(ws, "processes", "teams.tt"), "{}");
  const tt = await getContent(deps, REPO, "processes/teams.tt");
  await assert.rejects(
    () => putContent(deps, REPO, "processes/teams.tt", { content: "{ broken", baseVersion: tt.baseVersion }),
    (e: AppError) => e.code === "content/invalid-model" && /not parseable as JSON/.test(e.message),
  );
  const ttOk = await putContent(deps, REPO, "processes/teams.tt", {
    content: '{"nodes": []}',
    baseVersion: tt.baseVersion,
  });
  assert.ok(ttOk.ok);

  // (b) the BPMN link warnings ride the repo-wide id scan: a callActivity
  // calling a process that EXISTS stays clean, a dangling one warns — the
  // modelFindings modelIds aggregation is observed end-to-end, not implied
  const CALLER = VALID.replace(
    /<bpmn:process id="order"([^>]*)>/,
    '<bpmn:process id="order"$1><bpmn:callActivity id="Call_1" calledElement="no-such-process"><bpmn:incoming>Flow_1b</bpmn:incoming><bpmn:outgoing>Flow_1c</bpmn:outgoing></bpmn:callActivity>',
  );
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);
  const saved = await putContent(deps, REPO, PATH, { content: CALLER, baseVersion: got.baseVersion, lint: "warn" });
  assert.ok(saved.ok);
  assert.ok(
    saved.result.errors?.some((m) => /calls 'no-such-process'/.test(m)) ||
      saved.result.warnings.some((m) => /calls 'no-such-process'/.test(m)),
    `expected the dangling-callActivity warning, got: ${JSON.stringify(saved.result)}`,
  );
});

test("putContent refuses what a Miragon canvas cannot open, like an invalid BPMN — advisory findings only warn", async () => {
  const { ws, deps } = setup();
  const box = { position: { x: 0, y: 0 }, size: { width: 100, height: 50 } };
  const team = (id: string) => ({ id, type: "platform", label: id, ...box });
  const refusals: Array<[string, string, RegExp]> = [
    [
      "processes/teams.tt",
      JSON.stringify({ version: 3, title: "T", nodes: [team("a"), team("a")], interactions: [], flows: [] }),
      /nodes\[1\]\.id: duplicate id "a"/,
    ],
    [
      "processes/map.cm.json",
      JSON.stringify({ version: 1, title: "M", contexts: [{ id: "cm-root", label: "R", ...box }], relationships: [] }),
      /contexts\.0\.id: the id "cm-root" is reserved/,
    ],
    [
      "processes/chain.vc.json",
      JSON.stringify({
        schemaVersion: 1,
        meta: { name: "C" },
        elements: [{ id: "vc-root", elementType: "step", name: "S", bounds: { x: 0, y: 0, width: 160, height: 60 } }],
        connections: [],
      }),
      /elements\.0\.id: Id "vc-root" is reserved/,
    ],
    // ids naming a built-in object property: the canvas keeps its elements in a plain object
    [
      "processes/ctor.tt",
      JSON.stringify({ version: 3, title: "T", nodes: [team("constructor")], interactions: [], flows: [] }),
      /nodes\[0\]\.id: "constructor" is reserved: it names a built-in property/,
    ],
    [
      "processes/ctor.cm.json",
      JSON.stringify({ version: 1, title: "M", contexts: [{ id: "toString", label: "S", ...box }], relationships: [] }),
      /contexts\.0\.id: the id "toString" is reserved: it names a built-in property/,
    ],
    // the canvas used to open it without the interaction, and the next save dropped it from the file
    [
      "processes/unsized.tt",
      JSON.stringify({
        version: 3,
        title: "T",
        nodes: [team("a")],
        interactions: [{ id: "i", mode: "collaboration", position: { x: 0, y: 0 } }],
        flows: [],
      }),
      /interactions\[0\]\.size: Invalid input: expected object, received undefined/,
    ],
    // nested past the schema model's limit: a refusal, not a 500
    [
      "processes/deep.vc.json",
      JSON.stringify({ schemaVersion: 1, meta: { name: "C" }, elements: [], connections: [] }).replace(
        /}$/,
        `, "extra": ${"[".repeat(50_000)}${"]".repeat(50_000)}}`,
      ),
      /extra(\.0)+: Objects and arrays may nest at most 100 levels deep/,
    ],
  ];
  for (const [path, content, reason] of refusals) {
    writeFileSync(join(ws, path), "{}");
    const got = await getContent(deps, REPO, path);
    await assert.rejects(
      () => putContent(deps, REPO, path, { content, baseVersion: got.baseVersion }),
      (e: AppError) => e.code === "content/invalid-model" && e.status === 422 && reason.test(e.message),
      path,
    );
    // the modeler widget's autosave lane reports the same error instead
    const warned = await putContent(deps, REPO, path, { content, baseVersion: got.baseVersion, lint: "warn" });
    assert.ok(warned.ok, path);
    assert.ok(
      warned.result.errors?.some((m) => reason.test(m)),
      path,
    );
  }

  // a dangling relationship is advisory: the map opens, the finding is marked
  const advisory = JSON.stringify({
    version: 1,
    title: "M",
    contexts: [{ id: "a", label: "A", ...box }],
    relationships: [{ id: "r", from: "a", to: "gone", pattern: "partnership" }],
  });
  writeFileSync(join(ws, "processes", "advisory.cm.json"), "{}");
  const cm = await getContent(deps, REPO, "processes/advisory.cm.json");
  const saved = await putContent(deps, REPO, "processes/advisory.cm.json", {
    content: advisory,
    baseVersion: cm.baseVersion,
  });
  assert.ok(saved.ok);
  assert.deepEqual(saved.result.warnings, ['relationship "r": References unknown context "gone". (endpoints-on-map)']);
});

test("putContent lint:'warn' saves an invalid model and reports the errors instead of refusing", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, PATH), VALID);
  const got = await getContent(deps, REPO, PATH);

  // the same XML the strict gate refuses with 422 saves under lint:"warn" —
  // the widget-autosave trust level equals the ws rooms, which never gated
  const saved = await putContent(deps, REPO, PATH, {
    content: "<not-bpmn/>",
    baseVersion: got.baseVersion,
    lint: "warn",
  });
  assert.ok(saved.ok, "warn mode must not refuse");
  assert.ok((saved.result.errors?.length ?? 0) > 0, "errors are reported on the result");

  // the write really landed (and minted a new token)
  const after = await getContent(deps, REPO, PATH);
  assert.equal(after.content, "<not-bpmn/>");
  assert.notEqual(after.baseVersion, got.baseVersion);
});

// ── #154: the neutral wire — `content` is the field, `xml` a deprecated alias ─

test("the content wire is notation-neutral: `content` on GET/409, `xml` only as the deprecated alias; PUT accepts both", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, PATH), VALID);

  // GET: the alias mirrors `content` byte for byte (one release, #154)
  const got = await getContent(deps, REPO, PATH);
  assert.equal(got.content, VALID);
  assert.equal(got.xml, got.content, "deprecated alias mirrors content");

  // PUT: a pre-#154 client still saves through `xml` …
  const legacy = await putContent(deps, REPO, PATH, { xml: VALID_V2, baseVersion: got.baseVersion });
  assert.ok(legacy.ok);
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID_V2);

  // … `content` wins when a body carries both …
  const fresh = await getContent(deps, REPO, PATH);
  const both = await putContent(deps, REPO, PATH, {
    content: VALID,
    xml: "<ignored/>",
    baseVersion: fresh.baseVersion,
  } as never);
  assert.ok(both.ok);
  assert.equal(await readFile(join(ws, PATH), "utf8"), VALID);

  // … and a body with neither is the neutral 400
  await assert.rejects(
    () => putContent(deps, REPO, PATH, { baseVersion: fresh.baseVersion } as never),
    (e: AppError) => e.code === "content/body-required" && e.status === 400,
  );

  // 409: both keys carry the current document (the token is content-derived —
  // `fresh` named VALID_V2, the doc holds VALID again, so it is stale now)
  const stale = await putContent(deps, REPO, PATH, { content: VALID_V3, baseVersion: fresh.baseVersion });
  assert.ok(!stale.ok);
  assert.equal(stale.conflict.currentContent, VALID);
  assert.equal(stale.conflict.currentXml, stale.conflict.currentContent, "deprecated alias mirrors currentContent");
});

// ── the board: the structured notation, through the registry's own codec ───

const BOARD_PATH = "processes/workshop.board";
const BOARD_ROOM = `${REPO.fullName}/${BOARD_PATH}`;
const board = docCodecFor("board")!;
const node = (attrs: Record<string, unknown>) => ({
  kind: "node",
  x: 0,
  y: 0,
  width: 240,
  height: 160,
  z: "a",
  ...attrs,
});
const BOARD = board.encode({
  meta: { title: "Workshop", version: 1 },
  elements: {
    n_model: node({ type: "model", file: "processes/order.bpmn" }),
    n_note: node({ type: "text", text: "Ask finance", x: 300 }),
  },
});
/** what the board's reader refuses: line 4 repeats an id, line 5 is no JSON
 *  — the total decode would keep one n_note and skip the rest */
const UNREADABLE = `${BOARD}{"id":"n_note","kind":"node","text":"Ask legal","type":"text"}\nnot json\n`;
const unreadable = (e: unknown) =>
  e instanceof AppError &&
  e.code === "content/unreadable-model" &&
  e.status === 422 &&
  e.expose &&
  /workshop\.board is not a board this host can open without losing content: line 4 repeats the element id n_note/.test(
    e.message,
  );

test("editContent on a board: element by element — a co-editor's concurrent change of another element stays", async () => {
  const { ws, deps, hp } = setup();
  writeFileSync(join(ws, BOARD_PATH), BOARD);
  // a co-editor has the board open and moves the NOTE; its update reaches the
  // room only after the server-side edit of the MODEL node (a move's retarget)
  const peer = await openPeer(hp, BOARD_ROOM);
  const coEditor = new Y.Doc();
  await peer.transact((doc) => Y.applyUpdate(coEditor, Y.encodeStateAsUpdate(doc)));
  (coEditor.getMap(ELEMENTS_KEY).get("n_note") as Y.Map<unknown>).set("x", 777);

  const moves = new Map([["processes/order.bpmn", "processes/sales/order.bpmn"]]);
  await editContent(deps, REPO, BOARD_PATH, (content) => retargetMovedPaths("board", content, moves));
  await peer.transact((doc) => Y.applyUpdate(doc, Y.encodeStateAsUpdate(coEditor, Y.encodeStateVector(doc))));
  await peer.transact((doc) => {
    const { elements } = readSnapshot(doc);
    assert.equal(elements.n_model?.file, "processes/sales/order.bpmn", "the server's edit landed");
    assert.equal(elements.n_note?.x, 777, "the co-editor's change of another element merged instead of being replaced");
    assert.equal(elements.n_note?.text, "Ask finance");
  });
  await peer.disconnect();
  const onDisk = board.decode(readFileSync(join(ws, BOARD_PATH), "utf8"));
  assert.equal(onDisk.elements.n_model?.file, "processes/sales/order.bpmn");
  assert.equal(onDisk.elements.n_note?.x, 777);
});

test("editContent on a board: nothing to change keeps the file's bytes; over the cap is a 413", async () => {
  const { ws, deps } = setup({ maxDocBytes: 2_000 });
  // a valid board in another form than the canonical one (other key order)
  const valid = '{"version":1,"meta":{"title":"Workshop"},"format":"structured-model"}\n';
  writeFileSync(join(ws, BOARD_PATH), valid);
  await editContent(deps, REPO, BOARD_PATH, (content) => content);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), valid, "no edit, no rewrite into the canonical form");
  await assert.rejects(
    () =>
      editContent(deps, REPO, BOARD_PATH, (content) =>
        board.encode({
          ...board.decode(content),
          elements: { n_big: node({ type: "text", text: "x".repeat(5_000) }) },
        }),
      ),
    (e: AppError) => e.code === "content/too-large" && e.status === 413,
  );
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), valid);
});

test("a board file its reader refuses is not opened: 422 naming the line, the file untouched, nothing left loaded", async () => {
  const { ws, deps, liveDocs, lineage } = setup();
  writeFileSync(join(ws, BOARD_PATH), UNREADABLE);
  await assert.rejects(() => getContent(deps, REPO, BOARD_PATH), unreadable);
  // a rename's or a move's retarget of it fails the same way (reported, not fatal)
  await assert.rejects(() => editContent(deps, REPO, BOARD_PATH, (c) => c), unreadable);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), UNREADABLE, "no line was dropped");
  assert.equal(liveDocs.size, 0, "the refused room never went live");
  assert.equal(lineage.load(BOARD_ROOM), undefined, "and left no lineage to resume");
});

test("putContent refuses a board text its reader refuses in EVERY lint mode — the dry run says the same", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, BOARD_PATH), BOARD);
  const got = await getContent(deps, REPO, BOARD_PATH);
  for (const lint of [undefined, "block", "warn"] as const) {
    await assert.rejects(
      () => putContent(deps, REPO, BOARD_PATH, { content: UNREADABLE, baseVersion: got.baseVersion, lint }),
      (e: AppError) =>
        e.code === "content/invalid-model" &&
        e.status === 422 &&
        /line 4 repeats the element id n_note/.test(e.message) &&
        /whatever `lint` says/.test(e.message),
      `lint: ${lint}`,
    );
    const dry = await checkContent(deps, REPO, BOARD_PATH, { content: UNREADABLE, ...(lint ? { lint } : {}) });
    assert.deepEqual(dry.ok ? [] : [dry.code, dry.status], ["content/invalid-model", 422], `dry run, lint: ${lint}`);
  }
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), BOARD, "nothing was saved");
  // a board its reader takes saves under lint:"warn" as under "block"
  const next = BOARD.replace("Ask finance", "Ask legal");
  const saved = await putContent(deps, REPO, BOARD_PATH, { content: next, baseVersion: got.baseVersion, lint: "warn" });
  assert.ok(saved.ok);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), next);
});

test("a save over a board file its reader refuses repairs it: the conflict carries the file, its token writes", async () => {
  const { ws, deps, liveDocs } = setup();
  writeFileSync(join(ws, BOARD_PATH), UNREADABLE);
  const repaired = BOARD.replace("Workshop", "Workshop, repaired");
  // a save without the file's token: a conflict holding the text on disk
  const stale = await putContent(deps, REPO, BOARD_PATH, { content: repaired, baseVersion: "bogus.token" });
  assert.ok(!stale.ok);
  assert.equal(stale.conflict.currentContent, UNREADABLE, "the text on disk, not a lossy decode of it");
  assert.equal(stale.conflict.baseVersion, baseVersionOf(UNREADABLE));
  assert.match(stale.conflict.error, /line 4 repeats the element id n_note/);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), UNREADABLE);
  // a text the reader refuses repairs nothing
  await assert.rejects(
    () => putContent(deps, REPO, BOARD_PATH, { content: UNREADABLE, baseVersion: stale.conflict.baseVersion }),
    (e: AppError) => e.code === "content/invalid-model",
  );
  // with the file's token, the valid board is written — canonical, so the room opens again
  const saved = await putContent(deps, REPO, BOARD_PATH, {
    content: repaired,
    baseVersion: stale.conflict.baseVersion,
  });
  assert.ok(saved.ok);
  assert.equal(saved.previous, UNREADABLE);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), repaired);
  const after = await getContent(deps, REPO, BOARD_PATH);
  assert.equal(after.content, repaired);
  assert.equal(after.baseVersion, saved.result.baseVersion, "the returned token is the repaired board's");
  assert.equal(liveDocs.size, 0);
});

test("an empty board stays an empty file when read; the first edit writes its canonical text", async () => {
  const { ws, deps } = setup();
  writeFileSync(join(ws, BOARD_PATH), "");
  const got = await getContent(deps, REPO, BOARD_PATH);
  assert.equal(got.content, board.encode({ elements: {}, meta: {} }), "read as the empty board it is");
  // the read's direct connection stores on disconnect: the file is not rewritten into a dirty one
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), "");
  assert.equal((await getContent(deps, REPO, BOARD_PATH)).baseVersion, got.baseVersion);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), "");
  const saved = await putContent(deps, REPO, BOARD_PATH, { content: BOARD, baseVersion: got.baseVersion });
  assert.ok(saved.ok);
  assert.equal(readFileSync(join(ws, BOARD_PATH), "utf8"), BOARD);
});
