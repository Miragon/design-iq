/**
 * GitHub-shaped stub of the App + release surface — lets the whole
 * repo-gate → release path run locally without real credentials (tests,
 * offline demos). Point the live host at it:
 *
 *   LIVE_AUTH=none GITHUB_BASE_URL=http://localhost:8399 GITHUB_API_URL=http://localhost:8399 \
 *   LIVE_PUSH_URL_OVERRIDE=<file:///path/to/bare.git> pnpm start
 *
 * Control endpoint (tests): POST /_control {"permission":"read"|"write"}
 * simulates a user with/without repo access, {"roleName":"content-editor"} an
 * organization's custom repository role on top of it (null: the built-in role); {"addIssue":…} seeds tracker rows
 * (incl. PR-shaped ones) and {"issuesForbidden":true} simulates an app missing
 * the Issues permission, {"rateLimitWrites":N} makes the next N issue PATCHes
 * a secondary rate limit, {"addFile":…} seeds a file on the default branch
 * (the contents API, e.g. issue templates) and {"addLabel":…} a repo label. {"failPulls":{"count":N,"status":…,
 * "message":…,"retryAfter":S}} makes the next N pull-request POSTs fail like that, {"rename":{"from":…,"to":…}}
 * renames an installation's repository keeping its numeric id. {"appKeyRefused":true} answers every request
 * signed with the app's key (the installation listing, a token's mint) 401, as GitHub answers a revoked key;
 * {"failPermission":502} answers every collaborator-permission check with that status (null: as before);
 * {"limitPermission":{"count":N,"status":403,"headers":{…},"message":…}} answers the next N of them as a
 * rate limit (default: 403, no header, GitHub's secondary-limit message; null: as before).
 * GET /_control returns recorded pull-request payloads, GET /_control/writes every issue PATCH in order,
 * GET /_control/requests every request since the last {"resetRequests":true} ("METHOD /path").
 */
import { createServer, type ServerResponse } from "node:http";

const PORT = Number(process.env.STUB_PORT ?? 8399);

let permission = "write";
/** an organization's custom repository role; undefined = the built-in role named like `permission` */
let roleName: string | undefined;
let lastManifest: { redirect_url?: string; setup_url?: string } | undefined;
let installationRepos: string[] = ["acme/bpm-processes"];
const pulls: Array<{ head?: string; [key: string]: unknown }> = [];
/** the next pull-request POSTs that fail, and how */
let failPulls: { count: number; status: number; message: string; retryAfter?: number } | undefined;
/** a renamed repository keeps the id its first name had, like GitHub's */
const repoIds = new Map<string, number>();
const idOf = (fullName: string): number =>
  repoIds.get(fullName) ?? [...fullName].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_000_007, 7);
