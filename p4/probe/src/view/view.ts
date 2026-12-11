/**
 * The designIQ Probe view: one inline script, bundled with ext-apps' App class
 * (probe/build.ts), for a host that runs it in a sandboxed srcdoc frame.
 *
 * Boot: before connecting it records the timing, the origin, the visibility and
 * every storage try (each in its own try/catch, reading what an earlier boot left
 * before writing its own boot id; indexedDB and caches finish while it connects).
 * A plain `message` listener notes every host message by name before ext-apps
 * checks it. Then it connects, records the host's info, capabilities and context,
 * declares one inline height (as the real widget does, autoResize off), waits up to
 * 5 s for the tool input and result, and looks for its key in every text block
 * (KEY_SOURCE), in structuredContent.key and in _meta. With the key it logs its
 * boot (probe_log, which answers the boot number), reads its state
 * (probe_state_get) and shows it. Without one it says so and logs the boot under no
 * key; a key that comes later boots the same boot id under it.
 *
 * After the boot it logs host-context changes, visibility changes, whether the frame
 * is in the window's view (IntersectionObserver), a heartbeat every 15 s with the
 * animation frames since the last one (sent in batches: the first at once, then
 * every 4, or at once after a gap, a visibility change or the end), BroadcastChannel
 * hellos and acks of other views, CSP violations and errors; events from before
 * the key are queued and sent once it is known. The buttons set a state, send a
 * message to Claude, update the model context, switch the display mode, and mark
 * the action the user is about to take (so the report can tie each remount to it).
 * Host requests wait up to 10 minutes (a host may hold them for the user's
 * approval). No host call may crash it: every one is guarded.
 *
 * The big view's app-only tools are the small view's (bound to its resource, as
 * designIQ local binds its tools to its first widget's): when the host refuses
 * those here, it falls back to its own (*_big) and logs the refusal.
 *
 * Privacy: the log gets ids, names, timings and origins, never a URL's path or
 * query, the full user agent or the model-context codeword (only its first two
 * characters; the view shows it whole).
 *
 * No eval (zod runs without its JIT, jitless.ts), no network, no external fonts: it
 * runs under a strict CSP.
 */
// first: zod without its JIT before ext-apps creates a schema (a strict CSP reports zod's eval probe)
import "./jitless.ts";

import { App } from "@modelcontextprotocol/ext-apps";

import { KEY_SOURCE, META_KEY, PROBE_VERSION } from "../names.ts";
import type { AppToolRoute, BootData, KeyFound, RawMessage, ResultSummary, StorageName, StorageTry } from "../wire.ts";

declare global {
  interface Window {
    __probeT0?: number;
    __probeVariant?: string;
    __probeBulkBytes?: number;
  }
}

const tMain = performance.now();
const wallAtMain = Date.now();
const visibilityAtStart = document.visibilityState;
const KEY_RE = new RegExp(KEY_SOURCE);
const HEARTBEAT_MS = 15_000;
/** heartbeats sent together; the first of a boot goes at once */
const BEATS_PER_SEND = 4;
/** a heartbeat gap longer than this is sent at once */
const GAP_SEND_MS = 25_000;
const WAIT_MS = 5_000;
/** host messages noted by name before ext-apps checks them */
const RAW_MAX = 40;
/** every host request's timeout: a host may hold one for the user's approval, longer than the SDK's 60 s */
const LONG = { timeout: 600_000 };
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SLOT = "designiq-probe";

function randomId(n: number): string {
  const bytes = new Uint8Array(n);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let s = "";
  for (const b of bytes) s += BASE32[b & 31];
  return s;
}

const bootId = randomId(8);
const variant = window.__probeVariant ?? "small";

const describe = (e: unknown): string => {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  if (e && typeof e === "object" && "name" in e && "message" in e) {
    return `${String((e as { name: unknown }).name)}: ${String((e as { message: unknown }).message)}`;
  }
  return String(e);
};

const since = (t: number): number => Math.round(performance.now() - t);
const clock = (): string => new Date().toTimeString().slice(0, 8);

// ── host messages by name, before ext-apps sees them ─────────────────────────

const raw = { first: [] as RawMessage[], counts: {} as Record<string, number>, otherSources: 0 };
window.addEventListener("message", (e: MessageEvent) => {
  try {
    if (e.source !== window.parent) {
      raw.otherSources++;
      return;
    }
    const d = e.data as Record<string, unknown> | null;
    const isObject = d !== null && typeof d === "object";
    const m = !isObject
      ? "(no object)"
      : typeof d.method === "string"
        ? d.method
        : "error" in d
          ? "error"
          : "result" in d
            ? "response"
            : "(no method)";
    raw.counts[m] = (raw.counts[m] ?? 0) + 1;
    if (raw.first.length >= RAW_MAX || !isObject) return;
    const body = (typeof d.method === "string" ? d.params : (d.result ?? d.error)) as
      Record<string, unknown> | undefined;
    const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body).slice(0, 12) : [];
    const id = typeof d.id === "string" || typeof d.id === "number" ? d.id : null;
    const content = body && Array.isArray(body.content) ? (body.content as Array<{ type?: unknown }>) : null;
    raw.first.push({
      t: since(tMain),
      m,
      id,
      keys,
      ...(content ? { types: content.slice(0, 8).map((c) => String(c?.type)) } : {}),
    });
  } catch {
    /* a message the probe cannot read is no reason to stop */
  }
});

