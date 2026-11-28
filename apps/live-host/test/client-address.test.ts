/**
 * The client address the connection cap counts per (src/http/client-address.ts): a
 * forwarded header only from a proxy the operator trusts, the rightmost untrusted
 * X-Forwarded-For hop, the socket address otherwise.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clientAddress } from "../src/http/client-address.ts";

const xff = (value: string) => ({ "x-forwarded-for": value });

test("without LIVE_TRUSTED_PROXIES the socket address counts, whatever the headers say", () => {
  const a = clientAddress({ trustedProxies: "", header: "x-forwarded-for" });
  assert.equal(a.of("::ffff:172.18.0.4", xff("10.1.2.3")), "172.18.0.4");
  assert.equal(a.of("203.0.113.9", { "fly-client-ip": "198.51.100.1" }), "203.0.113.9");
  assert.equal(a.describe, "the socket address (LIVE_TRUSTED_PROXIES is not set)");
});

test("from a trusted proxy: the rightmost X-Forwarded-For hop that is not a trusted proxy", () => {
  const a = clientAddress({ trustedProxies: "172.16.0.0/12, 127.0.0.1", header: "" });
  // what a client wrote itself stands left of the address the proxy appended
  assert.equal(a.of("::ffff:172.18.0.4", xff("6.6.6.6, 10.20.30.40")), "10.20.30.40");
  assert.equal(a.of("172.18.0.4", xff("10.20.30.40, 172.18.0.9")), "10.20.30.40", "a second trusted hop is skipped");
  assert.equal(a.of("172.18.0.4", { "x-forwarded-for": ["10.0.0.1", "10.0.0.2"] }), "10.0.0.2");
  assert.equal(a.of("172.18.0.4", xff("[2001:db8::7]:51000, 10.0.0.5:4431")), "10.0.0.5", "ports and brackets go");
  assert.equal(a.of("172.18.0.4", {}), "172.18.0.4", "no header: the proxy's own address");
  assert.equal(a.of("172.18.0.4", xff("172.18.0.2")), "172.18.0.2", "every hop trusted: the leftmost");
  assert.equal(a.of("172.18.0.4", xff("garbage")), "172.18.0.4");
  assert.equal(a.of("192.0.2.1", xff("10.20.30.40")), "192.0.2.1", "an untrusted peer's header counts for nothing");
  assert.equal(a.describe, "x-forwarded-for from 172.16.0.0/12, 127.0.0.1, else the socket address");
});

test("the words loopback, private and all; a single-address header like Fly's", () => {
  const words = clientAddress({ trustedProxies: "loopback private", header: "x-forwarded-for" });
  assert.equal(words.of("127.0.0.1", xff("203.0.113.5")), "203.0.113.5");
  assert.equal(words.of("::1", xff("203.0.113.5")), "203.0.113.5");
  assert.equal(words.of("192.168.1.10", xff("203.0.113.5")), "203.0.113.5");
  assert.equal(words.of("fd00::1", xff("203.0.113.5")), "203.0.113.5");
  assert.equal(words.of("203.0.113.1", xff("203.0.113.5")), "203.0.113.1");

  const fly = clientAddress({ trustedProxies: "all", header: "Fly-Client-IP" });
  assert.equal(fly.of("fdaa::3", { "fly-client-ip": "198.51.100.1" }), "198.51.100.1");
  assert.equal(fly.of("fdaa::3", {}), "fdaa::3");
  assert.equal(fly.describe, "fly-client-ip from any peer, else the socket address");
});

test("an entry that is no address or range is reported and ignored", () => {
  const a = clientAddress({ trustedProxies: "caddy, 10.0.0.0/33, 10.0.0.1", header: "x-forwarded-for" });
  assert.deepEqual(a.problems, [
    "LIVE_TRUSTED_PROXIES entry caddy is no address or range (or loopback, private, all): ignored",
    "LIVE_TRUSTED_PROXIES entry 10.0.0.0/33 is no address or range (or loopback, private, all): ignored",
  ]);
  assert.equal(a.of("10.0.0.1", xff("203.0.113.5")), "203.0.113.5");
});