// in-memory issue tracker (todo feature): labels + issues per repo. Issues are
// GitHub-shaped; only PULL-REQUEST rows carry a pull_request key (like the real
// list endpoint). `issuesForbidden` simulates an app without the Issues permission.
interface StubIssue {
  number: number;
  html_url: string;
  title: string;
  state: string;
  body: string;
  labels: Array<{ name: string }>;
  assignees: Array<{ login: string }>;
  created_at: string;
  pull_request?: { url: string };
}
const repoLabels = new Map<string, Set<string>>();
// default-branch files per repo (contents API: issue templates)
const repoFiles = new Map<string, Map<string, string>>();
const repoIssues = new Map<string, StubIssue[]>();
// comments per issue, keyed "<repo>#<number>" (GitHub keeps them off the issue row)
const issueComments = new Map<string, Array<{ body: string }>>();
let issuesForbidden = false;
/** every request signed with the app's key answers 401 (a revoked key) */
let appKeyRefused = false;
/** the status every collaborator-permission check answers; undefined: it answers */
let failPermission: number | undefined;
/** the next permission checks that answer a rate limit, and how */
let limitPermission: { count: number; status: number; headers: Record<string, string>; message: string } | undefined;
/** every request, "METHOD /path" (GET /_control/requests), the stub's own control aside */
const requests: string[] = [];
/** the next N issue PATCHes answer 403 + retry-after (a secondary rate limit) */
let rateLimitedWrites = 0;
/** every issue PATCH, in order — GET /_control/writes (re-anchoring tests) */
const issueWrites: Array<{ number: number; labels?: string[]; body?: string; state?: string }> = [];
const addIssue = (repo: string, i: { title: string; body?: string; labels?: string[]; pull_request?: boolean }) => {
  const list = repoIssues.get(repo) ?? [];
  repoIssues.set(repo, list);
  const number = list.length + 1;
  const issue: StubIssue = {
    number,
    html_url: `http://localhost:${PORT}/${repo}/issues/${number}`,
    title: i.title,
    state: "open",
    body: i.body ?? "",
    labels: (i.labels ?? []).map((name) => ({ name })),
    assignees: [],
    created_at: new Date().toISOString(),
    ...(i.pull_request ? { pull_request: { url: `http://localhost:${PORT}/${repo}/pulls/${number}` } } : {}),
  };
  list.push(issue);
  return issue;
};
// installation directory for multi-tenant / cell tests: id -> repos
// (defaults to the single legacy installation #1 = acme's repos)
const installations = new Map<number, { repos: string[]; suspended: boolean; account: string }>([
  [1, { repos: [], suspended: false, account: "acme" }], // repos come from installationRepos for #1 (back-compat)
]);

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const body = await new Promise<string>((r) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => r(data));
  });
  if (!url.pathname.startsWith("/_control")) requests.push(`${req.method} ${url.pathname}`);

  // GitHub App manifest flow: "create app" auto-approves, conversion returns credentials
  // (personal AND org-scoped creation URL, like the real thing)
  if (url.pathname === "/settings/apps/new" || /^\/organizations\/[^/]+\/settings\/apps\/new$/.test(url.pathname)) {
    lastManifest = JSON.parse(new URLSearchParams(body).get("manifest") ?? "{}");
    const redirect = new URL(lastManifest?.redirect_url ?? "http://localhost:8301/setup/created");
    redirect.searchParams.set("code", "stub-manifest-code");
    redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
    res.writeHead(302, { location: redirect.toString() });
    return res.end();
  }
  if (/^\/app-manifests\/[^/]+\/conversions$/.test(url.pathname) && req.method === "POST") {
    return json(res, 201, {
      id: 4711,
      slug: "designiq-live-host-stub",
      client_id: "stub-app-client",
      client_secret: "stub-app-secret",
      pem: "-----BEGIN FAKE KEY-----\nstub\n-----END FAKE KEY-----",
      webhook_secret: "stub-webhook",
    });
  }
  if (/^\/apps\/[^/]+\/installations\/new$/.test(url.pathname)) {
    // simulate GitHub's install picker: auto-install, then bounce to the
    // app's setup URL (no user OAuth — ADR 0007)
    const setup = new URL(lastManifest?.setup_url ?? "http://localhost:8301/setup/installed");
    setup.searchParams.set("installation_id", "1");
    setup.searchParams.set("setup_action", "install");
    res.writeHead(302, { location: setup.toString() });
    return res.end();
  }

  // GitHub App server-side API: installations → repositories → tokens
  // (the JWT signature is NOT verified — this is a stub)
  if (appKeyRefused && (url.pathname === "/app" || url.pathname.startsWith("/app/"))) {
    return json(res, 401, { message: "A JSON web token could not be decoded" });
  }
  if (url.pathname === "/app") return json(res, 200, { slug: "designiq-live-host-stub", id: 4711 });
  const reposOf = (id: number): string[] => (id === 1 ? installationRepos : (installations.get(id)?.repos ?? []));
  const instJson = (id: number) => {
    const inst = installations.get(id)!;
    return { id, suspended_at: inst.suspended ? new Date().toISOString() : null, account: { login: inst.account } };
  };
  if (url.pathname === "/app/installations") {
    return json(res, 200, [...installations.keys()].map(instJson));
  }
  const singleInst = url.pathname.match(/^\/app\/installations\/(\d+)$/);
  if (singleInst && req.method === "GET") {
    const id = Number(singleInst[1]);
    if (!installations.has(id)) return json(res, 404, { message: "Not Found" });
    return json(res, 200, instJson(id));
  }
  if (url.pathname === "/installation/repositories") {
    // which installation? the token identifies it: "stub-installation-token-<id>"
    const auth = req.headers.authorization ?? "";
    const m = auth.match(/stub-installation-token-(\d+)/);
    const id = m ? Number(m[1]) : 1;
    return json(res, 200, {
      repositories: reposOf(id).map((full_name) => ({
        // a stable numeric id per name, like GitHub's rename-stable repository id
        id: idOf(full_name),
        full_name,
        default_branch: "main",
        private: true,
        pushed_at: "2026-10-01T12:00:00Z",
        owner: { avatar_url: null },
      })),
    });
  }
  const tokenReq = url.pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
  if (tokenReq && req.method === "POST") {
    return json(res, 201, {
      token: `stub-installation-token-${tokenReq[1]}`,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
  }
  // collaborator permission (ADR 0001 authz via installation token)
  const permReq = url.pathname.match(/^\/repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/);
  if (permReq && req.method === "GET") {
    if (failPermission !== undefined) return json(res, failPermission, { message: "Server Error" });
    if (limitPermission && limitPermission.count > 0) {
      limitPermission.count--;
      res.writeHead(limitPermission.status, { "content-type": "application/json", ...limitPermission.headers });
      return res.end(JSON.stringify({ message: limitPermission.message }));
    }
    return json(res, 200, { permission, role_name: roleName ?? permission, user: { login: permReq[1] } });
  }

  if (/^\/repos\/[^/]+\/[^/]+$/.test(url.pathname)) {
    // effective user permissions, like GET /repos/{owner}/{repo} with a user token
    return json(res, 200, {
      full_name: url.pathname.slice("/repos/".length),
      permissions: { admin: false, maintain: false, push: permission === "write", pull: true },
    });
  }
  if (/^\/repos\/[^/]+\/[^/]+\/pulls$/.test(url.pathname) && req.method === "POST") {
    if (failPulls && failPulls.count > 0) {
      failPulls.count--;
      res.writeHead(failPulls.status, {
        "content-type": "application/json",
        ...(failPulls.retryAfter ? { "retry-after": String(failPulls.retryAfter) } : {}),
      });
      return res.end(JSON.stringify({ message: failPulls.message }));
    }
    const payload = JSON.parse(body);
    pulls.push(payload);
    return json(res, 201, { html_url: `http://localhost:${PORT}/fake/pr/${pulls.length}`, number: pulls.length });
  }
  // the open pull requests from one head (owner:branch)
  if (/^\/repos\/[^/]+\/[^/]+\/pulls$/.test(url.pathname) && req.method === "GET") {
    const branch = (url.searchParams.get("head") ?? "").split(":").slice(1).join(":");
    const found = pulls.flatMap((p, i) =>
      p.head === branch ? [{ html_url: `http://localhost:${PORT}/fake/pr/${i + 1}`, number: i + 1 }] : [],
    );
    return json(res, 200, found);
  }

  // Issues + labels (todo feature) — like GitHub: 422 on duplicate label, the
  // issues list filters by labels (ALL must match) + state and includes PR rows.
  // One issue (PATCH: state transitions) + its comments (POST/GET) round out the
  // close flow; issuesForbidden simulates the missing-permission 403 on all of it.
  // the contents API: a file (raw when asked for it, base64 JSON otherwise), a
  // directory listing of the files right below a path, 404 for anything else
  const contentsRoute = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/);
  if (contentsRoute && req.method === "GET") {
    const files = repoFiles.get(contentsRoute[1]!) ?? new Map<string, string>();
    const path = decodeURIComponent(contentsRoute[2]!);
    const file = files.get(path);
    if (file !== undefined) {
      if ((req.headers.accept ?? "").includes("raw")) {
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(file);
      }
      return json(res, 200, { type: "file", path, content: Buffer.from(file).toString("base64"), encoding: "base64" });
    }
    const children = [...files.keys()].filter(
      (p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes("/"),
    );
    if (children.length === 0) return json(res, 404, { message: "Not Found" });
    return json(
      res,
      200,
      children.map((p) => ({ type: "file", name: p.slice(path.length + 1), path: p })),
    );
  }
  const labelsRoute = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/labels$/);
  const issuesRoute = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues$/);
  const issueRoute = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/);
  const commentsRoute = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/);
  if ((labelsRoute || issuesRoute || issueRoute || commentsRoute) && issuesForbidden) {
    return json(res, 403, { message: "Resource not accessible by integration" });
  }
  const issueOf = (repo: string, num: string): StubIssue | undefined =>
    (repoIssues.get(repo) ?? []).find((i) => i.number === Number(num));
  if (commentsRoute && req.method === "POST") {
    if (!issueOf(commentsRoute[1]!, commentsRoute[2]!)) return json(res, 404, { message: "Not Found" });
    const key = `${commentsRoute[1]}#${commentsRoute[2]}`;
    const list = issueComments.get(key) ?? [];
    issueComments.set(key, list);
    list.push({ body: (JSON.parse(body) as { body: string }).body });
    return json(res, 201, { id: list.length, body: list[list.length - 1]!.body });
  }
  if (commentsRoute && req.method === "GET") {
    return json(res, 200, issueComments.get(`${commentsRoute[1]}#${commentsRoute[2]}`) ?? []);
  }
  if (issueRoute && req.method === "GET") {
    const issue = issueOf(issueRoute[1]!, issueRoute[2]!);
    return issue ? json(res, 200, issue) : json(res, 404, { message: "Not Found" });
  }
  if (issueRoute && req.method === "PATCH") {
    const issue = issueOf(issueRoute[1]!, issueRoute[2]!);
    if (!issue) return json(res, 404, { message: "Not Found" });
    // a secondary rate limit on the next N writes (todo re-anchoring tests)
    if (rateLimitedWrites > 0) {
      rateLimitedWrites--;
      res.writeHead(403, { "content-type": "application/json", "retry-after": "1" });
      return res.end(JSON.stringify({ message: "You have exceeded a secondary rate limit." }));
    }
    const patch = JSON.parse(body) as { state?: string; labels?: string[]; body?: string };
    if (patch.state === "open" || patch.state === "closed") issue.state = patch.state;
    // like GitHub: `labels` REPLACES the whole set
    if (Array.isArray(patch.labels)) issue.labels = patch.labels.map((name) => ({ name }));
    if (typeof patch.body === "string") issue.body = patch.body;
    issueWrites.push({ number: issue.number, labels: patch.labels, body: patch.body, state: patch.state });
    return json(res, 200, issue);
  }
  if (labelsRoute && req.method === "POST") {
    const repo = labelsRoute[1]!;
    const { name } = JSON.parse(body) as { name: string };
    const set = repoLabels.get(repo) ?? new Set<string>();
    repoLabels.set(repo, set);
    if (set.has(name)) {
      return json(res, 422, { message: "Validation Failed", errors: [{ resource: "Label", code: "already_exists" }] });
    }
    set.add(name);
    return json(res, 201, { name });
  }
  if (labelsRoute && req.method === "GET") {
    return json(
      res,
      200,
      [...(repoLabels.get(labelsRoute[1]!) ?? [])].map((name) => ({ name })),
    );
  }
  if (issuesRoute && req.method === "POST") {
    const payload = JSON.parse(body) as { title: string; body?: string; labels?: string[] };
    return json(res, 201, addIssue(issuesRoute[1]!, payload));
  }
  if (issuesRoute && req.method === "GET") {
    const state = url.searchParams.get("state") ?? "open";
    const wanted = (url.searchParams.get("labels") ?? "").split(",").filter(Boolean);
    const rows = (repoIssues.get(issuesRoute[1]!) ?? []).filter(
      (i) => (state === "all" || i.state === state) && wanted.every((w) => i.labels.some((l) => l.name === w)),
    );
    return json(res, 200, rows);
  }

  // test control
  if (url.pathname === "/_control" && req.method === "POST") {
    const ctl = JSON.parse(body) as {
      permission?: string;
      roleName?: string | null;
      addRepo?: string;
      repos?: string[];
      setInstallation?: { id: number; repos: string[]; account?: string; suspended?: boolean };
      removeInstallation?: number;
      /** seed a tracker row directly — pull_request:true makes it a PR-shaped row */
      addIssue?: { repo: string; title: string; body?: string; labels?: string[]; pull_request?: boolean };
      issuesForbidden?: boolean;
      /** the next N issue PATCHes are rate limited (403 + retry-after: 1) */
      rateLimitWrites?: number;
      addFile?: { repo: string; path: string; text: string };
      addLabel?: { repo: string; name: string };
      failPulls?: { count: number; status: number; message: string; retryAfter?: number };
      rename?: { from: string; to: string };
      appKeyRefused?: boolean;
      failPermission?: number | null;
      limitPermission?: { count: number; status?: number; headers?: Record<string, string>; message?: string } | null;
      resetRequests?: boolean;
    };
    if (ctl.failPulls) failPulls = { ...ctl.failPulls };
    if (typeof ctl.appKeyRefused === "boolean") appKeyRefused = ctl.appKeyRefused;
    if (ctl.failPermission !== undefined) failPermission = ctl.failPermission ?? undefined;
    if (ctl.limitPermission !== undefined) {
      limitPermission = ctl.limitPermission
        ? {
            count: ctl.limitPermission.count,
            status: ctl.limitPermission.status ?? 403,
            headers: ctl.limitPermission.headers ?? {},
            message:
              ctl.limitPermission.message ??
              "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
          }
        : undefined;
    }
    if (ctl.resetRequests) requests.length = 0;
    if (ctl.rename) {
      const { from, to } = ctl.rename;
      repoIds.set(to, idOf(from));
      installationRepos = installationRepos.map((r) => (r === from ? to : r));
    }
    if (ctl.addFile) {
      const files = repoFiles.get(ctl.addFile.repo) ?? new Map<string, string>();
      repoFiles.set(ctl.addFile.repo, files);
      files.set(ctl.addFile.path, ctl.addFile.text);
    }
    if (ctl.addLabel) {
      const set = repoLabels.get(ctl.addLabel.repo) ?? new Set<string>();
      repoLabels.set(ctl.addLabel.repo, set);
      set.add(ctl.addLabel.name);
    }
    if (ctl.permission) permission = ctl.permission;
    if (ctl.roleName !== undefined) roleName = ctl.roleName ?? undefined;
    if (typeof ctl.rateLimitWrites === "number") rateLimitedWrites = ctl.rateLimitWrites;
    if (ctl.addIssue) addIssue(ctl.addIssue.repo, ctl.addIssue);
    if (typeof ctl.issuesForbidden === "boolean") issuesForbidden = ctl.issuesForbidden;
    if (ctl.repos) installationRepos = ctl.repos;
    if (ctl.addRepo && !installationRepos.includes(ctl.addRepo)) installationRepos.push(ctl.addRepo);
    if (ctl.setInstallation) {
      const i = ctl.setInstallation;
      installations.set(i.id, { repos: i.repos, account: i.account ?? `org-${i.id}`, suspended: i.suspended ?? false });
      if (i.id === 1) installationRepos = i.repos;
    }
    if (ctl.removeInstallation) installations.delete(ctl.removeInstallation);
    return json(res, 200, { permission, installationRepos, installations: [...installations.keys()] });
  }
  if (url.pathname === "/_control/writes") return json(res, 200, issueWrites);
  if (url.pathname === "/_control/requests") return json(res, 200, requests);
  if (url.pathname === "/_control") return json(res, 200, { permission, pulls });

  json(res, 404, { error: `stub: no route for ${req.method} ${url.pathname}` });
}).listen(PORT, () => console.log(`stub git provider on http://localhost:${PORT} (permission=${permission})`));
