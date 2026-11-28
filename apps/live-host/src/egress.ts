/**
 * Outbound traffic in a corporate network: an egress proxy and an internal CA, for
 * Node's own requests (GitHub API, token mint, the IdP's discovery, JWKS and token
 * endpoint) AND for git (clone, fetch, push). Before this, git took the proxy and
 * Node's fetch went direct; neither trusted an internal CA without a second, git-only
 * setting; and the failure surfaced as "invalid bearer token".
 *
 * Proxy: git (libcurl) reads HTTPS_PROXY / NO_PROXY by itself. Node's fetch does not
 * unless the process turns it on, which configureEgress does from the same
 * variables, read the way curl reads them (the lower-case name wins, a value without
 * a scheme is http://). Where the two still differ (NO_PROXY ranges, *. wildcards,
 * ALL_PROXY, only HTTP_PROXY) the report warns.
 *
 * CA: Node reads NODE_EXTRA_CA_CERTS at process start and adds it to the public
 * roots; configureEgress adds what Node did not load (the variable came from a .env
 * file, or one certificate in the file was broken). git does not read it, and git's
 * own setting (GIT_SSL_CAINFO) REPLACES the roots. So configureEgress writes one
 * bundle, the system roots plus the extra certificates, under the data directory and
 * points git at it, for the servers and for an https:// proxy: the image runs as an
 * unprivileged user that cannot extend the system store.
 *
 * Called once by server.ts, after the data directory check and before the first
 * outbound request. It reads the env it is handed and sets GIT_SSL_CAINFO and
 * GIT_PROXY_SSL_CAINFO in it.
 */
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import tls from "node:tls";

export interface EgressReport {
  /** the proxy https requests take, credentials masked; undefined = direct */
  proxy?: string;
  /** who takes the proxy: both, or only the Live Host's own requests (only HTTP_PROXY set) */
  proxyFor?: "node-and-git" | "node";
  noProxy?: string;
  /** NODE_EXTRA_CA_CERTS: the certificates it holds and who trusts them */
  extraCa?: { path: string; certificates: number; trustedBy: "node-and-git" | "git" };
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
  /** Node's default CA store: read it, replace it; Node's own by default, null where
   *  this Node cannot change it at runtime */
  caStore?: { get(): string[]; set(certificates: string[]): void } | null;
}

const SYSTEM_BUNDLES = ["/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem"];
/** the bundle git verifies with when NODE_EXTRA_CA_CERTS is set, below the data directory */
export const GIT_CA_BUNDLE = "ca-bundle.pem";
const PERCENT_ENCODE = "percent-encode reserved characters in the user name or password (/ as %2F, @ as %40, : as %3A)";

export function configureEgress(env: NodeJS.ProcessEnv, dataDir: string, opts: EgressOptions = {}): EgressReport {
  const report: EgressReport = { warnings: [] };
  configureProxy(env, opts, report);
  configureCa(env, dataDir, opts, report);
  return report;
}

/** the proxy half alone, for a tool that runs no git (tools/create-app.ts) */
export function configureEgressProxy(env: NodeJS.ProcessEnv, opts: EgressOptions = {}): EgressReport {
  const report: EgressReport = { warnings: [] };
  configureProxy(env, opts, report);
  return report;
}

/** a proxy variable as Node and curl read it: the lower-case name first */
function proxyVariable(env: NodeJS.ProcessEnv, upper: string, report: EgressReport): string | undefined {
  const lower = upper.toLowerCase();
  const [lowerValue, upperValue] = [env[lower], env[upper]];
  if (lowerValue && upperValue && lowerValue !== upperValue) {
    report.warnings.push(
      `${upper} and ${lower} are both set and differ: Node and git use ${lower} (${
        upper === "NO_PROXY" ? lowerValue : maskProxy(lowerValue)
      })`,
    );
  }
  return lowerValue || upperValue || undefined;
}

