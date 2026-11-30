/**
 * What the on-prem guide has an admin write and run, taken as written (docs/on-prem/README.md,
 * deploy/docker-compose.yml). Found by the review of the on-prem docs:
 *
 * - Upgrades step 3 keeps one's own changes in docker-compose.override.yml, and the Reverse
 *   proxy section changes the live-host port (on the loopback behind nginx, none behind the
 *   Caddy service). Compose adds an override's `ports` to the compose file's: a loopback entry
 *   took 8301 a second time and the container did not start, and `ports: []` left 8301
 *   published on every interface, where a client past Caddy names any address in
 *   X-Forwarded-For. Each override example replaces or drops the file's ports (`!override`,
 *   `!reset`), checked with `docker compose config` where Compose is installed.
 * - The read-only MCP server's run command made its token up inside `docker run` and then asked
 *   for it: the token goes into a file first, which the container and the people get.
 * - Coming from 5.17, whose compose file opened Keycloak's console with admin/admin: the new one
 *   has no default and Keycloak refuses to start without a password, which the notes say.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parse, parseDocument } from "yaml";

const ROOT = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const guide = read("docs/on-prem/README.md");

/** a section of the guide, from its `## ` or `### ` heading to the next such heading */
function section(heading: string): string {
  const start = [`\n## ${heading}\n`, `\n### ${heading}\n`].map((h) => guide.indexOf(h)).find((at) => at >= 0);
  assert.ok(start !== undefined, `a section "${heading}"`);
  const ends = ["\n## ", "\n### "].map((h) => guide.indexOf(h, start + 1)).filter((at) => at >= 0);
  return guide.slice(start, ends.length > 0 ? Math.min(...ends) : undefined);
}

/** the fenced code blocks of `lang` in `text`, without their fences and the list item's indentation */
function blocks(text: string, lang: string): string[] {
  const found: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = line.trimStart();
    if (!fence.startsWith("```")) continue;
    const indent = line.length - fence.length;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && lines[j]!.trim() !== "```"; j++) body.push(lines[j]!.slice(indent));
    if (fence.slice(3).trim() === lang) found.push(body.join("\n"));
    i = j;
  }
  return found;
}

/** the guide's examples of a docker-compose.override.yml (their first line names the file) */
const overrides = blocks(guide, "yaml").filter((block) => block.startsWith("# docker-compose.override.yml"));

/** the live-host ports an override example sets, and the tag on them */
function portsOf(example: string): { tag?: string; entries: string[] } | undefined {
  const node = parseDocument(example).getIn(["services", "live-host", "ports"], true) as
    { tag?: string; toJSON(): unknown } | undefined;
  return node ? { tag: node.tag, entries: node.toJSON() as string[] } : undefined;
}

