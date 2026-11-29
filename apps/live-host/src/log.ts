/**
 * The Live Host's log (review L38, M51, L32, L42). server.ts routes console.* through
 * here at boot (installLogger), so every line, the Live Host's own, Hocuspocus's and
 * any library's, gets:
 *
 * - a time and a level: console.error is `error`, console.warn and a line that
 *   starts with "WARN" or "warning" are `warn`, console.log and console.info `info`,
 *   console.debug `debug`; LIVE_LOG_LEVEL drops what is below it. A line that carries
 *   an expected end (expectedEnd: a live connection whose session ended or whose
 *   token expired, a client that brought an old history) is `info`, whatever wrote
 *   it: Hocuspocus logs every error a hook closes a connection with as console.error,
 *   and `error` is for the host's own failures, which operators alert on;
 * - one line per entry: every control character (a newline in a room name a client
 *   chose, a terminal escape) is written as an escape, so a value from a client can
 *   never start a line of its own and pass for an entry the host wrote (a forged
 *   "released ..." line). A stack trace is one line too;
 * - a bound: at most MAX_LINE_CHARS characters, the rest counted;
 * - the request it was written for: http/api.ts runs each HTTP request under its id
 *   (inRequest; the client's or proxy's X-Request-Id when it is a plain token, else a
 *   new one, echoed in the response), and every line written for it carries the id;
 * - `text` (the default) or JSON lines (LIVE_LOG_FORMAT=json): one object per line,
 *   `time`, `level`, `msg` and `requestId` when there is one;
 * - a stranger's line apart: what is written while the bytes of a WebSocket
 *   connection that has not signed in are handled (forConnection) goes to the
 *   logger's `stranger` as its first line, bounded (server.ts throttles it). A client
 *   that sends a message Hocuspocus cannot read, or a frame ws refuses, caused an
 *   error line with its whole stack each time, as often as it liked (review M51).
 *
 * Lines at `warn` and `error` go to stderr, the rest to stdout, as console did.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { formatWithOptions } from "node:util";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
export const LOG_FORMATS = ["text", "json"] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

/** the longest message a line carries; what is past it is counted, not written */
export const MAX_LINE_CHARS = 8192;

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** the id of the HTTP request a line is written for */
const request = new AsyncLocalStorage<string>();

/** the longest line a stranger's entry is written as (its first line, cut here) */
export const STRANGER_CHARS = 300;

/** a WebSocket connection as the log knows it: whether it has signed in */
export interface ConnectionLog {
  signedIn: boolean;
}

/** the WebSocket connection whose bytes are being handled, and what that leads to */
const connection = new AsyncLocalStorage<ConnectionLog | undefined>();

/** a connection that has not signed in yet (http/ws-gate.ts makes one per socket) */
export function newConnectionLog(): ConnectionLog {
  return { signedIn: false };
}

/** run `work` (the handling of a socket's bytes: ws, crossws, Hocuspocus) for
 *  `of`: until it signs in, every line written for it is a stranger's */
export function forConnection<T>(of: ConnectionLog, work: () => T): T {
  return connection.run(of, work);
}

/** the connection whose bytes are being handled has signed in (collab.ts
 *  onAuthenticate): its lines are logged as any from now on */
export function signedIn(): void {
  const of = connection.getStore();
  if (of) of.signedIn = true;
}

/** run `work` as the host's own: a hook's sign-in check, a throttle's line. What it
 *  writes is never a stranger's, also when a stranger's message led to it */
export function asHost<T>(work: () => T): T {
  return connection.run(undefined, work);
}

/** run `work` (an HTTP request's handling) under `id`: every line it writes carries it */
export function inRequest<T>(id: string, work: () => T): T {
  return request.run(id, work);
}

/** a client's or proxy's X-Request-Id when it is a plain token, else a new id */
export function requestIdOf(header: string | string[] | undefined): string {
  const given = Array.isArray(header) ? header[0] : header;
  return given !== undefined && /^[\w.:@/+=-]{1,128}$/.test(given) ? given : randomUUID();
}

