/**
 * The content-repo contract (content.ts) — designiq.yml parsing + .bpmn discovery,
 * the shared definition of "what is a process" that the Live Host, MCP and
 * validator all trust. The "degrade, never crash" contract and the path
 * normalization are pinned here (the canonical copy; live-host re-exports it).
 */
import assert from "node:assert/strict";
import fs, { mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join, sep } from "node:path";
import { mock, test } from "node:test";

import {
  CONTENT_CONFIG_FILE,
  CONTENT_CONFIG_FILES,
  CONTENT_CONFIG_NAMES,
  type ContentConfig,
  contentConfigConflict,
  discoverModels,
  discoverProcesses,
  hasContentConfig,
  legacyContentConfigFile,
  loadContentConfig,
  modelFileRefusal,
  modelsFolderRefusal,
  notAContentRepoReason,
  realInsideRefusal,
  resolveContentConfigFile,
  scanModels,
  walkTree,
} from "../content.ts";
import { tempDir } from "./temp-dir.ts";

const ws = (): string => tempDir("designiq-content-");
/** models and processes always name the same folder (the legacy alias) */
const cfg = (folder: string): ContentConfig => ({ models: folder, processes: folder });

test("loadContentConfig: reads the models folder from designiq.yml", () => {
  const w = ws();
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "models: processes\n");
  assert.deepEqual(loadContentConfig(w), cfg("processes"));
});

test("loadContentConfig: no contract file → undefined (not a content repo)", () => {
  assert.equal(loadContentConfig(ws()), undefined);
});

test("loadContentConfig: normalizes equivalent spellings", () => {
  const w = ws();
  for (const [input, expected] of [
    ["./processes", "processes"],
    ["a//b", "a/b"],
    ["p/.", "p"],
    ["processes/", "processes"],
    [".", "."],
    ["", undefined],
  ] as const) {
    writeFileSync(join(w, CONTENT_CONFIG_FILE), `models: "${input}"\n`);
    assert.deepEqual(loadContentConfig(w)?.processes, expected, `input '${input}'`);
  }
});

test("loadContentConfig: rejects absolute paths, traversal, ill-typed, unparseable", () => {
  const w = ws();
  for (const bad of ["/etc", "../up", "a/../../b"]) {
    writeFileSync(join(w, CONTENT_CONFIG_FILE), `models: "${bad}"\n`);
    assert.equal(loadContentConfig(w), undefined, `'${bad}'`);
  }
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "models: [1,2]\n");
  assert.equal(loadContentConfig(w), undefined, "not a string");
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "models: [unclosed\n");
  assert.equal(loadContentConfig(w), undefined, "parse error");
});

test("discoverProcesses: every .bpmn recursively, id = stem, sorted by path", async () => {
  const w = ws();
  mkdirSync(join(w, "processes", "sub"), { recursive: true });
  writeFileSync(join(w, "processes", "order.bpmn"), "<b/>");
  writeFileSync(join(w, "processes", "sub", "credit.bpmn"), "<b/>");
  writeFileSync(join(w, "processes", "notes.md"), "x");
  assert.deepEqual(await discoverProcesses(w, cfg("processes")), [
    { id: "order", path: "processes/order.bpmn" },
    { id: "credit", path: "processes/sub/credit.bpmn" },
  ]);
});

