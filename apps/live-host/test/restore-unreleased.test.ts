/**
 * restoreUnreleased (src/application/restore-unreleased.ts) through the
 * workspace manager's fresh clone (WorkspaceManager.ensure → hooks.onCloned),
 * against real local repos: a bare "origin" the default branch moves on in
 * after live.db's rows were stored, as after a restore of live.db without
 * /data/workspaces or a deleted checkout. No network, no GitHub.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { roomName } from "@designiq/contracts/live";
import { reconcileSnapshot } from "@designiq/live-client/structured";
import type { StructuredSnapshot } from "@designiq/notations/codecs";
import * as Y from "yjs";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import { type RestoreDeps, restoreUnreleased } from "../src/application/restore-unreleased.ts";
import { docCodecForPath } from "../src/domain/rooms.ts";
import { loadContentConfig } from "../src/repos/content.ts";
import type { ConnectedRepo, RepoRegistry } from "../src/repos/registry.ts";
import { type FreshCheckout, type WorkspaceHooks, WorkspaceManager } from "../src/repos/workspaces.ts";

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
  execFileSync("git", args, { cwd, env: GIT_ENV, stdio: "pipe" }).toString();

const repo = (fullName: string): ConnectedRepo => ({
  fullName,
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
});

const MARKER = "designiq-restore-pending.json";

/** a lineage whose history holds `text` (a text notation's Y.Text) */
const textState = (text: string): Uint8Array => {
  const doc = new Y.Doc();
  doc.getText("content").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};

/** a structured lineage (a board) holding `snapshot` */
const boardState = (snapshot: StructuredSnapshot): Uint8Array => {
  const doc = new Y.Doc();
  reconcileSnapshot(doc, snapshot);
  return Y.encodeStateAsUpdate(doc);
};

const boardCodec = docCodecForPath("processes/map.board");
assert.ok(boardCodec, "the board has a codec");
const BOARD_V1: StructuredSnapshot = {
  elements: { n1: { type: "note", x: 1, y: 2, text: "v1" } },
  meta: { title: "Map" },
};
const BOARD_V2: StructuredSnapshot = {
  elements: { n1: { type: "note", x: 1, y: 2, text: "v2" } },
  meta: { title: "Map" },
};
/** the same board as `encode` writes it, every JSON object's keys reversed: other bytes, the same board */
const nonCanonical = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line ? JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(line)).reverse())) : line))
    .join("\n");

/** <origins>/acme/models.git seeded on main with `files`, and a clone that plays everyone else */
function origin(files: Record<string, string>) {
  const origins = mkdtempSync(join(tmpdir(), "designiq-origins-"));
  const bare = join(origins, "acme", "models.git");
  mkdirSync(bare, { recursive: true });
  git(bare, "init", "--bare", "-b", "main");
  const upstream = mkdtempSync(join(tmpdir(), "designiq-upstream-"));
  git(upstream, "clone", bare, ".");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(upstream, path)), { recursive: true });
    writeFileSync(join(upstream, path), text);
  }
  const push = (message: string) => {
    git(upstream, "add", "-A");
    git(upstream, "commit", "-m", message);
    git(upstream, "push", "origin", "main");
  };
  push("seed");
  return { origins, upstream, push };
}

const registryOf = (...names: string[]) => ({
  get: (name: string) => names.map(repo).find((r) => r.fullName.toLowerCase() === name.toLowerCase()),
});

function host(origins: string, deps: Omit<RestoreDeps, "contentConfig" | "codecOf">, hooks: WorkspaceHooks = {}) {
  const data = mkdtempSync(join(tmpdir(), "designiq-data-"));
  const make = () => {
    const wm = new WorkspaceManager({
      dataDir: data,
      hostRepo: "Miragon/design-iq",
      hostRoot: mkdtempSync(join(tmpdir(), "designiq-host-")),
      registry: { tokenFor: async () => undefined } as unknown as RepoRegistry,
      githubBaseUrl: "https://github.com",
    });
    wm.hooks = {
      ...hooks,
      onCloned: (r, checkout) =>
        restoreUnreleased({ ...deps, contentConfig: loadContentConfig, codecOf: docCodecForPath }, r, checkout),
    };
    return wm;
  };
  /** ensure with the origins as the clone URL */
  const ensure = async (wm: WorkspaceManager, name = "acme/models") => {
    const previous = process.env.LIVE_GIT_URL_OVERRIDE;
    process.env.LIVE_GIT_URL_OVERRIDE = origins;
    try {
      return await wm.ensure(repo(name));
    } finally {
      if (previous === undefined) delete process.env.LIVE_GIT_URL_OVERRIDE;
      else process.env.LIVE_GIT_URL_OVERRIDE = previous;
    }
  };
  return { data, make, ensure };
}

