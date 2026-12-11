/**
 * probe_report's text: the whole log and every view's record summed up, compact,
 * plain text a user can copy. Times are the server's local time (the Mac's clock,
 * HH:MM:SS.mmm), the offset named once at the top; the log lines carry UTC. Every
 * list that grows with events is cut to its first and last entries and a count,
 * and a key's boots to its first and last six, so a long session stays pasteable.
 *
 * It answers, per question of the probe:
 *
 * - Q1 origin and storage per key, and whether a later boot found what an earlier left
 * - Q2 open calls, possible re-calls (same label, same _meta id or toolInfo id),
 *   keys that never booted and what booted then; per boot the user's latest mark,
 *   how the key's previous boot ended, other keys booting at the same moment and
 *   open calls just before
 * - Q3 the result fields each boot received, where it found its key, what the host
 *   sent by name before ext-apps checked it, and a key that came late
 * - Q4 the toolInfo ids per boot, compared with the open call's JSON-RPC id and _meta
 * - Q5 display modes, host-context changes, visibility, in-view changes, heartbeat
 *   gaps and animation frames
 * - Q6 messages with their timing; Q8 model-context updates; the host's info and
 *   declared capabilities per key
 * - Q7 states set and restored, and which keys probe_state was asked for
 * - Q9 boot timings of the big view beside the small ones, and whether the big view
 *   could call the app-only tools bound to the small view's resource
 * - Q10 the server processes, their parents, how many ran at once, which served what
 */
import type { LogLine, ViewRecord } from "./store.ts";
import { type BootData, type RawSummary, STORAGE_NAMES, type StorageTry } from "./wire.ts";

export interface ReportInput {
  readonly log: { readonly lines: readonly LogLine[]; readonly broken: number };
  readonly records: readonly ViewRecord[];
  readonly logFile: string;
  readonly viewsDir: string;
  /** earlier logs, renamed past their size limit */
  readonly rotated?: readonly string[];
  /** why the store cannot write, null when it can */
  readonly problem?: string | null;
  readonly now: Date;
  readonly build: string;
  readonly answeredBy: { readonly pid: number; readonly client: string };
  /** the local offset from UTC in minutes at an epoch ms (east positive); the process's own zone when absent */
  readonly offsetMinutes?: (ms: number) => number;
}

/** a heartbeat gap longer than this counts as a pause (the heartbeat is every 15 s) */
export const GAP_MS = 25_000;
/** a key's boots shown line by line: this many first and last */
const BOOTS_SHOWN = 6;
/** another view counts as alive at a boot when it logged within this before it (heartbeats go once a minute) */
const ALIVE_MS = 75_000;

let offsetOf: (ms: number) => number = (ms) => -new Date(ms).getTimezoneOffset();