test("discoverProcesses: '.' root, skips dot-dirs + node_modules", async () => {
  const w = ws();
  writeFileSync(join(w, "root.bpmn"), "<b/>");
  mkdirSync(join(w, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(w, "node_modules", "pkg", "dep.bpmn"), "<b/>");
  mkdirSync(join(w, ".hidden"), { recursive: true });
  writeFileSync(join(w, ".hidden", "s.bpmn"), "<b/>");
  assert.deepEqual(await discoverProcesses(w, cfg(".")), [{ id: "root", path: "root.bpmn" }]);
});

test("discoverProcesses: missing folder or a config naming a FILE degrades to []", async () => {
  const w = ws();
  assert.deepEqual(await discoverProcesses(w, cfg("nope")), []);
  writeFileSync(join(w, "afile.bpmn"), "<b/>");
  assert.deepEqual(await discoverProcesses(w, cfg("afile.bpmn")), []);
});

test("discoverProcesses: a duplicate file stem keeps the first (sorted)", async () => {
  const w = ws();
  mkdirSync(join(w, "processes", "a"), { recursive: true });
  mkdirSync(join(w, "processes", "b"), { recursive: true });
  writeFileSync(join(w, "processes", "a", "order.bpmn"), "<b/>");
  writeFileSync(join(w, "processes", "b", "order.bpmn"), "<b/>");
  assert.deepEqual(await discoverProcesses(w, cfg("processes")), [{ id: "order", path: "processes/a/order.bpmn" }]);
});

test("loadContentConfig: `models:` is the new key, `processes:` stays a full alias", () => {
  const w = ws();
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "processes: processes\n");
  assert.deepEqual(loadContentConfig(w), cfg("processes"));
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "models: models\n");
  assert.deepEqual(loadContentConfig(w), cfg("models"));
  // both keys present: models wins (the canonical spelling)
  writeFileSync(join(w, CONTENT_CONFIG_FILE), "models: models\nprocesses: legacy\n");
  assert.deepEqual(loadContentConfig(w), cfg("models"));
});

// ── the contract file's two names (CONTENT_CONFIG_FILES) ────────────────────

test("content config: the names in precedence order — designiq.yml first, and documented", () => {
  assert.deepEqual([...CONTENT_CONFIG_FILES], ["designiq.yml", "bpmiq.yml"]); // legacy-name-ok: pins the legacy name
  // the name every writer creates is the one read first
  assert.equal(CONTENT_CONFIG_FILE, "designiq.yml");
  assert.equal(CONTENT_CONFIG_FILE, CONTENT_CONFIG_FILES[0]);
  const w = ws();
  assert.equal(resolveContentConfigFile(w), undefined);
  assert.equal(hasContentConfig(w), false);
  assert.equal(contentConfigConflict(w), undefined);
  assert.equal(legacyContentConfigFile(w), undefined);
});

test("content config: messages name the documented file AND the legacy one", () => {
  assert.equal(CONTENT_CONFIG_NAMES, "designiq.yml (or legacy bpmiq.yml)"); // legacy-name-ok: pins the legacy wording
  assert.equal(
    notAContentRepoReason("acme/models"),
    "acme/models has no usable designiq.yml (or legacy bpmiq.yml) at its root — not a content repo", // legacy-name-ok: pins the legacy wording
  );
});

test("legacyContentConfigFile: set exactly when the legacy file is the one in use", () => {
  const w = ws();
  writeFileSync(join(w, "bpmiq.yml"), "processes: processes\n"); // legacy-name-ok: pins the legacy path
  assert.equal(legacyContentConfigFile(w), "bpmiq.yml"); // legacy-name-ok: pins the legacy path
  // a folder squatting on the documented name does not make the repo "renamed"
  mkdirSync(join(w, "designiq.yml"));
  assert.equal(legacyContentConfigFile(w), "bpmiq.yml"); // legacy-name-ok: pins the legacy path
  // both FILES (agreeing or not): designiq.yml is read — nothing to nudge
  const both = ws();
  writeFileSync(join(both, "designiq.yml"), "models: processes\n");
  writeFileSync(join(both, "bpmiq.yml"), "processes: processes\n"); // legacy-name-ok: pins the legacy path
  assert.equal(legacyContentConfigFile(both), undefined);
  const documented = ws();
  writeFileSync(join(documented, "designiq.yml"), "models: processes\n");
  assert.equal(legacyContentConfigFile(documented), undefined);
});

test("content config: the legacy name alone stays a content repo, unchanged", () => {
  const w = ws();
  writeFileSync(join(w, "bpmiq.yml"), "processes: processes\n"); // legacy-name-ok: pins the legacy path
  assert.equal(resolveContentConfigFile(w), "bpmiq.yml"); // legacy-name-ok: pins the legacy path
  assert.equal(hasContentConfig(w), true);
  assert.deepEqual(loadContentConfig(w), cfg("processes"));
  assert.equal(contentConfigConflict(w), undefined, "one file can not disagree with itself");
});