test("each override example replaces or drops the compose file's live-host ports instead of adding to them", () => {
  assert.ok(overrides.length >= 2, "an example for nginx on the host and one for the Caddy service");
  const ports = overrides.map(portsOf).filter((p) => p !== undefined);
  assert.equal(ports.length, overrides.length, "each example shows what becomes of the port");
  for (const { tag, entries } of ports) {
    assert.ok(tag === "!override" || tag === "!reset", `ports tagged ${String(tag)}: compose adds them to 8301:8080`);
    for (const entry of entries) assert.match(entry, /^127\.0\.0\.1:/, "published on the loopback only");
  }
  assert.ok(
    ports.some((p) => p.tag === "!reset" && p.entries.length === 0),
    "behind Caddy: no port",
  );
  assert.ok(
    ports.some((p) => p.tag === "!override" && p.entries.length > 0),
    "behind nginx: the loopback's",
  );
  // the step that says to keep one's changes there says how lists merge, as do the compose file and the proxy advice
  assert.match(section("Upgrades"), /adds its entries to the file's/);
  assert.match(read("deploy/docker-compose.yml"), /ports: !override \[\.\.\.\]` or `ports: !reset \[\]`/);
  assert.match(
    section("Connection limits behind a proxy"),
    /`ports: !reset \[\]` in\s+`docker-compose\.override\.yml`/,
  );
  assert.match(section("Connection limits behind a proxy"), /`ports: !override \["127\.0\.0\.1:8301:8080"\]`/);
});

/** Compose 2.24.4 or newer (the first with !override and !reset), or why not */
function composeMissing(): string | false {
  const version = spawnSync("docker", ["compose", "version", "--short"], { encoding: "utf8" });
  if (version.status !== 0) return "docker compose is not installed";
  const [major = 0, minor = 0, patch = 0] = version.stdout.trim().replace(/^v/, "").split(".").map(Number);
  const known = major > 2 || (major === 2 && (minor > 24 || (minor === 24 && patch >= 4)));
  return known ? false : `docker compose ${version.stdout.trim()} predates !override and !reset`;
}

/** the published live-host ports of the shipped compose file with `override` on top, as compose reads them */
function publishedWith(dir: string, override: string): { host_ip?: string; published: string }[] {
  writeFileSync(join(dir, "docker-compose.override.yml"), override);
  const config = spawnSync("docker", ["compose", "--project-name", "designiq-guide", "config", "--format", "json"], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DESIGNIQ_VERSION: "v0.0.0" },
  });
  assert.equal(config.status, 0, config.stderr);
  const services = (JSON.parse(config.stdout) as { services: Record<string, { ports?: unknown[] }> }).services;
  return (services["live-host"]!.ports ?? []) as { host_ip?: string; published: string }[];
}

test("docker compose reads each override example as the guide says", { skip: composeMissing() }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-guide-compose-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(join(ROOT, "deploy", "docker-compose.yml"), join(dir, "docker-compose.yml"));
  assert.ok(overrides.length >= 2, "an example for nginx on the host and one for the Caddy service");
  for (const example of overrides) {
    const published = publishedWith(dir, example);
    assert.ok(
      published.every((port) => port.host_ip === "127.0.0.1"),
      `published on every interface:\n${example}\n${JSON.stringify(published)}`,
    );
    // the same list without its tag: compose adds it to the file's 8301:8080, published everywhere
    const untagged = publishedWith(dir, example.replace(/ports: !(?:override|reset)\b/, "ports:"));
    assert.ok(
      untagged.some((port) => port.host_ip === undefined && port.published === "8301"),
      JSON.stringify(untagged),
    );
  }
});

/** the read-only MCP server's run command, and the line of it that makes the token */
function mcpRun(): { run: string; make: string } {
  const run = blocks(section("Read-only MCP server"), "bash").find((block) => block.includes("docker run"));
  assert.ok(run, "a run command");
  const make = run.split("\n").find((line) => line.includes("> mcp.env"));
  assert.ok(make, "the token is written to mcp.env");
  return { run, make };
}

test("the read-only MCP server's token goes into a file first, which the container and the people get", () => {
  const mcp = section("Read-only MCP server");
  const { run } = mcpRun();
  assert.doesNotMatch(run, /MCP_TOKEN="\$\(/, "a token made up inside docker run is known to nobody");
  assert.match(run, /--env-file mcp\.env /, "the container reads it from there");
  const add = blocks(mcp, "bash").find((block) => block.includes("claude mcp add"));
  assert.match(add ?? "", /Authorization: Bearer <the token from mcp\.env>/);
  assert.match(mcp, /behind a TLS\s+proxy/);
});

const opensslMissing =
  spawnSync("openssl", ["version"], { encoding: "utf8" }).status === 0 ? false : "openssl is not installed";

test(
  "the line that makes the MCP token leaves it in a file of its owner's, and the next line shows it",
  { skip: opensslMissing },
  (t) => {
    const { run, make } = mcpRun();
    const dir = mkdtempSync(join(tmpdir(), "designiq-guide-mcp-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const sh = (line: string) =>
      spawnSync("bash", ["-c", line], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH } });
    const made = sh(make);
    assert.equal(made.status, 0, made.stderr);
    const file = join(dir, "mcp.env");
    const written = readFileSync(file, "utf8");
    assert.match(written, /^MCP_TOKEN=[0-9a-f]{48}\n$/);
    assert.equal(statSync(file).mode & 0o077, 0, "readable by its owner alone");
    // what the admin hands on is that token: the block's own line (not the docker run's) that reads the file
    const show = run.split("\n").find((line) => !/^\s/.test(line) && line.includes("mcp.env") && !line.includes(">"));
    assert.ok(show, "a line that shows the token");
    assert.equal(sh(show).stdout.trim(), written.trim().slice("MCP_TOKEN=".length));
  },
);

test("coming from 5.17, the notes say to set the Keycloak admin password the new compose file has no default for", () => {
  const compose = parse(read("deploy/docker-compose.yml")) as {
    services: { keycloak: { environment: Record<string, string> } };
  };
  assert.equal(compose.services.keycloak.environment.KC_BOOTSTRAP_ADMIN_PASSWORD, "${KEYCLOAK_ADMIN_PASSWORD:-}");
  assert.match(
    section("Coming from 5.17 or older"),
    /set `KEYCLOAK_ADMIN_PASSWORD` in `\.env` before the\s+`up`/,
    "5.17's compose file fell back to admin, so its .env names no password",
  );
  assert.match(section("Upgrades"), /needs `KEYCLOAK_ADMIN_PASSWORD` in `\.env` first/);
});
