/**
 * The Keycloak quickstart (deploy/docker-compose.yml, profile keycloak) was a trap for
 * production (review M61, L68): its admin console opened with admin/admin on every
 * interface of the host, Docker publishing past firewalls such as ufw, and the realm the
 * docs tell operators to keep carried the demo accounts petra/petra (claiming the GitHub
 * login petra) and nobody/nobody, with no brute force detection. Now the port is the
 * loopback's, the container refuses to start without an admin password of the operator's,
 * the demo users live in a file of their own that only the quickstart imports, and the realm
 * locks an account after repeated failed logins. test/keycloak-e2e.sh boots it (Docker).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

const DEPLOY = resolve(import.meta.dirname, "../../../deploy");
const read = (path: string) => readFileSync(join(DEPLOY, path), "utf8");
const compose = read("docker-compose.yml");
const keycloak = (parse(compose) as { services: Record<string, Record<string, unknown>> }).services.keycloak!;
interface User {
  username: string;
  credentials?: { value: string }[];
  attributes?: Record<string, string[]>;
}

test("the realm to keep holds no user and locks an account after repeated failed logins", () => {
  const realm = JSON.parse(read("keycloak/realm-designiq.json")) as Record<string, unknown>;
  assert.equal(realm.realm, "designiq");
  assert.equal(realm.users, undefined);
  assert.equal(realm.bruteForceProtected, true);
  assert.equal(realm.registrationAllowed, false);
});

test("the demo users are a users file of the designiq realm, which the quickstart imports beside it", () => {
  const demo = JSON.parse(read("keycloak/designiq-users-0.json")) as { realm: string; users: User[] };
  assert.equal(demo.realm, "designiq");
  assert.deepEqual(demo.users.map((u) => u.username).sort(), ["nobody", "petra"]);
  assert.deepEqual(demo.users.find((u) => u.username === "petra")?.attributes, { github_login: ["petra"] });
  // Keycloak imports <realm>-users-<n>.json only next to <realm>-realm.json
  assert.deepEqual(keycloak.volumes, [
    "./keycloak/realm-designiq.json:/opt/keycloak/data/import/designiq-realm.json:ro",
    "./keycloak/designiq-users-0.json:/opt/keycloak/data/import/designiq-users-0.json:ro",
  ]);
});

test("Keycloak is published on the loopback only", () => {
  const ports = keycloak.ports as string[];
  assert.ok(ports.length > 0);
  for (const port of ports) assert.match(port, /^127\.0\.0\.1:\d+:\d+$/, port);
});

test("behind the TLS proxy Keycloak reads X-Forwarded-*, so its session cookies are Secure (finding 29)", () => {
  const env = keycloak.environment as Record<string, string>;
  assert.equal(env.KC_PROXY_HEADERS, "xforwarded");
  // the step that moves Keycloak behind the proxy says what the proxy must send
  const quickstart = readFileSync(resolve(DEPLOY, "../docs/on-prem/idp-quickstart.md"), "utf8");
  assert.match(quickstart, /KC_PROXY_HEADERS/);
  assert.match(quickstart, /X-Forwarded-Proto/);
});

test("the admin password has no default, and nothing but the release pin stops a compose up without the profile", () => {
  const env = keycloak.environment as Record<string, string>;
  assert.equal(env.KC_BOOTSTRAP_ADMIN_PASSWORD, "${KEYCLOAK_ADMIN_PASSWORD:-}");
  // compose interpolates every service, those of an inactive profile too: a ${VAR:?} would
  // refuse `docker compose up -d` of the Live Host alone. The one compose requires is the
  // release to run (DESIGNIQ_VERSION, or the legacy BPMIQ_VERSION), which .env.example
  // sets; never the admin password, which .env.example leaves commented out
  const required = new Set([...compose.matchAll(/\$\{([A-Z_]+):?\?/g)].map((m) => m[1]));
  assert.ok(required.size > 0, "the release pin is required (deploy-pins.test.ts)");
  for (const name of required) assert.ok(["DESIGNIQ_VERSION", "BPMIQ_VERSION"].includes(name!), `${name} is required`);
  assert.match(read(".env.example"), /^DESIGNIQ_VERSION=v\d+\.\d+\.\d+$/m);
  assert.match(read(".env.example"), /^#KEYCLOAK_ADMIN_PASSWORD=$/m);
});

test("the Keycloak container refuses to start without an admin password, and starts Keycloak with one", () => {
  const [shell, flag, script] = keycloak.entrypoint as [string, string, string];
  assert.deepEqual([shell, flag], ["/bin/bash", "-c"]);
  // what the container runs: compose turns $$ into $
  const run = (password: string) =>
    spawnSync("bash", ["-c", script.replaceAll("$$", "$")], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, KC_BOOTSTRAP_ADMIN_PASSWORD: password },
    });
  const refused = run("");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Set KEYCLOAK_ADMIN_PASSWORD in deploy\/\.env/);
  // with one it execs kc.sh (not here, hence 127): start-dev with the realm import
  const started = run("a-password-of-mine");
  assert.equal(started.status, 127, started.stderr);
  assert.match(started.stderr, /\/opt\/keycloak\/bin\/kc\.sh/);
  assert.match(script, /exec \/opt\/keycloak\/bin\/kc\.sh start-dev --import-realm\n/);
});