const marker = (dir: string): unknown => {
  const file = join(dir, ".git", MARKER);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
};

test("a fresh clone: versions main has are no unreleased edits; a model main deleted or renamed comes back flagged, a new one unflagged", async () => {
  const boardV1 = boardCodec.encode(BOARD_V1);
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/order.md": "v1",
    "processes/old.md": "old v1",
    "processes/gone.md": "gone v1",
    "processes/kept.md": "kept v1",
    "processes/draft.md": "d1",
    // a board the codec reads as BOARD_V1, in bytes the codec would not write
    "processes/map.board": nonCanonical(boardV1),
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  // what every open, REST read or MCP read stores (seed = 0), before the backup
  lineage.save("acme/models/processes/order.md", textState("v1"));
  lineage.save("acme/models/processes/old.md", textState("old v1"));
  lineage.save("acme/models/processes/gone.md", textState("gone v1"));
  lineage.save("acme/models/processes/kept.md", textState("kept v1"));
  lineage.save("acme/models/processes/map.board", boardState(BOARD_V1));
  // and three real unreleased edits, two of them models main never had at their path,
  // one a duplicate whose text main has, but at another path
  lineage.save("acme/models/processes/draft.md", textState("d1 with an unreleased edit"));
  lineage.save("acme/models/processes/new.md", textState("created here, never released"));
  lineage.save("acme/models/processes/copy.md", textState("kept v1"));

  // after the backup, main changes order.md and the board, renames old.md, deletes gone.md
  writeFileSync(join(upstream, "processes/order.md"), "v2 merged after the backup");
  writeFileSync(join(upstream, "processes/map.board"), boardCodec.encode(BOARD_V2));
  renameSync(join(upstream, "processes/old.md"), join(upstream, "processes/renamed.md"));
  unlinkSync(join(upstream, "processes/gone.md"));
  push("merged after the backup");

  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const dir = await ensure(wm);
  const read = (path: string) => readFileSync(join(dir, path), "utf8");

  assert.equal(read("processes/order.md"), "v2 merged after the backup", "main's merged change stays");
  assert.equal(read("processes/map.board"), boardCodec.encode(BOARD_V2), "the board as main has it");
  // a model main renamed or deleted since reads the same as one someone re-created
  // after main removed it: it comes back flagged, where ending the lineage would
  // delete the only copy of the re-created one
  assert.equal(read("processes/old.md"), "old v1", "a renamed model comes back, flagged");
  assert.equal(read("processes/gone.md"), "gone v1", "a deleted model comes back, flagged");
  assert.equal(read("processes/renamed.md"), "old v1");
  assert.equal(read("processes/kept.md"), "kept v1");
  // the unreleased edits still go back, flagged where main had the path
  assert.equal(read("processes/draft.md"), "d1 with an unreleased edit");
  assert.equal(read("processes/new.md"), "created here, never released");
  assert.equal(read("processes/copy.md"), "kept v1", "only the path's own history counts, not any blob");
  assert.deepEqual(
    await wm.conflicts(repo("acme/models")),
    ["processes/draft.md", "processes/gone.md", "processes/old.md"],
    "a model main never had at its path conflicts with nothing of main's",
  );
  assert.deepEqual(
    git(dir, "status", "--porcelain").split("\n").filter(Boolean).sort(),
    [
      " M processes/draft.md",
      "?? processes/copy.md",
      "?? processes/gone.md",
      "?? processes/new.md",
      "?? processes/old.md",
    ],
    "nothing else differs from main",
  );

  // the next load takes main's file in; the lineages of the files that came back go on
  assert.equal(lineage.isSeed("acme/models/processes/order.md"), true);
  assert.equal(lineage.isSeed("acme/models/processes/map.board"), true);
  assert.equal(lineage.isSeed("acme/models/processes/old.md"), false);
  assert.equal(lineage.isSeed("acme/models/processes/gone.md"), false);
  assert.equal(lineage.isSeed("acme/models/processes/kept.md"), false, "a row its file already holds is left as it is");
  assert.equal(lineage.isSeed("acme/models/processes/draft.md"), false);
  assert.equal(marker(dir), undefined, "the restore went through: no marker");
});

