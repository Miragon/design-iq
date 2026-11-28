/**
 * Outbound traffic in a corporate network: an egress proxy and an internal CA, for
 * Node's own requests (GitHub API, token mint, the IdP's discovery, JWKS and token
 * endpoint) AND for git (clone, fetch, push). Before this, git took the proxy and
 * Node's fetch went direct; neither trusted an internal CA without a second, git-only
 * setting; and the failure surfaced as "invalid bearer token".
 *
 * Proxy: git (libcurl) reads HTTPS_PROXY / NO_PROXY by itself. Node's fetch does not
 * unless the process turns it on, which configureEgress does from the same
 * variables: one setting covers both.
 *
 * CA: Node reads NODE_EXTRA_CA_CERTS at process start and adds it to the public
 * roots. git does not read it, and git's own setting (GIT_SSL_CAINFO) REPLACES the
 * roots. So configureEgress writes one bundle, the system roots plus the extra
 * certificates, under the data directory and points git at it: the image runs as an
 * unprivileged user that cannot extend the system store.
 *
 * Called once by server.ts, after the data directory check and before the first
 * outbound request. It reads the env it is handed and sets GIT_SSL_CAINFO in it.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";

export interface EgressReport {
  /** the proxy https requests take, credentials masked; undefined = direct */
  proxy?: string;
  noProxy?: string;
  /** NODE_EXTRA_CA_CERTS and how many certificates it holds */
  extraCa?: { path: string; certificates: number };
  /** the CA bundle git verifies with: the one written here, or the operator's GIT_SSL_CAINFO */
  gitCaBundle?: string;
  warnings: string[];
}

export interface EgressOptions {
  /** where the system's public roots may live (Debian, RHEL, Alpine/macOS) */
  systemBundles?: readonly string[];
  /** turns on Node's proxy support for fetch and http(s).request; Node's own by default,
   *  null where this Node has none */
  setProxy?: ((env: NodeJS.ProcessEnv) => unknown) | null;
}

const SYSTEM_BUNDLES = ["/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem"];
/** the bundle git verifies with when NODE_EXTRA_CA_CERTS is set, below the data directory */
export const GIT_CA_BUNDLE = "ca-bundle.pem";

export function configureEgress(env: NodeJS.ProcessEnv, dataDir: string, opts: EgressOptions = {}): EgressReport {
  const report: EgressReport = { warnings: [] };
  configureProxy(env, opts, report);
  configureCa(env, dataDir, opts, report);
  return report;
}

function configureProxy(env: NodeJS.ProcessEnv, opts: EgressOptions, report: EgressReport): void {
  const httpsProxy = env.HTTPS_PROXY || env.https_proxy;
  const httpProxy = env.HTTP_PROXY || env.http_proxy;
  const noProxy = env.NO_PROXY || env.no_proxy;
  if (!httpsProxy && !httpProxy) return;
  if (!httpsProxy) {
    report.warnings.push(
      "HTTP_PROXY is set but HTTPS_PROXY is not: https requests (GitHub, the identity provider, git) go direct",
    );
  }
  for (const [name, value] of [
    ["HTTPS_PROXY", httpsProxy],
    ["HTTP_PROXY", httpProxy],
  ] as const) {
    if (value && !isProxyUrl(value)) {
      report.warnings.push(`${name} is not an http:// or https:// URL (${maskProxy(value)}): requests may go direct`);
    }
  }
  report.proxy = maskProxy(httpsProxy || httpProxy || "");
  if (noProxy) report.noProxy = noProxy;
  const setProxy = opts.setProxy === undefined ? nodeSetProxy() : opts.setProxy;
  if (!setProxy) {
    if (env.NODE_USE_ENV_PROXY !== "1") {
      report.warnings.push(
        `Node ${process.version} cannot route its own requests through the proxy from here: set NODE_USE_ENV_PROXY=1 (git uses the proxy either way)`,
      );
    }
    return;
  }
  try {
    setProxy(env);
  } catch (e) {
    report.warnings.push(`the proxy could not be enabled for Node's requests: ${(e as Error).message}`);
  }
}

function configureCa(env: NodeJS.ProcessEnv, dataDir: string, opts: EgressOptions, report: EgressReport): void {
  const extra = env.NODE_EXTRA_CA_CERTS;
  if (!extra) {
    if (env.GIT_SSL_CAINFO) report.gitCaBundle = env.GIT_SSL_CAINFO;
    return;
  }
  let pem: string;
  try {
    pem = readFileSync(extra, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
    report.warnings.push(
      `NODE_EXTRA_CA_CERTS=${extra} cannot be read (${code}): Node and git trust only the public CAs`,
    );
    return;
  }
  const certificates = pem.match(/-----BEGIN CERTIFICATE-----/g)?.length ?? 0;
  if (certificates === 0) {
    report.warnings.push(
      `NODE_EXTRA_CA_CERTS=${extra} holds no PEM certificate: Node and git trust only the public CAs`,
    );
    return;
  }
  report.extraCa = { path: extra, certificates };
  // the operator's own git bundle wins: it may hold more than this one file
  if (env.GIT_SSL_CAINFO) {
    report.gitCaBundle = env.GIT_SSL_CAINFO;
    return;
  }
  const system = (opts.systemBundles ?? SYSTEM_BUNDLES).find((path) => existsSync(path));
  if (!system) {
    report.warnings.push(
      "no system CA bundle found: git trusts only NODE_EXTRA_CA_CERTS, so public hosts such as github.com fail for git",
    );
  }
  const bundle = join(dataDir, GIT_CA_BUNDLE);
  const roots = system ? `${readFileSync(system, "utf8").trimEnd()}\n` : "";
  // written next to it, then renamed: a concurrent git never reads half a bundle
  const partial = `${bundle}.${process.pid}.tmp`;
  try {
    writeFileSync(partial, `${roots}${pem.trimEnd()}\n`, { mode: 0o644 });
    renameSync(partial, bundle);
  } catch (e) {
    report.warnings.push(`the CA bundle for git could not be written to ${bundle}: ${(e as Error).message}`);
    return;
  }
  env.GIT_SSL_CAINFO = bundle;
  report.gitCaBundle = bundle;
}

/** Node's own switch (Node 24.5+, 25.4+): fetch and http(s).request follow the given env */
function nodeSetProxy(): ((env: NodeJS.ProcessEnv) => unknown) | undefined {
  const set = (http as { setGlobalProxyFromEnv?: (env?: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv;
  return typeof set === "function" ? (env) => set(env) : undefined;
}

function isProxyUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** the proxy URL for the log: user and password never reach it */
export function maskProxy(value: string): string {
  // not an http(s) URL ("user:pass@proxy:3128" parses with "user:" as its scheme):
  // strip whatever stands before an @ all the same
  if (!isProxyUrl(value)) return value.replace(/^([a-z][a-z0-9+.-]*:\/\/)?[^@/]*@/i, "$1***@");
  const url = new URL(value);
  if (url.username || url.password) {
    url.username = "***";
    url.password = "";
  }
  return url.toString().replace(/\/$/, "");
}