// ── the page ────────────────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

const root = document.getElementById("probe") ?? document.body.appendChild(el("main", { id: "probe" }));
root.textContent = "";

const header = el("header");
header.append(el("h1", {}, variant === "big" ? "designIQ Probe, big view" : "designIQ Probe view"));
const status = el("p", { id: "status", class: "status" }, "Starting.");
header.append(status);
root.append(header);

const buttons = el("div", { class: "buttons" });
root.append(buttons);
const outcome = el("p", { id: "outcome", class: "outcome" }, "");
root.append(outcome);

const facts = el("dl", { id: "facts" });
root.append(facts);
const factRows = new Map<string, HTMLElement>();
function fact(id: string, label: string, value: string): void {
  let dd = factRows.get(id);
  if (!dd) {
    const dt = el("dt", {}, label);
    dd = el("dd", { id });
    facts.append(dt, dd);
    factRows.set(id, dd);
  }
  dd.textContent = value;
}

root.append(el("h2", {}, "Before you try something, mark it here"));
const marks = el("div", { class: "buttons marks" });
root.append(marks);

root.append(el("h2", {}, "Events"));
const events = el("ol", { id: "events", class: "events" });
root.append(events);

/** a box over the frame's own viewport: IntersectionObserver measures how much of the frame the window shows */
const sentinel = el("div", { id: "probe-sentinel", "aria-hidden": "true" });
document.body.append(sentinel);

function button(parent: HTMLElement, id: string, label: string, onClick: () => Promise<void>): HTMLButtonElement {
  const b = el("button", { id, type: "button" }, label);
  b.disabled = true;
  b.addEventListener("click", () => {
    onClick().catch((e: unknown) => note(`${label} failed: ${describe(e)}`));
  });
  parent.append(b);
  return b;
}

function note(text: string): void {
  const li = el("li", {}, `${clock()} ${text}`);
  events.prepend(li);
  while (events.children.length > 30) events.lastElementChild?.remove();
}

/** the outcome of a button, shown under the buttons and kept in the events */
function tell(text: string): void {
  outcome.textContent = text;
  note(text);
}

function setPhase(phase: string): void {
  document.body.dataset.phase = phase;
}

// ── frames and the first paint ──────────────────────────────────────────────

let frames = 0;
let tFirstFrame: number | null = null;
try {
  const countFrames = (): void => {
    frames++;
    requestAnimationFrame(countFrames);
  };
  requestAnimationFrame(countFrames);
  // two frames after the first render: painted
  requestAnimationFrame(() => requestAnimationFrame(() => (tFirstFrame ??= performance.now())));
} catch {
  /* no animation frames: frames stays 0, which the heartbeat reports */
}

// ── checks before connecting ────────────────────────────────────────────────

const storage: Partial<Record<StorageName, StorageTry>> = {};
const bcHeard: unknown[] = [];
let channel: BroadcastChannel | undefined;
const queued: Array<{ event: string; data: unknown }> = [];

interface Tried {
  readonly detail: string;
  readonly was?: string | null;
}

function tryStorage(name: StorageName, fn: () => Tried): void {
  const t = performance.now();
  try {
    const r = fn();
    storage[name] = { ok: true, detail: r.detail, ...("was" in r ? { was: r.was ?? null } : {}), ms: since(t) };
  } catch (e) {
    storage[name] = { ok: false, detail: describe(e), ms: since(t) };
  }
}

