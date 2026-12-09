/**
 * Which build a designIQ local server is (src/domain/build.ts): whereami names the
 * commit a bundle was built from, in a line of its own and in its structured content
 * (`server.build`), so two builds of one version can be told apart. The build writes
 * that commit into the bundle (scripts/build-files.ts buildStamp, a constant
 * scripts/build-mcpb.ts defines): the first seven hex digits of `git rev-parse HEAD`,
 * "-dirty" when a tracked file differed from it, "unknown" where it had no git (a
 * tarball). Run from source (node src/server.ts, the npm package) there is no build:
 * whereami says so and the server runs no git, since it runs on the user's content
 * folder, where git is no requirement. The built bundle's own whereami is held to
 * HEAD's commit in test/mcpb-smoke.test.ts and test/plugin-zip-smoke.test.ts.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { type BpmnEngineRunner, InlineRunner } from "@designiq/model-engines";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { buildStamp } from "../scripts/build-files.ts";
import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { buildFacts } from "../src/domain/build.ts";
import type { RuntimeFacts } from "../src/mcp/context.ts";
import { createLocalServer } from "../src/mcp/create-server.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";
import { type Recorded, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

interface Where {
  readonly text: string;
  readonly structured: Record<string, unknown>;
}

/** whereami of designIQ local in this process, its runtime facts with `build` */
async function whereami(build: RuntimeFacts["build"]): Promise<Where> {
  const engine: BpmnEngineRunner = { run: () => Promise.reject(new Error("no BPMN engine in this test")) };
  const repo = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "A") }));
  const { server } = createLocalServer({
    kind: "plugin",
    version: "0.0.0-test",
    env: { designiqRoot: repo, cwd: tempDir("designiq-cwd-"), home: tempDir("designiq-home-") },
    probe: fsFolderProbe,
    store: new FileContentStore(),
    repoInit: fsRepoInit,
    importSource: fsImportSource(),
    engines: { bpmn: engine, runner: new InlineRunner({}) },
    log: () => undefined,
    runtime: {
      pid: 1,
      node: "v24.0.0",
      platform: "test",
      startedAt: "2026-12-09T00:00:00.000Z",
      kindSource: "test",
      envNames: [],
      build,
    },
  });
  const client = new Client({ name: "designiq-build-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    const r = await client.callTool({ name: "whereami", arguments: {} });
    assert.notEqual(r.isError, true, "whereami answered");
    const content = (r.content ?? []) as Array<{ text?: string }>;
    return {
      text: content.map((c) => c.text ?? "").join("\n"),
      structured: (r.structuredContent ?? {}) as Record<string, unknown>,
    };
  } finally {
    await client.close();
  }
}

const FIRST =
  "designIQ local 0.0.0-test, kind plugin (test), pid 1, node v24.0.0, test, started 2026-12-09T00:00:00.000Z";
const lines = (w: Where): string[] => w.text.split("\n");
const server = (w: Where): Record<string, unknown> => w.structured.server as Record<string, unknown>;

test("a bundle: whereami names the commit it was built from, in its second line and in server.build", async () => {
  const w = await whereami({ from: "bundle", commit: "1a2b3c4", dirty: false });
  assert.equal(lines(w)[0], FIRST, "the first line stays as it was");
  assert.equal(lines(w)[1], "build: commit 1a2b3c4", "the build line");
  assert.deepEqual(server(w).build, { from: "bundle", commit: "1a2b3c4", dirty: false }, "server.build");
  assert.equal(server(w).version, "0.0.0-test", "the version stays where it was");
  assert.match(lines(w)[2] ?? "", /^client: /, "the client line follows");
});

test("a bundle built with uncommitted changes to tracked files: whereami says so", async () => {
  const w = await whereami({ from: "bundle", commit: "1a2b3c4", dirty: true });
  assert.equal(lines(w)[0], FIRST);
  assert.equal(lines(w)[1], "build: commit 1a2b3c4, with uncommitted changes to tracked files");
  assert.deepEqual(server(w).build, { from: "bundle", commit: "1a2b3c4", dirty: true });
});

test("a bundle built with no git checkout of designIQ (a tarball): whereami says the commit is unknown", async () => {
  const w = await whereami({ from: "bundle", commit: null });
  assert.equal(lines(w)[0], FIRST);
  // not "without git": git may have been there, for another repository or refusing the folder
  assert.equal(lines(w)[1], "build: commit unknown (no git checkout of designIQ at build time)");
  assert.deepEqual(server(w).build, { from: "bundle", commit: null });
});

test("run from source: whereami says so plainly, with no commit", async () => {
  const w = await whereami({ from: "source", commit: null });
  assert.equal(lines(w)[0], FIRST);
  assert.equal(lines(w)[1], "build: from source (no build commit)");
  assert.deepEqual(server(w).build, { from: "source", commit: null });
});

test("node src/server.ts: whereami says it runs from source, and the server ran no git", async () => {
  const repo = realpathSync.native(makeRepo({ "processes/a.bpmn": bpmnProcess("a", "A") }));
  const recorded: Recorded[] = [];
  // the only git on the PATH is one that leaves a mark and fails: a git the server ran,
  // with a shell or without, leaves the mark, whatever the server made of its failure
  const bin = tempDir("designiq-fake-git-");
  const mark = join(bin, "git-ran");
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$@" >> '${mark}'\nexit 128\n`, { mode: 0o755 });
  const s = await Session.open("from source", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: repo, PATH: bin } });
  try {
    const where = await s.call("whereami");
    assert.equal(where.isError, false, "whereami answered");
    assert.equal(where.text.split("\n")[1], "build: from source (no build commit)");
    assert.deepEqual((where.structured?.server as Record<string, unknown>).build, { from: "source", commit: null });
  } finally {
    await s.close();
  }
  assert.equal(existsSync(mark), false, `the server ran git: ${existsSync(mark) ? readFileSync(mark, "utf8") : ""}`);
});

