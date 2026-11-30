/**
 * The network address a WebSocket upgrade comes from, for the connection cap
 * (domain/conn-limit.ts). Behind a reverse proxy the socket's peer is the proxy. A
 * forwarded header names the client, but a client can send any header it likes to a
 * port it reaches directly, and Caddy passes a client's own Fly-Client-IP on
 * unchanged. So the header counts only when the peer is a proxy the operator names in
 * LIVE_TRUSTED_PROXIES; everything else is the socket address.
 *
 * X-Forwarded-For lists every hop, each proxy appending the address it saw: the
 * client is the rightmost address that is not a trusted proxy (whatever a client wrote
 * itself stands to the left of it). A single-address header (Fly-Client-IP in a cell,
 * where Fly's edge sets it) is taken as it is.
 */
import type { IncomingHttpHeaders } from "node:http";
import { BlockList, isIP } from "node:net";

import type { ConnectionLimits } from "../domain/conn-limit.ts";

export interface ClientAddressConfig {
  /** LIVE_TRUSTED_PROXIES: addresses and ranges, comma-separated, plus the words
   *  loopback, private and all */
  trustedProxies: string;
  /** LIVE_CLIENT_IP_HEADER: x-forwarded-for, or a header carrying one address */
  header: string;
}

export interface ClientAddress {
  /** the client's address for this upgrade */
  of(peer: string | undefined, headers: IncomingHttpHeaders): string;
  /** for the banner: where the address comes from */
  readonly describe: string;
  /** entries of LIVE_TRUSTED_PROXIES that are no address or range, ignored */
  readonly problems: readonly string[];
}

const LOOPBACK: Array<[string, number, "ipv4" | "ipv6"]> = [
  ["127.0.0.0", 8, "ipv4"],
  ["::1", 128, "ipv6"],
];
const PRIVATE: Array<[string, number, "ipv4" | "ipv6"]> = [
  ["10.0.0.0", 8, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["fc00::", 7, "ipv6"],
];

export function clientAddress(cfg: ClientAddressConfig): ClientAddress {
  const header = cfg.header.trim().toLowerCase() || "x-forwarded-for";
  const trusted = new BlockList();
  const problems: string[] = [];
  let all = false;
  const entries = cfg.trustedProxies
    .split(/[\s,]+/)
    .map((e) => e.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const word = entry.toLowerCase();
    if (word === "all") all = true;
    else if (word === "loopback") for (const [net, bits, type] of LOOPBACK) trusted.addSubnet(net, bits, type);
    else if (word === "private") for (const [net, bits, type] of PRIVATE) trusted.addSubnet(net, bits, type);
    else if (!addEntry(trusted, entry)) problems.push(entry);
  }
  const isTrusted = (address: string): boolean =>
    all || (isIP(address) !== 0 && trusted.check(address, family(address)));
  const named = entries.filter((e) => !problems.includes(e));

  return {
    describe:
      named.length === 0
        ? "the socket address (LIVE_TRUSTED_PROXIES is not set)"
        : `${header} from ${all ? "any peer" : named.join(", ")}, else the socket address`,
    problems: problems.map(
      (entry) => `LIVE_TRUSTED_PROXIES entry ${entry} is no address or range (or loopback, private, all): ignored`,
    ),
    of(peer, headers) {
      const socket = normalize(peer ?? "") ?? "unknown";
      if (!isTrusted(socket)) return socket;
      const raw = headers[header];
      const values = (Array.isArray(raw) ? raw.join(",") : (raw ?? "")).split(",").filter((v) => v.trim() !== "");
      if (values.length === 0) return socket;
      if (header !== "x-forwarded-for") return normalize(values[0] ?? "") ?? socket;
      // from the right: each trusted proxy appended the address it saw. The first
      // hop that is no trusted proxy is the client; a hop that cannot be read
      // stops the walk (what stands left of it is the client's own writing); when
      // every hop is trusted, the nearest one counts, never the leftmost
      let nearest: string | undefined;
      for (let i = values.length - 1; i >= 0; i--) {
        const hop = normalize(values[i] ?? "");
        if (hop === undefined) return nearest ?? socket;
        if (!isTrusted(hop)) return hop;
        nearest ??= hop;
      }
      return nearest ?? socket;
    },
  };
}

function addEntry(list: BlockList, entry: string): boolean {
  const [address = "", bits] = entry.split("/");
  const normalized = normalize(address);
  if (normalized === undefined) return false;
  const type = family(normalized);
  if (bits === undefined) {
    list.addAddress(normalized, type);
    return true;
  }
  const prefix = Number(bits);
  if (!/^\d+$/.test(bits) || prefix > (type === "ipv4" ? 32 : 128)) return false;
  list.addSubnet(normalized, prefix, type);
  return true;
}

function family(address: string): "ipv4" | "ipv6" {
  return isIP(address) === 6 ? "ipv6" : "ipv4";
}

/** an address as one form: no port, no brackets, an IPv4-mapped IPv6 as IPv4; undefined if none */
function normalize(value: string): string | undefined {
  let v = value.trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(v);
  if (bracketed?.[1]) v = bracketed[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  if (mapped?.[1]) v = mapped[1];
  return isIP(v) === 0 ? undefined : v.toLowerCase();
}

/** LIVE_MAX_WS_PER_IP's default: connections of one address that have not signed in */
export const PER_ADDRESS_DEFAULT = 100;

/**
 * The connection cap's settings from the env server.ts hands over: the limits (each
 * a positive whole number, or the boot stops with the variable's name) and where the
 * client address comes from. A cell sits behind Fly's edge alone, which sets
 * Fly-Client-IP; on-prem trusts no peer until the operator names its proxies.
 */
export function wsSettings(
  env: NodeJS.ProcessEnv,
  cell: boolean,
): { limits: ConnectionLimits; address: ClientAddressConfig } {
  return {
    limits: {
      total: positiveInt(env, "LIVE_MAX_WS", 400),
      // before sign-in only: everyone behind one office NAT or proxy reconnects at once
      // after a proxy restart, and 40 refused a burst of 30 people with two tabs each
      // for a moment (acceptance finding 44)
      perAddress: positiveInt(env, "LIVE_MAX_WS_PER_IP", PER_ADDRESS_DEFAULT),
      perUser: positiveInt(env, "LIVE_MAX_WS_PER_USER", 40),
      // a quarter of the slots, at least one address's worth, may wait for a sign-in
      pending: positiveInt(
        env,
        "LIVE_MAX_WS_PENDING",
        Math.max(
          positiveInt(env, "LIVE_MAX_WS_PER_IP", PER_ADDRESS_DEFAULT),
          Math.floor(positiveInt(env, "LIVE_MAX_WS", 400) / 4),
        ),
      ),
    },
    address: {
      trustedProxies: env.LIVE_TRUSTED_PROXIES ?? (cell ? "all" : ""),
      header: env.LIVE_CLIENT_IP_HEADER || (cell ? "fly-client-ip" : "x-forwarded-for"),
    },
  };
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive whole number (got "${raw}")`);
  return n;
}
