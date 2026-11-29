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
 * packages at runtime too) and require each package to have
 *   - a `COPY <pkg>/package.json` in the stage that installs (so pnpm links it), and
 *   - the package's sources in the runtime stage (so the symlink resolves).
 *
 * The live-host image installs the production dependencies alone, in a stage of
 * their own (`pnpm install --prod`, apps/live-host/Dockerfile): its runtime copies
 * the sources from the build context (`COPY <pkg> ./<pkg>`), and --prod links no
 * devDependency, so a workspace package a source imports from its devDependencies
 * (the validator its notations, which its npm package bundles) needs its link made
 * by hand: `ln -s <relative target> <pkg>/node_modules/<name>`. The MCP image
 * copies the whole install of its build stage (`COPY --from=build /app/<pkg>`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** image → the workspace package whose runtime deps the image must carry */
const IMAGES = [
  { dockerfile: "apps/live-host/Dockerfile", entry: "apps/live-host", prodInstall: true },
  { dockerfile: "Dockerfile", entry: "packages/mcp", prodInstall: false },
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

/** the workspace packages `dir` depends on: { name, dev } */
function workspaceDeps(dir) {
  const manifest = JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8"));
  const pick = (deps, dev) =>
    Object.entries(deps ?? {})
      .filter(([, version]) => String(version).startsWith("workspace:"))
      .map(([name]) => ({ name, dev }));
  return [...pick(manifest.dependencies, false), ...pick(manifest.devDependencies, true)];
}

/** the entry and every workspace package it reaches, with the devDependency edges among them */
function transitiveClosure(entry) {
  const seen = new Set([entry]);
  const devEdges = [];
  const queue = [entry];
  while (queue.length > 0) {
    const dir = queue.shift();
    for (const { name, dev } of workspaceDeps(dir)) {
      const target = workspaceDirOf(name);
      if (dev) devEdges.push({ from: dir, name, target });
      if (seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return { dirs: [...seen], devEdges };
}

/** the stages of a Dockerfile, each from its FROM line on */
const stagesOf = (content) => content.split(/^(?=FROM\s)/m).filter((s) => s.startsWith("FROM"));

let failed = false;
const report = (dockerfile, message) => {
  failed = true;
  console.error(`[ERROR] ${dockerfile}: ${message}`);
};
for (const { dockerfile, entry, prodInstall } of IMAGES) {
  const content = readFileSync(join(ROOT, dockerfile), "utf8");
  const stages = stagesOf(content);
  const runtime = stages.at(-1) ?? "";
  const { dirs, devEdges } = transitiveClosure(entry);
  if (prodInstall) {
    const install = stages.find((s) => /^RUN pnpm install\b.*--prod\b/m.test(s));
    if (!install) {
      report(dockerfile, "no stage runs `pnpm install --prod`");
      continue;
    }
    for (const pkg of dirs) {
      const missing = [];
      if (!install.includes(`COPY ${pkg}/package.json`))
        missing.push(`\`COPY ${pkg}/package.json\` where --prod installs`);
      if (!runtime.includes(`COPY ${pkg} ./${pkg}\n`)) missing.push(`runtime-stage \`COPY ${pkg} ./${pkg}\``);
      if (missing.length > 0)
        report(dockerfile, `${entry} needs ${pkg}, but the image misses its ${missing.join(" and ")}`);
    }
    for (const { from, name, target } of devEdges) {
      const link = join(from, "node_modules", name);
      const line = `ln -s ${relative(dirname(link), target)} ${link}`;
      if (!install.includes(line)) {
        report(dockerfile, `${from} imports ${name} from its devDependencies, which --prod does not link: \`${line}\``);
      }
    }
  } else {
    for (const pkg of dirs.filter((dir) => dir !== entry).concat(entry)) {
      const missing = [];
      if (!content.includes(`COPY ${pkg}/package.json`)) missing.push(`build-stage \`COPY ${pkg}/package.json\``);
      if (!content.includes(`COPY --from=build /app/${pkg}`))
        missing.push(`runtime-stage \`COPY --from=build /app/${pkg}\``);
      if (missing.length > 0)
        report(dockerfile, `${entry} needs ${pkg}, but the image misses its ${missing.join(" and ")}`);
    }
  }
}
if (failed) {
  console.error("A dangling workspace symlink does not fail `docker build` — the image dies at boot (see #87).");
  process.exit(1);
}
console.log("docker workspace coverage: ok");
