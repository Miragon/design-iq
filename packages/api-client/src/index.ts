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

/** fetch JSON from a same-origin API route; non-2xx throws an ApiError */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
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
