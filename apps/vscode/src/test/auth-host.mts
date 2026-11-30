/**
 * A Live Host that signs people in, for the extension's auth e2e (e2e-auth.ts):
 * the real server (apps/live-host) in LIVE_AUTH=oidc, its GitHub App answered
 * by the live-host tests' stub (test/stub-provider.ts), and an identity
 * provider of its own here: an authorize step that signs Petra in at once, a
 * token endpoint that hands out an RS256 access token, and its JWKS. The host
 * serves one content repo in place, from a scratch folder.
 *
 * The suite inside VS Code drives it over a control route of the stub IdP:
 *
 *   POST /_e2e/forget      the host's sessions end (their rows go, as at 12 h or
 *                          with forget-user.ts): the next change is refused
 *   POST /_e2e/host/stop   the host goes away (the network is gone)
 *   POST /_e2e/host/start  and comes back, with its live.db
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createSign, generateKeyPairSync, type KeyObject, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const MONO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
export const REPO = "acme/models";
export const MODEL = "processes/order.bpmn";
export const MODEL_TEXT = '<?xml version="1.0" encoding="UTF-8"?>\n<definitions id="order" />\n';

export interface AuthHost {
  /** the Live Host, http://localhost:<port> */
  url: string;
  /** the stub IdP's base, which carries the control routes */
  control: string;
  /** the content repo the host serves in place */
  content: string;
  stop(): Promise<void>;
}

/** an RS256 JWT, signed with `key` */
function jwt(key: KeyObject, payload: Record<string, unknown>): string {
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const signed = `${part({ alg: "RS256", typ: "JWT", kid: "e2e" })}.${part(payload)}`;
  return `${signed}.${createSign("RSA-SHA256").update(signed).sign(key).toString("base64url")}`;
}

async function until(what: string, ok: () => Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok().catch(() => false))) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

const answering = (url: string) => () => fetch(url).then((r) => r.status < 500);

export async function startAuthHost(ports: { host: number; idp: number; github: number }): Promise<AuthHost> {
  const work = mkdtempSync(join(tmpdir(), "designiq-vscode-auth-"));
  const url = `http://localhost:${ports.host}`;
  const issuer = `http://127.0.0.1:${ports.idp}`;
  const github = `http://localhost:${ports.github}`;
  const content = join(work, "content");
  const data = join(work, "data");
  mkdirSync(join(content, "processes"), { recursive: true });
  mkdirSync(data);
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, MODEL), MODEL_TEXT);
  // the GitHub App's key: the stub never checks a signature, any RSA key does
  const app = generateKeyPairSync("rsa", { modulusLength: 2048 });
  writeFileSync(join(work, "app.pem"), app.privateKey.export({ type: "pkcs8", format: "pem" }));

  const children: ChildProcess[] = [];
  const logs = join(work, "logs");
  mkdirSync(logs);
  const run = (name: string, args: string[], env: Record<string, string>): ChildProcess => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const tag = (chunk: Buffer) => process.stdout.write(`[${name}] ${chunk}`);
    child.stdout?.on("data", tag);
    child.stderr?.on("data", tag);
    children.push(child);
    return child;
  };

  run("github", [join(MONO, "apps/live-host/test/stub-provider.ts")], { STUB_PORT: String(ports.github) });
  await until("the GitHub stub", answering(`${github}/app`));
  await fetch(`${github}/_control`, { method: "POST", body: JSON.stringify({ repos: [REPO] }) });

  // the identity provider: Petra, signed in at once
  const signing = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...signing.publicKey.export({ format: "jwk" }), kid: "e2e", alg: "RS256", use: "sig" };
  let host: ChildProcess | undefined;
  const startHost = async () => {
    host = run("live-host", [join(MONO, "apps/live-host/src/server.ts")], {
      PORT: String(ports.host),
      LIVE_PUBLIC_URL: url,
      LIVE_DATA_DIR: data,
      LIVE_AUTH: "oidc",
      LIVE_OIDC_ISSUER: issuer,
      LIVE_OIDC_JWKS_URL: `${issuer}/jwks`,
      LIVE_OIDC_CLIENT_ID: "designiq-web",
      LIVE_OIDC_AUTHORIZE_URL: `${issuer}/authorize`,
      LIVE_OIDC_TOKEN_URL: `${issuer}/token`,
      LIVE_OIDC_LOGIN_LABEL: "E2E SSO",
      LIVE_OIDC_AUDIENCE: url,
      GITHUB_REPO: REPO,
      LIVE_HOST_CONTENT_DIR: content,
      GITHUB_BASE_URL: github,
      GITHUB_API_URL: github,
      GITHUB_APP_ID: "4711",
      GITHUB_APP_PRIVATE_KEY_FILE: join(work, "app.pem"),
      GITHUB_APP_SLUG: "designiq-live-host-stub",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      // the suite stops and starts the host: it need not wait the default 25 s for its rooms
      LIVE_SHUTDOWN_MS: "5000",
    });
    await until("the Live Host", answering(`${url}/healthz`), 60_000);
  };
  const stopHost = async () => {
    const child = host;
    host = undefined;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    await exited;
  };

  const idp: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const at = new URL(req.url ?? "/", issuer);
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (at.pathname === "/jwks") return json(200, { keys: [jwk] });
      if (at.pathname === "/authorize") {
        const back = new URL(at.searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("code", randomBytes(12).toString("base64url"));
        back.searchParams.set("state", at.searchParams.get("state") ?? "");
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }
      if (at.pathname === "/token" && req.method === "POST") {
        const now = Math.floor(Date.now() / 1000);
        return json(200, {
          token_type: "Bearer",
          expires_in: 3600,
          access_token: jwt(signing.privateKey, {
            iss: issuer,
            aud: url,
            sub: "sub-petra",
            github_login: "petra",
            name: "Petra Prozess",
            iat: now,
            exp: now + 3600,
          }),
        });
      }
      if (at.pathname === "/_e2e/forget" && req.method === "POST") {
        const db = new DatabaseSync(join(data, "live.db"));
        try {
          const { changes } = db.prepare("DELETE FROM sessions").run();
          return json(200, { ended: Number(changes) });
        } finally {
          db.close();
        }
      }
      if (at.pathname === "/_e2e/host/stop" && req.method === "POST") {
        await stopHost();
        return json(200, { host: "stopped" });
      }
      if (at.pathname === "/_e2e/host/start" && req.method === "POST") {
        await startHost();
        return json(200, { host: "started" });
      }
      json(404, { error: "not found" });
    })().catch((err: unknown) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>((r) => idp.listen(ports.idp, "127.0.0.1", r));
  await startHost();

  return {
    url,
    control: issuer,
    content,
    async stop() {
      await stopHost();
      for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
      await new Promise((r) => idp.close(r));
      rmSync(work, { recursive: true, force: true });
    },
  };
}