/** every control character as an escape: what a client sent never breaks the line */
export function escapeControl(text: string): string {
  // eslint-disable-next-line no-control-regex -- the control characters are what this finds
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => {
    if (c === "\n") return "\\n";
    if (c === "\r") return "\\r";
    if (c === "\t") return "\\t";
    return `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

/** `text` cut at `max` characters, with what was cut counted */
export function bounded(text: string, max = MAX_LINE_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}... (${text.length - max} more characters)`;
}

/** what marks an error as an expected end (non-enumerable: the line does not show it) */
const EXPECTED = Symbol.for("designiq.log.expected-end");

/**
 * Marks `error` as an expected end, no failure of the host: a connection refused
 * because its session ended or its token expired, a client that brought the history
 * of a document it no longer has. A line that carries it is written at `info`, not
 * at the `error` Hocuspocus logs it with (installLogger).
 */
export function expectedEnd<E extends object>(error: E): E {
  Object.defineProperty(error, EXPECTED, { value: true, enumerable: false });
  return error;
}

const isExpectedEnd = (arg: unknown): boolean =>
  typeof arg === "object" && arg !== null && (arg as { [EXPECTED]?: unknown })[EXPECTED] === true;

export interface LogEntry {
  level: LogLevel;
  message: string;
  time: Date;
  requestId?: string;
}

/** one entry as the one line it is written as */
export function formatEntry(entry: LogEntry, format: LogFormat): string {
  const message = bounded(entry.message);
  if (format === "json") {
    // JSON escapes the control characters itself; the line separators it leaves
    return JSON.stringify({
      time: entry.time.toISOString(),
      level: entry.level,
      msg: message,
      ...(entry.requestId !== undefined ? { requestId: entry.requestId } : {}),
    }).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
  }
  const level = entry.level.toUpperCase().padEnd(5);
  const id = entry.requestId !== undefined ? ` [req ${escapeControl(entry.requestId)}]` : "";
  return `${entry.time.toISOString()} ${level} ${escapeControl(message)}${id}`;
}

export interface LoggerOptions {
  format: LogFormat;
  level: LogLevel;
  /** where a finished line goes (default: stdout below warn, stderr from warn on) */
  write?: (line: string, level: LogLevel) => void;
  now?: () => Date;
  /** where a stranger's entry goes instead (forConnection): its first line, at most
   *  STRANGER_CHARS characters, the stack never; server.ts throttles it. Absent: such
   *  an entry is written as any other */
  stranger?: (line: string) => void;
}

/** what console.* writes from now on goes through the log */
export function installLogger(opts: LoggerOptions): void {
  const write =
    opts.write ??
    ((line: string, level: LogLevel) =>
      (RANK[level] >= RANK.warn ? process.stderr : process.stdout).write(`${line}\n`));
  const now = opts.now ?? (() => new Date());
  const min = RANK[opts.level];
  const to =
    (level: LogLevel) =>
    (...args: unknown[]): void => {
      const message = formatWithOptions({ colors: false, breakLength: Infinity, compact: true }, ...args);
      if (message.trim() === "") return;
      const stranger = opts.stranger;
      if (stranger && connection.getStore()?.signedIn === false) {
        const first = message.trim().split("\n", 1)[0] ?? "";
        // the sink writes its own lines (a throttle's), and they are the host's
        asHost(() => stranger(bounded(first, STRANGER_CHARS)));
        return;
      }
      const actual =
        RANK[level] > RANK.info && args.some(isExpectedEnd)
          ? "info"
          : level === "info" && /^(WARN|warning)\b/i.test(message)
            ? "warn"
            : level;
      if (RANK[actual] < min) return;
      write(formatEntry({ level: actual, message, time: now(), requestId: request.getStore() }, opts.format), actual);
    };
  console.debug = to("debug");
  console.log = to("info");
  console.info = to("info");
  console.warn = to("warn");
  console.error = to("error");
}