function configureProxy(env: NodeJS.ProcessEnv, opts: EgressOptions, report: EgressReport): void {
  const httpsProxy = proxyVariable(env, "HTTPS_PROXY", report);
  const httpProxy = proxyVariable(env, "HTTP_PROXY", report);
  const noProxy = proxyVariable(env, "NO_PROXY", report);
  const allProxy = env.all_proxy || env.ALL_PROXY;
  if (allProxy && !httpsProxy) {
    report.warnings.push(
      "ALL_PROXY is set without HTTPS_PROXY: git uses it, the Live Host's own requests do not; set HTTPS_PROXY to the same URL",
    );
  }
  if (!httpsProxy && !httpProxy) return;

  // what Node gets: only the values it can read, so a broken HTTP_PROXY cannot turn
  // the HTTPS_PROXY off as well (Node then applies none of them)
  const nodeEnv: NodeJS.ProcessEnv = {};
  for (const [name, value] of [
    ["HTTPS_PROXY", httpsProxy],
    ["HTTP_PROXY", httpProxy],
  ] as const) {
    if (!value) continue;
    const url = curlStyle(value);
    if (isProxyUrl(url)) {
      nodeEnv[name] = url;
    } else {
      report.warnings.push(
        `${name} cannot be read as an http:// or https:// URL (${maskProxy(value)}): the Live Host's own requests ignore it; ${PERCENT_ENCODE}`,
      );
    }
  }
  if (noProxy) {
    nodeEnv.NO_PROXY = noProxy;
    report.noProxy = noProxy;
    for (const entry of noProxy.split(",").map((e) => e.trim())) {
      if (entry.includes("/")) {
        report.warnings.push(
          `NO_PROXY entry ${entry} is an address range: git honors it, the Live Host's own requests do not; list the host names or addresses instead`,
        );
      } else if (entry.startsWith("*.")) {
        report.warnings.push(
          `NO_PROXY entry ${entry}: the Live Host's own requests honor it, git does not; write ${entry.slice(1)} instead`,
        );
      }
    }
  }
  if (!httpsProxy) {
    report.warnings.push(
      "only HTTP_PROXY is set: the Live Host's own https requests use it, git's https traffic goes direct; set HTTPS_PROXY to the same URL",
    );
  }
  report.proxy = maskProxy(httpsProxy || httpProxy || "");
  report.proxyFor = httpsProxy ? "node-and-git" : "node";
  if (!nodeEnv.HTTPS_PROXY && !nodeEnv.HTTP_PROXY) return;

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
    setProxy(nodeEnv);
  } catch (e) {
    // never the error's text: Node's message repeats the proxy URL, password included
    const code = (e as NodeJS.ErrnoException).code;
    report.warnings.push(
      `the proxy could not be enabled for the Live Host's own requests${code ? ` (${code})` : ""}: they go direct; check HTTPS_PROXY`,
    );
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
  // only what parses as a certificate: a broken block, or a private key that slipped
  // into the file, never reaches Node's store or the bundle
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  const certificates = blocks.filter(isCertificate);
  if (blocks.length > certificates.length) {
    report.warnings.push(
      `NODE_EXTRA_CA_CERTS=${extra}: ${blocks.length - certificates.length} of ${blocks.length} certificates cannot be read and are left out`,
    );
  }
  if (certificates.length === 0) {
    report.warnings.push(
      `NODE_EXTRA_CA_CERTS=${extra} holds no readable PEM certificate: Node and git trust only the public CAs`,
    );
    return;
  }
  const trustedByNode = trustInNode(certificates, opts, extra, report);
  report.extraCa = {
    path: extra,
    certificates: certificates.length,
    trustedBy: trustedByNode ? "node-and-git" : "git",
  };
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
    writeFileSync(partial, `${roots}${certificates.join("\n")}\n`, { mode: 0o644 });
    renameSync(partial, bundle);
  } catch (e) {
    report.warnings.push(`the CA bundle for git could not be written to ${bundle}: ${(e as Error).message}`);
    return;
  }
  env.GIT_SSL_CAINFO = bundle;
  // an https:// proxy signed by the internal CA: git verifies it with its own setting
  env.GIT_PROXY_SSL_CAINFO ||= bundle;
  report.gitCaBundle = bundle;
}

/**
 * Node read NODE_EXTRA_CA_CERTS at its start, unless the variable came later (from
 * apps/live-host/.env) or one certificate in the file was broken (Node then drops the
 * whole file). Whatever Node's store lacks is added here. False when Node still does
 * not trust them.
 */
function trustInNode(certificates: string[], opts: EgressOptions, path: string, report: EgressReport): boolean {
  const store = opts.caStore === undefined ? nodeCaStore() : opts.caStore;
  if (!store) return true; // this Node cannot tell; it read the variable at its start
  const known = new Set(store.get().map(fingerprint));
  const missing = certificates.filter((c) => !known.has(fingerprint(c)));
  if (missing.length === 0) return true;
  try {
    store.set([...store.get(), ...missing]);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
    report.warnings.push(
      `the certificates in NODE_EXTRA_CA_CERTS=${path} could not be added to Node's store (${code}): only git trusts them`,
    );
    return false;
  }
}

function nodeCaStore(): EgressOptions["caStore"] {
  const api = tls as {
    getCACertificates?: (type: string) => string[];
    setDefaultCACertificates?: (certificates: string[]) => void;
  };
  const { getCACertificates: get, setDefaultCACertificates: set } = api;
  if (typeof get !== "function" || typeof set !== "function") return null;
  return { get: () => get("default"), set: (certificates) => set(certificates) };
}

function isCertificate(pem: string): boolean {
  try {
    new X509Certificate(pem);
    return true;
  } catch {
    return false;
  }
}

function fingerprint(pem: string): string {
  try {
    return new X509Certificate(pem).fingerprint256;
  } catch {
    return pem;
  }
}

/** Node's own switch (Node 24.5+, 25.4+): fetch and http(s).request follow the given env */
function nodeSetProxy(): ((env: NodeJS.ProcessEnv) => unknown) | undefined {
  const set = (http as { setGlobalProxyFromEnv?: (env?: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv;
  return typeof set === "function" ? (env) => set(env) : undefined;
}

/** a proxy value the way curl reads it: without a scheme, it is http:// */
function curlStyle(value: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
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
  // not a readable http(s) URL ("user:pass@proxy:3128", a "/" in the password, a
  // socks5:// proxy): everything up to the LAST @ goes, the scheme stays
  if (!isProxyUrl(value)) return value.replace(/^([a-z][a-z0-9+.-]*:\/\/)?.*@/is, "$1***@");
  const url = new URL(value);
  if (url.username || url.password) {
    url.username = "***";
    url.password = "";
  }
  return url.toString().replace(/\/$/, "");
}