test("content config: designiq.yml alone is a content repo", () => {
  const w = ws();
  writeFileSync(join(w, "designiq.yml"), "models: models\n");
  assert.equal(resolveContentConfigFile(w), "designiq.yml");
  assert.equal(hasContentConfig(w), true);
  assert.deepEqual(loadContentConfig(w), cfg("models"));
  assert.equal(contentConfigConflict(w), undefined);
  // the legacy key is an alias in this file too — the name changed, not the format
  writeFileSync(join(w, "designiq.yml"), "processes: legacy\n");
  assert.deepEqual(loadContentConfig(w), cfg("legacy"));
});

test("content config: both names agreeing — designiq.yml is read, nothing reported", () => {
  const w = ws();
  writeFileSync(join(w, "designiq.yml"), "models: models\n");
  // another SPELLING of the same folder under the legacy key still agrees
  writeFileSync(join(w, "bpmiq.yml"), "processes: ./models/\n"); // legacy-name-ok: pins the legacy path
  assert.equal(resolveContentConfigFile(w), "designiq.yml");
  assert.deepEqual(loadContentConfig(w), cfg("models"));
  assert.equal(contentConfigConflict(w), undefined);
});

test("content config: both names disagreeing — designiq.yml wins, the conflict is reported", () => {
  const w = ws();
  writeFileSync(join(w, "designiq.yml"), "models: new\n");
  writeFileSync(join(w, "bpmiq.yml"), "processes: old\n"); // legacy-name-ok: pins the legacy path
  assert.deepEqual(loadContentConfig(w), cfg("new"));
  assert.deepEqual(contentConfigConflict(w), {
    used: "designiq.yml",
    ignored: "bpmiq.yml", // legacy-name-ok: pins the legacy path
    usedFolder: "new",
    ignoredFolder: "old",
  });
  // an unusable legacy file next to a valid designiq.yml is a disagreement too
  writeFileSync(join(w, "bpmiq.yml"), "processes: [unclosed\n"); // legacy-name-ok: pins the legacy path
  assert.deepEqual(loadContentConfig(w), cfg("new"));
  assert.deepEqual(contentConfigConflict(w), {
    used: "designiq.yml",
    ignored: "bpmiq.yml", // legacy-name-ok: pins the legacy path
    usedFolder: "new",
    ignoredFolder: undefined,
  });
});

test("content config: an unusable designiq.yml NEVER falls back to the valid legacy file", () => {
  const w = ws();
  writeFileSync(join(w, "bpmiq.yml"), "processes: processes\n"); // legacy-name-ok: pins the legacy path
  // freshly created/empty, mid-edit, ill-typed, escaping — selection is by
  // existence only, so none of them may hand the folder to the other file
  for (const broken of ["", "models: [unclosed\n", "models: [1,2]\n", 'models: "../up"\n']) {
    writeFileSync(join(w, "designiq.yml"), broken);
    assert.equal(resolveContentConfigFile(w), "designiq.yml", `'${broken}'`);
    assert.equal(hasContentConfig(w), true, `'${broken}'`);
    assert.equal(loadContentConfig(w), undefined, `'${broken}'`);
    assert.deepEqual(
      contentConfigConflict(w),
      {
        used: "designiq.yml",
        ignored: "bpmiq.yml", // legacy-name-ok: pins the legacy path
        usedFolder: undefined,
        ignoredFolder: "processes",
      },
      `'${broken}'`,
    );
  }
  // both unusable: nothing to prefer — simply not a content repo, no conflict
  writeFileSync(join(w, "bpmiq.yml"), "processes: [1,2]\n"); // legacy-name-ok: pins the legacy path
  assert.equal(loadContentConfig(w), undefined);
  assert.equal(contentConfigConflict(w), undefined);
});