async function tryAsync(name: StorageName, fn: () => Promise<Tried>, ms = 1500): Promise<void> {
  const t = performance.now();
  try {
    const timeout = new Promise<Tried>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout: no answer in ${ms} ms`)), ms),
    );
    const r = await Promise.race([fn(), timeout]);
    storage[name] = { ok: true, detail: r.detail, ...("was" in r ? { was: r.was ?? null } : {}), ms: since(t) };
  } catch (e) {
    storage[name] = { ok: false, detail: describe(e), ms: since(t) };
  }
}

/** a probe boot id read back, or null: nothing else of what storage holds is kept */
const probeId = (v: unknown): string | null => (typeof v === "string" && /^[A-Z2-7]{8}$/.test(v) ? v : null);

/** the synchronous tries now; the asynchronous ones started now, finished while the view connects */
function checks(): Promise<void> {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    tryStorage(name, () => {
      const s = window[name];
      const was = s.getItem(SLOT);
      s.setItem(SLOT, bootId);
      const back = s.getItem(SLOT);
      return {
        detail: `wrote and read back ${back === bootId ? "the same value" : "another value"}, ${s.length} item(s) now`,
        was: probeId(was),
      };
    });
  }
  tryStorage("cookie", () => {
    const before = document.cookie;
    const was = /(?:^|;\s*)designiq-probe=([A-Z2-7]{8})/.exec(before)?.[1] ?? null;
    document.cookie = `${SLOT}=${bootId}; SameSite=None; Secure; Max-Age=86400`;
    return { detail: document.cookie.includes(bootId) ? "wrote and read back" : "wrote, did not read it back", was };
  });
  tryStorage("broadcastChannel", () => {
    channel = new BroadcastChannel(SLOT);
    channel.onmessage = (e: MessageEvent) => {
      const d = (e.data ?? {}) as { t?: unknown; key?: unknown; bootId?: unknown };
      bcHeard.push(d);
      void send("bc-message", {
        type: typeof d.t === "string" ? d.t : "?",
        fromKey: typeof d.key === "string" ? d.key : null,
        fromBoot: probeId(d.bootId),
      });
      if (d.t === "hello") {
        try {
          channel?.postMessage({ t: "ack", key, bootId });
        } catch (err) {
          note(`BroadcastChannel ack failed: ${describe(err)}`);
        }
      }
    };
    return { detail: "constructed" };
  });
  tryStorage("windowName", () => {
    const before = window.name;
    const was = /^designiq-probe ([A-Z2-7]{8})$/.exec(before)?.[1] ?? null;
    window.name = `designiq-probe ${bootId}`;
    const set = window.name === `designiq-probe ${bootId}`;
    return {
      detail: `was ${was ? "a probe boot id" : before === "" ? "empty" : "another value"}, now ${set ? "set" : "NOT set"}`,
      was,
    };
  });
  return Promise.all([
    tryAsync("indexedDB", async () => {
      if (typeof indexedDB === "undefined") throw new Error("Absent: no indexedDB");
      return await new Promise<Tried>((resolve, reject) => {
        const req = indexedDB.open(SLOT, 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore("kv");
        };
        req.onsuccess = () => {
          const db = req.result;
          try {
            const tx = db.transaction("kv", "readwrite");
            const kv = tx.objectStore("kv");
            let was: string | null = null;
            const get = kv.get("last");
            get.onsuccess = () => {
              was = probeId(get.result);
              kv.put(bootId, "last");
            };
            tx.oncomplete = () => {
              db.close();
              resolve({ detail: "opened, read and wrote", was });
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error ?? new Error("transaction failed"));
            };
          } catch (e) {
            db.close();
            reject(e);
          }
        };
        req.onerror = () => reject(req.error ?? new Error("open failed"));
        req.onblocked = () => reject(new Error("Blocked: open blocked"));
      });
    }),
    tryAsync("caches", async () => {
      if (typeof caches === "undefined") throw new Error("Absent: no caches (not a secure context?)");
      const cache = await caches.open(SLOT);
      // a key only: nothing is fetched
      const slot = "https://designiq-probe.invalid/last";
      const hit = await cache.match(slot);
      const was = hit ? probeId(await hit.text()) : null;
      await cache.put(slot, new Response(bootId));
      return { detail: "opened, read and wrote", was };
    }),
  ]).then(() => undefined);
}

// ── what the log may keep of the frame's place ──────────────────────────────

/** a URL as its origin and which parts it has; about: (srcdoc) kept whole */
function scrubUrl(u: string): string {
  if (u === "") return "";
  if (/^about:/i.test(u)) return u.slice(0, 40);
  if (/^data:/i.test(u)) return "data:";
  try {
    const x = new URL(u);
    if (x.protocol === "blob:") return `blob: ${new URL(x.pathname).origin}`;
    return (
      `${x.origin}${x.pathname !== "/" && x.pathname !== "" ? " +path" : ""}` +
      `${x.search ? " +query" : ""}${x.hash ? " +hash" : ""}`
    );
  } catch {
    return "(not a URL)";
  }
}

function referrerOf(): BootData["referrer"] {
  const r = document.referrer;
  if (!r) return null;
  try {
    const x = new URL(r);
    return { origin: x.origin, path: x.pathname !== "/" && x.pathname !== "", query: x.search !== "" };
  } catch {
    return { origin: "(not a URL)", path: false, query: false };
  }
}

/** the product tokens that tell Claude's builds apart, and the OS word; nothing else of the user agent */
function userAgentTokens(): string {
  const ua = navigator.userAgent;
  const os = /\b(Macintosh|Windows|Linux|Android|iPhone|iPad|CrOS)\b/.exec(ua)?.[1];
  const products = ua.match(/\b(Chrome|Electron|Claude|HeadlessChrome)\/[\d.]+/g) ?? [];
  return [os, ...products].filter(Boolean).join(" ");
}

// ── the host ────────────────────────────────────────────────────────────────

const app = new App(
  { name: "designiq-probe-view", version: PROBE_VERSION },
  { availableDisplayModes: ["inline", "fullscreen"] },
  // as the real widget (apps/web/src/mcp-app/bridge.ts makeApp): one declared inline height, no auto-resize
  { autoResize: false },
);

let key: string | null = null;
let bootNumber: number | null = null;
let booted = false;
let bootGen = 0;
let failedSends = 0;
let currentState: string | null = null;
let tConnected: number | null = null;
let tInput: number | null = null;
let tResult: number | null = null;
let inputArgs: Record<string, unknown> | null = null;
let inputs = 0;
const results: Array<Record<string, unknown>> = [];
let wake: (() => void) | undefined;
let route: AppToolRoute = { via: "small", smallRefused: null };

async function rawCall(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = (await app.callServerTool({ name, arguments: args }, LONG)) as {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
  };
  const text = res.content?.find((c) => c.type === "text")?.text ?? "";
  if (res.isError) throw new Error(text || `${name} failed`);
  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * one app-only call → its JSON answer; isError throws with the server's text. The
 * big view tries the small view's tool first; a refusal that is not the server's
 * own ("<tool> failed: ...") switches it to its own *_big tools for good.
 */
async function callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (route.via === "big") return rawCall(`${name}_big`, args);
  try {
    return await rawCall(name, args);
  } catch (e) {
    const refused = describe(e);
    if (variant !== "big" || refused.includes(`${name} failed:`)) throw e;
    const before = route;
    route = { via: "big", smallRefused: refused.slice(0, 200) };
    const patched =
      args.event === "boot" && args.data && typeof args.data === "object"
        ? { ...args, data: { ...(args.data as object), appTools: route } }
        : args;
    try {
      const r = await rawCall(`${name}_big`, patched);
      note(`${name} was refused (${refused}); the big view's own ${name}_big works`);
      fact("f-route", "App tools", `the big view's own (the small view's were refused: ${refused})`);
      return r;
    } catch (e2) {
      route = before;
      throw new Error(`${refused}; ${name}_big too: ${describe(e2)}`);
    }
  }
}

