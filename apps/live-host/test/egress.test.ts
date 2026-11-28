/**
 * Outbound traffic in a corporate network (src/egress.ts): Node's own requests take
 * HTTPS_PROXY like git does, read the way curl reads it; git trusts
 * NODE_EXTRA_CA_CERTS like Node does; and neither the banner nor a warning carries the
 * proxy's credentials.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { runGit } from "../src/adapters/git/run.ts";
import { describeError, PROXY_HINT } from "../src/domain/error-detail.ts";
import { configureEgress, configureEgressProxy, type EgressOptions, GIT_CA_BUNDLE, maskProxy } from "../src/egress.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "ca");
const ACME_ROOT = readFileSync(join(FIXTURES, "acme-root.crt"), "utf8").trim();
const OTHER_ROOT = readFileSync(join(FIXTURES, "other-root.crt"), "utf8").trim();
const BROKEN = "-----BEGIN CERTIFICATE-----\nMIIbroken\n-----END CERTIFICATE-----";
const KEY = "-----BEGIN PRIVATE KEY-----\nMIGHAgEAsecretkeymaterial\n-----END PRIVATE KEY-----";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function dir(): string {
  const d = mkdtempSync(join(tmpdir(), "diq-egress-"));
  dirs.push(d);
  return d;
}
function file(content: string): string {
  const path = join(dir(), "file.pem");
  writeFileSync(path, content);
  return path;
}
/** a CA store that records what Node would be told, holding `initial` */
function store(initial: string[] = []): NonNullable<EgressOptions["caStore"]> & { certificates: string[] } {
  const s = {
    certificates: [...initial],
    get: () => [...s.certificates],
    set: (certificates: string[]) => {
      s.certificates = [...certificates];
    },
  };
  return s;
}
const noProxySwitch: EgressOptions = { setProxy: () => undefined, caStore: store() };

test("no proxy, no CA: direct, nothing switched on, nothing to warn about", () => {
  const calls: unknown[] = [];
  const env: NodeJS.ProcessEnv = {};
  const report = configureEgress(env, dir(), { setProxy: (e) => calls.push(e) });
  assert.deepEqual(report, { warnings: [] });
  assert.equal(calls.length, 0);
  assert.equal(env.GIT_SSL_CAINFO, undefined);
});

test("HTTPS_PROXY switches Node's proxy on; credentials never reach the report", () => {
  const calls: NodeJS.ProcessEnv[] = [];
  const env: NodeJS.ProcessEnv = { HTTPS_PROXY: "http://svc:s3cret@proxy.acme.example:3128", NO_PROXY: "keycloak" };
  const report = configureEgress(env, dir(), { setProxy: (e) => calls.push(e) });
  assert.equal(report.proxy, "http://***@proxy.acme.example:3128");
  assert.equal(report.proxyFor, "node-and-git");
  assert.equal(report.noProxy, "keycloak");
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(calls, [{ HTTPS_PROXY: "http://svc:s3cret@proxy.acme.example:3128", NO_PROXY: "keycloak" }]);
  assert.ok(!JSON.stringify(report).includes("s3cret"));
});

test("read like curl: the lower-case name wins (with a warning when they differ), no scheme means http://", () => {
  const calls: NodeJS.ProcessEnv[] = [];
  const report = configureEgress(
    {
      HTTPS_PROXY: "http://old-proxy:3128",
      https_proxy: "proxy.acme.internal:3128",
      NO_PROXY: "keycloak",
      no_proxy: "keycloak,.acme.internal",
    },
    dir(),
    { setProxy: (e) => calls.push(e) },
  );
  assert.equal(report.proxy, "proxy.acme.internal:3128");
  assert.equal(report.noProxy, "keycloak,.acme.internal");
  assert.deepEqual(calls, [{ HTTPS_PROXY: "http://proxy.acme.internal:3128", NO_PROXY: "keycloak,.acme.internal" }]);
  assert.deepEqual(report.warnings, [
    "HTTPS_PROXY and https_proxy are both set and differ: Node and git use https_proxy (proxy.acme.internal:3128)",
    "NO_PROXY and no_proxy are both set and differ: Node and git use no_proxy (keycloak,.acme.internal)",
  ]);
});