test("a fresh clone: a room outside the models folder or behind a symlink stays in live.db and waits for a commit that lets it in", async () => {
  const victim = mkdtempSync(join(tmpdir(), "designiq-victim-"));
  writeFileSync(join(victim, "m.md"), "VICTIM ORIGINAL");
  writeFileSync(join(victim, "link.md"), "VICTIM LINKED");
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/sub/m.md": "m v1",
    "processes/order.md": "v1",
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/processes/sub/m.md", textState("ATTACKER CONTENT"));
  lineage.save("acme/models/processes/link.md", textState("ATTACKER CONTENT"));
  lineage.save("acme/models/docs/notes.md", textState("outside the models folder"));
  lineage.save("acme/models/processes/order.md", textState("v1 with an unreleased edit"));
  // a writer of the repo pushes processes/sub as a link out of the checkout, and a
  // model file that is a link
  rmSync(join(upstream, "processes/sub"), { recursive: true });
  symlinkSync(victim, join(upstream, "processes/sub"));
  symlinkSync(join(victim, "link.md"), join(upstream, "processes/link.md"));
  push("links");

  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const dir = await ensure(wm);
  assert.equal(
    readFileSync(join(victim, "m.md"), "utf8"),
    "VICTIM ORIGINAL",
    "nothing written through the folder link",
  );
  assert.equal(readFileSync(join(victim, "link.md"), "utf8"), "VICTIM LINKED");
  assert.equal(existsSync(join(dir, "docs")), false, "nothing written outside the models folder");
  assert.equal(readFileSync(join(dir, "processes/order.md"), "utf8"), "v1 with an unreleased edit", "the rest goes on");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["processes/order.md"]);
  assert.deepEqual(
    lineage.editedRooms("acme/models/").sort(),
    [
      "acme/models/docs/notes.md",
      "acme/models/processes/link.md",
      "acme/models/processes/order.md",
      "acme/models/processes/sub/m.md",
    ],
    "refused rows stay in live.db as they are",
  );
  assert.deepEqual(
    marker(dir),
    { retry: ["acme/models/docs/notes.md", "acme/models/processes/link.md", "acme/models/processes/sub/m.md"] },
    "and on the retry list: a later commit may let them in",
  );

  // main widens the models folder to the root: after the next fetch docs/notes.md
  // goes back before anything reads the new tree; the links still keep theirs out
  writeFileSync(join(upstream, "designiq.yml"), "models: .\n");
  push("models at the root");
  const next = make();
  await ensure(next);
  assert.equal(readFileSync(join(dir, "docs/notes.md"), "utf8"), "outside the models folder");
  assert.equal(readFileSync(join(victim, "m.md"), "utf8"), "VICTIM ORIGINAL");
  assert.equal(readFileSync(join(victim, "link.md"), "utf8"), "VICTIM LINKED");
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/link.md", "acme/models/processes/sub/m.md"] });
});

/** the catch-up's hook as server.ts wires it: each followed path's lineage takes the file in */
const following = (lineage: LineageStore, followed: string[]): WorkspaceHooks => ({
  onReconciled: (r, paths) => {
    for (const path of paths) {
      followed.push(path);
      lineage.markFileAuthoritative(roomName(r.fullName, path));
    }
  },
});

