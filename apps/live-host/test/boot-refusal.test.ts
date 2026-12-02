/**
 * A boot that a gate refuses still prints the startup report's warnings (#2):
 * the upgrade that keeps the retired GITHUB_CLIENT_* is the one the oidc gate
 * stops, and it is the operator of that upgrade who needs the hint.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
const OAUTH_SECRET = "oauth-secret-must-not-leak";

test("the oidc gate refuses the boot after the warnings, and no secret value is printed", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      LIVE_DATA_DIR: dataDir,
      PORT: "0",
      LIVE_AUTH: "oidc",
      // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
      GITHUB_CLIENT_ID: "Iv1.old",
      GITHUB_CLIENT_SECRET: OAUTH_SECRET,
    },
  });
  assert.equal(boot.status, 1, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(boot.stderr, /LIVE_AUTH=oidc needs LIVE_OIDC_ISSUER \+ LIVE_OIDC_JWKS_URL \+ LIVE_OIDC_CLIENT_ID/);
  // each log line: time, level, message (src/log.ts); the warnings go to stderr
  assert.ok(
    boot.stderr
      .split("\n")
      .some((line) =>
        line.endsWith(
          " WARN  warning   : GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are no longer read (ADR 0007 retired the GitHub " +
            "OAuth login): remove them, the login is LIVE_OIDC_*",
        ),
      ),
    `no retired-variable warning before the refusal:\n${boot.stderr}`,
  );
  assert.ok(!`${boot.stdout}${boot.stderr}`.includes(OAUTH_SECRET), "a secret value was printed");
});

test("a cell does not start without authentication: its tenant boundary would be gone (review L57)", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      LIVE_DATA_DIR: dataDir,
      PORT: "0",
      LIVE_AUTH: "none",
      TENANT_INSTALLATION_ID: "4711",
    },
  });
  assert.notEqual(boot.status, 0, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(boot.stderr, /LIVE_AUTH=none cannot run as a cell/);
});

test("LIVE_OIDC_LOGOUT takes idp or local; anything else refuses the boot, naming both", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: { PATH: process.env.PATH, LIVE_DATA_DIR: dataDir, PORT: "0", LIVE_AUTH: "oidc", LIVE_OIDC_LOGOUT: "always" },
  });
  assert.equal(boot.status, 1, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(boot.stderr, /LIVE_OIDC_LOGOUT must be one of local, idp \(got "always"\)/);
});

test("GITLAB_COMMIT_EMAIL_HOSTNAME that is no host name refuses the boot: it ends up in every release commit's author", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      LIVE_DATA_DIR: dataDir,
      PORT: "0",
      LIVE_AUTH: "none",
      GITLAB_URL: "http://127.0.0.1:1",
      GITLAB_TOKEN: "glpat-x",
      GITLAB_COMMIT_EMAIL_HOSTNAME: "noreply.example> evil",
    },
  });
  assert.equal(boot.status, 1, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(boot.stderr, /GITLAB_COMMIT_EMAIL_HOSTNAME must be a host name \(got "noreply\.example> evil"\)/);
});

test("LIVE_OIDC_LOGOUT_URL that is no absolute http(s) URL refuses the boot, not every sign-out", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      LIVE_DATA_DIR: dataDir,
      PORT: "0",
      LIVE_AUTH: "oidc",
      LIVE_OIDC_LOGOUT: "idp",
      LIVE_OIDC_LOGOUT_URL: "keycloak/logout",
    },
  });
  assert.equal(boot.status, 1, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(boot.stderr, /LIVE_OIDC_LOGOUT_URL must be an absolute http\(s\) URL \(got "keycloak\/logout"\)/);
});

test("a number or switch the host cannot read stops the boot with its name and value; NaN switched it off before (review L36)", (t) => {
  for (const [name, value, said] of [
    ["LIVE_SHUTDOWN_MS", "25s", 'LIVE_SHUTDOWN_MS must be a whole number from 1 to 2147483647 (got "25s")'],
    // a timer's delay past 2^31 - 1 ms fires after 1 ms: the hard exit cut the flush off
    [
      "LIVE_SHUTDOWN_MS",
      "99999999999",
      'LIVE_SHUTDOWN_MS must be a whole number from 1 to 2147483647 (got "99999999999")',
    ],
    ["LIVE_MAX_DOC_BYTES", "8MB", 'LIVE_MAX_DOC_BYTES must be a whole number of at least 1 (got "8MB")'],
    ["LIVE_MAX_WS", "abc", 'LIVE_MAX_WS must be a positive whole number (got "abc")'],
    ["LIVE_MCP_READONLY", "ture", 'LIVE_MCP_READONLY must be 1 or 0 (also true/false, yes/no, on/off) (got "ture")'],
    ["LIVE_LOG_FORMAT", "xml", 'LIVE_LOG_FORMAT must be one of text, json (got "xml")'],
  ] as const) {
    const dataDir = tempDir("live-host-boot-refusal-");
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const boot = spawnSync(process.execPath, [SERVER], {
      encoding: "utf8",
      timeout: 60_000,
      env: { PATH: process.env.PATH, LIVE_DATA_DIR: dataDir, PORT: "0", LIVE_AUTH: "none", [name]: value },
    });
    assert.equal(boot.status, 1, `${name}=${value} was not refused:\n${boot.stdout}\n${boot.stderr}`);
    assert.ok(boot.stderr.includes(said), `${name}: ${boot.stderr}`);
  }
});

/** a host on OIDC and an unreachable GitLab (it boots all the same: the listing is retried),
 *  `env` on top; every variable named empty, so a developer's apps/live-host/.env fills none */
