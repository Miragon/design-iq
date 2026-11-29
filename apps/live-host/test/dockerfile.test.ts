/**
 * The live-host image runs unprivileged (#3). Its runtime stage ends on a numeric USER,
 * the only kind Kubernetes' runAsNonRoot can verify, and hands /data to that uid:gid,
 * so a fresh named volume, which takes its owner from the image, is writable. git trusts
 * every checkout, since a bind mount or an older image's clones can belong to another uid.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseAllDocuments } from "yaml";

const dockerfile = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "Dockerfile"), "utf8");
const runtimeStage = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));

test("the runtime stage runs as a numeric non-root uid:gid, after its last RUN", () => {
  const users = [...runtimeStage.matchAll(/^USER\s+(.+?)\s*$/gm)].map((match) => match[1]);
  assert.equal(users.length, 1, `one USER in the runtime stage, found ${users.length}`);
  assert.match(users[0] ?? "", /^[1-9]\d*:\d+$/);
  assert.ok(runtimeStage.lastIndexOf("\nUSER ") > runtimeStage.lastIndexOf("\nRUN "));
});

test("the runtime stage hands /data to the uid:gid it runs as", () => {
  const user = /^USER\s+(\S+)/m.exec(runtimeStage)?.[1] ?? "<no USER>";
  assert.ok(runtimeStage.includes(`chown ${user} /data`), `chown ${user} /data`);
  assert.match(runtimeStage, /^ENV .*LIVE_DATA_DIR=\/data/m);
});

test("the runtime stage lets git work in checkouts that are not its user's", () => {
  const trust = runtimeStage.indexOf("\nRUN git config --system --add safe.directory '*'\n");
  assert.ok(trust > 0, "git config --system --add safe.directory '*' in the runtime stage");
  assert.ok(trust < runtimeStage.lastIndexOf("\nUSER "), "set as root, before USER");
});

// ── what the image builds from (both images of the repository) ───────────────
//
// Nothing unpinned runs in a build: the base image is named by digest (a tag can be moved under
// us; Dependabot raises the digest with the tag), and pnpm is installed at exactly the version
// package.json names. It used to be `corepack@latest`, plus a root preinstall `npx only-allow
// pnpm` that fetched the latest only-allow at every install, outside the lockfile; whatever
// they did to node_modules went into the published image.

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const repoFile = (path: string): string => readFileSync(join(REPO, path), "utf8");
const IMAGES = ["apps/live-host/Dockerfile", "Dockerfile"];
const rootManifest = JSON.parse(repoFile("package.json")) as {
  packageManager: string;
  devEngines?: { packageManager?: { name: string; version: string; onFail?: string } };
  scripts: Record<string, string>;
};
const [pmName, pmVersion] = rootManifest.packageManager.split("@") as [string, string];

test("every stage of both images builds FROM a base image pinned by digest, one digest per image", () => {
  for (const path of IMAGES) {
    const froms = [...repoFile(path).matchAll(/^FROM\s+(\S+)/gm)].map((match) => match[1]!);
    assert.ok(froms.length >= 2, `${path}: a build and a runtime stage`);
    for (const from of froms) assert.match(from, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/, `${path}: FROM ${from}`);
    assert.equal(new Set(froms).size, 1, `${path}: both stages on the same base`);
  }
});

test("both images install pnpm at exactly the version of package.json's packageManager, the runtime none", () => {
  assert.equal(pmName, "pnpm");
  for (const path of IMAGES) {
    const dockerfile = repoFile(path);
    const [buildStage, ...rest] = dockerfile.split(/^FROM\s/m).slice(1);
    const installs = [...dockerfile.matchAll(/^RUN .*\b(npm|corepack)\b.*$/gm)].map((match) => match[0]);
    assert.deepEqual(installs, [`RUN npm install --global pnpm@${pmVersion}`], path);
    assert.ok(buildStage!.includes(installs[0]!), `${path}: in the build stage`);
    for (const stage of rest) assert.doesNotMatch(stage, /\b(corepack|pnpm@|npm install)\b/, `${path}: runtime stage`);
    assert.doesNotMatch(dockerfile, /@latest\b/, path);
  }
});

test("no install runs code from outside the lockfile: no root preinstall, and npm is refused by devEngines", () => {
  assert.equal(rootManifest.scripts.preinstall, undefined);
  assert.deepEqual(rootManifest.devEngines?.packageManager, { name: "pnpm", version: pmVersion, onFail: "error" });
  // pnpm keeps its own integrity in the lockfile once devEngines names it (pnpm-lock.yaml's
  // first document); it refuses a packageManager field that disagrees with devEngines
  const envLockfile = parseAllDocuments(repoFile("pnpm-lock.yaml"))[0]!.toJS() as {
    importers: { ".": { packageManagerDependencies?: Record<string, { version: string }> } };
  };
  assert.equal(envLockfile.importers["."].packageManagerDependencies?.pnpm?.version, pmVersion);
});

test("npm refuses to install the workspace (devEngines.packageManager, onFail error)", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-devengines-"));
  try {
    writeFileSync(join(dir, "package.json"), repoFile("package.json"));
    const npm = spawnSync("npm", ["install", "--dry-run", "--offline", "--ignore-scripts", "--logs-max=0"], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
        npm_config_cache: join(dir, ".npm"),
      },
    });
    assert.notEqual(npm.status, 0, npm.stdout);
    assert.match(npm.stderr, /EBADDEVENGINES/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