/** an event to the probe's log; queued until the boot is logged */
async function send(event: string, data: unknown): Promise<void> {
  if (!booted) {
    if (queued.length < 50) queued.push({ event, data });
    return;
  }
  try {
    await callTool("probe_log", { key, boot: bootId, event, data });
  } catch (e) {
    failedSends++;
    note(`log of ${event} failed: ${describe(e)}`);
  }
}

function summarize(r: Record<string, unknown> | undefined): ResultSummary {
  if (!r)
    return { arrived: false, texts: 0, types: [], textChars: 0, structuredContent: null, meta: null, isError: false };
  const content = Array.isArray(r.content) ? (r.content as Array<{ type?: unknown; text?: unknown }>) : [];
  const texts = content.filter((c) => c.type === "text" && typeof c.text === "string");
  const sc = r.structuredContent;
  const meta = r._meta;
  return {
    arrived: true,
    texts: texts.length,
    types: content.map((c) => String(c.type)),
    textChars: texts.reduce((n, c) => n + String(c.text).length, 0),
    structuredContent: sc && typeof sc === "object" ? Object.keys(sc) : null,
    meta: meta && typeof meta === "object" ? Object.keys(meta) : null,
    isError: r.isError === true,
  };
}

function findKey(r: Record<string, unknown> | undefined): KeyFound {
  if (!r) return { content: null, structuredContent: null, meta: null };
  const content = Array.isArray(r.content) ? (r.content as Array<{ type?: unknown; text?: unknown }>) : [];
  let inContent: string | null = null;
  for (const c of content) {
    if (typeof c.text !== "string") continue;
    const m = KEY_RE.exec(c.text);
    if (m) {
      inContent = m[0];
      break;
    }
  }
  const sc = r.structuredContent as { key?: unknown } | undefined;
  const inSc = typeof sc?.key === "string" && KEY_RE.test(sc.key) ? sc.key : null;
  const meta = r._meta as Record<string, unknown> | undefined;
  const inMeta =
    typeof meta?.[META_KEY] === "string" && KEY_RE.test(meta[META_KEY] as string) ? (meta[META_KEY] as string) : null;
  return { content: inContent, structuredContent: inSc, meta: inMeta };
}

function hostContextSummary(): BootData["hostContext"] {
  try {
    const hc = app.getHostContext() as Record<string, unknown> | undefined;
    if (!hc) return null;
    const toolInfo = hc.toolInfo as { id?: unknown; tool?: { name?: unknown } } | undefined;
    return {
      keys: Object.keys(hc),
      toolInfoId: toolInfo?.id ?? null,
      toolName: typeof toolInfo?.tool?.name === "string" ? toolInfo.tool.name : null,
      displayMode: typeof hc.displayMode === "string" ? hc.displayMode : null,
      availableDisplayModes: Array.isArray(hc.availableDisplayModes) ? (hc.availableDisplayModes as string[]) : null,
      locale: typeof hc.locale === "string" ? hc.locale : null,
      platform: typeof hc.platform === "string" ? hc.platform : null,
      theme: typeof hc.theme === "string" ? hc.theme : null,
      containerDimensions: hc.containerDimensions ?? null,
      safeAreaInsets: hc.safeAreaInsets ?? null,
    };
  } catch (e) {
    note(`getHostContext failed: ${describe(e)}`);
    return null;
  }
}

app.ontoolinput = (params) => {
  inputs++;
  if (tInput === null) tInput = performance.now();
  else void send("tool-input-again", { argumentKeys: Object.keys(params.arguments ?? {}) });
  inputArgs = (params.arguments ?? {}) as Record<string, unknown>;
  note(`tool input: ${Object.keys(inputArgs).join(", ") || "no arguments"}`);
  wake?.();
};

