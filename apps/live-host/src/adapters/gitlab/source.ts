/**
 * The GitLab connector (self-managed or gitlab.com): one platform credential, a
 * group access token (scope `api`, role Developer or more) or a bot user's personal
 * access token, set by the operator.
 *
 *   connected repositories  the projects the token's user is a member of with at
 *                           least Developer, optionally only below GITLAB_GROUPS,
 *                           that are content repositories (a root designiq.yml, or
 *                           the legacy bpmiq.yml, on the default branch) and not
 *                           pending deletion (GitLab's delayed deletion renames a
 *                           project to <name>-deletion_scheduled-<id> and keeps it)
 *   clone and push          that token over HTTPS
 *   who may write           the person's effective project membership (members/all,
 *                           inherited from groups too), Developer or more; the person
 *                           is the GitLab user of their user id (GitUser.gitlabId), else
 *                           of their username (GitUser.gitlabLogin, else login). A bot
 *                           (an access token's, which can hold Maintainer), an internal
 *                           account (the ghost user, which an administrator can make a
 *                           member) and a user who is not active are nobody's
 *   webhooks                X-Gitlab-Token compared with GITLAB_WEBHOOK_SECRET; a
 *                           system hook counts by its event_name (a push does not)
 *   releases                merge requests (provider.ts)
 *
 * All of its repositories share one connection reference, GITLAB_CONNECTION_REF:
 * negative, so it never meets a GitHub installation id in the registry.
 *
 * A 401 is GitLab refusing the platform's token (expired, revoked), never a person:
 * a permission check that meets it cannot answer (the access cache then keeps the
 * last known answer), and the token's watch (token.ts) tells the operator.
 */
import { timingSafeEqual } from "node:crypto";

import { describeError } from "../../domain/error-detail.ts";
import type {
  ConnectionSnapshot,
  RepoConnectionSource,
  RepoPermission,
  SourceRepo,
} from "../../ports/connection-source.ts";
import { DefiniteDenial, PlatformCredentialRefused } from "../../ports/connection-source.ts";
import type { GitProvider, GitUser } from "../../ports/git-provider.ts";
import {
  encodedPath,
  type GitLabApi,
  gitlabFetch,
  GitLabHttpError,
  gitlabJson,
  gitlabPaginate,
  tokenRefused,
} from "./api.ts";
import { createGitLabProvider } from "./provider.ts";

/** the one connection reference of the GitLab's repositories */
export const GITLAB_CONNECTION_REF = -1;

/** GitLab access levels (Guest 10, Reporter 20, Developer 30, Maintainer 40, Owner 50) */
const DEVELOPER = 30;
/** how long what GitLab said about a user (their id, their username, whether they act) is reused */
const USER_TTL_MS = 10 * 60_000;

export interface GitLabSourceConfig extends GitLabApi {
  /** only projects below these group paths (GITLAB_GROUPS); empty: every project the token sees */
  groups?: readonly string[];
  /** X-Gitlab-Token the GitLab's webhooks carry (GITLAB_WEBHOOK_SECRET); absent: no webhooks */
  webhookSecret?: string;
  /** the hostname of its private commit emails, when not GitLab's default (provider.ts) */
  commitEmailHostname?: string;
  now?: () => number;
}

/** the files that make a project a content repository (repos/content.ts reads them) */
const CONTENT_FILES = ["designiq.yml", "bpmiq.yml"] as const; // legacy-name-ok: still read
/** how long a project's yes to "is it a content repository" is reused (a sync of many
 *  projects stays cheap); a no is asked again at every sync: GitLab does not move a
 *  project's last activity for a push right away, so a designiq.yml pushed a moment
 *  ago would wait for the no to expire */
const CONTENT_YES_MS = 60 * 60_000;
/** projects asked about their content file at once */
const CONTENT_CHECKS_AT_ONCE = 8;

/** a path GitLab's delayed deletion gave a project or one of its groups */
const DELETION_SCHEDULED = /-deletion_scheduled-\d+(?:\/|$)/;

/** the system hook events that change which projects exist or who is a member of them */
const MEMBERSHIP_EVENT =
  /^(?:project_(?:create|destroy|rename|transfer|update)|user_(?:add_to|remove_from|update_for)_(?:team|group)|group_(?:create|destroy|rename)|user_(?:destroy|rename))$/;

/** the event a system hook delivery carries (its body's `event_name`), or undefined */
function systemHookEvent(rawBody: Buffer): string | undefined {
  try {
    const body = JSON.parse(rawBody.toString("utf8")) as { event_name?: unknown };
    return typeof body.event_name === "string" ? body.event_name : undefined;
  } catch {
    return undefined;
  }
}

interface GitLabProject {
  id: number;
  path_with_namespace: string;
  default_branch: string | null;
  visibility: string;
  avatar_url: string | null;
  last_activity_at?: string | null;
  archived?: boolean;
  /** set while the project waits for GitLab's delayed deletion */
  marked_for_deletion_at?: string | null;
  marked_for_deletion_on?: string | null;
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

/** whether a GitLab error is a definite no: a refusal that is no rate limit. A 401 is
 *  none: GitLab refused the platform's token, which says nothing about the person */
const definite = (e: unknown): boolean => e instanceof GitLabHttpError && e.status === 403 && !e.rateLimited;

/** a permission check GitLab could not answer because it refused the platform's token */
export class GitLabTokenRefused extends PlatformCredentialRefused {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "GitLabTokenRefused";
  }
}