test("content config: a FOLDER carrying a contract name is not the contract file", () => {
  const w = ws();
  writeFileSync(join(w, "bpmiq.yml"), "models: .\n"); // legacy-name-ok: pins the legacy path
  // models at the root: anyone may create a folder there, under any name
  mkdirSync(join(w, "designiq.yml"));
  assert.equal(resolveContentConfigFile(w), "bpmiq.yml"); // legacy-name-ok: pins the legacy path
  assert.deepEqual(loadContentConfig(w), cfg("."));
  assert.equal(contentConfigConflict(w), undefined);
  // and a root with nothing but such a folder is no content repo at all
  const bare = ws();
  mkdirSync(join(bare, "designiq.yml"));
  assert.equal(hasContentConfig(bare), false);
});

test("discoverModels: every registry notation, id = modelStem, per-notation namespaces", async () => {
  const w = ws();
  mkdirSync(join(w, "models", "sub"), { recursive: true });
  writeFileSync(join(w, "models", "order.bpmn"), "<b/>");
  // same stem, different notation — BOTH survive (separate namespaces)
  writeFileSync(join(w, "models", "order.dmn"), "<d/>");
  writeFileSync(join(w, "models", "tea-shop.owm"), "component Tea [0.5, 0.5]");
  writeFileSync(join(w, "models", "teams.tt"), "{}");
  writeFileSync(join(w, "models", "checkout.storm"), "title Checkout");
  // compound extension: the id is the FULL-extension stem
  writeFileSync(join(w, "models", "sub", "supply.vc.json"), "{}");
  writeFileSync(join(w, "models", "landscape.cm.json"), "{}");
  // markdown IS a registered notation (epic #118 step 3) — docs are models
  writeFileSync(join(w, "models", "notes.md"), "x");
  // not a registered notation — invisible to discovery: the decision tests,
  // and a standalone diagram (withdrawn in 5.5, a diagram is a fence in a .md)
  writeFileSync(join(w, "models", "cases.tests.yaml"), "cases: []");
  writeFileSync(join(w, "models", "flow.mmd"), "flowchart LR");
  writeFileSync(join(w, "models", "sub", "states.mermaid"), "stateDiagram-v2");
  assert.deepEqual(await discoverModels(w, cfg("models")), [
    { id: "checkout", path: "models/checkout.storm", notation: "event-storming" },
    { id: "landscape", path: "models/landscape.cm.json", notation: "context-map" },
    { id: "notes", path: "models/notes.md", notation: "markdown" },
    { id: "order", path: "models/order.bpmn", notation: "bpmn" },
    { id: "order", path: "models/order.dmn", notation: "dmn" },
    { id: "supply", path: "models/sub/supply.vc.json", notation: "value-chain" },
    { id: "tea-shop", path: "models/tea-shop.owm", notation: "wardley" },
    { id: "teams", path: "models/teams.tt", notation: "team-topology" },
  ]);
});

test("discoverModels: a models folder that links out of the checkout or into .git lists nothing (review H1, H18, L63)", async () => {
  // a checkout next to another repository's, and the host's file system around both
  const parent = tempDir("designiq-links-");
  const w = join(parent, "acme", "models");
  const other = join(parent, "acme", "other", "processes");
  mkdirSync(join(w, "inside"), { recursive: true });
  mkdirSync(join(w, ".git", "hooks"), { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "secret.md"), "another repository's model");
  writeFileSync(join(w, "inside", "order.bpmn"), "<b/>");
  writeFileSync(join(w, ".git", "hooks", "notes.md"), "a file in .git");
  symlinkSync(other, join(w, "out"));
  // a folder of the host that exists on every platform (Windows has no /usr): the one the running node is in
  symlinkSync(dirname(process.execPath), join(w, "host"));
  symlinkSync(join(w, ".git", "hooks"), join(w, "git"));
  symlinkSync("inside", join(w, "alias"));
  for (const folder of ["out", "host", "git"]) {
    assert.deepEqual(await discoverModels(w, cfg(folder)), [], folder);
    assert.ok(modelsFolderRefusal(w, folder), folder);
  }
  assert.match(modelsFolderRefusal(w, "out") ?? "", /leaves the repository/);
  assert.match(modelsFolderRefusal(w, "git") ?? "", /leads into \.git/);
  // a link to a folder of the same checkout is a models folder like any other
  assert.equal(modelsFolderRefusal(w, "alias"), undefined);
  assert.deepEqual(await discoverModels(w, cfg("alias")), [
    { id: "order", path: "alias/order.bpmn", notation: "bpmn" },
  ]);
  // so is the checkout itself and a folder that does not exist yet
  assert.equal(modelsFolderRefusal(w, "."), undefined);
  assert.equal(modelsFolderRefusal(w, "missing"), undefined);
});