const parse = (ts: string | undefined | null): number => (ts ? Date.parse(ts) : Number.NaN);
const time = (ts: string | undefined | null): string => {
  const ms = parse(ts);
  if (!Number.isFinite(ms)) return "?";
  return new Date(ms + offsetOf(ms) * 60_000).toISOString().slice(11, 23);
};
const offsetText = (ms: number): string => {
  const m = offsetOf(ms);
  const a = Math.abs(m);
  return `UTC${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
};
const secs = (ms: number): string => (ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);
const msText = (ms: number | null | undefined): string =>
  typeof ms === "number" && Number.isFinite(ms) ? `${Math.round(ms)} ms` : "?";
const json = (v: unknown, max = 160): string => {
  const s = JSON.stringify(v) ?? "undefined";
  return s.length > max ? `${s.slice(0, max)}...` : s;
};
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const median = (vals: readonly number[]): number | null => {
  if (vals.length === 0) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
};

/** a list cut to its first `head` and last `tail` entries, the rest counted */
function cut(items: readonly string[], head = 5, tail = 3): string[] {
  if (items.length <= head + tail + 1) return [...items];
  return [...items.slice(0, head), `... ${items.length - head - tail} more ...`, ...items.slice(-tail)];
}
const joined = (items: readonly string[], head?: number, tail?: number): string => cut(items, head, tail).join("; ");

interface ViewEvent {
  readonly line: LogLine;
  readonly ms: number;
  readonly name: string;
  readonly key: string;
  readonly bootId: string;
  readonly boot: number | null;
  readonly data: Record<string, unknown>;
}

function viewEvents(lines: readonly LogLine[]): ViewEvent[] {
  return lines.flatMap((line) => {
    if (!line.event.startsWith("view.")) return [];
    const d = line.data;
    return [
      {
        line,
        ms: parse(line.ts),
        name: line.event.slice("view.".length),
        key: str(d.key) ?? "?",
        bootId: str(d.bootId) ?? "?",
        boot: num(d.boot),
        data: rec(d.data),
      },
    ];
  });
}

const bootOf = (e: ViewEvent): BootData => e.data as unknown as BootData;

/** everything the report reads more than once */
interface Ctx {
  readonly lines: readonly LogLine[];
  readonly events: readonly ViewEvent[];
  readonly boots: readonly ViewEvent[];
  readonly marks: readonly ViewEvent[];
  readonly opens: ReadonlyArray<{ readonly line: LogLine; readonly ms: number }>;
  readonly records: readonly ViewRecord[];
  readonly reads: ReadonlyArray<{ readonly at: number; readonly uri: string }>;
  /** boot ids whose key came late: their boot under "none" belongs to the key */
  readonly lateIds: ReadonlySet<string>;
}

// ── Q10 ─────────────────────────────────────────────────────────────────────

function processSection(lines: readonly LogLine[], answeredBy: ReportInput["answeredBy"], now: number): string[] {
  const pids = [...new Set(lines.map((l) => l.pid))];
  // how many ran at once: each process from its first to its last line (its exit, or now for the one answering)
  const spans = pids.map((pid) => {
    const own = lines.filter((l) => l.pid === pid);
    const startAt = parse(own[0]?.ts);
    const exit = own.find((l) => l.event === "process-exit");
    const endAt = exit ? parse(exit.ts) : pid === answeredBy.pid ? now : parse(own.at(-1)?.ts);
    return { pid, startAt, endAt };
  });
  let most = 0;
  for (const s of spans) {
    const at = spans.filter((o) => o.startAt <= s.startAt && o.endAt >= s.startAt).length;
    most = Math.max(most, at);
  }
  const byParent = new Map<string, number[]>();
  for (const pid of pids) {
    const start = lines.find((l) => l.pid === pid && l.event === "process-start");
    const ppid = num(start?.data.ppid);
    const k = ppid === null ? "?" : String(ppid);
    byParent.set(k, [...(byParent.get(k) ?? []), pid]);
  }
  const out = [
    `Server processes (${pids.length} logged, at most ${most} running at once; a process without an exit line counts ` +
      `until its last line):`,
    `  by parent: ${[...byParent].map(([pp, ps]) => `ppid ${pp}: ${ps.join(", ")}`).join("; ")}`,
  ];
  const parts = pids.map((pid) => {
    const own = lines.filter((l) => l.pid === pid);
    const start = own.find((l) => l.event === "process-start");
    const inits = own.filter((l) => l.event === "initialize");
    const exit = own.find((l) => l.event === "process-exit");
    const calls = new Map<string, number>();
    for (const l of own.filter((x) => x.event === "tools/call")) {
      const name = str(l.data.name) ?? "?";
      calls.set(name, (calls.get(name) ?? 0) + 1);
    }
    const reads = new Map<string, number>();
    for (const l of own.filter((x) => x.event === "resources/read")) {
      const uri = str(l.data.uri) ?? "?";
      const stem = /\/(view(?:-big)?)-[0-9a-f]{8}\.html$/.exec(uri)?.[1] ?? uri;
      reads.set(stem, (reads.get(stem) ?? 0) + 1);
    }
    // Q4: which _meta keys the host put on its tools/call requests (claudecode/toolUseId, progressToken, ...)
    const metaKeys = new Map<string, number>();
    for (const l of own.filter((x) => x.event === "tools/call")) {
      for (const k of Object.keys(rec(l.data.meta))) metaKeys.set(k, (metaKeys.get(k) ?? 0) + 1);
    }
    const s = start?.data ?? {};
    return [
      `  pid ${pid}`,
      start
        ? `ppid ${String(s.ppid ?? "?")}, started ${time(start.ts)}, node ${str(s.node) ?? "?"} ${str(s.platform) ?? "?"} ${str(s.arch) ?? ""}`.trimEnd() +
          `, argv kind ${str(s.kind) ?? "none"}, build ${str(s.build) ?? "?"}`
        : `no start logged (first line ${time(own[0]?.ts)})`,
      ...(str(s.storeProblem) ? [`STORE: ${str(s.storeProblem)}`] : []),
      ...inits.map((i) => {
        const info = rec(i.data.clientInfo);
        return (
          `client ${str(info.name) ?? "?"} ${str(info.version) ?? ""}`.trimEnd() +
          ` (protocol ${str(i.data.protocolVersion) ?? "?"}, MCP Apps ${i.data.uiDeclared ? "declared" : "not declared"}, at ${time(i.ts)})`
        );
      }),
      calls.size > 0 ? `calls ${[...calls].map(([n, c]) => `${n} ${c}`).join(", ")}` : "no tool calls",
      reads.size > 0 ? `reads ${[...reads].map(([n, c]) => `${n} ${c}`).join(", ")}` : "no resource reads",
      metaKeys.size > 0
        ? `tools/call _meta keys ${[...metaKeys].map(([k, c]) => `${k} ${c}`).join(", ")}`
        : "no tools/call carried _meta",
      exit
        ? `exit ${time(exit.ts)} code ${String(exit.data.code)} (${str(exit.data.reason) ?? "?"})`
        : pid === answeredBy.pid
          ? "running (answered this report)"
          : `no exit logged (last line ${time(own.at(-1)?.ts)})`,
    ].join("; ");
  });
  out.push(...cut(parts, 8, 4));
  return out;
}

// ── a boot's parts ──────────────────────────────────────────────────────────

function storageText(b: BootData | undefined): string {
  if (!b?.storage) return "not reported";
  return STORAGE_NAMES.map((n) => {
    const t: StorageTry | undefined = b.storage[n];
    if (!t) return `${n} ?`;
    if (!t.ok) return `${n} ${t.detail.split(":")[0] ?? "failed"}`;
    if (n === "broadcastChannel") return `${n} constructed (whether views hear each other: see BroadcastChannel)`;
    const kept = t.was ? ", an earlier boot's id was there" : t.was === null ? ", nothing from an earlier boot" : "";
    return `${n} ok${n === "windowName" ? ` (${t.detail})` : ""}${kept}`;
  }).join(", ");
}

function fieldsText(b: BootData): string {
  const r = b.result;
  if (!r?.arrived) return "no tool result";
  const parts = [`content ${r.texts} text${r.texts === 1 ? "" : "s"} (${r.textChars} chars)`];
  if (r.types && r.types.some((t) => t !== "text")) parts.push(`block types [${r.types.join(",")}]`);
  parts.push(r.structuredContent ? `structuredContent [${r.structuredContent.join(",")}]` : "no structuredContent");
  parts.push(r.meta ? `_meta [${r.meta.join(",")}]` : "no _meta");
  if (r.isError) parts.push("isError");
  return parts.join(" + ");
}

function foundText(b: BootData): string {
  const where = [
    b.keyFound?.content ? "content" : null,
    b.keyFound?.structuredContent ? "structuredContent" : null,
    b.keyFound?.meta ? "_meta" : null,
  ].filter((x): x is string => x !== null);
  return where.length > 0 ? `key in ${where.join(", ")}${b.keyConflict ? " (DIFFERENT keys)" : ""}` : "key NOT found";
}

/** Q3: what the host sent, by name, before ext-apps checked it, against what ext-apps delivered */
function rawText(raw: RawSummary | undefined, delivered: BootData["delivered"] | undefined): string | null {
  if (!raw || typeof raw !== "object") return null;
  const counts = rec(raw.counts);
  const sent = (m: string): number => num(counts[m]) ?? 0;
  const results = (raw.first ?? []).filter((m) => m.m === "ui/notifications/tool-result");
  const shapes = [
    ...new Set(results.map((m) => `[${(m.keys ?? []).join(",")}]${m.types ? ` types ${m.types.join(",")}` : ""}`)),
  ];
  const dropped: string[] = [];
  if (delivered) {
    if (sent("ui/notifications/tool-result") > delivered.toolResult)
      dropped.push(`${sent("ui/notifications/tool-result") - delivered.toolResult} tool result(s)`);
    if (sent("ui/notifications/tool-input") > delivered.toolInput)
      dropped.push(`${sent("ui/notifications/tool-input") - delivered.toolInput} tool input(s)`);
  }
  const names = Object.entries(counts)
    .map(([m, c]) => `${m.replace(/^ui\/notifications\//, "")} ${String(c)}`)
    .join(", ");
  return (
    `host sent ${names || "nothing"}${raw.otherSources ? ` (+${raw.otherSources} from other windows)` : ""}` +
    (shapes.length > 0 ? `, tool-result ${shapes.join(" | ")}` : "") +
    (dropped.length > 0 ? `, ext-apps DROPPED ${dropped.join(" and ")}` : "")
  );
}

const isNumericId = (id: unknown): boolean => typeof id === "number" || /^\d+$/.test(String(id));

/** a toolInfo id compared with the open call's JSON-RPC id and its _meta values */
function toolInfoText(b: BootData, r: ViewRecord | undefined): string {
  const hc = b.hostContext;
  if (!hc) return "no hostContext";
  const id = hc.toolInfoId;
  if (id === undefined || id === null) return `toolInfo id none${hc.toolName ? ` (tool ${hc.toolName})` : ""}`;
  const o = r?.opened;
  const same: string[] = [];
  if (o && o.rpcId !== null && String(o.rpcId) === String(id))
    same.push(`= the open's rpc id (${o.tool} on pid ${o.pid})`);
  for (const [k, v] of Object.entries(rec(o?.meta)))
    if (String(v) === String(id)) same.push(`= the open's _meta ${k} (${o?.tool ?? "?"} on pid ${o?.pid ?? "?"})`);
  const caveat = same.length > 0 && isNumericId(id) ? ", numeric, may be coincidence" : "";
  return (
    `toolInfo id ${json(id, 60)}` +
    (same.length ? ` (${same.join(", ")}${caveat})` : " (matches neither the open's rpc id nor its _meta)") +
    `, tool ${hc.toolName ?? "?"}`
  );
}

function timingText(b: BootData, readAt: number | null, openAt: number | null): string {
  const t = b.timing;
  if (!t) return "no timing";
  const base = t.t0 ?? 0;
  const parts = [
    openAt !== null && num(t.timeOrigin) !== null ? `open->frame ${msText(t.timeOrigin - openAt)}` : null,
    readAt !== null && num(t.timeOrigin) !== null && t.timeOrigin - readAt <= 60_000
      ? `last read->frame ${msText(t.timeOrigin - readAt)}`
      : "no resources/read in the 60 s before",
    t.t0 !== null ? `head->script ${msText(t.tMain - base)}` : `script at ${msText(t.tMain)}`,
    num(t.tFirstFrame) !== null ? `first frame +${msText((t.tFirstFrame as number) - t.tMain)}` : null,
    t.tConnected !== null ? `connected +${msText(t.tConnected - t.tMain)}` : "never connected",
    t.tResult !== null ? `result +${msText(t.tResult - t.tMain)}` : "no result",
    `key +${msText(t.tKey - t.tMain)}`,
  ].filter((x): x is string => x !== null);
  return parts.join(", ");
}

/** the resources/read of this boot's own view (small: view-<hash>, big: view-big-<hash>) */
const VIEW_URI = { small: /\/view-[0-9a-f]{8}\.html$/, big: /\/view-big-[0-9a-f]{8}\.html$/ } as const;

/** Q2: the user's latest mark, the previous boot's end, boots of other keys at the same moment, opens just before */
function contextText(
  ctx: Ctx,
  key: string,
  e: ViewEvent,
  prev: ViewEvent | undefined,
  r: ViewRecord | undefined,
): string[] {
  const out: string[] = [];
  const since = prev?.ms ?? parse(r?.opened?.at);
  const mark = [...ctx.marks].reverse().find((m) => m.ms <= e.ms);
  if (mark && (!Number.isFinite(since) || mark.ms >= since)) {
    out.push(
      `after mark "${str(mark.data.label) ?? str(mark.data.action) ?? "?"}" at ${time(mark.line.ts)} (+${secs(e.ms - mark.ms)})`,
    );
  } else if (prev) {
    out.push("no mark since the previous boot");
  }
  if (prev) {
    const own = ctx.events.filter((x) => x.bootId === prev.bootId);
    const end = own.find((x) => x.name === "teardown") ?? own.find((x) => x.name === "pagehide");
    const last = own.at(-1);
    out.push(
      end
        ? `boot ${prev.boot ?? "?"} ended: ${end.name} at ${time(end.line.ts)}` +
            (num(end.data.sinceLastBeatMs) !== null
              ? ` (${secs(num(end.data.sinceLastBeatMs) as number)} after its last beat)`
              : "")
        : `boot ${prev.boot ?? "?"} ended without teardown or pagehide, last heard ${time(last?.line.ts)}`,
    );
  }
  const together = [
    ...new Set(
      ctx.boots
        .filter((x) => x.key !== key && x.bootId !== e.bootId && Math.abs(x.ms - e.ms) <= 2000)
        .map((x) => `${x.key} boot ${x.boot ?? "?"}`),
    ),
  ];
  if (together.length > 0) out.push(`within 2 s also booted: ${joined(together, 4, 1)}`);
  if (prev) {
    const opensBefore = ctx.opens.filter((o) => o.ms <= e.ms && o.ms >= e.ms - 15_000);
    if (opensBefore.length > 0)
      out.push(
        `open calls in the 15 s before: ${joined(
          opensBefore.map(
            (o) => `${str(o.line.data.tool) ?? "?"} ${time(o.line.ts)} -> ${str(o.line.data.key) ?? "?"}`,
          ),
          3,
          1,
        )}`,
      );
  }
  return out;
}

function bootLine(ctx: Ctx, key: string, e: ViewEvent, prev: ViewEvent | undefined, r: ViewRecord | undefined): string {
  const b = bootOf(e);
  const variant = str(b.variant) === "big" ? "big" : "small";
  const t0 = num(b.timing?.timeOrigin);
  const read =
    t0 === null ? null : (ctx.reads.filter((x) => x.at <= t0 + 50 && VIEW_URI[variant].test(x.uri)).at(-1)?.at ?? null);
  const openAt = e.boot === 1 ? parse(r?.opened?.at) : Number.NaN;
  const restored = ctx.events.find((x) => x.name === "state-restored" && x.bootId === e.bootId && x.key === key);
  const state = restored ? rec(restored.data.state) : null;
  const hc = b.hostContext;
  const route = b.appTools;
  return (
    `  boot ${e.boot ?? "?"} ${time(e.line.ts)} via pid ${e.line.pid} (${e.line.client}), bootId ${e.bootId}: ` +
    [
      ...contextText(ctx, key, e, prev, r),
      b.late ? `key found LATE, after ${msText(num(b.waitedMs))} (logged under no key first)` : null,
      fieldsText(b),
      `input ${b.input?.arrived ? "yes" : "no"}`,
      foundText(b),
      rawText(b.raw, b.delivered),
      toolInfoText(b, r),
      hc
        ? `display ${hc.displayMode ?? "?"} of ${(hc.availableDisplayModes ?? []).join(",") || "?"}, platform ${hc.platform ?? "?"}, locale ${hc.locale ?? "?"}` +
          (hc.containerDimensions ? `, container ${json(hc.containerDimensions, 80)}` : "") +
          (hc.safeAreaInsets ? `, safe area ${json(hc.safeAreaInsets, 60)}` : "")
        : "no host context",
      num(b.declaredHeight) !== null ? `declared height ${String(b.declaredHeight)}` : null,
      `origin ${str(b.origin) ?? "?"} (${str(b.href) ?? "?"}${Array.isArray(b.ancestorOrigins) && b.ancestorOrigins.length > 0 ? `, ancestors ${b.ancestorOrigins.join(" ")}` : ""})`,
      `visibility ${str(b.visibilityAtStart) ?? "?"} at start, ${str(b.visibility) ?? "?"} at boot`,
      b.connectError ? `connect FAILED: ${b.connectError}` : null,
      route?.via === "big"
        ? `app tools: the small view's REFUSED (${route.smallRefused ?? "?"}), its own *_big used`
        : null,
      `timing ${timingText(b, read, Number.isFinite(openAt) ? openAt : null)}`,
      restored
        ? state && str(state.value)
          ? `restored ${str(state.value)} (set ${time(str(state.at))} by pid ${String(state.pid)})`
          : "restored none"
        : "no restore logged",
    ]
      .filter((x): x is string => x !== null)
      .join("; ")
  );
}

// ── a key ───────────────────────────────────────────────────────────────────

function keySection(ctx: Ctx, key: string, r: ViewRecord | undefined, events: readonly ViewEvent[]): string[] {
  const out: string[] = [];
  const o = r?.opened;
  const head = `${key}${r?.label ? ` "${r.label}"` : ""} (${r?.kind ?? "?"})`;
  out.push(
    o
      ? `${head}: opened ${time(o.at)} by pid ${o.pid} (${o.client}) via ${o.tool}, rpc id ${json(o.rpcId, 40)}, _meta ${json(o.meta, 200)}`
      : `${head}: no open call recorded for this key`,
  );
  const boots = events.filter((e) => e.name === "boot");

  // Q6, Q8: the host as each boot saw it, once per distinct answer
  const hosts = new Set(
    boots.map((e) => {
      const b = bootOf(e);
      return `host ${json(b.hostInfo ?? null, 120)}, capabilities [${(b.hostCapabilities ?? []).join(",")}]${
        b.hostCapabilityDetail ? ` ${json(b.hostCapabilityDetail, 400)}` : ""
      }`;
    }),
  );
  for (const h of [...hosts].slice(0, 3)) out.push(`  ${h}${hosts.size > 1 ? " (some boots)" : ""}`);
  const ua = new Set(boots.map((e) => str(bootOf(e).userAgent) ?? "?"));
  if (ua.size > 0) out.push(`  user agent tokens: ${[...ua].slice(0, 3).join(" | ")}`);

  out.push(`  boots ${boots.length}`);
  const shown =
    boots.length > BOOTS_SHOWN * 2 + 1
      ? [
          ...boots.slice(0, BOOTS_SHOWN).map((_, i) => i),
          -1,
          ...boots.slice(-BOOTS_SHOWN).map((_, i) => boots.length - BOOTS_SHOWN + i),
        ]
      : boots.map((_, i) => i);
  for (const i of shown) {
    if (i === -1) {
      const hidden = boots.slice(BOOTS_SHOWN, -BOOTS_SHOWN);
      const kinds = new Map<string, number>();
      for (const e of hidden) {
        const k = `${fieldsText(bootOf(e))}; ${foundText(bootOf(e))}`;
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
      }
      out.push(
        `  ... boots ${hidden[0]?.boot ?? "?"} to ${hidden.at(-1)?.boot ?? "?"} not shown (${hidden.length}): ` +
          [...kinds].map(([k, c]) => `${c}x ${k}`).join(" | "),
      );
      continue;
    }
    const e = boots[i];
    if (e) out.push(bootLine(ctx, key, e, i > 0 ? boots[i - 1] : undefined, r));
  }

  const storageTexts = new Set(boots.map((e) => storageText(bootOf(e))));
  if (storageTexts.size === 1) out.push(`  storage (every boot): ${[...storageTexts][0]}`);
  else for (const s of [...storageTexts].slice(0, 4)) out.push(`  storage (some boots): ${s}`);

  if (boots.length > 1) {
    const ids = boots.map((e) => bootOf(e).hostContext?.toolInfoId);
    const distinct = new Set(ids.map((i) => JSON.stringify(i ?? null)));
    out.push(
      `  toolInfo ids across boots: ${distinct.size === 1 ? "stable" : "CHANGED"} (${joined([...distinct], 4, 2)})`,
    );
  }

  // Q5: display and visibility, in view, heartbeat gaps and frames
  const display = events.filter((e) => e.name.startsWith("display-mode") || e.name === "hostcontext-changed");
  if (display.length > 0) {
    out.push(
      `  display (${display.length}): ${joined(
        display.map((e) => {
          if (e.name === "hostcontext-changed") {
            const keys = Array.isArray(e.data.keys) ? (e.data.keys as string[]).join(",") : "?";
            return `${time(e.line.ts)} boot ${e.boot ?? "?"} host context [${keys}]${str(e.data.displayMode) ? ` mode ${str(e.data.displayMode)}` : ""}`;
          }
          if (e.name === "display-mode-requested") return `${time(e.line.ts)} requested ${str(e.data.mode) ?? "?"}`;
          if (e.name === "display-mode-result")
            return `${time(e.line.ts)} got ${str(e.data.mode) ?? "?"} after ${msText(num(e.data.ms))}`;
          return `${time(e.line.ts)} ${e.name} ${json(e.data.error ?? e.data, 80)}`;
        }),
      )}`,
    );
  }
  const vis = events.filter((e) => e.name === "visibility");
  if (vis.length > 0) {
    out.push(
      `  visibility (${vis.length}): ${joined(
        vis.map(
          (e) =>
            `${time(e.line.ts)} boot ${e.boot ?? "?"} ${str(e.data.state) ?? "?"} (after ${msText(num(e.data.sinceLastMs))})`,
        ),
      )}`,
    );
  }
  const seen = events.filter((e) => e.name === "in-view");
  if (seen.length > 0) {
    out.push(
      `  in view (${seen.length}): ${joined(
        seen.map(
          (e) =>
            `${time(e.line.ts)} boot ${e.boot ?? "?"} ${e.data.inView ? "in" : "OUT"} (ratio ${String(e.data.ratio ?? "?")}` +
            `${e.data.first ? ", first" : `, after ${msText(num(e.data.sinceLastMs))}`})`,
        ),
      )}`,
    );
  }
  const beats = events
    .filter((e) => e.name === "heartbeat")
    .flatMap((e) =>
      (Array.isArray(e.data.beats) ? (e.data.beats as unknown[]) : [e.data]).map((b) => ({ e, b: rec(b) })),
    );
  if (beats.length > 0) {
    const gaps = beats.filter(({ b }) => (num(b.gapMs) ?? 0) > GAP_MS);
    const max = Math.max(0, ...beats.map(({ b }) => num(b.gapMs) ?? 0));
    const failed = Math.max(
      0,
      ...events.filter((e) => e.name === "heartbeat").map((e) => num(e.data.failedSends) ?? 0),
    );
    const frames = beats.map(({ b }) => num(b.frames)).filter((x): x is number => x !== null);
    const still = frames.filter((f) => f === 0).length;
    const out_ = beats.filter(({ b }) => b.inView === false).length;
    out.push(
      `  heartbeats ${beats.length}, gaps over ${GAP_MS / 1000} s: ${gaps.length}` +
        (gaps.length > 0
          ? ` (${joined(
              gaps.map(({ e, b }) =>
                `${time(b.at ? new Date(num(b.at) ?? 0).toISOString() : e.line.ts)} boot ${e.boot ?? "?"} ${secs(num(b.gapMs) ?? 0)} ${str(b.visibility) ?? ""}`.trimEnd(),
              ),
              5,
              3,
            )})`
          : "") +
        `, longest ${secs(max)}` +
        (frames.length > 0
          ? `, frames per beat median ${String(median(frames))}, beats without a frame ${still}`
          : "") +
        (out_ > 0 ? `, beats out of view ${out_}` : "") +
        (failed > 0 ? `, sends that failed ${failed}` : ""),
    );
  }

  // Q6 and Q8
  for (const [prefix, label] of [
    ["message", "messages"],
    ["model-context", "model context"],
  ] as const) {
    const sent = events.filter((e) => e.name === `${prefix}-sent`);
    if (sent.length === 0) continue;
    const items = sent.map((s) => {
      const n = num(s.data.n);
      const end = events.find(
        (e) =>
          (e.name === `${prefix}-resolved` || e.name === `${prefix}-rejected`) &&
          e.bootId === s.bootId &&
          num(e.data.n) === n,
      );
      // the codeword: two characters only, in the log and here (the view shows it whole)
      const hint = str(s.data.codewordHint) ?? str(s.data.codeword)?.slice(0, 2) ?? null;
      const what = `#${n ?? "?"} boot ${s.boot ?? "?"} sent ${time(s.line.ts)}` + (hint ? ` codeword ${hint}**` : "");
      if (!end) return `${what}, no answer logged`;
      return end.name.endsWith("resolved")
        ? `${what}, resolved after ${msText(num(end.data.ms))} ${json(end.data.result ?? {}, 60)}`
        : `${what}, REJECTED after ${msText(num(end.data.ms))}: ${str(end.data.error) ?? "?"}`;
    });
    out.push(`  ${label} (${sent.length}): ${joined(items, 4, 3)}`);
  }

  // Q7
  const sets = ctx.lines.filter((l) => l.event === "state-set" && str(l.data.key) === key);
  if (sets.length > 0) {
    out.push(
      `  states set (${sets.length}): ${joined(
        sets.map(
          (l) =>
            `${str(l.data.state) ?? "?"} at ${time(l.ts)} by pid ${l.pid} (${l.client}) on boot ${String(l.data.boot ?? "?")}` +
            (str(l.data.via) ? ` via ${str(l.data.via)}` : ""),
        ),
        4,
        3,
      )}`,
    );
  }
  const restored = events.filter((e) => e.name === "state-restored");
  if (restored.length > 0) {
    out.push(
      `  restored (${restored.length}): ${joined(
        restored.map((e) => {
          const s = rec(e.data.state);
          return `boot ${e.boot ?? "?"} ${str(s.value) ?? "none"} via pid ${String(e.data.servedByPid ?? e.line.pid)}`;
        }),
        4,
        3,
      )}`,
    );
  }

  // Q1: BroadcastChannel, heard and whether another view was alive to be heard
  const heard = events.filter((e) => e.name === "bc-message");
  const alive = boots.map((b) =>
    ctx.events.some((x) => x.bootId !== b.bootId && x.key !== key && x.ms < b.ms && x.ms >= b.ms - ALIVE_MS),
  );
  const aliveAt = boots.filter((_, i) => alive[i]).map((b) => String(b.boot ?? "?"));
  if (boots.length > 0)
    out.push(
      `  BroadcastChannel: ${
        heard.length > 0
          ? `heard ${joined(
              heard.map(
                (e) =>
                  `${str(e.data.type) ?? "?"} from ${str(e.data.fromKey) ?? "no key"} (${str(e.data.fromBoot) ?? "?"}) on boot ${e.boot ?? "?"}`,
              ),
              4,
              2,
            )}`
          : "heard nothing from another view"
      }; ${
        aliveAt.length > 0
          ? `another view had logged in the ${ALIVE_MS / 1000} s before boot ${joined(aliveAt, 6, 2)}`
          : `no other view had logged in the ${ALIVE_MS / 1000} s before any of its boots`
      }`,
    );
  const others = new Map<string, number>();
  for (const e of events) {
    if (
      ["boot", "state-restored", "heartbeat", "visibility", "hostcontext-changed", "bc-message", "in-view"].includes(
        e.name,
      ) ||
      e.name.startsWith("display-mode") ||
      e.name.startsWith("message-") ||
      e.name.startsWith("model-context-")
    )
      continue;
    others.set(e.name, (others.get(e.name) ?? 0) + 1);
  }
  if (others.size > 0) out.push(`  other events: ${[...others].map(([n, c]) => `${n} ${c}`).join(", ")}`);
  const errors = events.filter((e) => e.name === "error" || e.name === "csp-violation");
  for (const e of errors.slice(0, 5)) out.push(`  ${e.name} boot ${e.boot ?? "?"}: ${json(e.data, 200)}`);
  if (errors.length > 5) out.push(`  ... ${errors.length - 5} more errors`);
  return out;
}

// ── Q9 ──────────────────────────────────────────────────────────────────────

function timingSection(ctx: Ctx): string[] {
  const boots = ctx.boots.filter((e) => e.key !== "none" || !ctx.lateIds.has(e.bootId));
  if (boots.length === 0) return [];
  const sizes = new Map<string, number>();
  for (const l of ctx.lines.filter((x) => x.event === "process-start")) {
    const v = rec(l.data.views);
    for (const k of ["small", "big"]) {
      const bytes = num(rec(v[k]).bytes);
      if (bytes !== null) sizes.set(k, bytes);
    }
  }
  const out = [
    "Boot timing (transfer and parse only, not a real widget's initialisation; ms from the view's own script start, " +
      "head->script is the parse of everything before it, open->frame the wait from the open call to the frame on boot 1):",
  ];
  for (const variant of ["big", "small"]) {
    const own = boots.filter((e) => str(bootOf(e).variant) === variant);
    if (own.length === 0) continue;
    const field = (f: (b: BootData, e: ViewEvent) => number | null): string => {
      const vals = own.map((e) => f(bootOf(e), e)).filter((x): x is number => x !== null && Number.isFinite(x));
      if (vals.length === 0) return "?";
      return `median ${msText(median(vals))} (max ${msText(Math.max(...vals))})`;
    };
    const size = sizes.get(variant);
    out.push(
      `  ${variant} view${size ? ` (${(size / 1_000_000).toFixed(2)} MB)` : ""}, ${own.length} boot${own.length === 1 ? "" : "s"}: ` +
        `open->frame ${field((b, e) => {
          if (e.boot !== 1) return null;
          const at = parse(ctx.records.find((r) => r.key === e.key)?.opened?.at);
          return Number.isFinite(at) && num(b.timing?.timeOrigin) !== null ? b.timing.timeOrigin - at : null;
        })}, ` +
        `head->script ${field((b) => (b.timing?.t0 !== null && b.timing?.t0 !== undefined ? b.timing.tMain - b.timing.t0 : null))}, ` +
        `first frame ${field((b) => (num(b.timing?.tFirstFrame) !== null ? (b.timing.tFirstFrame as number) - b.timing.tMain : null))}, ` +
        `script->connected ${field((b) => (b.timing?.tConnected != null ? b.timing.tConnected - b.timing.tMain : null))}, ` +
        `script->key ${field((b) => (b.timing ? b.timing.tKey - b.timing.tMain : null))}`,
    );
  }
  // the big view calls the app-only tools bound to the small view's resource, as designIQ local's later widgets do
  const big = boots.filter((e) => str(bootOf(e).variant) === "big");
  if (big.length > 0) {
    const refused = big.filter((e) => bootOf(e).appTools?.via === "big");
    out.push(
      `  app-only tools bound to the small view, called from the big view: ` +
        (refused.length === 0
          ? `worked in all ${big.length} boot(s)`
          : `REFUSED in ${refused.length} of ${big.length} boot(s) (${json(bootOf(refused[0]!).appTools?.smallRefused, 120)}), its own *_big used`),
    );
  }
  return out;
}

// ── the whole ───────────────────────────────────────────────────────────────

export function buildReport(input: ReportInput): string {
  offsetOf = input.offsetMinutes ?? ((ms) => -new Date(ms).getTimezoneOffset());
  const { lines, broken } = input.log;
  const events = viewEvents(lines);
  const lateIds = new Set(events.filter((e) => e.name === "boot" && bootOf(e).late === true).map((e) => e.bootId));
  const ctx: Ctx = {
    lines,
    events,
    boots: events.filter((e) => e.name === "boot"),
    marks: events.filter((e) => e.name === "mark"),
    opens: lines.filter((l) => l.event === "open").map((line) => ({ line, ms: parse(line.ts) })),
    records: input.records,
    reads: lines
      .filter((l) => l.event === "resources/read")
      .map((l) => ({ at: parse(l.ts), uri: str(l.data.uri) ?? "" })),
    lateIds,
  };
  const opens = ctx.opens;
  const nowMs = input.now.getTime();
  const out: string[] = [];
  out.push(
    `designIQ Probe report, ${time(input.now.toISOString())} local time (${offsetText(nowMs)}; every time below is ` +
      `local, the log lines carry UTC), ${input.now.toISOString().slice(0, 10)}, build ${input.build}, ` +
      `answered by pid ${input.answeredBy.pid} (${input.answeredBy.client})`,
  );
  out.push(
    `Log: ${input.logFile} (${lines.length} lines${broken > 0 ? `, ${broken} unreadable` : ""}); views: ${input.viewsDir}` +
      (input.rotated && input.rotated.length > 0
        ? `; earlier logs beside it, not in this report: ${joined(input.rotated, 2, 2)}`
        : ""),
  );
  if (input.problem) out.push(`NOTHING IS LOGGED: ${input.problem}`);
  if (lines.length > 0) out.push(`First line ${time(lines[0]?.ts)}, last ${time(lines.at(-1)?.ts)}`);
  out.push("");
  out.push(...processSection(lines, input.answeredBy, nowMs));
  out.push("");

  // Q2: every open, and the ones that may be the host calling an earlier open again
  const openItems = opens.map(({ line }, j) => {
    const k = str(line.data.key) ?? "?";
    const label = str(line.data.label);
    const meta = rec(input.records.find((r) => r.key === k)?.opened?.meta);
    const ids = (kk: string) =>
      new Set(
        ctx.boots
          .filter((b) => b.key === kk)
          .map((b) => bootOf(b).hostContext?.toolInfoId)
          .filter((x) => x !== null && x !== undefined && !isNumericId(x))
          .map((x) => JSON.stringify(x)),
      );
    const mine = ids(k);
    const why: string[] = [];
    for (const { line: earlier } of opens.slice(0, j)) {
      const ek = str(earlier.data.key) ?? "?";
      const reasons: string[] = [];
      if (label !== null && label === str(earlier.data.label) && line.data.tool === earlier.data.tool)
        reasons.push("same label");
      const emeta = rec(input.records.find((r) => r.key === ek)?.opened?.meta);
      for (const [mk, mv] of Object.entries(meta)) {
        if (typeof mv === "string" && mv !== "" && emeta[mk] === mv) reasons.push(`same _meta ${mk}`);
      }
      for (const id of ids(ek)) if (mine.has(id)) reasons.push("same toolInfo id");
      if (reasons.length > 0) why.push(`possible re-call of ${ek} (${[...new Set(reasons)].join(", ")})`);
    }
    return (
      `${str(line.data.tool) ?? "?"} ${time(line.ts)} pid ${line.pid} id ${json(line.data.rpcId, 20)} -> ${k}` +
      `${label ? ` "${label}"` : ""}${why.length > 0 ? `, ${why.slice(0, 2).join(", ")}` : ""}`
    );
  });
  out.push(`Open calls ${opens.length}${openItems.length > 0 ? ":" : ""}`);
  for (const item of cut(openItems, 8, 4)) out.push(`  ${item}`);

  const realKey = (k: string): boolean => k !== "none" && k !== "invalid";
  const keys = [...new Set([...input.records.map((r) => r.key), ...events.map((e) => e.key)])].filter(realKey);
  const booted = new Set(ctx.boots.map((e) => e.key).filter(realKey));
  const neverBooted = input.records.filter((r) => r.opened && !booted.has(r.key));
  out.push(`Keys ${keys.length}, booted ${booted.size}`);
  if (neverBooted.length > 0) {
    out.push(
      `  never booted: ${joined(
        neverBooted.map((r) => {
          const at = parse(r.opened?.at);
          const then = new Map<string, number>();
          for (const b of ctx.boots.filter((x) => x.key !== r.key && x.ms >= at && x.ms <= at + 60_000))
            then.set(b.key, (then.get(b.key) ?? 0) + 1);
          return `${r.key}${r.label ? ` "${r.label}"` : ""} (opened ${time(r.opened?.at)}; in the minute after it booted: ${
            then.size > 0
              ? joined(
                  [...then].map(([k, n]) => `${k} ${n} boot${n === 1 ? "" : "s"}`),
                  3,
                  1,
                )
              : "nothing"
          }${r.kind === "big" ? "; a big view also shows on its own screen whether its app-only calls were refused" : ""})`;
        }),
        4,
        2,
      )}`,
    );
  }
  // Q4: is a toolInfo id unique per view? the ids each key's boots saw, and ids that more than one key saw
  const idKeys = new Map<string, Set<string>>();
  for (const e of ctx.boots) {
    const id = bootOf(e).hostContext?.toolInfoId;
    if (id === undefined || id === null) continue;
    const k = JSON.stringify(id);
    idKeys.set(k, (idKeys.get(k) ?? new Set()).add(e.key));
  }
  const shared = [...idKeys].filter(([, ks]) => ks.size > 1);
  out.push(
    `toolInfo ids seen ${idKeys.size}` +
      (shared.length > 0
        ? `, shared by several keys: ${joined(
            shared.map(([id, ks]) => `${id} (${[...ks].join(", ")})`),
            4,
            2,
          )}`
        : idKeys.size > 0
          ? ", each seen by one key only"
          : ""),
  );
  // Q1: across every boot, whether storage kept what an earlier boot wrote
  const kept = STORAGE_NAMES.filter((n) => n !== "broadcastChannel").map((n) => {
    const tries = ctx.boots.map((e) => bootOf(e).storage?.[n]).filter((t): t is StorageTry => t !== undefined);
    const ok = tries.filter((t) => t.ok);
    const found = ok.filter((t) => typeof t.was === "string").length;
    return ok.length === 0
      ? `${n} never worked`
      : `${n} worked in ${ok.length} of ${tries.length}, found an earlier boot's id in ${found}`;
  });
  out.push(`Storage over all boots: ${kept.join("; ")}`);
  out.push(
    `Marks (the user's next action): ${
      ctx.marks.length > 0
        ? joined(
            ctx.marks.map(
              (m) =>
                `${time(m.line.ts)} "${str(m.data.label) ?? str(m.data.action) ?? "?"}" (${m.key} boot ${m.boot ?? "?"})`,
            ),
            6,
            4,
          )
        : "none"
    }`,
  );
  out.push("");

  const byOpen = (k: string): string => input.records.find((r) => r.key === k)?.opened?.at ?? "~";
  for (const key of keys.sort((a, b) => byOpen(a).localeCompare(byOpen(b)))) {
    out.push(
      ...keySection(
        ctx,
        key,
        input.records.find((r) => r.key === key),
        events.filter((e) => e.key === key),
      ),
    );
  }
  for (const bucket of ["none", "invalid"]) {
    const own = ctx.boots.filter((e) => e.key === bucket && !lateIds.has(e.bootId));
    const late = ctx.boots.filter((e) => e.key === bucket && lateIds.has(e.bootId)).length;
    if (own.length === 0 && late === 0) continue;
    out.push(
      `Views that reported ${bucket === "none" ? "NO key" : "an invalid key"}: ${own.length} boot${own.length === 1 ? "" : "s"}` +
        (late > 0 ? ` (and ${late} whose key came late, shown under their key)` : ""),
    );
    for (const e of [...own.slice(0, 4), ...(own.length > 6 ? own.slice(-2) : own.slice(4, 6))]) {
      const b = bootOf(e);
      out.push(
        `  ${time(e.line.ts)} pid ${e.line.pid} bootId ${e.bootId}: ${fieldsText(b)}; waited ${msText(num(b.waitedMs))}` +
          `${rawText(b.raw, b.delivered) ? `; ${rawText(b.raw, b.delivered)}` : ""}`,
      );
    }
    if (own.length > 6) out.push(`  ... ${own.length - 6} more`);
  }
  out.push("");
  out.push(...timingSection(ctx));

  // Q7: what the model asked probe_state for, and what it was told
  const reads = lines.filter((l) => l.event === "state-read");
  out.push(
    `Model-visible reads: probe_state ${reads.length}${
      reads.length > 0
        ? `: ${joined(
            reads.map((l) => {
              const asked = Array.isArray(l.data.keys) ? (l.data.keys as string[]) : null;
              const rows = Array.isArray(l.data.rows) ? (l.data.rows as unknown[]).map(rec) : [];
              const told = rows
                .slice(0, 4)
                .map((r) =>
                  r.known
                    ? `${str(r.key) ?? "?"} ${str(r.kind) ?? "?"} state ${str(r.state) ?? "none"}`
                    : `${str(r.key) ?? "?"} UNKNOWN`,
                );
              return (
                `${time(l.ts)} pid ${l.pid} ${asked ? `keys [${asked.slice(0, 4).join(",")}${asked.length > 4 ? ",..." : ""}]` : "no keys (the 10 newest)"}` +
                ` -> ${told.join(", ") || "nothing"}${rows.length > 4 ? `, +${rows.length - 4}` : ""}`
              );
            }),
            4,
            3,
          )}`
        : ""
    }`,
  );
  const reports = lines.filter((l) => l.event === "tools/call" && str(l.data.name) === "probe_report");
  out.push(
    `probe_report calls ${reports.length}${
      reports.length > 0
        ? `: ${joined(
            reports.map((l) => `${time(l.ts)} pid ${l.pid}`),
            3,
            3,
          )}`
        : ""
    }`,
  );
  return out.join("\n");
}