// ── the stamp: what the build writes into the bundle, and how the server reads it ──

test("the server reads the stamp: a commit, a commit with -dirty, unknown, none (from source)", () => {
  assert.deepEqual(buildFacts(undefined), { from: "source", commit: null }, "no stamp: run from source");
  assert.deepEqual(buildFacts("1a2b3c4"), { from: "bundle", commit: "1a2b3c4", dirty: false });
  assert.deepEqual(buildFacts("1a2b3c4-dirty"), { from: "bundle", commit: "1a2b3c4", dirty: true });
  assert.deepEqual(buildFacts("unknown"), { from: "bundle", commit: null }, "no git checkout at build time");
  for (const odd of ["", "HEAD", "1a2b3c", "1A2B3C4", "1a2b3c4-clean", "1a2b3c4 -dirty"]) {
    assert.deepEqual(buildFacts(odd), { from: "bundle", commit: null }, `${JSON.stringify(odd)}: no commit`);
  }
});

/** git in `cwd`, with no GIT_* of the shell running the tests and no global or system config */
function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const r = spawnSync(
    "git",
    ["-c", "user.name=designIQ test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8", env: { ...env, GIT_CONFIG_GLOBAL: "", GIT_CONFIG_NOSYSTEM: "1" } },
  );
  assert.equal(r.status, 0, `git ${args[0]}: ${r.stderr}`);
  return r.stdout;
}

/** a checkout like the monorepo's: apps/local/package.json committed, below `top` */
function checkout(top = tempDir("designiq-build-git-")): { top: string; app: string; short: string } {
  const app = join(top, "apps/local");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "package.json"), "{}\n");
  git(top, "init", "-q");
  git(top, "add", ".");
  git(top, "commit", "-q", "-m", "one");
  return { top, app, short: git(top, "rev-parse", "HEAD").trim().slice(0, 7) };
}

test("the build stamps the first seven hex digits of HEAD, the same in a shallow clone and a full one", () => {
  const { top, app, short } = checkout();
  assert.match(short, /^[0-9a-f]{7}$/);
  assert.equal(buildStamp({ app }), short);
  // the release's checkout is a clone of depth 1
  const shallow = join(tempDir("designiq-build-shallow-"), "clone");
  git(top, "clone", "-q", "--depth", "1", pathToFileURL(top).href, shallow);
  assert.equal(buildStamp({ app: join(shallow, "apps/local") }), short, "a shallow clone");
});

test("a changed or staged tracked file stamps -dirty; an untracked file does not", () => {
  const { top, app, short } = checkout();
  writeFileSync(join(top, "notes.txt"), "untracked\n");
  assert.equal(buildStamp({ app }), short, "an untracked file: clean");
  writeFileSync(join(app, "package.json"), '{"changed":true}\n');
  assert.equal(buildStamp({ app }), `${short}-dirty`, "a changed tracked file");
  git(top, "add", "apps/local/package.json");
  assert.equal(buildStamp({ app }), `${short}-dirty`, "a staged change");
});

test("a git hook's environment (GIT_DIR, GIT_INDEX_FILE) names no other repository: the build stamps its own", () => {
  const { top, app, short } = checkout();
  const other = checkout();
  const names = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"] as const;
  const saved = names.map((k) => [k, process.env[k]] as const);
  const as = (env: Partial<Record<(typeof names)[number], string>>): string => {
    for (const k of names) delete process.env[k];
    Object.assign(process.env, env);
    try {
      return buildStamp({ app });
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
  // a hook runs at the top of the work tree with GIT_DIR=.git, which apps/local lacks
  assert.equal(as({ GIT_DIR: ".git", GIT_INDEX_FILE: ".git/index" }), short, "a hook's relative GIT_DIR");
  assert.equal(as({ GIT_DIR: join(top, ".git") }), short, "this checkout's GIT_DIR, without GIT_WORK_TREE");
  assert.equal(
    as({ GIT_DIR: join(other.top, ".git"), GIT_WORK_TREE: other.top }),
    short,
    "another repository's GIT_DIR and GIT_WORK_TREE",
  );
});

test("with no git checkout of designIQ the build still stamps, unknown: a tarball, another repository's, no git", () => {
  const tarball = join(tempDir("designiq-build-tarball-"), "apps/local");
  mkdirSync(tarball, { recursive: true });
  writeFileSync(join(tarball, "package.json"), "{}\n");
  assert.equal(buildStamp({ app: tarball }), "unknown", "a tarball: no checkout");

  // a tarball unpacked inside another repository: that repository's commit is not the build's
  const outer = checkout();
  const inside = join(outer.top, "vendor/design-iq/apps/local");
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, "package.json"), "{}\n");
  assert.equal(buildStamp({ app: inside }), "unknown", "apps/local of another repository");

  const { app } = checkout();
  assert.equal(buildStamp({ app, git: join(tempDir("designiq-no-git-"), "git") }), "unknown", "no git to run");
});