/** a project waiting for GitLab's delayed deletion, or one in a group that waits */
export const pendingDeletion = (p: {
  path_with_namespace: string;
  marked_for_deletion_at?: string | null;
  marked_for_deletion_on?: string | null;
}): boolean =>
  Boolean(p.marked_for_deletion_at || p.marked_for_deletion_on) || DELETION_SCHEDULED.test(p.path_with_namespace);

/** a GitLab user as GET /users/:id shows it to the platform's token, which is no
 *  administrator's: its username now, its state, whether it is a bot */
interface GitLabUser {
  id: number;
  username: string;
  state?: string;
  bot?: boolean;
}

/** a GitLab user id as a person: the username it has now, and whether it acts as one */
interface GitLabPerson {
  username: string;
  /** active, no bot, no internal account: a membership of theirs counts */
  acts: boolean;
}

export function createGitLabSource(cfg: GitLabSourceConfig): RepoConnectionSource {
  const base = cfg.baseUrl.replace(/\/$/, "");
  const now = cfg.now ?? Date.now;

  /**
   * The user id of the active human account named `username`, or null. GitLab's own
   * filter `humans=true` leaves out every bot (the bot users of group and project access
   * tokens, members with the token's role, Maintainer included) and every internal
   * account (the ghost user, which an administrator can add as a member): the listing
   * names neither as a bot. A non-administrator's listing has no blocked or banned user.
   * A GitLab that does not know the filter ignores it.
   */
  async function humanIdOf(username: string): Promise<number | null> {
    const found = await gitlabJson<Array<{ id: number; username: string; state?: string; bot?: boolean }>>(
      cfg,
      `/users?username=${encodeURIComponent(username)}&humans=true`,
    );
    const key = username.toLowerCase();
    const user = found.find(
      (u) => u.username.toLowerCase() === key && (u.state ?? "active") === "active" && u.bot !== true,
    );
    return user?.id ?? null;
  }

  /** username → user id, for ten minutes (a membership check needs the id) */
  const userIds = new Map<string, { id: number | null; at: number }>();
  async function userIdOf(username: string): Promise<number | null> {
    const key = username.toLowerCase();
    const hit = userIds.get(key);
    if (hit && now() - hit.at < USER_TTL_MS) return hit.id;
    const id = await humanIdOf(username);
    userIds.set(key, { id, at: now() });
    return id;
  }

  /** user id → the person (their username now, whether they act), or null when GitLab
   *  knows no such user (a deleted one), for ten minutes: the permission check and the
   *  mention (usernameOf) share it */
  const people = new Map<number, { person: GitLabPerson | null; at: number }>();
  async function personOf(id: number): Promise<GitLabPerson | null> {
    const hit = people.get(id);
    if (hit && now() - hit.at < USER_TTL_MS) return hit.person;
    let person: GitLabPerson | null = null;
    try {
      const user = await gitlabJson<GitLabUser>(cfg, `/users/${id}`);
      // GET /users/:id tells a bot and a blocked, banned or deactivated user apart, but
      // not the ghost user: the human listing does, asked for the username the id has now
      const acts =
        user.bot !== true && (user.state ?? "active") === "active" && (await humanIdOf(user.username)) === id;
      person = { username: user.username, acts };
    } catch (e) {
      if (!(e instanceof GitLabHttpError && e.status === 404)) throw e;
    }
    people.set(id, { person, at: now() });
    return person;
  }

  const provider: GitProvider = {
    ...createGitLabProvider({ baseUrl: base, commitEmailHostname: cfg.commitEmailHostname, watch: cfg.watch }),
    // whom a release or a todo names, by the user id the person's token carries
    async usernameOf(id) {
      try {
        return (await personOf(id))?.username;
      } catch (e) {
        console.log(`GitLab user ${id}: no username read (${describeError(e)}), named as unknown`);
        return undefined;
      }
    },
  };
  const groups = (cfg.groups ?? []).map((g) => g.replace(/^\/+|\/+$/g, "").toLowerCase()).filter(Boolean);
  const inGroups = (path: string): boolean =>
    groups.length === 0 || groups.some((g) => path.toLowerCase().startsWith(`${g}/`));
  /** a GitLab avatar can be a path on the GitLab */
  const absolute = (url: string | null | undefined): string | null =>
    !url ? null : url.startsWith("/") ? `${base}${url}` : url;

  /** per project id: whether it is a content repository, and for which default branch
   *  that was read */
  const contentAnswers = new Map<number, { content: boolean; key: string; at: number }>();
  /** whether the project's default branch has a root designiq.yml (or the legacy
   *  name); a project GitLab could not be asked about keeps its last answer, else it
   *  counts as one: a failure never takes a repository away */
  async function isContentRepo(p: GitLabProject): Promise<boolean> {
    if (!p.default_branch) return false; // an empty project has no file
    const key = p.default_branch;
    const hit = contentAnswers.get(p.id);
    if (hit?.content && hit.key === key && now() - hit.at < CONTENT_YES_MS) return true;
    try {
      let content = false;
      for (const file of CONTENT_FILES) {
        const res = await gitlabFetch(
          cfg,
          `/projects/${p.id}/repository/files/${file}?ref=${encodeURIComponent(p.default_branch)}`,
          { method: "HEAD" },
        );
        if (res.ok) {
          content = true;
          break;
        }
        if (res.status !== 404) throw new GitLabHttpError(`/projects/${p.id}/repository/files/${file}`, res.status, "");
      }
      contentAnswers.set(p.id, { content, key, at: now() });
      return content;
    } catch {
      return hit?.content ?? true;
    }
  }

  return {
    id: "gitlab",
    canEnumerate: true,

    async listConnectedRepos(): Promise<ConnectionSnapshot> {
      // `active`: neither archived nor pending deletion (GitLab 19 honours it; one that
      // does not know it ignores it, and the filter below holds there too)
      const projects = await gitlabPaginate<GitLabProject>(
        cfg,
        `/projects?membership=true&min_access_level=${DEVELOPER}&archived=false&active=true&order_by=id&sort=asc`,
      );
      const candidates = projects.filter((p) => !p.archived && !pendingDeletion(p) && inGroups(p.path_with_namespace));
      const content: boolean[] = [];
      for (let i = 0; i < candidates.length; i += CONTENT_CHECKS_AT_ONCE) {
        content.push(...(await Promise.all(candidates.slice(i, i + CONTENT_CHECKS_AT_ONCE).map(isContentRepo))));
      }
      const repos: SourceRepo[] = candidates
        .filter((_, i) => content[i])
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

    verifyWebhook(headers, rawBody) {
      if (!cfg.webhookSecret) return undefined;
      const sent = headers["x-gitlab-token"];
      const token = Array.isArray(sent) ? sent[0] : sent;
      const want = Buffer.from(cfg.webhookSecret);
      const got = Buffer.from(token ?? "");
      const authentic = got.length === want.length && timingSafeEqual(got, want);
      const kind = headers["x-gitlab-event"];
      const event = Array.isArray(kind) ? kind[0] : kind;
      if (!authentic) {
        return {
          authentic,
          membershipChanged: false,
          refusal: `${token === undefined ? "no X-Gitlab-Token" : "X-Gitlab-Token does not match GITLAB_WEBHOOK_SECRET"} (event ${event ?? "unnamed"})`,
        };
      }
      // a project added, removed or moved, or a membership that changed: the
      // connected set may have changed; a push or a comment did not. Every event of
      // an instance's system hook is a "System Hook" (a push to any project of the
      // GitLab, with GitLab's default triggers): its body's event_name tells them apart
      const membershipChanged =
        event === "System Hook"
          ? MEMBERSHIP_EVENT.test(systemHookEvent(rawBody) ?? "")
          : /^(?:Member|Project|Subgroup|Group) Hook$/.test(event ?? "");
      return { authentic, membershipChanged };
    },

    async checkUserPermission(connectionRef, username, repo, user?: GitUser) {
      if (connectionRef !== GITLAB_CONNECTION_REF) return "none";
      // a configured GitLab claim the person lacks is no GitLab identity, never the
      // login (a GitHub name anyone may pick); only without such a claim is the login GitLab's
      if (user?.gitlabId === null || user?.gitlabLogin === null) return "none";
      // the user id the token carries is the GitLab user they are, whatever its username is now
      const byId = typeof user?.gitlabId === "number" ? user.gitlabId : undefined;
      const login = user?.gitlabLogin ?? username;
      const who = byId === undefined ? login : `user ${byId}`;
      // GitLab refused the token within the last minute and took no request since: this
      // check would meet the same 401. Every gated request asks about every connected
      // repository (application/authz.ts), so asking each time sent GitLab N checks per
      // request while the token was refused; the first check after the minute is sent
      if (cfg.watch?.refusing?.()) {
        throw new GitLabTokenRefused("GitLab refused GITLAB_TOKEN within the last minute, not asked again yet");
      }
      try {
        const id = byId === undefined ? await userIdOf(login) : (await personOf(byId))?.acts ? byId : null;
        if (id === null) return "none";
        const member = await gitlabJson<{ access_level: number; state?: string }>(
          cfg,
          `/projects/${encodedPath(repo)}/members/all/${id}`,
        );
        return member.state === undefined || member.state === "active" ? permissionOf(member.access_level) : "none";
      } catch (e) {
        if (e instanceof GitLabHttpError && e.status === 404) return "none";
        // GitLab refused the platform's token: no answer about this person (token.ts says why)
        if (tokenRefused(e)) {
          throw new GitLabTokenRefused(`GitLab refused GITLAB_TOKEN (${(e as Error).message.split("\n")[0]})`, e);
        }
        if (definite(e)) throw new DefiniteDenial(`${repo}/${who}: ${(e as Error).message.split("\n")[0]}`);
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