test("discoverModels: no linked folder below the models folder is entered, no linked file listed, a link loop ends (review of H1)", async () => {
  const parent = tempDir("designiq-nested-");
  const w = join(parent, "acme", "models");
  const other = join(parent, "acme", "other", "processes");
  mkdirSync(join(w, "processes", "sub"), { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "payroll-secret.bpmn"), "<b/>");
  writeFileSync(join(w, "processes", "order.bpmn"), "<b/>");
  writeFileSync(join(w, "processes", "sub", "credit.dmn"), "<d/>");
  symlinkSync(other, join(w, "processes", "linked"));
  // two links back to the folder itself: readdir's recursive mode on Node 26 walks these without end
  symlinkSync(".", join(w, "processes", "a"));
  symlinkSync(".", join(w, "processes", "b"));
  symlinkSync("order.bpmn", join(w, "processes", "alias.bpmn"));
  assert.deepEqual(await discoverModels(w, cfg("processes")), [
    { id: "order", path: "processes/order.bpmn", notation: "bpmn" },
    { id: "credit", path: "processes/sub/credit.dmn", notation: "dmn" },
  ]);
  assert.deepEqual(await walkTree(join(w, "processes")), { files: ["order.bpmn", "sub/credit.dmn"], folders: ["sub"] });
});

test("discoverModels: a duplicate stem is skipped per notation, not globally", async () => {
  const w = ws();
  mkdirSync(join(w, "models", "a"), { recursive: true });
  mkdirSync(join(w, "models", "b"), { recursive: true });
  writeFileSync(join(w, "models", "a", "order.bpmn"), "<b/>");
  writeFileSync(join(w, "models", "b", "order.bpmn"), "<b/>");
  writeFileSync(join(w, "models", "b", "order.dmn"), "<d/>");
  assert.deepEqual(await discoverModels(w, cfg("models")), [
    { id: "order", path: "models/a/order.bpmn", notation: "bpmn" },
    { id: "order", path: "models/b/order.dmn", notation: "dmn" },
  ]);
});

test("scanModels: a duplicate stem comes back with the file listed instead, and nothing reaches stdout (review M11)", async () => {
  const w = ws();
  mkdirSync(join(w, "models", "hr"), { recursive: true });
  mkdirSync(join(w, "models", "sales"), { recursive: true });
  writeFileSync(join(w, "models", "hr", "onboarding.bpmn"), "<b/>");
  writeFileSync(join(w, "models", "sales", "onboarding.bpmn"), "<b/>");
  writeFileSync(join(w, "models", "sales", "onboarding.dmn"), "<d/>");
  const outside = tempDir("designiq-outside-");
  symlinkSync(outside, join(w, "linked"));
  // the MCP server speaks JSON-RPC on stdout: a library line there breaks its clients
  // (the test runner's own protocol shares this process's stdout, so the console is what is watched)
  const written: string[] = [];
  const { log, info } = console;
  console.log = console.info = (...args: unknown[]) => void written.push(args.join(" "));
  try {
    assert.deepEqual(await scanModels(w, cfg("models")), {
      models: [
        { id: "onboarding", path: "models/hr/onboarding.bpmn", notation: "bpmn" },
        { id: "onboarding", path: "models/sales/onboarding.dmn", notation: "dmn" },
      ],
      duplicates: [
        { path: "models/sales/onboarding.bpmn", notation: "bpmn", id: "onboarding", kept: "models/hr/onboarding.bpmn" },
      ],
    });
    assert.deepEqual(await scanModels(w, cfg("linked")), {
      models: [],
      duplicates: [],
      refused: "leaves the repository through a symlink",
    });
    await discoverModels(w, cfg("models"));
    await discoverModels(w, cfg("linked"));
  } finally {
    console.log = log;
    console.info = info;
  }
  assert.deepEqual(written, []);
});