app.ontoolresult = (params) => {
  const r = params as unknown as Record<string, unknown>;
  results.push(r);
  if (tResult === null) tResult = performance.now();
  const found = findKey(r);
  note(`tool result: ${JSON.stringify(summarize(r)).slice(0, 160)}`);
  if (results.length > 1) void send("tool-result-again", { summary: summarize(r), keyFound: found });
  if (booted && key === null && (found.content ?? found.structuredContent ?? found.meta)) {
    void send("late-key", { keyFound: found });
    lateBoot?.(r);
  }
  wake?.();
};

app.ontoolcancelled = (params) => {
  note("tool cancelled");
  void send("tool-cancelled", { reason: typeof params.reason === "string" ? params.reason.slice(0, 120) : null });
};

app.onhostcontextchanged = (params) => {
  const p = params as Record<string, unknown>;
  const toolInfo = p.toolInfo as { id?: unknown } | undefined;
  note(`host context changed: ${Object.keys(p).join(", ")}`);
  void send("hostcontext-changed", {
    keys: Object.keys(p),
    ...(typeof p.displayMode === "string" ? { displayMode: p.displayMode } : {}),
    ...(toolInfo ? { toolInfoId: toolInfo.id ?? null } : {}),
    ...(p.containerDimensions ? { containerDimensions: p.containerDimensions } : {}),
    ...(p.safeAreaInsets ? { safeAreaInsets: p.safeAreaInsets } : {}),
  });
  showHost();
};

/** what the view knows at its end: how long since its last heartbeat (a pause shows here) and the host messages */
function endData(): Record<string, unknown> {
  return {
    sinceLastBeatMs: since(lastBeat),
    beats,
    frames,
    inView,
    visibility: document.visibilityState,
    uptimeMs: since(tMain),
    rawCounts: raw.counts,
  };
}

app.onteardown = async () => {
  note("teardown");
  await Promise.race([
    Promise.all([sendBeats("teardown"), send("teardown", endData())]),
    new Promise((r) => setTimeout(r, 500)),
  ]);
  return {};
};

let lastVisibilityChange = performance.now();
document.addEventListener("visibilitychange", () => {
  const sinceLastMs = since(lastVisibilityChange);
  lastVisibilityChange = performance.now();
  note(`visibility ${document.visibilityState}`);
  void sendBeats("visibility");
  void send("visibility", { state: document.visibilityState, sinceLastMs, sinceLastBeatMs: since(lastBeat) });
});
window.addEventListener("pagehide", (e) => {
  void sendBeats("pagehide");
  void send("pagehide", { persisted: e.persisted, ...endData() });
});
document.addEventListener("securitypolicyviolation", (e) => {
  void send("csp-violation", {
    directive: e.violatedDirective,
    blocked: scrubUrl(e.blockedURI),
    sample: e.sample?.slice(0, 80) ?? "",
  });
});
window.addEventListener("error", (e) => {
  void send("error", { where: "window", message: e.message, at: `${scrubUrl(e.filename)}:${e.lineno}` });
});
window.addEventListener("unhandledrejection", (e) => {
  void send("error", { where: "promise", message: describe(e.reason) });
});

// ── is the frame in the window's view ───────────────────────────────────────

/** null until the first observation; a hidden card or one scrolled away reads false while the page stays "visible" */
let inView: boolean | null = null;
let ratio: number | null = null;
let lastViewChange = performance.now();
try {
  new IntersectionObserver(
    (entries) => {
      const e = entries.at(-1);
      if (!e) return;
      ratio = Math.round(e.intersectionRatio * 100) / 100;
      const now = e.isIntersecting && e.intersectionRatio > 0;
      if (now === inView) return;
      const sinceLastMs = since(lastViewChange);
      lastViewChange = performance.now();
      const first = inView === null;
      inView = now;
      fact("f-inview", "In view", `${now ? "yes" : "no"} (ratio ${ratio}) since ${clock()}`);
      if (!first) void sendBeats("in-view");
      void send("in-view", { inView: now, ratio, first, sinceLastMs, sinceLastBeatMs: since(lastBeat) });
    },
    { threshold: [0, 0.5, 1] },
  ).observe(sentinel);
} catch (e) {
  fact("f-inview", "In view", `not measured: ${describe(e)}`);
}

function showHost(): void {
  const hc = hostContextSummary();
  fact(
    "f-display",
    "Display",
    hc
      ? `${hc.displayMode ?? "?"} (available: ${(hc.availableDisplayModes ?? []).join(", ") || "?"})`
      : "no host context",
  );
  fact(
    "f-toolinfo",
    "toolInfo",
    hc ? `id ${JSON.stringify(hc.toolInfoId)}, tool ${hc.toolName ?? "?"}` : "no host context",
  );
}

// ── the buttons ─────────────────────────────────────────────────────────────

