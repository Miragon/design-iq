/** Shared same-origin API client for the designIQ SPAs (session cookie auth). */

/** an API error carrying the HTTP status (so callers can branch on 401/403) */
export class ApiError extends Error {
  readonly status: number;
  /** the host's error code (`sync/changes-moved`), where it sent one */
  readonly code: string | undefined;
  /** what the message says in prose, as data (the files a release refused), where the host sent it */
  readonly details: Readonly<Record<string, unknown>> | undefined;
  constructor(message: string, status: number, code?: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** a 2xx that is a web page, not the route's data (ApiError.code) */
export const NOT_DATA = "api/not-data";

/**
 * The words for an answer that carries no message of the Live Host's own (a
 * proxy's error page between deploys, a gateway timeout): what happened in a
 * sentence, the status only in brackets.
 */
export function statusMessage(status: number): string {
  if (status === 401) return "Your session ended. Sign in again.";
  if (status === 502 || status === 503 || status === 504) {
    return `The Live Host does not answer (HTTP ${status}). It may be restarting: try again in a moment.`;
  }
  if (status >= 500) return `The Live Host could not handle the request (HTTP ${status}). Try again in a moment.`;
  return `The Live Host refused the request (HTTP ${status}).`;
}

/** a failed fetch: no answer at all (the network, a host that is down) */
export const UNREACHABLE = "The Live Host could not be reached. Check the network connection, then try again.";

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === "AbortError";

/** fetch JSON from a same-origin API route; non-2xx throws an ApiError, and so
 *  does a page in place of data: a host that serves its app for a route it does
 *  not have (one older than the tab), or a proxy's sign-in page, which read as
 *  "Unexpected token '<'" (review L56). No answer throws an Error that says so */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e) {
    // not an ApiError: retryTransient retries it like a 5xx
    if (isAbort(e)) throw e;
    throw new Error(UNREACHABLE, { cause: e });
  }
  if (res.ok && (res.headers.get("content-type") ?? "").includes("text/html")) {
    throw new ApiError(
      "The Live Host answered with a web page, not data. If designIQ was updated since this page opened, reload it.",
      res.status,
      NOT_DATA,
    );
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown; details?: unknown };
    const details = body.details;
    throw new ApiError(
      typeof body.error === "string" && body.error.length > 0 ? body.error : statusMessage(res.status),
      res.status,
      typeof body.code === "string" ? body.code : undefined,
      typeof details === "object" && details !== null && !Array.isArray(details)
        ? (details as Record<string, unknown>)
        : undefined,
    );
  }
  return res.json() as Promise<T>;
}

/**
 * Retry what may pass on its own: a network failure or a 5xx (a host restarting,
 * a proxy between deploys), up to three times with TanStack's backoff. Never a
 * 4xx: a 401 must surface immediately (→ login), a 403 or 404 is an answer.
 */
export function retryTransient(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 3;
}

/** shared TanStack Query defaults: transient failures retried (retryTransient),
 *  and window focus must not refetch behind the user's back */
export const queryDefaults = { retry: retryTransient, refetchOnWindowFocus: false } as const;

/** a 401: the session is gone, the person has to sign in (again) */
export const isSignedOut = (error: unknown): boolean => error instanceof ApiError && error.status === 401;