// ── the symlink guards of a model file and of a write (moved from the Live Host) ──

/** a content repo with a .git folder beside its models folder */
function contentRepo(): string {
  const ws = tempDir("designiq-guard-");
  mkdirSync(join(ws, "processes"), { recursive: true });
  mkdirSync(join(ws, ".git"), { recursive: true });
  writeFileSync(join(ws, ".git", "config"), "[core]\n");
  writeFileSync(join(ws, CONTENT_CONFIG_FILE), "processes: processes\n");
  return ws;
}

test("modelFileRefusal: a regular model file passes; a symlink, a folder, a way out of the models folder or into .git does not", () => {
  const ws = contentRepo();
  const at = (path: string, models = "processes") => modelFileRefusal(join(ws, path), ws, models);
  writeFileSync(join(ws, "processes", "order.bpmn"), "<bpmn/>");
  assert.equal(at("processes/order.bpmn"), undefined);
  // a file not there (a write-through recreating it) is judged by the folder it would land in
  assert.equal(at("processes/gone.bpmn"), undefined);
  assert.equal(at("processes/new/gone.bpmn"), undefined);
  // the model file itself is no symlink: not even to a model beside it, nor a dangling one
  symlinkSync("order.bpmn", join(ws, "processes", "alias.bpmn"));
  assert.equal(at("processes/alias.bpmn"), "is a symlink");
  symlinkSync("../.git/hooks/pre-commit", join(ws, "processes", "hook.md"));
  assert.equal(at("processes/hook.md"), "is a symlink");
  mkdirSync(join(ws, "processes", "folder.bpmn"));
  assert.equal(at("processes/folder.bpmn"), "is not a regular file");
  // a folder link out of the models folder, still inside the workspace
  mkdirSync(join(ws, "docs"));
  writeFileSync(join(ws, "docs", "readme.md"), "# Readme\n");
  symlinkSync("../docs", join(ws, "processes", "docs"));
  assert.equal(at("processes/docs/readme.md"), "leaves the models folder through a symlink");
  assert.equal(at("processes/docs/new.md"), "leaves the models folder through a symlink", "nor a file created there");
  // a folder link out of the workspace
  const outside = tempDir("designiq-guard-out-");
  writeFileSync(join(outside, "host.md"), "# Host\n");
  symlinkSync(outside, join(ws, "processes", "out"));
  assert.equal(at("processes/out/host.md"), "leaves the workspace through a symlink");
  // models at the root ("."): the models folder is the workspace, .git still is no part of it
  writeFileSync(join(ws, ".git", "notes.md"), "# Notes\n");
  symlinkSync(".git", join(ws, "meta"));
  assert.equal(at("meta/notes.md", "."), "leads into .git through a symlink");
  assert.equal(at("processes/order.bpmn", "."), undefined);
  // a file where a folder should be, and a link loop on the way: no such model (the callers' 404), never a raw errno
  writeFileSync(join(ws, "processes", "plain.md"), "# Plain\n");
  assert.equal(at("processes/plain.md/inner.md"), undefined);
  symlinkSync("loop", join(ws, "processes", "loop"));
  assert.equal(at("processes/loop/inner.md"), undefined);
  assert.equal(at("processes/loop"), "is a symlink");
});