async function setState(value: string): Promise<void> {
  if (key === null) {
    tell("No key: the state cannot be set.");
    return;
  }
  const t = performance.now();
  const r = await callTool("probe_state_set", { key, state: value, boot: bootId });
  currentState = value;
  fact("f-state", "State", `${value}, set ${clock()} by pid ${String(r.pid)} (${String(r.client)})`);
  tell(`State ${value} set in ${since(t)} ms via pid ${String(r.pid)}.`);
}

let messages = 0;
async function sendMessage(): Promise<void> {
  const n = ++messages;
  const text = `Probe message ${n} from view ${key ?? "without a key"}. Please reply with OK only.`;
  const t = performance.now();
  tell(`Message ${n} sent ${clock()}, waiting for the host.`);
  void send("message-sent", { n, text });
  try {
    const result = await app.sendMessage({ role: "user", content: [{ type: "text", text }] }, LONG);
    const ms = since(t);
    tell(`Message ${n} resolved after ${ms} ms${result?.isError ? " (isError)" : ""}.`);
    void send("message-resolved", { n, ms, result: result ?? null });
  } catch (e) {
    const ms = since(t);
    tell(`Message ${n} rejected after ${ms} ms: ${describe(e)}`);
    void send("message-rejected", { n, ms, error: describe(e) });
  }
}

let contexts = 0;
async function tellModel(): Promise<void> {
  const n = ++contexts;
  const codeword = `${randomId(4)}-${randomId(4)}`;
  const say = (word: string): string =>
    `The designIQ Probe view ${key ?? "without a key"} reports: its state is ${currentState ?? "none"}, ` +
    `and its codeword is ${word}.`;
  const t = performance.now();
  // the log keeps two characters only: Claude may read the log or its MCP log, and Q8 asks whether the word reached it
  const hint = codeword.slice(0, 2);
  void send("model-context-sent", { n, codewordHint: hint, text: say(`${hint}**-****`) });
  try {
    await app.updateModelContext({ content: [{ type: "text", text: say(codeword) }] }, LONG);
    const ms = since(t);
    tell(`Model context ${n} (codeword ${codeword}) resolved after ${ms} ms. Ask Claude what the view reported.`);
    void send("model-context-resolved", { n, ms });
  } catch (e) {
    const ms = since(t);
    tell(`Model context ${n} (codeword ${codeword}) rejected after ${ms} ms: ${describe(e)}`);
    void send("model-context-rejected", { n, ms, error: describe(e) });
  }
}

async function displayMode(mode: "inline" | "fullscreen"): Promise<void> {
  const t = performance.now();
  void send("display-mode-requested", { mode });
  try {
    const r = await app.requestDisplayMode({ mode }, LONG);
    const ms = since(t);
    tell(`Asked for ${mode}, got ${r?.mode ?? "?"} after ${ms} ms.`);
    void send("display-mode-result", { requested: mode, mode: r?.mode ?? null, ms });
  } catch (e) {
    const ms = since(t);
    tell(`Asked for ${mode}: ${describe(e)}`);
    void send("display-mode-error", { requested: mode, error: describe(e), ms });
  }
  showHost();
}

/** the actions the questions ask about: the user marks one, then does it, and the report ties the next boots to it */
const MARKS = [
  ["reload", "Reload the chat"],
  ["scroll", "Scroll away and back"],
  ["reopen", "Close and reopen the chat"],
  ["restart", "Restart Claude"],
  ["panel", "Side panel or fullscreen"],
  ["hide", "Hide or minimize the window"],
] as const;

async function mark(action: string, label: string): Promise<void> {
  await send("mark", { action, label });
  tell(`Marked "${label}" at ${clock()}. Now do it.`);
}

const allButtons = [
  button(buttons, "set-a", "Set state A", () => setState("A")),
  button(buttons, "set-b", "Set state B", () => setState("B")),
  button(buttons, "send-message", "Send message to Claude", sendMessage),
  button(buttons, "model-context", "Tell Claude via model context", tellModel),
  button(buttons, "fullscreen", "Fullscreen", () => displayMode("fullscreen")),
  button(buttons, "inline", "Inline", () => displayMode("inline")),
  ...MARKS.map(([action, label]) => button(marks, `mark-${action}`, label, () => mark(action, label))),
];

// ── heartbeat ───────────────────────────────────────────────────────────────

interface Beat {
  readonly seq: number;
  readonly gapMs: number;
  readonly frames: number;
  readonly visibility: string;
  readonly inView: boolean | null;
  readonly at: number;
}

let lastBeat = performance.now();
let beats = 0;
let framesAtBeat = 0;
const pendingBeats: Beat[] = [];

/** the heartbeats not sent yet, in one probe_log call */
function sendBeats(why: string): Promise<void> {
  if (pendingBeats.length === 0) return Promise.resolve();
  return send("heartbeat", { beats: pendingBeats.splice(0), failedSends, why });
}

function heartbeat(): void {
  const gapMs = since(lastBeat);
  lastBeat = performance.now();
  beats++;
  const f = frames - framesAtBeat;
  framesAtBeat = frames;
  pendingBeats.push({ seq: beats, gapMs, frames: f, visibility: document.visibilityState, inView, at: Date.now() });
  fact("f-heartbeat", "Heartbeat", `${beats}, last ${clock()} (gap ${Math.round(gapMs / 1000)} s, ${f} frames)`);
  if (beats === 1) void sendBeats("first");
  else if (gapMs > GAP_SEND_MS) void sendBeats("gap");
  else if (pendingBeats.length >= BEATS_PER_SEND) void sendBeats("batch");
}

