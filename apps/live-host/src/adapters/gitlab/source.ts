/**
 * The GitLab connector (self-managed or gitlab.com): one platform credential, a
 * group access token (scope `api`, role Developer or more) or a bot user's personal
 * access token, set by the operator.
 *
 *   connected repositories  the projects the token's user is a member of with at
 *                           least Developer, optionally only below GITLAB_GROUPS
 *   clone and push          that token over HTTPS
 *   who may write           the person's effective project membership (members/all,
 *                           inherited from groups too), Developer or more; the person
 *                           is their GitLab username (GitUser.gitlabLogin, else login)
 *   webhooks                X-Gitlab-Token compared with GITLAB_WEBHOOK_SECRET
 *   releases                merge requests (provider.ts)
 *
 * All of its repositories share one connection reference, GITLAB_CONNECTION_REF:
 * negative, so it never meets a GitHub installation id in the registry.
 */
import { timingSafeEqual } from "node:crypto";

import type {
  ConnectionSnapshot,
  RepoConnectionSource,
  RepoPermission,
  SourceRepo,
} from "../../ports/connection-source.ts";
import { DefiniteDenial } from "../../ports/connection-source.ts";
import type { GitProvider, GitUser } from "../../ports/git-provider.ts";
import { encodedPath, type GitLabApi, GitLabHttpError, gitlabJson, gitlabPaginate } from "./api.ts";
import { createGitLabProvider } from "./provider.ts";

/** the one connection reference of the GitLab's repositories */
export const GITLAB_CONNECTION_REF = -1;

/** GitLab access levels (Guest 10, Reporter 20, Developer 30, Maintainer 40, Owner 50) */
const DEVELOPER = 30;

export interface GitLabSourceConfig extends GitLabApi {
  /** only projects below these group paths (GITLAB_GROUPS); empty: every project the token sees */
  groups?: readonly string[];
  /** X-Gitlab-Token the GitLab's webhooks carry (GITLAB_WEBHOOK_SECRET); absent: no webhooks */
  webhookSecret?: string;
  /** the hostname of its private commit emails, when not GitLab's default (provider.ts) */
  commitEmailHostname?: string;
}

interface GitLabProject {
  id: number;
  path_with_namespace: string;
  default_branch: string | null;
  visibility: string;
  avatar_url: string | null;
  last_activity_at?: string | null;
  archived?: boolean;
  namespace?: { avatar_url?: string | null };
}

/** a GitLab access level as the platform's permission */
export function permissionOf(accessLevel: number): RepoPermission {
  if (accessLevel >= 50) return "admin";
  if (accessLevel >= 40) return "maintain";
  if (accessLevel >= DEVELOPER) return "write";
  if (accessLevel > 0) return "read";
  return "none";
}

/** whether a GitLab error is a definite no (a revoked token, a refusal that is no rate limit) */
const definite = (e: unknown): boolean =>
  e instanceof GitLabHttpError && (e.status === 401 || (e.status === 403 && !e.rateLimited));

export function createGitLabSource(cfg: GitLabSourceConfig): RepoConnectionSource {
  const base = cfg.baseUrl.replace(/\/$/, "");
  const provider: GitProvider = createGitLabProvider({ baseUrl: base, commitEmailHostname: cfg.commitEmailHostname });
  const groups = (cfg.groups ?? []).map((g) => g.replace(/^\/+|\/+$/g, "").toLowerCase()).filter(Boolean);
  const inGroups = (path: string): boolean =>
    groups.length === 0 || groups.some((g) => path.toLowerCase().startsWith(`${g}/`));
  /** a GitLab avatar can be a path on the GitLab */
  const absolute = (url: string | null | undefined): string | null =>
    !url ? null : url.startsWith("/") ? `${base}${url}` : url;

  /** username → user id, for ten minutes (a membership check needs the id) */
  const userIds = new Map<string, { id: number | null; at: number }>();
  async function userIdOf(username: string): Promise<number | null> {
    const key = username.toLowerCase();
    const hit = userIds.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.id;
    const found = await gitlabJson<Array<{ id: number; username: string; state?: string }>>(
      cfg,
      `/users?username=${encodeURIComponent(username)}`,
    );
    const user = found.find((u) => u.username.toLowerCase() === key && (u.state ?? "active") === "active");
    userIds.set(key, { id: user?.id ?? null, at: Date.now() });
    return user?.id ?? null;
  }

  return {
    id: "gitlab",
    canEnumerate: true,

    async listConnectedRepos(): Promise<ConnectionSnapshot> {
      const projects = await gitlabPaginate<GitLabProject>(
        cfg,
        `/projects?membership=true&min_access_level=${DEVELOPER}&archived=false&order_by=id&sort=asc`,
      );
      const repos: SourceRepo[] = projects
        .filter((p) => !p.archived && inGroups(p.path_with_namespace))
        .map((p) => ({
          fullName: p.path_with_namespace,
          defaultBranch: p.default_branch ?? "main",
          private: p.visibility !== "public",
          avatarUrl: absolute(p.avatar_url ?? p.namespace?.avatar_url),
          connectionRef: GITLAB_CONNECTION_REF,
          providerId: p.id,
          pushedAt: p.last_activity_at ?? null,
        }));
      const refs = new Set([GITLAB_CONNECTION_REF]);
      // the listing is complete (gitlabPaginate fails otherwise): its repositories may be pruned by name
      return { repos, knownRefs: refs, enumeratedRefs: new Set(refs), suspendedRefs: new Set() };
    },

    async cloneToken(connectionRef) {
      return connectionRef === GITLAB_CONNECTION_REF ? cfg.token : undefined;
    },

    connectUrl() {
      return undefined;
    },

    verifyWebhook(headers) {
      if (!cfg.webhookSecret) return undefined;
      const sent = headers["x-gitlab-token"];
      const token = Array.isArray(sent) ? sent[0] : sent;
      const want = Buffer.from(cfg.webhookSecret);
      const got = Buffer.from(token ?? "");
      const authentic = got.length === want.length && timingSafeEqual(got, want);
      const kind = headers["x-gitlab-event"];
      const event = Array.isArray(kind) ? kind[0] : kind;
      // a project added, removed or moved, or a membership that changed: the
      // connected set may have changed; a push or a comment did not
      const membershipChanged = /^(?:Member|Project|Subgroup|Group|System) Hook$/.test(event ?? "");
      return { authentic, membershipChanged };
    },

    async checkUserPermission(connectionRef, username, repo, user?: GitUser) {
      if (connectionRef !== GITLAB_CONNECTION_REF) return "none";
      // a configured GitLab claim the person lacks is no GitLab identity, never the
      // login (a GitHub name anyone may pick); only without such a claim is the login GitLab's
      if (user?.gitlabLogin === null) return "none";
      const login = user?.gitlabLogin ?? username;
      try {
        const id = await userIdOf(login);
        if (id === null) return "none";
        const member = await gitlabJson<{ access_level: number; state?: string }>(
          cfg,
          `/projects/${encodedPath(repo)}/members/all/${id}`,
        );
        return member.state === undefined || member.state === "active" ? permissionOf(member.access_level) : "none";
      } catch (e) {
        if (e instanceof GitLabHttpError && e.status === 404) return "none";
        if (definite(e)) throw new DefiniteDenial(`${repo}/${login}: ${(e as Error).message.split("\n")[0]}`);
        throw e;
      }
    },

    gitBaseUrl(connectionRef) {
      return connectionRef === GITLAB_CONNECTION_REF ? base : undefined;
    },

    providerFor(connectionRef) {
      return connectionRef === GITLAB_CONNECTION_REF ? provider : undefined;
    },
  };
}