test("a fresh clone without a usable designiq.yml: the edits wait, and the fetch that fixes it brings them back flagged", async () => {
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/a.md": "a v1",
    "processes/b.md": "b v1",
    "docs/guide.md": "guide v1",
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/processes/a.md", textState("a v1\nunreleased edit U"));
  lineage.save("acme/models/processes/b.md", textState("b v1\nunreleased edit"));
  lineage.save("acme/models/docs/guide.md", textState("guide v1\nunreleased edit, outside the models folder"));
  // after the backup a colleague's change merges, and designiq.yml is broken right then
  writeFileSync(join(upstream, "processes/a.md"), "a v2 merged by a colleague");
  writeFileSync(join(upstream, "designiq.yml"), "models: [broken\n");
  push("a colleague's merge, a broken designiq.yml");
  const followed: string[] = [];
  const { make, ensure } = host(
    origins,
    { lineage, registry: registryOf("acme/models") },
    following(lineage, followed),
  );
  const dir = await ensure(make());
  assert.equal(readFileSync(join(dir, "processes/a.md"), "utf8"), "a v2 merged by a colleague");
  assert.deepEqual(await make().conflicts(repo("acme/models")), []);
  assert.deepEqual(
    marker(dir),
    { retry: ["acme/models/docs/guide.md", "acme/models/processes/a.md", "acme/models/processes/b.md"] },
    "every room waits for a usable designiq.yml",
  );

  // main fixes designiq.yml with the models at the root, and changes b.md and the
  // guide in the same push: the catch-up takes them, but leaves their lineages to
  // the restore, which runs right after it, before anything reads the new tree
  writeFileSync(join(upstream, "designiq.yml"), "models: .\n");
  writeFileSync(join(upstream, "processes/b.md"), "b v2 merged");
  writeFileSync(join(upstream, "docs/guide.md"), "guide v2 merged");
  push("designiq.yml fixed");
  const wm = make(); // the next fetch is due
  await ensure(wm);
  const read = (path: string) => readFileSync(join(dir, path), "utf8");
  assert.equal(read("processes/a.md"), "a v1\nunreleased edit U");
  assert.equal(read("processes/b.md"), "b v1\nunreleased edit");
  assert.equal(read("docs/guide.md"), "guide v1\nunreleased edit, outside the models folder");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["docs/guide.md", "processes/a.md", "processes/b.md"]);
  assert.deepEqual(followed, ["designiq.yml"], "no lineage of a waiting room followed main's file");
  assert.equal(lineage.isSeed("acme/models/processes/b.md"), false);
  assert.equal(marker(dir), undefined);
});

test("Load latest while a restore waits: no edit it discards, and the reset that lets the rooms in brings them back flagged", async () => {
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/a.md": "a v1",
    "processes/c.md": "c v1",
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/processes/a.md", textState("a v1\nunreleased edit"));
  writeFileSync(join(upstream, "designiq.yml"), "models: [broken\n");
  push("a broken designiq.yml");
  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const dir = await ensure(wm);
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/a.md"] });
  // an edit of this tree, which the reset discards
  writeFileSync(join(dir, "processes/c.md"), "c v1, edited here");

  writeFileSync(join(upstream, "designiq.yml"), "models: processes\n");
  writeFileSync(join(upstream, "processes/a.md"), "a v2 merged");
  push("designiq.yml fixed, a.md changed");
  const previous = process.env.LIVE_GIT_URL_OVERRIDE;
  process.env.LIVE_GIT_URL_OVERRIDE = origins;
  let changed: string[];
  try {
    ({ changed } = await wm.resetToDefault(repo("acme/models")));
  } finally {
    if (previous === undefined) delete process.env.LIVE_GIT_URL_OVERRIDE;
    else process.env.LIVE_GIT_URL_OVERRIDE = previous;
  }
  assert.deepEqual(changed.sort(), ["designiq.yml", "processes/c.md"], "a.md's lineage is the restore's");
  assert.equal(readFileSync(join(dir, "processes/c.md"), "utf8"), "c v1");
  assert.equal(readFileSync(join(dir, "processes/a.md"), "utf8"), "a v1\nunreleased edit");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["processes/a.md"]);
  assert.equal(marker(dir), undefined);
});

