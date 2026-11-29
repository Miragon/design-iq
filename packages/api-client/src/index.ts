/** Shared same-origin API client for the designIQ SPAs (session cookie auth). */

/** an API error carrying the HTTP status (so callers can branch on 401/403) */
export class ApiError extends Error {
  readonly status: number;
  /** the host's error code (`sync/changes-moved`), where it sent one */
  readonly code: string | undefined;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** a 2xx that is a web page, not the route's data (ApiError.code) */
export const NOT_DATA = "api/not-data";

/** fetch JSON from a same-origin API route; non-2xx throws an ApiError, and so
 *  does a page in place of data: a host that serves its app for a route it does
 *  not have (one older than the tab), or a proxy's sign-in page, which read as
 *  "Unexpected token '<'" (review L56) */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (res.ok && (res.headers.get("content-type") ?? "").includes("text/html")) {
    throw new ApiError(
      "The Live Host answered with a web page, not data. If designIQ was updated since this page opened, reload it.",
      res.status,
      NOT_DATA,
    );
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: unknown };
    throw new ApiError(
      body.error ?? `API ${res.status}`,
      res.status,
      typeof body.code === "string" ? body.code : undefined,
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
