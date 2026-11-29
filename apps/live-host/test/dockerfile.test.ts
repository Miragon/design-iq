/**
 * The live-host image runs unprivileged (#3). Its runtime stage ends on a numeric USER,
 * the only kind Kubernetes' runAsNonRoot can verify, and hands /data to that uid:gid,
 * so a fresh named volume, which takes its owner from the image, is writable. git trusts
 * every checkout, since a bind mount or an older image's clones can belong to another uid.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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
// us; Dependabot raises the digest with the tag), the Dockerfile frontend is the one built into
// the BuildKit that runs the build (release.yml pins that BuildKit by digest), and pnpm is
// installed at exactly the version package.json names. It used to be `corepack@latest`, plus a
// root preinstall `npx only-allow pnpm` that fetched the latest only-allow at every install,
// outside the lockfile; whatever they did to node_modules went into the published image.

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const repoFile = (path: string): string => readFileSync(join(REPO, path), "utf8");
const IMAGES = ["apps/live-host/Dockerfile", "Dockerfile"];
const rootManifest = JSON.parse(repoFile("package.json")) as {
  packageManager: string;
  scripts: Record<string, string>;
};
const [pmName, pmVersion] = rootManifest.packageManager.split("@") as [string, string];

test("every stage of both images builds FROM a base image pinned by digest, one digest per image, or an earlier stage", () => {
  for (const path of IMAGES) {
    const stages: string[] = [];
    const bases: string[] = [];
    for (const [, from, name] of repoFile(path).matchAll(/^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/gim)) {
      if (!stages.includes(from!)) {
        assert.match(from!, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/, `${path}: FROM ${from}`);
        bases.push(from!);
      }
      if (name) stages.push(name);
    }
    assert.ok(bases.length >= 2, `${path}: a build and a runtime stage on the base image`);
    assert.equal(new Set(bases).size, 1, `${path}: every stage on the same base`);
  }
});

test("both images build with the Dockerfile frontend of the BuildKit that runs them, not one pulled by tag", () => {
  // `# syntax=docker/dockerfile:1` makes BuildKit resolve that tag on every build and run whatever
  // image it names as the frontend, in the job that pushes and attests the release
  for (const path of IMAGES)
    for (const [directive, frontend = ""] of repoFile(path).matchAll(/^#\s*syntax\s*=\s*(\S*)/gim))
      assert.match(frontend, /^[^@\s]+@sha256:[0-9a-f]{64}$/, `${path}: ${directive} (drop it, or pin it by digest)`);
  // the build argument that names a frontend just the same
  for (const path of [".github/workflows/release.yml", ".github/workflows/validate.yml"])
    assert.doesNotMatch(repoFile(path), /BUILDKIT_SYNTAX/, path);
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

// ── pnpm only, and npm still runs ────────────────────────────────────────────
//
// The root preinstall refuses every package manager but pnpm with a line of node and nothing it
// fetches. It is no devEngines.packageManager with onFail error: npm checks devEngines on every
// command, so that refused npx and npm exec in the whole monorepo too, the skills' `npx
// @miragon/design-iq-validator` in process-documentation/, the Chromium checks' `npx -p
// playwright` (apps/web/README.md) and the Playwright MCP server of .claude/settings.json.

const preinstall = rootManifest.scripts.preinstall ?? "<no preinstall>";

/** npm as a developer starts it: none of the npm_* variables of the pnpm that runs this test */
function npm(bin: "npm" | "npx", args: string[], cwd: string, cache: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)));
  return spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...env,
      PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
      npm_config_cache: cache,
      npm_config_logs_max: "0",
      npm_config_update_notifier: "false",
    },
  });
}

test("the root preinstall runs a line of node and fetches nothing", () => {
  assert.match(preinstall, /^node -e "[^"]+"$/);
  assert.doesNotMatch(preinstall, /\b(npx|dlx|exec|require|import)\b/);
});

test("the root preinstall lets pnpm through and refuses npm, yarn and bun", () => {
  const guard = (agent: string | undefined) => {
    const { npm_config_user_agent: _, ...env } = process.env;
    return spawnSync("sh", ["-c", preinstall], {
      encoding: "utf8",
      env: agent === undefined ? env : { ...env, npm_config_user_agent: agent },
    });
  };
  assert.equal(guard(`pnpm/${pmVersion} npm/? node/v26.0.0 linux x64`).status, 0);
  // pnpm install --frozen-lockfile (CI, both images) runs the root's scripts without a user
  // agent; every other package manager names itself in it
  assert.equal(guard(undefined).status, 0);
  for (const agent of [
    "npm/11.6.2 node/v26.0.0 linux x64 workspaces/false",
    "yarn/1.22.22 npm/? node/v26.0.0",
    "bun/1.3.0",
  ]) {
    const run = guard(agent);
    assert.equal(run.status, 1, agent);
    assert.match(run.stderr, /designIQ installs with pnpm only/, agent);
  }
});

