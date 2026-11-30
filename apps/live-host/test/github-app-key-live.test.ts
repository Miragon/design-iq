/**
 * A Live Host whose GitHub App key GitHub refuses (revoked, replaced, or the
 * host's clock off), the real server (src/server.ts) against the stub provider:
 * the GitHub side of what wave A did for GITLAB_TOKEN (review of wave A).
 *
 * - the log names the key's settings once, at ERROR, however often the
 *   registry's listing meets the refusal;
 * - /healthz keeps `status: ok` (a restart does not mend a revoked key) and
 *   shows `githubAppKey: refused` with `connectionsDegraded` to the holder of
 *   LIVE_HEALTH_SECRET, nobody else;
 * - GET /api/me tells a signed-in person that the connection to GitHub is
 *   broken, instead of the vaguer "cannot reach GitHub" a failed listing says;
 * - the admin reference (configuration.md, LIVE_HEALTH_SECRET) names every field
 *   of /healthz that only the secret's holder reads.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { tempDir } from "./temp-dir.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "..", "src", "server.ts");

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function until<T>(what: string, probe: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** a child process that is killed when the test ends, and whose output is kept */
function started(child: ChildProcess, t: { after(fn: () => unknown): void }): string[] {
  const log: string[] = [];
  const take = (chunk: Buffer): void => {
    for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
  };
  child.stdout?.on("data", take);
  child.stderr?.on("data", take);
  t.after(
    () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGKILL");
      }),
  );
  return log;
}

test("a refused GitHub App key: one ERROR line naming its settings, /healthz behind the secret, a notice in /api/me", async (t) => {
  const stubPort = await freePort();
  const port = await freePort();
  const data = tempDir("designiq-appkey-data-");
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const stub = spawn(process.execPath, [join(HERE, "stub-provider.ts")], {
    env: { PATH: process.env.PATH, STUB_PORT: String(stubPort) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  started(stub, t);
  const stubUrl = `http://127.0.0.1:${stubPort}`;
  await until("the stub", async () => ((await fetch(`${stubUrl}/_control`)).ok ? true : undefined));
  // GitHub revoked the app's key
  await fetch(`${stubUrl}/_control`, { method: "POST", body: JSON.stringify({ appKeyRefused: true }) });

  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  /** the real server on `port` and `data` against the stub, with this health secret */
  const boot = (port: number, data: string, healthSecret: string): string[] =>
    started(
      spawn(process.execPath, [SERVER], {
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH,
          PORT: String(port),
          LIVE_AUTH: "none",
          LIVE_LOCAL_USER: "petra",
          LIVE_DATA_DIR: data,
          LIVE_PUBLIC_URL: `http://127.0.0.1:${port}`,
          LIVE_HEALTH_SECRET: healthSecret,
          GITHUB_APP_ID: "4711",
          GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs1", format: "pem" }) as string,
          GITHUB_API_URL: stubUrl,
          GITHUB_BASE_URL: stubUrl,
          // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
          GITHUB_REPO: "",
          GITHUB_APP_SLUG: "",
          GITHUB_WEBHOOK_SECRET: "",
          GITLAB_URL: "",
          GITLAB_TOKEN: "",
          TOKEN_MINT_URL: "",
          TENANT_INSTALLATION_ID: "",
          CELL_SECRET: "",
          LIVE_OIDC_ISSUER: "",
          LIVE_OIDC_JWKS_URL: "",
          LIVE_OIDC_CLIENT_ID: "",
        },
      }),
      t,
    );
  const log = boot(port, data, "health-secret");
  const base = `http://127.0.0.1:${port}`;
  const detail = await until("the key's state in /healthz", async () => {
    const res = await fetch(`${base}/healthz`, { headers: { authorization: "Bearer health-secret" } });
    const body = (await res.json()) as Record<string, unknown> & { githubAppKey?: { state: string; reason?: string } };
    return body.githubAppKey?.state === "refused" ? { status: res.status, body } : undefined;
  });
  assert.equal(detail.status, 200, "a restart does not mend a revoked key: the host stays ok");
  assert.equal(detail.body.status, "ok");
  assert.equal(detail.body.connectionsDegraded, true);
  assert.match(detail.body.githubAppKey?.reason ?? "", /A JSON web token could not be decoded/, "GitHub's reason");
  // nobody without the secret reads it
  assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { status: "ok" });

  // what only the secret's holder reads: the fields a host without the secret leaves out of
  // its public detail. The admin reference names each of them
  const openPort = await freePort();
  const openData = tempDir("designiq-appkey-open-");
  t.after(() => rmSync(openData, { recursive: true, force: true }));
  boot(openPort, openData, "");
  const open = await until("the public detail of a host without the secret", async () => {
    const body = (await (await fetch(`http://127.0.0.1:${openPort}/healthz`)).json()) as Record<string, unknown>;
    return "sqlite" in body ? body : undefined;
  });
  const secretOnly = Object.keys(detail.body).filter((field) => !(field in open));
  assert.ok(secretOnly.includes("githubAppKey"), `the key's state is the secret's holder's: ${secretOnly.join(", ")}`);
  const row = readFileSync(join(HERE, "../../../docs/on-prem/configuration.md"), "utf8")
    .split("\n")
    .find((line) => line.startsWith("| `LIVE_HEALTH_SECRET`"));
  assert.ok(row, "configuration.md has a row for LIVE_HEALTH_SECRET");
  for (const field of secretOnly) {
    assert.ok(row.includes(`\`${field}\``), `configuration.md's LIVE_HEALTH_SECRET row names \`${field}\``);
  }

  const me = (await (await fetch(`${base}/api/me`)).json()) as { notices?: string[] };
  assert.equal(me.notices?.length, 1, JSON.stringify(me.notices));
  assert.match(me.notices![0]!, /GitHub refused the GitHub App's key/);

  // the registry tries its listing again (30 s later): the same refusal is not told twice
  const named = log.filter((line) => line.includes("GITHUB_APP_PRIVATE_KEY"));
  assert.equal(named.length, 1, log.join("\n"));
  assert.match(named[0]!, /GitHub refused the GitHub App's key \(401/);
});