test("modelFileRefusal canonicalizes with the realpath it is given; without one, node:fs's realpathSync as before", () => {
  const ws = contentRepo();
  const file = join(ws, "processes", "order.bpmn");
  writeFileSync(file, "<bpmn/>");
  // designIQ local passes the native realpath, which spells a path as the volume does (letter case, Windows' 8.3
  // names), as its path gate does: a models folder written "Processes" for a folder named "processes" then still
  // holds its files on Windows, where the JS realpath keeps the caller's spelling
  const asked: string[] = [];
  const realpath = (path: string): string => {
    asked.push(path);
    return realpathSync.native(path);
  };
  assert.equal(modelFileRefusal(file, ws, "processes", { realpath }), undefined);
  assert.deepEqual(asked, [file, ws, join(ws, "processes")], "the file, the workspace, the models folder");
  // the Live Host passes none: the same three calls of realpathSync, the one it always made
  const calls = mock.method(fs, "realpathSync"); // a spy: the original runs
  syncBuiltinESMExports();
  try {
    assert.equal(modelFileRefusal(file, ws, "processes"), undefined);
    assert.deepEqual(
      calls.mock.calls.map((c) => c.arguments[0]),
      [file, ws, join(ws, "processes")],
    );
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
});

test("modelFileRefusal: a file renamed between its check and its canonicalization is judged by the folder it was in, never a raw ENOENT", () => {
  const ws = contentRepo();
  const file = join(ws, "processes", "order.bpmn");
  writeFileSync(file, "<bpmn/>");
  // a rename runs in libuv's thread pool while the guard runs on the main thread: the store of a room a
  // rename retired (collab.ts writeThrough) found the file there, and it was gone when it was canonicalized.
  // The store threw ENOENT instead of finding its room retired, and the room stayed loaded for good
  const goneOn =
    (path: string, then: () => void) =>
    (asked: string): string => {
      if (asked === path) then();
      return realpathSync(asked);
    };
  const renamed = goneOn(file, () => renameSync(file, join(ws, "processes", "shipping.bpmn")));
  assert.equal(modelFileRefusal(file, ws, "processes", { realpath: renamed }), undefined);
  // the folder it was in still answers for it: one that is a link out of the workspace refuses
  const outside = tempDir("designiq-guard-out-");
  symlinkSync(outside, join(ws, "processes", "out"));
  const linked = join(ws, "processes", "out", "host.bpmn");
  writeFileSync(linked, "<bpmn/>");
  const deleted = goneOn(linked, () => rmSync(linked));
  assert.equal(
    modelFileRefusal(linked, ws, "processes", { realpath: deleted }),
    "leaves the workspace through a symlink",
  );
  // any other failure of the canonicalization is thrown as before
  const denied = (asked: string): string => {
    if (asked === join(ws, "processes", "shipping.bpmn")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return realpathSync(asked);
  };
  assert.throws(() => modelFileRefusal(join(ws, "processes", "shipping.bpmn"), ws, "processes", { realpath: denied }), {
    code: "EACCES",
  });
  // a path still there is never judged by a folder above it, whatever realpath says: it and the kernel can
  // disagree for good (a link into another mount namespace, /proc/<pid>/cwd), and the read follows the link
  const elsewhere = join(ws, "processes", "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "x.bpmn"), "<bpmn/>");
  const unresolvable = (asked: string): string => {
    if (asked.startsWith(elsewhere)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return realpathSync(asked);
  };
  assert.throws(() => modelFileRefusal(join(elsewhere, "x.bpmn"), ws, "processes", { realpath: unresolvable }), {
    code: "ENOENT",
  });
});

test("modelFileRefusal: a models folder deleted between its check and its canonicalization holds nothing, never a raw ENOENT", () => {
  const ws = contentRepo();
  const models = join(ws, "processes");
  const file = join(models, "order.bpmn");
  writeFileSync(file, "<bpmn/>");
  const realpath = (asked: string): string => {
    if (asked === models) rmSync(models, { recursive: true });
    return realpathSync(asked);
  };
  assert.equal(modelFileRefusal(file, ws, "processes", { realpath }), undefined);
});

test("modelFileRefusal: a root that is not there (a drive gone on Windows) throws, it is no endless loop", () => {
  const exists = mock.method(fs, "existsSync", () => false);
  syncBuiltinESMExports();
  const realpath = (asked: string): string => {
    throw Object.assign(new Error(`ENOENT: ${asked}`), { code: "ENOENT" });
  };
  try {
    const gone = join(sep, "gone");
    assert.throws(() => modelFileRefusal(join(gone, "processes", "order.bpmn"), gone, "processes", { realpath }), {
      code: "ENOENT",
    });
  } finally {
    exists.mock.restore();
    syncBuiltinESMExports();
  }
});

test("realInsideRefusal: a folder deleted between its check and its canonicalization is judged by the one it was in, never a raw ENOENT", () => {
  const ws = contentRepo();
  const folder = join(ws, "processes", "new");
  mkdirSync(folder);
  const original = fs.realpathSync;
  const calls = mock.method(fs, "realpathSync", (path: string) => {
    if (path === folder) rmSync(folder, { recursive: true });
    return original(path);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(realInsideRefusal(join(folder, "order.bpmn"), ws), undefined);
    assert.deepEqual(
      calls.mock.calls.map((c) => c.arguments[0]),
      [folder, join(ws, "processes"), ws],
      "the folder, gone; the one it was in; the workspace",
    );
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
});

test("modelsFolderRefusal canonicalizes with the realpath it is given; without one, node:fs's realpathSync as before", () => {
  const ws = contentRepo();
  // on Windows the JS realpath keeps a junction's stored spelling (".GIT"), the native one the volume's (".git"):
  // designIQ local passes the native one, so a models folder that is a junction into .git is refused there too
  mkdirSync(join(ws, ".git", "hooks"), { recursive: true });
  mkdirSync(join(ws, "junction"));
  const asked: string[] = [];
  const realpath = (path: string): string => {
    asked.push(path);
    return path === join(ws, "junction") ? join(realpathSync.native(ws), ".git", "hooks") : realpathSync.native(path);
  };
  assert.equal(modelsFolderRefusal(ws, "junction", { realpath }), "leads into .git through a symlink");
  assert.deepEqual(asked, [ws, join(ws, "junction")], "the root, then the models folder");
  // the Live Host passes none: the same two calls of realpathSync, the ones it always made
  const calls = mock.method(fs, "realpathSync"); // a spy: the original runs
  syncBuiltinESMExports();
  try {
    assert.equal(modelsFolderRefusal(ws, "processes"), undefined);
    assert.deepEqual(
      calls.mock.calls.map((c) => c.arguments[0]),
      [ws, join(ws, "processes")],
    );
  } finally {
    calls.mock.restore();
    syncBuiltinESMExports();
  }
});

test("realInsideRefusal: a write lands where its nearest existing folder is; a link out of the workspace or into .git is refused", () => {
  const ws = contentRepo();
  // inside: an existing folder, and a path not there yet, judged by its nearest existing ancestor
  assert.equal(realInsideRefusal(join(ws, "processes"), ws), undefined);
  assert.equal(realInsideRefusal(join(ws, "processes", "new", "deeper", "order.bpmn"), ws), undefined);
  assert.equal(realInsideRefusal(ws, ws), undefined, "the workspace itself");
  // a folder link inside the workspace is fine
  mkdirSync(join(ws, "docs"));
  symlinkSync("../docs", join(ws, "processes", "docs"));
  assert.equal(realInsideRefusal(join(ws, "processes", "docs", "new.md"), ws), undefined);
  // a folder link out of the workspace, probed through a file not there yet
  const outside = tempDir("designiq-guard-out-");
  symlinkSync(outside, join(ws, "processes", "out"));
  assert.equal(realInsideRefusal(join(ws, "processes", "out", "new", "x.bpmn"), ws), "escapes the workspace");
  // a folder link into the checkout's own .git
  symlinkSync("../.git", join(ws, "processes", "meta"));
  assert.equal(realInsideRefusal(join(ws, "processes", "meta", "hooks", "pre-commit"), ws), "leads into .git");
  // a sibling whose name starts with the workspace's is outside it, not inside
  const parent = tempDir("designiq-guard-parent-");
  mkdirSync(join(parent, "ws"));
  mkdirSync(join(parent, "ws-sibling"));
  assert.equal(realInsideRefusal(join(parent, "ws-sibling", "x.bpmn"), join(parent, "ws")), "escapes the workspace");
});
