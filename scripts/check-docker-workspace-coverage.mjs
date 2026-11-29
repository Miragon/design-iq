#!/usr/bin/env node
/**
 * Guard for the ADR-0003 Docker checklist ("images must COPY new packages").
 *
 * A missing COPY does not fail `docker build` — the pnpm symlink ships and
 * dangles, so the image boots into ERR_MODULE_NOT_FOUND (three prior hits:
 * live-client twice in 84ecac8 and a4c6564, and decisions, #87). CI now boots the
 * live-host image too (scripts/smoke-live-host-image.sh), on a pull request that
 * changes what goes into it and before release.yml pushes one. This check stays:
 * it covers the MCP image as well, takes no Docker, and names the missing COPY.
 *
 * For every image below: walk the app's workspace dependencies transitively
 * (dependencies + devDependencies — raw-.ts images import devDep workspace
 * packages at runtime too) and require each package to have BOTH
 *   - a build-stage `COPY <pkg>/package.json` (so pnpm install links it), and
 *   - a runtime-stage `COPY --from=build /app/<pkg>` (so the symlink resolves).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** image → the workspace package whose runtime deps the image must carry */
const IMAGES = [
  { dockerfile: "apps/live-host/Dockerfile", entry: "apps/live-host" },
  { dockerfile: "Dockerfile", entry: "packages/mcp" },
];

/** workspace package name → its directory (the published packages carry the
 *  @miragon scope, the private ones @designiq — so map by manifest, not by name) */
const WORKSPACE_DIRS = new Map(
  ["apps", "packages"].flatMap((group) =>
    readdirSync(join(ROOT, group), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) => {
        try {
          const { name } = JSON.parse(readFileSync(join(ROOT, group, e.name, "package.json"), "utf8"));
          return [[name, `${group}/${e.name}`]];
        } catch {
          return []; // no manifest — not a workspace package
        }
      }),
  ),
);
const workspaceDirOf = (name) => WORKSPACE_DIRS.get(name) ?? name;

function workspaceDeps(dir) {
  const manifest = JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8"));
  return Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
    .filter(([, version]) => String(version).startsWith("workspace:"))
    .map(([name]) => name);
}

function transitiveClosure(entry) {
  const seen = new Set();
  const queue = workspaceDeps(entry);
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    queue.push(...workspaceDeps(workspaceDirOf(name)));
  }
  return [...seen].map(workspaceDirOf);
}

let failed = false;
for (const { dockerfile, entry } of IMAGES) {
  const content = readFileSync(join(ROOT, dockerfile), "utf8");
  for (const pkg of transitiveClosure(entry)) {
    const missing = [];
    if (!content.includes(`COPY ${pkg}/package.json`)) missing.push(`build-stage \`COPY ${pkg}/package.json\``);
    if (!content.includes(`COPY --from=build /app/${pkg}`))
      missing.push(`runtime-stage \`COPY --from=build /app/${pkg}\``);
    if (missing.length > 0) {
      failed = true;
      console.error(`[ERROR] ${dockerfile}: ${entry} needs ${pkg}, but the image misses its ${missing.join(" and ")}`);
    }
  }
}
if (failed) {
  console.error("A dangling workspace symlink does not fail `docker build` — the image dies at boot (see #87).");
  process.exit(1);
}
console.log("docker workspace coverage: ok");
