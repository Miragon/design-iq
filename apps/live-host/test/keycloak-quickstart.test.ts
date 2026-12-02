/**
 * The Keycloak quickstart (deploy/docker-compose.yml, profile keycloak) was a trap for
 * production (review M61, L68): its admin console opened with admin/admin on every
 * interface of the host, Docker publishing past firewalls such as ufw, and the realm the
 * docs tell operators to keep carried the demo accounts petra/petra (claiming the GitHub
 * login petra) and nobody/nobody, with no brute force detection. Now the port is the
 * loopback's, the container refuses to start without an admin password of the operator's,
 * the demo users live in a file of their own that only the quickstart imports, and the realm
 * locks an account after repeated failed logins. test/keycloak-e2e.sh boots it (Docker).
 *
 * Acceptance findings 40 and 41: the login attribute takes GitLab usernames ('.', '_' and
 * '-'), a gitlab_username attribute and claim are there for a host with both git hosts,
 * KEYCLOAK_DEMO_USERS=0 leaves the demo users out without a compose override, and the
 * realm with the users made in the console lives in a volume.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { tempDir } from "./temp-dir.ts";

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
  // the entrypoint copies them into data/import (Keycloak imports <realm>-users-<n>.json
  // only next to <realm>-realm.json), and Keycloak's state is a volume
  assert.deepEqual(keycloak.volumes, [
    "./keycloak/realm-designiq.json:/opt/keycloak/designiq/realm-designiq.json:ro",
    "./keycloak/designiq-users-0.json:/opt/keycloak/designiq/designiq-users-0.json:ro",
    "keycloak-data:/opt/keycloak/data",
  ]);
  assert.ok("keycloak-data" in ((parse(compose) as { volumes?: Record<string, unknown> }).volumes ?? {}));
});

/** the keycloak service's entrypoint script run against `home` in place of /opt/keycloak */
function entrypointIn(home: string, env: Record<string, string>) {
  const [, , script] = keycloak.entrypoint as [string, string, string];
  return spawnSync("bash", ["-c", script.replaceAll("$$", "$").replaceAll("/opt/keycloak", home)], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, KC_BOOTSTRAP_ADMIN_PASSWORD: "a-password-of-mine", ...env },
  });
}

test("KEYCLOAK_DEMO_USERS=0 leaves the demo users out of the import, no override needed (finding 41)", (t) => {
  const home = tempDir("designiq-kc-home-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "designiq"));
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "designiq", "realm-designiq.json"), read("keycloak/realm-designiq.json"));
  writeFileSync(join(home, "designiq", "designiq-users-0.json"), read("keycloak/designiq-users-0.json"));
  // kc.sh says what it was started with
  writeFileSync(join(home, "bin", "kc.sh"), '#!/bin/bash\necho "kc.sh $*"\n');
  chmodSync(join(home, "bin", "kc.sh"), 0o755);
  const imported = (name: string) => existsSync(join(home, "data", "import", name));
  const env = keycloak.environment as Record<string, string>;
  assert.equal(env.KEYCLOAK_DEMO_USERS, "${KEYCLOAK_DEMO_USERS:-1}", "with them unless told otherwise");

  const withUsers = entrypointIn(home, { KEYCLOAK_DEMO_USERS: "1" });
  assert.equal(withUsers.status, 0, withUsers.stderr);
  assert.match(withUsers.stdout, /^kc\.sh start-dev --import-realm$/m);
  assert.ok(imported("designiq-realm.json"));
  assert.ok(imported("designiq-users-0.json"));
  assert.equal(
    readFileSync(join(home, "data", "import", "designiq-realm.json"), "utf8"),
    read("keycloak/realm-designiq.json"),
  );

  // switched off (in any case): the users file goes, the realm stays
  for (const off of ["0", "false", "No", "OFF"]) {
    const without = entrypointIn(home, { KEYCLOAK_DEMO_USERS: off });
    assert.equal(without.status, 0, without.stderr);
    assert.ok(imported("designiq-realm.json"), off);
    assert.ok(!imported("designiq-users-0.json"), `${off}: the demo users are left out`);
    entrypointIn(home, { KEYCLOAK_DEMO_USERS: "1" });
  }
});

test("the login attribute takes GitLab usernames, and gitlab_username and gitlab_user_id are admin-only claims of both clients (finding 40)", () => {
  interface Attribute {
    name: string;
    validations?: { pattern?: { pattern: string }; length?: { max: number } };
    permissions?: { edit: string[] };
  }
  interface Mapper {
    name: string;
    config: Record<string, string>;
  }
  const realm = JSON.parse(read("keycloak/realm-designiq.json")) as {
    clients: { clientId: string; protocolMappers: Mapper[] }[];
    components: Record<string, { config: Record<string, string[]> }[]>;
  };
  const profile = JSON.parse(
    realm.components["org.keycloak.userprofile.UserProfileProvider"]![0]!.config["kc.user.profile.config"]![0]!,
  ) as { attributes: Attribute[] };
  for (const name of ["github_login", "gitlab_username"]) {
    const attribute = profile.attributes.find((a) => a.name === name);
    assert.ok(attribute, name);
    assert.deepEqual(attribute.permissions?.edit, ["admin"], `${name}: the person never sets it`);
    assert.ok((attribute.validations?.length?.max ?? 0) >= 255, `${name}: GitLab allows 255 characters`);
    const pattern = new RegExp(attribute.validations!.pattern!.pattern);
    // what the setup role's ben.mueller met: 400 from Keycloak
    for (const login of ["ben.mueller", "anna_b", "max-m", "petra", "Load07", "a.b_c-d", "_svc"]) {
      assert.match(login, pattern, `${name} takes ${login}`);
    }
    for (const login of ["", "-lead", "a b", "a/b", "a@b", "ü"])
      assert.doesNotMatch(login, pattern, `${name} refuses "${login}"`);
  }
  for (const client of realm.clients) {
    for (const name of ["gitlab_username", "gitlab_user_id"]) {
      const mapper = client.protocolMappers.find((m) => m.name === name);
      assert.ok(mapper, `${client.clientId} carries the ${name} claim`);
      assert.equal(mapper.config["user.attribute"], name);
      assert.equal(mapper.config["claim.name"], name);
      assert.equal(mapper.config["access.token.claim"], "true");
    }
  }
  // the GitLab user id (LIVE_OIDC_GITLAB_ID_CLAIM=gitlab_user_id): admin-only, and only what
  // the Live Host takes as a user id (gitlabUserId of auth/oidc.ts) can be set at all
  const id = profile.attributes.find((a) => a.name === "gitlab_user_id");
  assert.ok(id, "gitlab_user_id");
  assert.deepEqual(id.permissions?.edit, ["admin"], "gitlab_user_id: the person never sets it");
  const digits = new RegExp(id.validations!.pattern!.pattern);
  for (const good of ["1", "42", "123456789012345"]) assert.match(good, digits, `takes ${good}`);
  for (const bad of ["", "0", "042", "4 2", "+42", "-1", "42 ", "4e1", "abc", "1234567890123456"]) {
    assert.doesNotMatch(bad, digits, `refuses "${bad}"`);
  }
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