test("a fresh clone whose models folder is gone: a room outside the folder waits, a new one inside it goes back unflagged", async () => {
  // main names a models folder it no longer has (deleted with its last model)
  const { origins } = origin({ "designiq.yml": "models: models\n", "README.md": "readme" });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/docs/notes.md", textState("outside the models folder"));
  lineage.save("acme/models/models/order.md", textState("an unreleased model"));
  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const dir = await ensure(wm);
  assert.equal(existsSync(join(dir, "docs")), false, "nothing written outside the models folder");
  assert.equal(readFileSync(join(dir, "models/order.md"), "utf8"), "an unreleased model");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), [], "main never had models/order.md");
  assert.equal(lineage.isSeed("acme/models/docs/notes.md"), false, "the refused row stays in live.db as it is");
  assert.deepEqual(marker(dir), { retry: ["acme/models/docs/notes.md"] });
});

/** console.log while `run` runs, the lines it wrote */
async function logOf<T>(run: () => Promise<T>): Promise<{ value: T; logged: string[] }> {
  const logged: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => void logged.push(args.join(" "));
  try {
    return { value: await run(), logged };
  } finally {
    console.log = log;
  }
}

test("a fresh clone: a version main had at a path it moved since stays in live.db, not a second file beside main's (review of #440, M11)", async () => {
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/order.md": "v1",
    "processes/notes.md": "n1",
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  // stored before the backup: a released version of order.md, an edit of notes.md
  lineage.save("acme/models/processes/order.md", textState("v1"));
  lineage.save("acme/models/processes/notes.md", textState("n1 with an unreleased edit"));
  // after the backup, main moves order.md into a folder (a move keeps the id)
  mkdirSync(join(upstream, "processes", "sales"), { recursive: true });
  renameSync(join(upstream, "processes/order.md"), join(upstream, "processes/sales/order.md"));
  push("moved after the backup");

  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const { value: dir, logged } = await logOf(() => ensure(wm));
  const conflicts = await wm.conflicts(repo("acme/models"));
  assert.equal(existsSync(join(dir, "processes/order.md")), false, "no second order.md beside main's");
  assert.equal(readFileSync(join(dir, "processes/sales/order.md"), "utf8"), "v1", "main's moved model as main has it");
  assert.equal(readFileSync(join(dir, "processes/notes.md"), "utf8"), "n1 with an unreleased edit", "the others go on");
  assert.deepEqual(conflicts, ["processes/notes.md"]);
  assert.ok(
    logged.some((line) =>
      line.includes(
        "acme/models/processes/order.md: not restored into the fresh checkout, left in live.db: main had this text here and has this markdown model at processes/sales/order.md now",
      ),
    ),
    logged.join("\n"),
  );
  assert.equal(lineage.isSeed("acme/models/processes/order.md"), false, "the row stays in live.db as it is");
  assert.equal(marker(dir), undefined, "skipped for good, not tried again");
});

test("a fresh clone: an unreleased edit of a model whose id main has at another path goes back flagged, both files in the tree (review of M11's restore)", async () => {
  const { origins, upstream, push } = origin({
    "designiq.yml": "models: processes\n",
    "processes/order.md": "v1",
    "processes/invoice.md": "i1",
  });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  // (a) main moves order.md after the backup, and the room holds an edit main never had
  lineage.save("acme/models/processes/order.md", textState("v1 with an unreleased edit"));
  // (b) moved inside designIQ and edited, unreleased: the row moved along, main still has the old path
  lineage.save("acme/models/processes/billing/invoice.md", textState("i1 moved and edited here"));
  // (c) a new model whose id main gains in another folder through git
  lineage.save("acme/models/processes/offer.md", textState("a new offer, never released"));
  mkdirSync(join(upstream, "processes", "sales"), { recursive: true });
  renameSync(join(upstream, "processes/order.md"), join(upstream, "processes/sales/order.md"));
  writeFileSync(join(upstream, "processes/sales/offer.md"), "main's own offer");
  push("moved and added after the backup");

  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const { value: dir, logged } = await logOf(() => ensure(wm));
  const conflicts = await wm.conflicts(repo("acme/models"));
  const read = (path: string) => readFileSync(join(dir, path), "utf8");
  // every edit is in the tree, beside main's file of the same id
  assert.equal(read("processes/order.md"), "v1 with an unreleased edit");
  assert.equal(read("processes/sales/order.md"), "v1");
  assert.equal(read("processes/billing/invoice.md"), "i1 moved and edited here");
  assert.equal(read("processes/invoice.md"), "i1");
  assert.equal(read("processes/offer.md"), "a new offer, never released");
  assert.equal(read("processes/sales/offer.md"), "main's own offer");
  // and flagged: the release refuses each until someone decides
  assert.deepEqual(conflicts.toSorted(), ["processes/billing/invoice.md", "processes/offer.md", "processes/order.md"]);
  const line = logged.find((l) => l.includes("under the same id at another path"));
  assert.ok(line, logged.join("\n"));
  assert.match(line, /processes\/order\.md \(main: processes\/sales\/order\.md\)/);
  assert.match(line, /processes\/billing\/invoice\.md \(main: processes\/invoice\.md\)/);
  assert.match(line, /processes\/offer\.md \(main: processes\/sales\/offer\.md\)/);
  assert.ok(!logged.some((l) => l.includes("left in live.db: main had this text")), "none of them is refused");
  assert.equal(marker(dir), undefined);
});