// ── boot ────────────────────────────────────────────────────────────────────

/** the inline height the real widget declares after connecting (480, 420 below 600 px wide), unless the host fixes it */
function declareHeight(): number | null {
  try {
    const hc = app.getHostContext() as Record<string, unknown> | undefined;
    if (typeof hc?.displayMode === "string" && hc.displayMode !== "inline") return null;
    const c = (hc?.containerDimensions ?? {}) as { height?: unknown; maxHeight?: unknown };
    if (typeof c.height === "number") return null;
    let h = window.innerWidth >= 600 ? 480 : 420;
    if (typeof c.maxHeight === "number") h = Math.min(h, c.maxHeight);
    void Promise.resolve(app.sendSizeChanged({ height: h })).catch(() => undefined);
    return h;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  setPhase("checks");
  fact("f-boot", "Boot", `id ${bootId}`);
  const storageDone = checks();
  const tChecked = performance.now();
  const ancestors = (() => {
    try {
      const a = location.ancestorOrigins;
      return a ? Array.from(a) : null;
    } catch {
      return null;
    }
  })();
  fact("f-origin", "Origin", `${self.origin} (${location.protocol} ${location.href.slice(0, 40)})`);

  setPhase("connecting");
  status.textContent = "Connecting to the host.";
  let connectError: string | null = null;
  // a host that never answers ui/initialize leaves connect() pending: say so, nothing can be logged without it
  const slow = setTimeout(() => {
    if (tConnected === null) status.textContent = "The host has not answered the connection for 10 s.";
  }, 10_000);
  try {
    await app.connect();
    tConnected = performance.now();
    clearTimeout(slow);
  } catch (e) {
    clearTimeout(slow);
    connectError = describe(e);
    status.textContent = `Could not connect to the host: ${connectError}`;
    note(status.textContent);
    setPhase("no-host");
    return;
  }
  let hostInfo: unknown;
  let hostCapabilities: string[] | null = null;
  let hostCapabilityDetail: Record<string, unknown> | null = null;
  try {
    const v = app.getHostVersion() as { name?: unknown; version?: unknown; title?: unknown } | undefined;
    hostInfo = v ? { name: v.name ?? null, version: v.version ?? null, ...(v.title ? { title: v.title } : {}) } : null;
  } catch (e) {
    hostInfo = { error: describe(e) };
  }
  try {
    const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
    if (caps) {
      hostCapabilities = Object.keys(caps);
      hostCapabilityDetail = {};
      for (const k of ["message", "updateModelContext", "sandbox", "serverTools", "serverResources"]) {
        if (!(k in caps)) continue;
        const s = JSON.stringify(caps[k]) ?? "null";
        hostCapabilityDetail[k] = s.length > 600 ? `${s.slice(0, 600)}...` : caps[k];
      }
    }
  } catch {
    hostCapabilities = null;
  }
  fact("f-host", "Host", `${JSON.stringify(hostInfo)}; capabilities ${(hostCapabilities ?? []).join(", ") || "none"}`);
  showHost();
  const declaredHeight = declareHeight();

  status.textContent = "Waiting for the tool input and result.";
  setPhase("waiting");
  const tWait = performance.now();
  while ((inputArgs === null || results.length === 0) && since(tWait) < WAIT_MS) {
    await new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, 250);
    });
  }
  wake = undefined;
  await storageDone;
  fact(
    "f-storage",
    "Storage",
    (Object.keys(storage) as StorageName[])
      .map((n) => {
        const s = storage[n];
        const kept = s?.was ? " (kept an earlier boot's id)" : "";
        return `${n} ${s?.ok ? "ok" : (s?.detail.split(":")[0] ?? "failed")}${kept}`;
      })
      .join(", "),
  );
  const waitedMs = since(tWait);
  const first = results[0];
  const found = findKey(first);
  key = found.content ?? found.structuredContent ?? found.meta;
  const keyFrom = found.content
    ? "content"
    : found.structuredContent
      ? "structuredContent"
      : found.meta
        ? "_meta"
        : null;
  const distinct = new Set([found.content, found.structuredContent, found.meta].filter((k): k is string => k !== null));
  const summary = summarize(first);
  fact(
    "f-fields",
    "Result fields",
    summary.arrived
      ? `content ${summary.texts} text(s)${summary.structuredContent ? ", structuredContent" : ", no structuredContent"}` +
          `${summary.meta ? ", _meta" : ", no _meta"}; input ${inputArgs ? "yes" : "no"}`
      : `no tool result in ${waitedMs} ms; input ${inputArgs ? "yes" : "no"}`,
  );
  fact(
    "f-key",
    "Key",
    key
      ? `${key} (found in ${[found.content && "content", found.structuredContent && "structuredContent", found.meta && "_meta"].filter(Boolean).join(", ")})`
      : "NOT found",
  );

  const boot: BootData = {
    variant,
    bulkBytes: window.__probeBulkBytes ?? 0,
    origin: String(self.origin),
    protocol: location.protocol,
    href: scrubUrl(location.href),
    ancestorOrigins: ancestors,
    referrer: referrerOf(),
    isSecureContext: window.isSecureContext,
    userAgent: userAgentTokens(),
    visibilityAtStart,
    visibility: document.visibilityState,
    storage,
    timing: {
      t0: typeof window.__probeT0 === "number" ? window.__probeT0 : null,
      tMain,
      tFirstFrame,
      tChecked,
      tConnected,
      tInput,
      tResult,
      tKey: performance.now(),
      timeOrigin: performance.timeOrigin,
      wallAtMain,
    },
    connectError,
    hostInfo,
    hostCapabilities,
    hostCapabilityDetail,
    hostContext: hostContextSummary(),
    input: { arrived: inputArgs !== null, argumentKeys: inputArgs ? Object.keys(inputArgs) : [] },
    result: summary,
    keyFound: found,
    keyFrom,
    keyConflict: distinct.size > 1,
    waitedMs,
    late: false,
    delivered: { toolInput: inputs, toolResult: results.length },
    raw: { first: [...raw.first], counts: { ...raw.counts }, otherSources: raw.otherSources },
    appTools: route,
    declaredHeight,
  };
  lateBoot = (r) => {
    // a result with a key after the boot without one: the view takes the key and boots the same boot id under it
    const late = findKey(r);
    const lateKey = late.content ?? late.structuredContent ?? late.meta;
    if (key !== null || lateKey === null) return;
    key = lateKey;
    fact("f-key", "Key", `${lateKey} (found late, after ${since(tWait)} ms)`);
    void finishBoot({
      ...boot,
      result: summarize(r),
      keyFound: late,
      keyFrom: late.content ? "content" : late.structuredContent ? "structuredContent" : "_meta",
      waitedMs: since(tWait),
      late: true,
      delivered: { toolInput: inputs, toolResult: results.length },
      raw: { first: [...raw.first], counts: { ...raw.counts }, otherSources: raw.otherSources },
      appTools: route,
      timing: { ...boot.timing, tFirstFrame, tResult, tKey: performance.now() },
    });
  };
  await finishBoot(boot);
}

