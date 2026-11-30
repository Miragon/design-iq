/**
 * GitLab REST plumbing (API v4) for the GitLab connector: the platform's token in
 * the PRIVATE-TOKEN header, a time limit on every request, and pagination by
 * GitLab's `x-next-page` header with a page cap (a listing past it fails, never
 * passes for complete).
 */

/** where the GitLab is and as whom the platform acts */
export interface GitLabApi {
  /** the GitLab's web base, e.g. https://gitlab.example (API: <base>/api/v4) */
  baseUrl: string;
  /** a group access token (or a bot user's personal access token) with scope `api` */
  token: string;
  /** hears how GitLab took the token (token.ts): absent, nobody listens */
  watch?: GitLabWatch;
}

/** what every request tells about the platform's token (token.ts watches it) */
export interface GitLabWatch {
  /** GitLab answered 401: it refused the token itself (expired, revoked), never a person */
  refused(path: string, body: string): void;
  /** GitLab answered with another status: it took the token */
  answered(): void;
  /** whether GitLab refused the token so recently (within the minute after a 401, no
   *  request answered since) that a request would only meet the same 401: a caller
   *  that asks often may skip it. Absent: always ask */
  refusing?(): boolean;
}

/** how long one request may take */
export const GITLAB_TIMEOUT_MS = 20_000;
/** pages a listing follows at most (100 entries each) */
export const GITLAB_MAX_PAGES = 100;

/** a non-2xx GitLab answer, its status machine-readable */
export class GitLabHttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly rateLimited: boolean;
  /** how long GitLab asked to wait (Retry-After), when it is a rate limit */
  readonly retryAfterMs: number | undefined;
  constructor(path: string, status: number, body: string, rateLimited = false, retryAfterMs?: number) {
    super(`GitLab ${path} → ${status} ${body.slice(0, 300)}`);
    this.name = "GitLabHttpError";
    this.status = status;
    this.body = body;
    this.rateLimited = rateLimited;
    this.retryAfterMs = retryAfterMs;
  }
}

/** GitLab's error body in a line: `message` (a string, a list, or field → list), or
 *  `error` with its `error_description` (an OAuth-style refusal of the token) */
export function gitlabReason(text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown; error_description?: unknown };
    const flat = (v: unknown): string[] =>
      typeof v === "string"
        ? [v]
        : Array.isArray(v)
          ? v.flatMap(flat)
          : v && typeof v === "object"
            ? Object.entries(v).flatMap(([k, inner]) => flat(inner).map((m) => `${k} ${m}`))
            : [];
    const reason = [...flat(body.message), ...flat(body.error), ...flat(body.error_description)].join("; ");
    if (reason) return reason.slice(0, 300);
  } catch {
    /* not JSON: the text itself */
  }
  return text.trim().slice(0, 300) || "no reason given";
}

export const apiBase = (baseUrl: string): string => `${baseUrl.replace(/\/$/, "")}/api/v4`;

/** a project or group path as one path segment of the API ("group/sub/x" → "group%2Fsub%2Fx") */
export const encodedPath = (fullName: string): string => encodeURIComponent(fullName);

/** one authenticated request; `init.signal` wins over the time limit */
export async function gitlabFetch(api: GitLabApi, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${apiBase(api.baseUrl)}${path}`, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(GITLAB_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      "private-token": api.token,
      "user-agent": "designiq-live-host",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (res.status !== 401) api.watch?.answered();
  return res;
}

/** a request whose JSON answer is the result; a non-2xx answer is a GitLabHttpError */
export async function gitlabJson<T>(api: GitLabApi, path: string, init: RequestInit = {}): Promise<T> {
  const res = await gitlabFetch(api, path, init);
  if (!res.ok) throw await failure(api, path, res);
  return (await res.json()) as T;
}

/** a non-2xx answer as a GitLabHttpError, its rate limit read from the headers; a 401
 *  is told to the token's watch */
async function failure(api: GitLabApi, path: string, res: Response): Promise<GitLabHttpError> {
  const rateLimited = res.status === 429 || res.headers.get("ratelimit-remaining") === "0";
  const retryAfter = Number(res.headers.get("retry-after"));
  const body = await res.text();
  if (res.status === 401) api.watch?.refused(path, body);
  return new GitLabHttpError(
    path,
    res.status,
    body,
    rateLimited,
    rateLimited && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
  );
}

/** the platform's token was refused (401): an expired or revoked GITLAB_TOKEN, which says
 *  nothing about any person. A permission check that meets it cannot answer */
export const tokenRefused = (e: unknown): boolean => e instanceof GitLabHttpError && e.status === 401;

/** every page of a listing (`path` without page parameters), concatenated */
export async function gitlabPaginate<T>(api: GitLabApi, path: string): Promise<T[]> {
  const out: T[] = [];
  const join = path.includes("?") ? "&" : "?";
  let page: string | null = "1";
  for (let n = 1; page; n++) {
    if (n > GITLAB_MAX_PAGES) {
      throw new GitLabHttpError(path, 0, `more than ${GITLAB_MAX_PAGES} pages: the listing is not complete`);
    }
    const res = await gitlabFetch(api, `${path}${join}per_page=100&page=${page}`);
    if (!res.ok) throw await failure(api, path, res);
    out.push(...((await res.json()) as T[]));
    page = res.headers.get("x-next-page") || null;
  }
  return out;
}
