/**
 * The skills and docs ran `npx @miragon/design-iq-validator` without a version (review L53): each
 * run took whatever npm had last, so a validator with a new ERROR rule failed every content
 * repository at once, and no run could be repeated. Now every mention pins the major of this
 * release (`@5`), and release-please raises it with a major: the file is one of its extra-files
 * and the pin sits on a line its generic updater rewrites (an `x-release-please-major` marker on
 * the line, or a block between `x-release-please-start-major` and `x-release-please-end`).
 *
 * Why the major and not the exact version: release-please writes the new version into these files
 * in the release commit, which the plugin and the starter repository ship at once, while npm
 * publishes the package only after the reviewers of the environment npm approve
 * (publish-npm.yml). An exact pin would name an unpublished version until then, and every
 * skill's validation would fail on it. Within a major, a rule that fails what passed before is
 * a breaking change (packages/validator/README.md, Versions).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const REPO = resolve(import.meta.dirname, "../../..");
const { version } = JSON.parse(readFileSync(join(REPO, "packages/validator/package.json"), "utf8")) as {
  version: string;
};
const major = version.split(".")[0]!;
const config = JSON.parse(readFileSync(join(REPO, "release-please-config.json"), "utf8")) as {
  packages: { ".": { "extra-files": Array<string | { type: string; path: string }> } };
};
const generic = new Set(
  config.packages["."]["extra-files"].flatMap((f) =>
    typeof f === "string" ? [f] : f.type === "generic" ? [f.path] : [],
  ),
);

/** a record of how it was, never rewritten: an ADR, and the guide to the major it names */
const HISTORICAL = /^docs\/(adr\/|upgrading-to-\d+\.md$)/;
const tracked = spawnSync("git", ["ls-files", "*.md"], { cwd: REPO, encoding: "utf8" })
  .stdout.split("\n")
  .filter((path) => path !== "" && !HISTORICAL.test(path) && !/(^|\/)CHANGELOG\.md$/.test(path));
const mentioning = tracked.filter((path) =>
  readFileSync(join(REPO, path), "utf8").includes("npx @miragon/design-iq-validator"),
);

/** release-please's Generic updater (src/updaters/generic.ts), for a new version */
function releasePlease(content: string, next: string): string {
  const [nextMajor, nextMinor, nextPatch] = next.split(".");
  const scoped = (line: string, scope: string): string => {
    if (scope === "major") return line.replace(/\b\d+\b/, nextMajor!);
    if (scope === "minor") return line.replace(/\b\d+\b/, nextMinor!);
    if (scope === "patch") return line.replace(/\b\d+\b/, nextPatch!);
    return line.replace(/\d+\.\d+\.\d+(-[\w.]+)?(\+[-\w.]+)?/, next);
  };
  let block: string | undefined;
  return content
    .split(/\r?\n/)
    .map((line) => {
      const inline = /x-release-please-(major|minor|patch|version)/.exec(line);
      if (inline) return scoped(line, inline[1]!);
      if (block) {
        const out = scoped(line, block);
        if (/x-release-please-end/.test(line)) block = undefined;
        return out;
      }
      block = /x-release-please-start-(major|minor|patch|version)/.exec(line)?.[1];
      return line;
    })
    .join("\n");
}

test("the skills and the docs mention the validator", () => {
  // the list this test guards must not go empty by a rename
  assert.ok(mentioning.includes("process-documentation/.claude/skills/process-review/SKILL.md"), mentioning.join());
  assert.ok(mentioning.length >= 8, mentioning.join());
});

test("every npx of the validator pins the major of this release", () => {
  for (const path of mentioning) {
    const unpinned = [
      ...readFileSync(join(REPO, path), "utf8").matchAll(/npx @miragon\/design-iq-validator(@[\w.^~-]+)?/g),
    ]
      .filter((m) => m[1] !== `@${major}`)
      .map((m) => m[0]);
    assert.deepEqual(unpinned, [], `${path}: npx @miragon/design-iq-validator@${major}`);
  }
});

test("release-please raises every pin with the next major, and nothing else in those files", () => {
  const next = `${Number(major) + 1}.0.0`;
  for (const path of mentioning) {
    assert.ok(generic.has(path), `${path} is a generic extra-file of release-please-config.json`);
    const before = readFileSync(join(REPO, path), "utf8");
    const after = releasePlease(before, next);
    const pins = (text: string, m: string) => text.split(`npx @miragon/design-iq-validator@${m}`).length - 1;
    assert.equal(pins(after, major), 0, `${path}: a pin the release leaves behind`);
    assert.equal(pins(after, String(Number(major) + 1)), pins(before, major), path);
    // the release changed the pins alone
    assert.equal(
      after.replaceAll(`design-iq-validator@${Number(major) + 1}`, `design-iq-validator@${major}`),
      before,
      path,
    );
  }
});
