/**
 * Typed application errors + the ONE error→HTTP mapping both backends share.
 *
 * Convention: domain/application code throws AppError with a stable,
 * dot/slash-namespaced machine code (e.g. "release/version-bump-required")
 * and a suggested HTTP status; the http catch-all maps it via errorBody().
 * Anything else is an error nobody worded for a caller (a git command line, a
 * data or temp path, a commit id, a provider's API path and answer): 500 with a
 * fixed text and the request id, for every caller; the detail is the log's.
 *
 * erasableSyntaxOnly: fields are assigned explicitly in the constructor body
 * (no parameter properties), and codes are plain string literals (no enums).
 */

export class AppError extends Error {
  /** stable machine code, e.g. "release/version-bump-required" */
  readonly code: string;
  /** suggested HTTP status (the catch-all's send uses it verbatim) */
  readonly status: number;
  /** is the message safe to show an UNauthenticated caller? */
  readonly expose: boolean;
  /** what the message says in prose, as data a client can render (the files a
   *  release refused, say): sent as `details` exactly when the message is */
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(
    code: string,
    message: string,
    opts: { status?: number; expose?: boolean; cause?: unknown; details?: Readonly<Record<string, unknown>> } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = "AppError";
    this.code = code;
    this.status = opts.status ?? 500;
    this.expose = opts.expose ?? false;
    this.details = opts.details;
  }
}

/** what an error nobody worded for a caller answers: a fixed text, with the request id
 *  that finds its detail in the log when there is one */
export const internalErrorText = (requestId?: string): string =>
  requestId ? `internal error (request ${requestId})` : "internal error";

/**
 * Map any thrown value to { status, body } for the http catch-all.
 *
 * AppError → its status; message shown iff (expose || authenticated), else
 * "internal error"; `code` is always included (machine-readable even when the
 * text is sanitized), its `details` with the message only. Anything else → 500
 * with internalErrorText for EVERY caller, signed in or not, plus `requestId`
 * when given, and NO `code` key: its message (a git command line, a path, a
 * provider's answer) is the log's alone.
 */
export function errorBody(
  e: unknown,
  opts: { authenticated?: boolean; requestId?: string } = {},
): {
  status: number;
  body: { error: string; code?: string; details?: Readonly<Record<string, unknown>>; requestId?: string };
} {
  const authenticated = opts.authenticated ?? false;
  if (e instanceof AppError) {
    const shown = e.expose || authenticated;
    return {
      status: e.status,
      body: {
        error: shown ? e.message : "internal error",
        code: e.code,
        ...(shown && e.details !== undefined ? { details: e.details } : {}),
      },
    };
  }
  return {
    status: 500,
    body: { error: internalErrorText(opts.requestId), ...(opts.requestId ? { requestId: opts.requestId } : {}) },
  };
}
