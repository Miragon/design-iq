/**
 * The compose deployment runs a release someone chose (review M32, L34): the compose
 * file names no `latest` to fall back on and refuses to start without
 * DESIGNIQ_VERSION, .env.example names the release it came with (kept current by
 * release-please, a generic extra-file between its markers), and the log rotates.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");

test("compose requires a pinned release, .env.example pins the current one, release-please keeps it so", () => {
  const compose = read("deploy/docker-compose.yml");
  const image = compose.split("\n").find((line) => /^\s+image: ghcr\.io\/miragon\/designiq-live-host:/.test(line));
  assert.ok(image, "the live-host service names its image");
  assert.match(
    image,
    /:\$\{DESIGNIQ_VERSION:-\$\{BPMIQ_VERSION:\?[^}]+\}\}/,
    "no default: compose refuses without a release",
  );
  assert.doesNotMatch(compose, /:-latest\}/, "no service falls back to latest");

  const { version } = JSON.parse(read("apps/live-host/package.json")) as { version: string };
  const example = read("deploy/.env.example");
  assert.match(
    example,
    new RegExp(
      `# x-release-please-start-version\\nDESIGNIQ_VERSION=v${version.replaceAll(".", "\\.")}\\n# x-release-please-end`,
    ),
    ".env.example sets the release it came with, between release-please's markers",
  );
  const config = JSON.parse(read("release-please-config.json")) as {
    packages: Record<string, { "extra-files": Array<{ type: string; path: string }> }>;
  };
  assert.ok(
    config.packages["."]?.["extra-files"].some(
      (file) => file.type === "generic" && file.path === "deploy/.env.example",
    ),
    "release-please updates the line with every release",
  );
});

test("compose rotates the Live Host's log: it shares the disk with live.db", () => {
  const compose = read("deploy/docker-compose.yml");
  const service = compose.slice(compose.indexOf("  live-host:"), compose.indexOf("\n  keycloak:"));
  assert.match(service, /logging: &logging\n\s+driver: json-file\n\s+options:\n\s+max-size: "10m"\n\s+max-file: "5"/);
});
