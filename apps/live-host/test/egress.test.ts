/**
 * Outbound traffic in a corporate network (src/egress.ts): Node's own requests take
 * HTTPS_PROXY like git does, git trusts NODE_EXTRA_CA_CERTS like Node does, and the
 * banner says which, without the proxy's credentials.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { configureEgress, GIT_CA_BUNDLE, maskProxy } from "../src/egress.ts";

const CERT = (n: number): string => `-----BEGIN CERTIFICATE-----\nMIIcert${n}\n-----END CERTIFICATE-----\n`;

function dir(): string {
  return mkdtempSync(join(tmpdir(), "diq-egress-"));
}

test("no proxy, no CA: direct, nothing switched on, nothing to warn about", () => {
  const calls: unknown[] = [];
  const env: NodeJS.ProcessEnv = {};
  const report = configureEgress(env, dir(), { setProxy: (e) => calls.push(e) });
  assert.deepEqual(report, { warnings: [] });
  assert.equal(calls.length, 0);
  assert.equal(env.GIT_SSL_CAINFO, undefined);
});

test("HTTPS_PROXY switches Node's proxy on from the same env; credentials never reach the report", () => {
  const calls: NodeJS.ProcessEnv[] = [];
  const env: NodeJS.ProcessEnv = { HTTPS_PROXY: "http://svc:s3cret@proxy.acme.example:3128", NO_PROXY: "keycloak" };
  const report = configureEgress(env, dir(), { setProxy: (e) => calls.push(e) });
  assert.equal(report.proxy, "http://***@proxy.acme.example:3128");
  assert.equal(report.noProxy, "keycloak");
  assert.deepEqual(report.warnings, []);
  assert.equal(calls[0], env, "Node reads the very env git inherits");
  assert.ok(!JSON.stringify(report).includes("s3cret"));
});

test("lower-case https_proxy / no_proxy count like the upper-case ones", () => {
  const report = configureEgress({ https_proxy: "http://proxy:3128", no_proxy: ".acme.internal" }, dir(), {
    setProxy: () => undefined,
  });
  assert.equal(report.proxy, "http://proxy:3128");
  assert.equal(report.noProxy, ".acme.internal");
});

test("warnings: only HTTP_PROXY, a proxy that is no URL, a Node without proxy support, a failing switch", () => {
  const httpOnly = configureEgress({ HTTP_PROXY: "http://proxy:3128" }, dir(), { setProxy: () => undefined });
  assert.match(httpOnly.warnings.join("\n"), /HTTP_PROXY is set but HTTPS_PROXY is not: https requests .* go direct/);

  const noUrl = configureEgress({ HTTPS_PROXY: "svc:s3cret@proxy:3128" }, dir(), { setProxy: () => undefined });
  assert.equal(noUrl.proxy, "***@proxy:3128");
  assert.match(noUrl.warnings.join("\n"), /HTTPS_PROXY is not an http:\/\/ or https:\/\/ URL \(\*\*\*@proxy:3128\)/);
  assert.ok(!JSON.stringify(noUrl).includes("s3cret"));

  const oldNode = configureEgress({ HTTPS_PROXY: "http://proxy:3128" }, dir(), { setProxy: null });
  assert.match(oldNode.warnings.join("\n"), /set NODE_USE_ENV_PROXY=1 \(git uses the proxy either way\)/);
  const oldNodeSwitched = configureEgress({ HTTPS_PROXY: "http://proxy:3128", NODE_USE_ENV_PROXY: "1" }, dir(), {
    setProxy: null,
  });
  assert.deepEqual(oldNodeSwitched.warnings, []);

  const failing = configureEgress({ HTTPS_PROXY: "http://proxy:3128" }, dir(), {
    setProxy: () => {
      throw new Error("Invalid proxy URL");
    },
  });
  assert.match(failing.warnings.join("\n"), /the proxy could not be enabled for Node's requests: Invalid proxy URL/);
});

test("maskProxy: URL credentials and anything before an @ are masked", () => {
  assert.equal(maskProxy("http://u:p@proxy:3128/"), "http://***@proxy:3128");
  assert.equal(maskProxy("https://proxy.acme.example:8443"), "https://proxy.acme.example:8443");
  assert.equal(maskProxy("u:p@proxy:3128"), "***@proxy:3128");
  assert.equal(maskProxy("socks5://u:p@proxy:1080"), "socks5://***@proxy:1080");
});

test("NODE_EXTRA_CA_CERTS: git gets one bundle, the system roots and the extra CA, under the data dir", () => {
  const data = dir();
  const system = join(dir(), "ca-certificates.crt");
  writeFileSync(system, CERT(1) + CERT(2));
  const extra = join(dir(), "acme-root.pem");
  writeFileSync(extra, CERT(9));
  const env: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: extra };
  const report = configureEgress(env, data, { systemBundles: ["/nonexistent/bundle.crt", system] });
  const bundle = join(data, GIT_CA_BUNDLE);
  assert.deepEqual(report, { extraCa: { path: extra, certificates: 1 }, gitCaBundle: bundle, warnings: [] });
  assert.equal(env.GIT_SSL_CAINFO, bundle, "every git child inherits it");
  assert.equal(readFileSync(bundle, "utf8"), CERT(1) + CERT(2) + CERT(9));
});

test("the operator's own GIT_SSL_CAINFO wins; no system bundle still serves the extra CA, with a warning", () => {
  const extra = join(dir(), "acme-root.pem");
  writeFileSync(extra, CERT(9) + CERT(8));
  const own: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: extra, GIT_SSL_CAINFO: "/certs/git-bundle.pem" };
  const kept = configureEgress(own, dir(), { systemBundles: [] });
  assert.equal(kept.gitCaBundle, "/certs/git-bundle.pem");
  assert.equal(own.GIT_SSL_CAINFO, "/certs/git-bundle.pem");
  assert.equal(kept.extraCa?.certificates, 2);

  const data = dir();
  const bare: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: extra };
  const report = configureEgress(bare, data, { systemBundles: ["/nonexistent/bundle.crt"] });
  assert.match(
    report.warnings.join("\n"),
    /no system CA bundle found: .* public hosts such as github.com fail for git/,
  );
  assert.equal(readFileSync(join(data, GIT_CA_BUNDLE), "utf8"), CERT(9) + CERT(8));
});

test("an unreadable or empty NODE_EXTRA_CA_CERTS is a warning, and git keeps its roots", () => {
  const missing: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: "/certs/missing.pem" };
  const gone = configureEgress(missing, dir());
  assert.deepEqual(gone.warnings, [
    "NODE_EXTRA_CA_CERTS=/certs/missing.pem cannot be read (ENOENT): Node and git trust only the public CAs",
  ]);
  assert.equal(missing.GIT_SSL_CAINFO, undefined);

  const empty = join(dir(), "empty.pem");
  writeFileSync(empty, "not a certificate\n");
  const env: NodeJS.ProcessEnv = { NODE_EXTRA_CA_CERTS: empty };
  assert.match(configureEgress(env, dir()).warnings[0] ?? "", /holds no PEM certificate/);
  assert.equal(env.GIT_SSL_CAINFO, undefined);
});

test("Node's own switch: after configureEgress, fetch goes through HTTPS_PROXY (NO_PROXY respected)", async () => {
  const seen: string[] = [];
  // a proxy that only records the CONNECT and refuses it: no traffic leaves the machine
  const proxy = http.createServer((_req, res) => res.end());
  proxy.on("connect", (req, socket) => {
    seen.push(req.url ?? "");
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const { port } = proxy.address() as { port: number };
  try {
    configureEgress({ HTTPS_PROXY: `http://127.0.0.1:${port}`, NO_PROXY: "bypass.invalid" }, dir());
    await fetch("https://designiq-egress-test.invalid/").catch(() => undefined);
    await fetch("https://bypass.invalid/").catch(() => undefined);
    assert.deepEqual(seen, ["designiq-egress-test.invalid:443"]);
  } finally {
    (http as { setGlobalProxyFromEnv?: (env: NodeJS.ProcessEnv) => unknown }).setGlobalProxyFromEnv?.({});
    await new Promise((resolve) => proxy.close(resolve));
  }
});