test("a fresh clone: the rows of a repository whose name extends this one are left to it", async () => {
  // models at the root: acme/models/nested/processes/x.md would be a path of acme/models
  const { origins } = origin({ "designiq.yml": "models: .\n", "order.md": "v1" });
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/nested/processes/x.md", textState("the nested project's edit"));
  lineage.save("acme/models/order.md", textState("v1 with an unreleased edit"));
  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models", "acme/models/nested") });
  const wm = make();
  const dir = await ensure(wm);
  assert.equal(existsSync(join(dir, "nested")), false, "the nested repository's row is not written here");
  assert.equal(readFileSync(join(dir, "order.md"), "utf8"), "v1 with an unreleased edit");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["order.md"]);
  assert.equal(lineage.isSeed("acme/models/nested/processes/x.md"), false, "and stays in live.db as it is");
});

test("a fresh clone: a room that fails is tried again, the others go on; a room open in a live session waits", async () => {
  const { origins } = origin({ "designiq.yml": "models: processes\n", "processes/a.md": "a1", "processes/b.md": "b1" });
  const store = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  store.save("acme/models/processes/a.md", textState("a1 with an unreleased edit"));
  store.save("acme/models/processes/b.md", textState("b1 with an unreleased edit"));
  let failures = 1;
  const lineage = {
    editedRooms: (prefix: string) => store.editedRooms(prefix),
    load: (room: string) => {
      if (room.endsWith("/b.md") && failures-- > 0) throw new Error("database is locked");
      return store.load(room);
    },
    markFileAuthoritative: (room: string) => store.markFileAuthoritative(room),
    drop: (room: string) => store.drop(room),
  };
  let live: string[] = [];
  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") }, { livePaths: () => live });
  const dir = await ensure(make());
  assert.equal(readFileSync(join(dir, "processes/a.md"), "utf8"), "a1 with an unreleased edit");
  assert.equal(readFileSync(join(dir, "processes/b.md"), "utf8"), "b1", "b.md failed: not written yet");
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/b.md"] });

  // the next start: b.md is open in a live session, so it waits
  live = ["processes/b.md"];
  await ensure(make());
  assert.equal(readFileSync(join(dir, "processes/b.md"), "utf8"), "b1");
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/b.md"] });
  // its lineage was resumed as it is and wrote itself over main's file
  writeFileSync(join(dir, "processes/b.md"), "b1 with an unreleased edit");

  // once it is closed, the retry flags it all the same
  live = [];
  const wm = make();
  await ensure(wm);
  assert.equal(readFileSync(join(dir, "processes/b.md"), "utf8"), "b1 with an unreleased edit");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["processes/a.md", "processes/b.md"]);
  assert.equal(marker(dir), undefined);
});

