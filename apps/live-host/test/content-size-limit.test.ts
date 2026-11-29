/**
 * The size limit for a REST or MCP write (src/application/content.ts admitChange, review of
 * M38): the ws edits met LIVE_MAX_DOC_BYTES before they were applied, a write only with its
 * text. A write that grew a long-edited history past the limit while the room was open was
 * taken, its store failed (503 content/not-stored), the room stayed loaded until a restart,
 * and the restart dropped the change. Now such a write is refused with 413 before anything
 * is applied, every write that is taken is stored, and a room whose own history fills the
 * limit is renewed at its next load, where the same write goes in.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { AppError } from "@designiq/http-kit";
import { Server } from "@hocuspocus/server";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { type ContentDeps, editContent, getContent, putContent, textChange } from "../src/application/content.ts";
import { StoreHealth } from "../src/application/store-health.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const PATH = "processes/grown.md";
const ROOM = `${REPO.fullName}/${PATH}`;

const servers: Server[] = [];
after(async () => {
  setTimeout(() => process.exit(), 5000).unref();
  await Promise.all(servers.map((s) => s.destroy()));
});

/** a seeded pseudo-random sequence: the same edits on every run */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** a text edited by `clients` sessions, typing and deleting in turns: many small items */
function typedBy(clients: number, rounds: number, next: () => number): Y.Doc {
  const doc = new Y.Doc();
  doc.getText("content").insert(0, Array.from({ length: 40 }, (_, i) => `line ${i}: ${"a".repeat(i % 7)}`).join("\n"));
  const peers = Array.from({ length: clients }, () => {
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    return peer;
  });
  for (let round = 0; round < rounds; round++) {
    const peer = peers[round % clients]!;
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    const text = peer.getText("content");
    const at = Math.floor(next() * text.length);
    if (next() < 0.5 && text.length > 2) text.delete(at, Math.min(2, text.length - at));
    text.insert(Math.min(at, text.length), next() < 0.2 ? "\n" : String.fromCharCode(97 + Math.floor(next() * 26)));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
  }
  return doc;
}

test("the bound of a text write is never less than what it adds to the document", () => {
  const next = random(7);
  const lineages = [typedBy(1, 50, next), typedBy(4, 400, next), typedBy(12, 1200, next)];
  const edits: Array<(text: string) => string> = [
    (text) => text.replace("line 3", "line three"),
    (text) => `${text}\nappended`,
    (text) => text.slice(0, Math.floor(text.length / 2)),
    () => "",
    // every other line changed: a hunk per line, each splitting an item
    (text) =>
      text
        .split("\n")
        .map((line, i) => (i % 2 === 0 ? `${line}!` : line))
        .join("\n"),
    // scattered single characters across the whole text
    (text) => [...text].map((c, i) => (i % 5 === 0 && c !== "\n" ? "Z" : c)).join(""),
    (text) => text.split("\n").reverse().join("\n"),
    (text) => "€ü\n".repeat(30) + text,
  ];
  for (const lineage of lineages) {
    for (const edit of edits) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(lineage));
      const before = Y.encodeStateAsUpdate(doc).length;
      const prev = doc.getText("content").toString();
      const change = textChange(prev, edit(prev));
      doc.transact(() => change.apply(doc));
      const grew = Y.encodeStateAsUpdate(doc).length - before;
      assert.ok(grew <= change.bound, `grew ${grew}B, bound ${change.bound}B`);
    }
  }
});

test("a write near the limit is refused with 413 before it is applied: every write taken is stored, none held", async (t) => {
  const MAX = 40_000;
  const ws = mkdtempSync(join(tmpdir(), "designiq-size-limit-"));
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  mkdirSync(join(ws, "processes"));
  writeFileSync(join(ws, "designiq.yml"), "models: processes\n");
  const lines = Array.from({ length: 120 }, (_, i) => `- item ${i}: ${"word ".repeat(4)}`);
  writeFileSync(join(ws, PATH), `${lines.join("\n")}\n`);
  const lineage = new LineageStore(new DatabaseSync(":memory:"), REPO.fullName);
  const storeHealth = new StoreHealth({ log: () => undefined });
  const docGuard = new DocSizeGuard(MAX);
  const registry = { get: (n: string) => (n.toLowerCase() === REPO.fullName ? REPO : undefined) };
  const workspaces = { ensure: async () => ws };
  const hp = new Server({
    quiet: true,
    ...makeCollabHooks({
      lineage,
      docGuard,
      maxDocBytes: MAX,
      sessions: { get: () => undefined },
      access: { canWrite: async () => true },
      registry,
      workspaces,
      contentConfig: loadContentConfig,
      liveDocs: new Set<string>(),
      storeHealth,
    }),
  });
  servers.push(hp);
  const deps: ContentDeps = {
    registry,
    workspaces,
    openDoc: (room) => hp.hocuspocus.openDirectConnection(room),
    maxDocBytes: MAX,
    storeHealth,
    docGuard,
  };

  // an editor keeps the room open, as in a workshop while an AI client writes
  const viewer = await hp.hocuspocus.openDirectConnection(ROOM);
  let refused: AppError | undefined;
  let writes = 0;
  const step = random(11);
  for (; writes < 2_000 && !refused; writes++) {
    const { content, baseVersion } = await getContent(deps, REPO, PATH);
    const edited = content
      .split("\n")
      .map((line) => (line !== "" && step() < 0.1 ? line.replace(/\d+/, String(Math.floor(step() * 1000))) : line))
      .join("\n");
    try {
      const out = await putContent(deps, REPO, PATH, { content: edited, baseVersion });
      assert.ok(out.ok, "no conflict: nobody else writes");
    } catch (e) {
      assert.ok(e instanceof AppError, String(e));
      assert.notEqual(e.code, "content/not-stored", `write ${writes} was taken but not stored: ${e.message}`);
      assert.equal(e.code, "content/too-large", e.message);
      refused = e;
    }
  }
  assert.ok(refused, `no refusal after ${writes} writes`);
  assert.equal(refused.status, 413);
  assert.match(refused.message, /try again then$/, "its own history fills the limit: it is renewed at the next load");
  assert.deepEqual(storeHealth.failures(), [], "nothing is held in memory only");
  const room = hp.hocuspocus.documents.get(ROOM);
  assert.ok(room);
  const live = Y.encodeStateAsUpdate(room);
  assert.ok(live.length <= MAX, `${live.length}B`);
  assert.ok(Buffer.from(lineage.load(ROOM)!).equals(Buffer.from(live)), "live.db holds every write that was taken");
  // a rename's follower edit meets the same limit
  await assert.rejects(
    editContent(deps, REPO, PATH, (text) => `${text}${"x\n".repeat(2_000)}`),
    (e: unknown) => e instanceof AppError && e.code === "content/too-large",
  );

  // nobody has it open any more: its next load renews the history, and the write goes in
  await viewer.disconnect();
  for (let i = 0; i < 100 && hp.hocuspocus.documents.has(ROOM); i++) await new Promise((r) => setTimeout(r, 10));
  const { content, baseVersion } = await getContent(deps, REPO, PATH);
  assert.ok(lineage.load(ROOM)!.length < MAX / 4, `renewed to ${lineage.load(ROOM)!.length}B`);
  const out = await putContent(deps, REPO, PATH, { content: `${content}\nafter the renewal\n`, baseVersion });
  assert.ok(out.ok);
});
