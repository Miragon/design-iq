/**
 * What the probe view sends with its "boot" event (probe_log), which the report
 * reads back from the log. The view builds it (view/view.ts); nothing checks it on
 * the way, so the report reads every field as possibly missing.
 *
 * Privacy: ids, field names, timings, origins and the probe's own texts only. No
 * URL beyond its origin, no full user agent, no value of a host message.
 */

/**
 * one storage try: whether it worked, and the error ("SecurityError: ...") or what
 * it read; `was` is what an earlier boot left there (its boot id), null when
 * nothing, absent when the try failed before reading
 */
export interface StorageTry {
  readonly ok: boolean;
  readonly detail: string;
  readonly was?: string | null;
  readonly ms?: number;
}

export const STORAGE_NAMES = [
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "cookie",
  "caches",
  "broadcastChannel",
  "windowName",
] as const;
export type StorageName = (typeof STORAGE_NAMES)[number];

/** where the view looked for its key, and what it found there */
export interface KeyFound {
  readonly content: string | null;
  readonly structuredContent: string | null;
  readonly meta: string | null;
}

export interface ResultSummary {
  readonly arrived: boolean;
  /** text blocks, and the types of every block */
  readonly texts: number;
  readonly types: readonly string[];
  readonly textChars: number;
  /** the keys of structuredContent, null when absent */
  readonly structuredContent: readonly string[] | null;
  /** the keys of _meta, null when absent */
  readonly meta: readonly string[] | null;
  readonly isError: boolean;
}

/**
 * one message the frame received, as names only: seen by a plain `message`
 * listener before ext-apps checks it, so a message its schemas drop still shows
 */
export interface RawMessage {
  /** ms since the view's script started */
  readonly t: number;
  /** the JSON-RPC method, or "response" / "error" for an answer */
  readonly m: string;
  readonly id?: string | number | null;
  /** the top-level field names of params (a request or notification) or result (an answer) */
  readonly keys: readonly string[];
  /** a tool result's content block types */
  readonly types?: readonly string[];
}

export interface RawSummary {
  /** the first messages from the parent window (RAW_MAX), names only */
  readonly first: readonly RawMessage[];
  /** every message from the parent by method, counted */
  readonly counts: Readonly<Record<string, number>>;
  /** messages from any other window, counted */
  readonly otherSources: number;
}

export interface BootTiming {
  /** performance.now() in the head's first script, before the view's own script was parsed */
  readonly t0: number | null;
  /** at the start of the view's own script */
  readonly tMain: number;
  /** the first animation frame after the view's first render (two frames: painted) */
  readonly tFirstFrame: number | null;
  readonly tChecked: number;
  readonly tConnected: number | null;
  readonly tInput: number | null;
  readonly tResult: number | null;
  readonly tKey: number;
  /** performance.timeOrigin: the epoch ms the frame's document started */
  readonly timeOrigin: number;
  /** Date.now() at tMain */
  readonly wallAtMain: number;
}

/** how the view reached the app-only tools: the big view falls back to its own when the small view's are refused */
export interface AppToolRoute {
  /** the tools the view calls now: "small" (bound to the small view's resource) or "big" (its own *_big) */
  readonly via: "small" | "big";
  /** the refusal of the small view's tool from this view, null when it worked or was not tried */
  readonly smallRefused: string | null;
}

export interface BootData {
  readonly variant: string;
  readonly bulkBytes: number;
  readonly origin: string;
  readonly protocol: string;
  /** the frame's URL: kept whole only for about: and data: (srcdoc), otherwise its origin and which parts it has */
  readonly href: string;
  readonly ancestorOrigins: readonly string[] | null;
  /** the referrer's origin, and whether it had a path or query (their values are never kept) */
  readonly referrer: { readonly origin: string; readonly path: boolean; readonly query: boolean } | null;
  readonly isSecureContext: boolean;
  /** the product tokens of the user agent only (Chrome, Electron, Claude) */
  readonly userAgent: string;
  /** document.visibilityState before connecting */
  readonly visibilityAtStart: string;
  /** document.visibilityState when the boot was logged */
  readonly visibility: string;
  readonly storage: Partial<Record<StorageName, StorageTry>>;
  readonly timing: BootTiming;
  readonly connectError: string | null;
  readonly hostInfo: unknown;
  readonly hostCapabilities: readonly string[] | null;
  /** the values of the capabilities the questions turn on: message, updateModelContext, sandbox, serverTools */
  readonly hostCapabilityDetail: Readonly<Record<string, unknown>> | null;
  readonly hostContext: {
    readonly keys: readonly string[];
    readonly toolInfoId: unknown;
    readonly toolName: string | null;
    readonly displayMode: string | null;
    readonly availableDisplayModes: readonly string[] | null;
    readonly locale: string | null;
    readonly platform: string | null;
    readonly theme: string | null;
    readonly containerDimensions: unknown;
    readonly safeAreaInsets: unknown;
  } | null;
  readonly input: { readonly arrived: boolean; readonly argumentKeys: readonly string[] };
  readonly result: ResultSummary;
  readonly keyFound: KeyFound;
  readonly keyFrom: "content" | "structuredContent" | "_meta" | null;
  readonly keyConflict: boolean;
  readonly waitedMs: number;
  /** the key came after the wait: this boot was logged under no key first, by the same boot id */
  readonly late: boolean;
  /** tool inputs and results ext-apps delivered to the view up to the boot */
  readonly delivered: { readonly toolInput: number; readonly toolResult: number };
  readonly raw: RawSummary;
  readonly appTools: AppToolRoute;
  /** the inline height the view declared after connecting (as the real widget does), null when none */
  readonly declaredHeight: number | null;
}
