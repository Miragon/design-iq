/** the Live Host's JSON routes from the extension host — Bearer = the signed-in
 *  session id (a LIVE_AUTH=none host needs none — everyone is its local principal) */

/** how long a REST call may take before it gives up: listing a cold repository's
 *  models clones it first, so this is generous, but a host that hangs must not
 *  leave a command waiting for minutes (Node's own limit for headers is 300 s) */
export const HOST_TIMEOUT_MS = 30_000;

/** an answer of the Live Host that is no success: `status` says which (401: the
 *  credential is not, or no longer, valid there) */
export class HostError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HostError";
    this.status = status;
  }
}

export async function hostJson<T>(
  url: string,
  opts: {
    token?: string;
    method?: "GET" | "POST";
    body?: unknown;
    /** a cancel button's (vscode.window.withProgress) */
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const timeoutMs = opts.timeoutMs ?? HOST_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal,
    });
  } catch (err) {
    throw aborted(err, timeout, timeoutMs, url);
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (typeof body.error === "string") detail = body.error;
    } catch {
      // not JSON — the status is the message
    }
    throw new HostError(res.status, detail);
  }
  try {
    return (await res.json()) as T;
  } catch (err) {
    throw aborted(err, timeout, timeoutMs, url);
  }
}

/** a call the time limit or the person ended says so in words; any other failure stays as it is */
function aborted(err: unknown, timeout: AbortSignal, timeoutMs: number, url: string): unknown {
  if (timeout.aborted) {
    return new Error(`${new URL(url).origin} did not answer within ${Math.round(timeoutMs / 1000)} s`);
  }
  if (err instanceof Error && err.name === "AbortError") return new Error("cancelled");
  return err;
}