/** set once the first boot is logged without a key: a later result with one boots under it */
let lateBoot: ((r: Record<string, unknown>) => void) | undefined;

/**
 * logs the boot under the key (or none), reads the key's state and shows it; a
 * later call (the key came late) takes over, and the earlier one stops at its next step
 */
async function finishBoot(boot: BootData): Promise<void> {
  const gen = ++bootGen;
  booted = true;
  try {
    const answer = await callTool("probe_log", { key, boot: bootId, event: "boot", data: boot });
    if (gen !== bootGen) return;
    bootNumber = typeof answer.boot === "number" ? answer.boot : null;
    fact(
      "f-boot",
      "Boot",
      `${bootNumber ?? "?"} (id ${bootId}), logged via pid ${String(answer.pid)} (${String(answer.client)})`,
    );
  } catch (e) {
    if (gen !== bootGen) return;
    failedSends++;
    fact("f-boot", "Boot", `id ${bootId}; the boot could not be logged: ${describe(e)}`);
  }
  for (const q of queued.splice(0)) void send(q.event, q.data);
  try {
    channel?.postMessage({ t: "hello", key, bootId });
  } catch (e) {
    note(`BroadcastChannel post failed: ${describe(e)}`);
  }

  if (key === null) {
    status.textContent = "No key found in the tool result: this view cannot restore a state.";
    fact("f-state", "State", "no key");
    setPhase("no-key");
  } else {
    try {
      const got = await callTool("probe_state_get", { key });
      if (gen !== bootGen) return;
      const state = got.state as { value?: string; at?: string; pid?: number } | null;
      currentState = state?.value ?? null;
      fact(
        "f-state",
        "State",
        state?.value ? `${state.value} (restored; set ${state.at ?? "?"} by pid ${String(state.pid)})` : "none set yet",
      );
      void send("state-restored", { state: state ?? null, servedByPid: got.pid ?? null, tReady: performance.now() });
      status.textContent = `Ready: view ${key}, boot ${bootNumber ?? "?"}.`;
    } catch (e) {
      if (gen !== bootGen) return;
      fact("f-state", "State", `could not be read: ${describe(e)}`);
      status.textContent = `Ready, but the state could not be read: ${describe(e)}`;
    }
    setPhase("ready");
  }
  for (const b of allButtons) b.disabled = false;
  if (bcHeard.length > 0) note(`BroadcastChannel heard ${bcHeard.length} message(s)`);
  if (beatTimer === undefined) {
    lastBeat = performance.now();
    framesAtBeat = frames;
    beatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  }
}

let beatTimer: ReturnType<typeof setInterval> | undefined;

main().catch((e: unknown) => {
  status.textContent = `The probe view failed: ${describe(e)}`;
  setPhase("failed");
  void send("error", { where: "main", message: describe(e) });
});