test("a fresh clone whose restore failed as a whole: the ensure fails, the next one runs the restore again", async () => {
  const { origins } = origin({ "designiq.yml": "models: processes\n", "processes/a.md": "a1" });
  const store = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  store.save("acme/models/processes/a.md", textState("a1 with an unreleased edit"));
  let failures = 1;
  const lineage = {
    editedRooms: (prefix: string) => {
      if (failures-- > 0) throw new Error("database is locked");
      return store.editedRooms(prefix);
    },
    load: (room: string) => store.load(room),
    markFileAuthoritative: (room: string) => store.markFileAuthoritative(room),
    drop: (room: string) => store.drop(room),
  };
  const { data, make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  // what a host killed mid-clone left beside the checkout
  mkdirSync(join(data, "workspaces", ".partial", "acme", "models", ".git"), { recursive: true });
  const wm = make();
  await assert.rejects(ensure(wm), /database is locked/);
  const dir = join(data, "workspaces", "acme", "models");
  assert.equal(existsSync(join(dir, ".git")), true, "the clone is in place");
  assert.deepEqual(marker(dir), {}, "with the whole restore still to run");
  assert.equal(readFileSync(join(dir, "processes/a.md"), "utf8"), "a1");

  // the next ensure (no fetch yet: the throttle) runs it before anything reads the tree
  await ensure(wm);
  assert.equal(readFileSync(join(dir, "processes/a.md"), "utf8"), "a1 with an unreleased edit");
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["processes/a.md"]);
  assert.equal(marker(dir), undefined);
  assert.equal(existsSync(join(data, "workspaces", ".partial")), false, "no clone left beside it, nor its folders");
});

test("restoreUnreleased: a path goes onto the conflict list before its file is written, also where the write fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-checkout-"));
  writeFileSync(join(dir, "designiq.yml"), "models: processes\n");
  mkdirSync(join(dir, "processes"));
  writeFileSync(join(dir, "processes", "a.md"), "a1");
  writeFileSync(join(dir, "processes", "ro"), "a file where the row needs a folder");
  const store = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  store.save("acme/models/processes/a.md", textState("a1 with an unreleased edit"));
  store.save("acme/models/processes/ro/b.md", textState("b, never released"));
  const flagged: Array<{ path: string; onDisk: string | undefined }> = [];
  const checkout: FreshCheckout = {
    dir,
    onDefault: async () => ({ known: true, present: true, current: false, version: false }),
    flag: async (path) => {
      const onDisk = existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : undefined;
      flagged.push({ path, onDisk });
    },
  };
  const outcome = await restoreUnreleased(
    { lineage: store, registry: registryOf("acme/models"), contentConfig: loadContentConfig, codecOf: () => undefined },
    repo("acme/models"),
    checkout,
  );
  assert.deepEqual(flagged, [
    { path: "processes/a.md", onDisk: "a1" },
    { path: "processes/ro/b.md", onDisk: undefined },
  ]);
  assert.deepEqual(outcome, { restored: ["processes/a.md"], pending: ["acme/models/processes/ro/b.md"] });
  assert.equal(readFileSync(join(dir, "processes", "a.md"), "utf8"), "a1 with an unreleased edit");
});

test("a fresh clone where a room's folder is a file: flagged, tried again, and the catch-up's pruning still runs", async () => {
  const { origins, upstream, push } = origin({ "designiq.yml": "models: processes\n", "processes/ro/b.md": "b v1" });
  rmSync(join(upstream, "processes/ro"), { recursive: true });
  writeFileSync(join(upstream, "processes/ro"), "a file named like the folder");
  push("the folder is a file now");
  const lineage = new LineageStore(new DatabaseSync(":memory:"), "acme/models");
  lineage.save("acme/models/processes/ro/b.md", textState("b, never released"));
  const { make, ensure } = host(origins, { lineage, registry: registryOf("acme/models") });
  const wm = make();
  const dir = await ensure(wm);
  assert.deepEqual(await wm.conflicts(repo("acme/models")), ["processes/ro/b.md"], "flagged before the write failed");
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/ro/b.md"] });
  // the conflict list's pruning reads processes/ro/b.md, whose folder is a file:
  // not there, as on main, so the flag heals instead of failing every catch-up
  await wm.reconcile(repo("acme/models"));
  assert.deepEqual(await wm.conflicts(repo("acme/models")), []);
  assert.deepEqual(marker(dir), { retry: ["acme/models/processes/ro/b.md"] }, "still to be put back");
});