test("npm install refuses the workspace", () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-only-pnpm-"));
  try {
    // the root manifest without its dependencies: npm then has nothing to fetch before the preinstall
    const { devDependencies: _, ...manifest } = JSON.parse(repoFile("package.json")) as Record<string, unknown>;
    writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
    const run = npm("npm", ["install", "--offline", "--no-audit", "--no-fund"], dir, join(dir, ".npm"));
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stderr, /designIQ installs with pnpm only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("npx and npm still run in the monorepo, in process-documentation/ where the skills run the validator", () => {
  const cache = mkdtempSync(join(tmpdir(), "designiq-npx-"));
  try {
    const where = join(REPO, "process-documentation");
    const npx = npm(
      "npx",
      ["--offline", "--yes", "--", "node", "-e", "process.stdout.write(process.cwd())"],
      where,
      cache,
    );
    assert.equal(npx.status, 0, npx.stderr);
    assert.equal(npx.stdout, realpathSync(where));
    const name = npm("npm", ["pkg", "get", "name"], where, cache);
    assert.equal(name.status, 0, name.stderr);
    assert.equal(name.stdout.trim(), '"designiq"');
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

// ── what the live-host image holds (review M21, M40, M49) ────────────────────
//
// The runtime used to copy the build stage's whole node_modules: every dependency of the
// monorepo, dev tools included (Vite, Playwright, ESLint, TypeScript, Monaco, Mermaid, 1 GB of
// 1016 packages), and apps/live-host/test, in an image of 1.83 GB. Scanners (Trivy, Grype)
// report what those tools carry, which held up security reviews of an image that never runs
// them. Now the Live Host's production dependencies are installed in a stage of their own and
// are all the runtime takes of an install; the build stage gives it the web app's bundle alone.
// scripts/smoke-live-host-image.sh checks the built image for the same.

const stagesOf = (dockerfile: string) =>
  dockerfile
    .split(/^(?=FROM\s)/m)
    .filter((stage) => stage.startsWith("FROM"))
    .map((stage) => ({ name: /^FROM\s+\S+(?:\s+AS\s+(\S+))?/i.exec(stage)?.[1], text: stage }));

test("the runtime stage takes the production install and, of the build, the web app's bundle alone", () => {
  const copies = [...runtimeStage.matchAll(/^COPY\s+--from=(\S+)\s+(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(copies.sort(), ["build /app/apps/web/dist", "runtime-deps /app"]);
  // every other COPY takes a package's sources from the build context, which holds no node_modules
  for (const [line] of runtimeStage.matchAll(/^COPY\s+(?!--from=).*$/gm))
    assert.match(line, /^COPY (apps|packages)\/[\w-]+ \.\/(apps|packages)\/[\w-]+$/, line);
});

test("the runtime's dependencies are the production install of the Live Host, which runs no script", () => {
  const deps = stagesOf(dockerfile).find((stage) => stage.name === "runtime-deps");
  assert.ok(deps, "a stage runtime-deps");
  const installs = [...deps.text.matchAll(/^RUN pnpm install (.*?)(?:\s+\\)?$/gm)].map((m) => m[1]);
  assert.deepEqual(installs, ['--frozen-lockfile --prod --ignore-scripts --filter "@designiq/live-host..."']);
  // only manifests: no source, so nothing but what they name gets installed
  for (const [line] of deps.text.matchAll(/^COPY\s.*$/gm))
    assert.match(line, /^COPY ((apps|packages)\/[\w-]+\/package\.json \.\/(apps|packages)\/[\w-]+\/)$/, line);
  // the lockfile names every package of the monorepo, the dev tools too: a scanner reads it
  assert.match(deps.text, /&& rm -r pnpm-workspace\.yaml pnpm-lock\.yaml \.npmrc patches\n/);
});

test("the build context holds no node_modules and no tests", () => {
  const ignored = repoFile(".dockerignore").split("\n");
  for (const entry of ["**/node_modules", "**/test"]) assert.ok(ignored.includes(entry), entry);
});