function gitlabHostEnv(dataDir: string, env: Record<string, string>): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    LIVE_DATA_DIR: dataDir,
    PORT: "0",
    LIVE_AUTH: "oidc",
    LIVE_OIDC_ISSUER: "http://127.0.0.1:9/realms/designiq",
    LIVE_OIDC_JWKS_URL: "http://127.0.0.1:9/realms/designiq/certs",
    LIVE_OIDC_CLIENT_ID: "designiq-web",
    LIVE_OIDC_GITLAB_ID_CLAIM: "",
    LIVE_OIDC_GITLAB_LOGIN_CLAIM: "",
    LIVE_OIDC_ALLOWED_CLIENTS: "",
    GITLAB_URL: "http://127.0.0.1:9",
    GITLAB_TOKEN: "glpat-test",
    GITHUB_APP_ID: "",
    GITHUB_APP_PRIVATE_KEY: "",
    GITHUB_API_URL: "http://127.0.0.1:9",
    GITHUB_BASE_URL: "http://127.0.0.1:9",
    GITHUB_REPO: "",
    TOKEN_MINT_URL: "",
    TENANT_INSTALLATION_ID: "",
    CELL_SECRET: "",
    LIVE_LOG_FORMAT: "text",
    ...env,
  };
}

test("LIVE_OIDC_GITLAB_ID_CLAIM beside LIVE_OIDC_GITLAB_LOGIN_CLAIM refuses the boot: one claim names a person's GitLab user", (t) => {
  const dataDir = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const boot = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: gitlabHostEnv(dataDir, {
      LIVE_OIDC_GITLAB_ID_CLAIM: "extn.gitlabUserId",
      LIVE_OIDC_GITLAB_LOGIN_CLAIM: "extn.gitlabUsername",
    }),
  });
  assert.equal(boot.status, 1, `the boot was not refused:\n${boot.stdout}\n${boot.stderr}`);
  assert.match(
    boot.stderr,
    /LIVE_OIDC_GITLAB_ID_CLAIM and LIVE_OIDC_GITLAB_LOGIN_CLAIM are both set: a person is one GitLab user, named by one claim\. Keep LIVE_OIDC_GITLAB_ID_CLAIM/,
  );
});

/** the real server until its startup report's closing rule, or its exit: the lines it wrote, and
 *  whether it was refused */
async function bootUntilReady(env: NodeJS.ProcessEnv): Promise<{ refused: boolean; log: string[] }> {
  const child = spawn(process.execPath, [SERVER], { env, stdio: ["ignore", "pipe", "pipe"] });
  const log: string[] = [];
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no startup report:\n${log.join("\n")}`)), 60_000);
      const take = (chunk: Buffer): void => {
        log.push(...chunk.toString().split("\n").filter(Boolean));
        const ready = log.findIndex((line) => line.includes("Live Host ready"));
        if (ready >= 0 && log.slice(ready + 1).some((line) => line.includes("─".repeat(50)))) {
          clearTimeout(timer);
          resolve({ refused: false, log });
        }
      };
      child.stdout.on("data", take);
      child.stderr.on("data", take);
      child.on("exit", () => {
        clearTimeout(timer);
        resolve({ refused: true, log });
      });
    });
  } finally {
    child.kill("SIGKILL");
  }
}

test("a host with a GitHub App and a GitLab: refused without a GitLab claim, naming both; the user id claim alone lets it start", async (t) => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const app = {
    GITHUB_APP_ID: "4711",
    GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs1", format: "pem" }) as string,
  };
  const neither = tempDir("live-host-boot-refusal-");
  t.after(() => rmSync(neither, { recursive: true, force: true }));
  const refused = spawnSync(process.execPath, [SERVER], {
    encoding: "utf8",
    timeout: 60_000,
    env: gitlabHostEnv(neither, app),
  });
  assert.equal(refused.status, 1, `the boot was not refused:\n${refused.stdout}\n${refused.stderr}`);
  assert.match(
    refused.stderr,
    /a host with a GitHub App and a GitLab needs LIVE_OIDC_GITLAB_ID_CLAIM, the IdP claim that carries each person's GitLab user id, or LIVE_OIDC_GITLAB_LOGIN_CLAIM/,
  );
  const withId = tempDir("live-host-boot-gitlab-id-");
  t.after(() => rmSync(withId, { recursive: true, force: true }));
  const boot = await bootUntilReady(
    gitlabHostEnv(withId, {
      ...app,
      LIVE_OIDC_LOGIN_CLAIM: "github_login",
      LIVE_OIDC_GITLAB_ID_CLAIM: "gitlab_user_id",
    }),
  );
  assert.equal(boot.refused, false, boot.log.join("\n"));
  const lines = boot.log.map((line) => line.replace(/^\S+ [A-Z]+ +/, ""));
  assert.ok(lines.includes("mode      : OIDC + GitHub App + GitLab"), lines.join("\n"));
  assert.ok(
    lines.some((line) =>
      line.startsWith("gitlab id : people are the GitLab user of the user id in the claim gitlab_user_id"),
    ),
    lines.join("\n"),
  );
});