test("warnings: only HTTP_PROXY, ALL_PROXY, NO_PROXY ranges and wildcards, no proxy support in Node", () => {
  const httpOnly = configureEgress({ HTTP_PROXY: "http://proxy:3128" }, dir(), noProxySwitch);
  assert.equal(httpOnly.proxyFor, "node");
  assert.deepEqual(httpOnly.warnings, [
    "only HTTP_PROXY is set: the Live Host's own https requests use it, git's https traffic goes direct; set HTTPS_PROXY to the same URL",
  ]);

  const all = configureEgress({ ALL_PROXY: "http://proxy:3128" }, dir(), noProxySwitch);
  assert.equal(all.proxy, undefined);
  assert.match(all.warnings.join("\n"), /ALL_PROXY is set without HTTPS_PROXY: git uses it, the Live Host's own/);

  const ranges = configureEgress(
    { HTTPS_PROXY: "http://proxy:3128", NO_PROXY: "10.0.0.0/8, *.acme.internal, keycloak" },
    dir(),
    noProxySwitch,
  );
  assert.deepEqual(ranges.warnings, [
    "NO_PROXY entry 10.0.0.0/8 is an address range: git honors it, the Live Host's own requests do not; list the host names or addresses instead",
    "NO_PROXY entry *.acme.internal: the Live Host's own requests honor it, git does not; write .acme.internal instead",
  ]);

  const oldNode = configureEgress({ HTTPS_PROXY: "http://proxy:3128" }, dir(), { setProxy: null });
  assert.match(oldNode.warnings.join("\n"), /set NODE_USE_ENV_PROXY=1 \(git uses the proxy either way\)/);
  const switched = configureEgress({ HTTPS_PROXY: "http://proxy:3128", NODE_USE_ENV_PROXY: "1" }, dir(), {
    setProxy: null,
  });
  assert.deepEqual(switched.warnings, []);
});

test("Node's real switch: a password never reaches a warning, a broken HTTP_PROXY leaves HTTPS_PROXY on", () => {
  const set = (http as { setGlobalProxyFromEnv?: (env: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv;
  if (typeof set !== "function") return; // Node < 24.5: nothing to switch
  try {
    for (const env of [
      { HTTPS_PROXY: "j_doe:s3cret@proxy.acme.internal:3128" },
      { HTTPS_PROXY: "http://svc-designiq:Xy7/kP2q-s3cret@proxy.acme.internal:3128" },
      { HTTPS_PROXY: "http://proxy:3128", HTTP_PROXY: "ACME\\jdoe:s3cret@proxy:8080" },
    ]) {
      const report = configureEgressProxy(env);
      assert.ok(!JSON.stringify(report).includes("s3cret"), JSON.stringify(report));
    }
    const calls: NodeJS.ProcessEnv[] = [];
    const report = configureEgressProxy(
      { HTTPS_PROXY: "http://proxy:3128", HTTP_PROXY: "http://a:Xy7/kP@p:1" },
      { setProxy: (e) => calls.push(e) },
    );
    assert.deepEqual(calls, [{ HTTPS_PROXY: "http://proxy:3128" }], "the unreadable HTTP_PROXY stays out");
    assert.match(
      report.warnings[0] ?? "",
      /^HTTP_PROXY cannot be read as an http:\/\/ or https:\/\/ URL \(http:\/\/\*\*\*@p:1\)/,
    );
  } finally {
    set({});
  }
});

test("maskProxy: credentials go, also with a '/' or '@' in the password and without a scheme", () => {
  assert.equal(maskProxy("http://u:p@proxy:3128/"), "http://***@proxy:3128");
  assert.equal(maskProxy("https://proxy.acme.example:8443"), "https://proxy.acme.example:8443");
  assert.equal(maskProxy("http://svc:Xy7/kP2q@proxy.acme.internal:3128"), "http://***@proxy.acme.internal:3128");
  assert.equal(maskProxy("u:p@proxy:3128"), "***@proxy:3128");
  assert.equal(maskProxy("socks5://user:p@ss@proxy:1080"), "socks5://***@proxy:1080");
});

test("NODE_EXTRA_CA_CERTS: git gets one bundle of the system roots and the extra CA, for servers and proxy", () => {
  const data = dir();
  const system = file(`${OTHER_ROOT}\n`);
  const extra = file(`${ACME_ROOT}\n`);
  const env: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: extra };
  const report = configureEgress(env, data, {
    systemBundles: ["/nonexistent/bundle.crt", system],
    caStore: store([ACME_ROOT]),
  });
  const bundle = join(data, GIT_CA_BUNDLE);
  assert.deepEqual(report, {
    extraCa: { path: extra, certificates: 1, trustedBy: "node-and-git" },
    gitCaBundle: bundle,
    warnings: [],
  });
  assert.equal(env.GIT_SSL_CAINFO, bundle, "every git child inherits it");
  assert.equal(env.GIT_PROXY_SSL_CAINFO, bundle, "an https:// proxy on the internal CA too");
  assert.equal(readFileSync(bundle, "utf8"), `${OTHER_ROOT}\n${ACME_ROOT}\n`);
});

test("what Node did not load (the variable came from a .env file) is added to its store", () => {
  const ca = store([OTHER_ROOT]);
  const report = configureEgress({ NODE_EXTRA_CA_CERTS: file(`${ACME_ROOT}\n`) }, dir(), {
    systemBundles: [],
    caStore: ca,
  });
  assert.deepEqual(ca.certificates, [OTHER_ROOT, ACME_ROOT]);
  assert.equal(report.extraCa?.trustedBy, "node-and-git");

  const refusing = {
    get: () => [OTHER_ROOT],
    set: () => {
      throw Object.assign(new Error("no"), { code: "ERR_X" });
    },
  };
  const failed = configureEgress({ NODE_EXTRA_CA_CERTS: file(`${ACME_ROOT}\n`) }, dir(), {
    systemBundles: [],
    caStore: refusing,
  });
  assert.equal(failed.extraCa?.trustedBy, "git");
  assert.match(failed.warnings.join("\n"), /could not be added to Node's store \(ERR_X\): only git trusts them/);
});

test("a broken certificate and a private key in the file stay out of Node's store and the bundle", () => {
  const data = dir();
  const ca = store();
  const report = configureEgress({ NODE_EXTRA_CA_CERTS: file(`${BROKEN}\n${ACME_ROOT}\n${KEY}\n`) }, data, {
    systemBundles: [],
    caStore: ca,
  });
  assert.equal(report.extraCa?.certificates, 1);
  assert.match(report.warnings.join("\n"), /1 of 2 certificates cannot be read and are left out/);
  assert.deepEqual(ca.certificates, [ACME_ROOT]);
  const bundle = readFileSync(join(data, GIT_CA_BUNDLE), "utf8");
  assert.equal(bundle, `${ACME_ROOT}\n`);
  assert.ok(!bundle.includes("PRIVATE KEY"));
});

test("the operator's own GIT_SSL_CAINFO wins; no system bundle still serves the extra CA, with a warning", () => {
  const extra = file(`${ACME_ROOT}\n${OTHER_ROOT}\n`);
  const own: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: extra, GIT_SSL_CAINFO: "/certs/git-bundle.pem" };
  const kept = configureEgress(own, dir(), { systemBundles: [], caStore: store() });
  assert.equal(kept.gitCaBundle, "/certs/git-bundle.pem");
  assert.equal(own.GIT_SSL_CAINFO, "/certs/git-bundle.pem");
  assert.equal(kept.extraCa?.certificates, 2);

  const data = dir();
  const report = configureEgress({ NODE_EXTRA_CA_CERTS: extra }, data, {
    systemBundles: ["/nonexistent/bundle.crt"],
    caStore: store(),
  });
  assert.match(
    report.warnings.join("\n"),
    /no system CA bundle found: .* public hosts such as github.com fail for git/,
  );
  assert.equal(readFileSync(join(data, GIT_CA_BUNDLE), "utf8"), `${ACME_ROOT}\n${OTHER_ROOT}\n`);
});

test("an unreadable or empty NODE_EXTRA_CA_CERTS is a warning, and git keeps its roots", () => {
  const missing: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: "/certs/missing.pem" };
  const gone = configureEgress(missing, dir());
  assert.deepEqual(gone.warnings, [
    "NODE_EXTRA_CA_CERTS=/certs/missing.pem cannot be read (ENOENT): Node and git trust only the public CAs",
  ]);
  assert.equal(missing.GIT_SSL_CAINFO, undefined);

  const env: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: file("not a certificate\n") };
  assert.match(configureEgress(env, dir()).warnings[0] ?? "", /holds no readable PEM certificate/);
  assert.equal(env.GIT_SSL_CAINFO, undefined);
});

/** a proxy that records each CONNECT and refuses it with 403: no traffic leaves the machine */
async function refusingProxy(): Promise<{ url: string; seen: string[]; close: () => Promise<unknown> }> {
  const seen: string[] = [];
  const proxy = http.createServer((_req, res) => res.end());
  proxy.on("connect", (req, socket) => {
    seen.push(req.url ?? "");
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const { port } = proxy.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((resolve) => proxy.close(resolve)) };
}

test("Node's own switch: after configureEgress, fetch goes through HTTPS_PROXY (NO_PROXY respected)", async () => {
  const proxy = await refusingProxy();
  try {
    configureEgress({ HTTPS_PROXY: proxy.url, NO_PROXY: "bypass.invalid" }, dir());
    const refused = await fetch("https://designiq-egress-test.invalid/").catch((e: unknown) => e);
    await fetch("https://bypass.invalid/").catch(() => undefined);
    assert.deepEqual(proxy.seen, ["designiq-egress-test.invalid:443"]);
    // the proxy's refusal reads as one, with the hint that fits it
    assert.ok(describeError(refused).endsWith(`[${PROXY_HINT}]`), describeError(refused));
  } finally {
    (http as { setGlobalProxyFromEnv?: (env: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv?.({});
    await proxy.close();
  }
});

test("git through a refusing proxy: its fatal line, with the proxy hint", async () => {
  const proxy = await refusingProxy();
  try {
    const failed = await runGit(["ls-remote", "https://designiq-egress-test.invalid/acme/processes.git"], {
      env: { ...process.env, https_proxy: proxy.url, HTTPS_PROXY: proxy.url, GIT_TERMINAL_PROMPT: "0" },
    }).catch((e: unknown) => e);
    const line = describeError(failed);
    assert.match(line, /^fatal: unable to access/);
    assert.ok(line.endsWith(`[${PROXY_HINT}]`), line);
  } finally {
    await proxy.close();
  }
});
