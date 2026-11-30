/**
 * GitHub implementation of the RepoConnectionSource port — the App mechanics:
 * installation enumeration (app JWT, local mode) or the single tenant
 * installation (cell mode), installation-token clone credentials, the install
 * picker URL, and HMAC-verified webhooks.
 *
 * A 401 to a request signed with the app's key (the installation listing, a
 * mint) is GitHub refusing the app, never a person: a permission check that meets
 * it cannot answer (the access cache then keeps the last known answer), and the
 * app's watch (app-watch.ts) tells the operator. A GitHub that gives no answer
 * cannot answer either, and within 30 s after it gave none no permission check is
 * sent.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { GITHUB_TIMEOUT_MS, GitHubHttpError, paginate } from "@designiq/github-app";

import { describeError } from "../../domain/error-detail.ts";
import {
  type ConnectionSnapshot,
  DefiniteDenial,
  PlatformCredentialRefused,
  ProviderUnreachable,
  type RepoConnectionSource,
  type RepoPermission,
  type SourceRepo,
} from "../../ports/connection-source.ts";
import type { TokenService } from "../../repos/token-minter.ts";
import { type AppCredentials, appRest, githubApi } from "./app-auth.ts";
import { GitHubAppKeyRefused, type GitHubAppWatch, GitHubUnreachable, noAnswer, tellKeyRequest } from "./app-watch.ts";

export function createGitHubAppSource(args: {
  /** REST base, e.g. https://api.github.com */
  apiUrl: string;
  /** installation-token minting seam (local app key OR remote control plane) */
  tokens: TokenService;
  /** app-JWT credentials — LOCAL mode only; enables /app/installations enumeration */
  creds?: AppCredentials;
  appSlug?: string;
  webhookSecret?: string;
  baseUrl: string;
  /**
   * SaaS cell mode (ADR 0002): restrict this instance to ONE installation.
   * When set, the registry, workspaces and rooms only ever see that tenant's
   * repos. Unset = today's behavior (serve every installation of the app).
   * In REMOTE mint mode (no app key in the cell) this is REQUIRED — the cell
   * cannot enumerate installations, only list its own tenant's repos.
   */
  tenantInstallationId?: number;
  /** hears whether GitHub takes the app's key and answers at all (app-watch.ts); the
   *  token service's mints report to it as well (watchedMint). Absent: nobody listens */
  watch?: GitHubAppWatch;
}): RepoConnectionSource {
  const { apiUrl, tokens, creds, appSlug, webhookSecret, baseUrl, tenantInstallationId, watch } = args;
  const api = apiUrl.replace(/\/$/, "");

  /** list a single installation's repos with its installation token */
  async function reposFor(installationId: number): Promise<SourceRepo[]> {
    const token = await tokens.mint(installationId);
    const repos = (await paginate(githubApi(api), "/installation/repositories?per_page=100", { token })) as Array<{
      id: number;
      full_name: string;
      default_branch: string;
      private: boolean;
      pushed_at?: string | null;
      owner: { avatar_url?: string };
    }>;
    return repos.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private,
      avatarUrl: r.owner.avatar_url ?? null,
      connectionRef: installationId,
      // the numeric id survives renames and transfers — kept so favorites
      // and visits can follow a repository later (#213, #214)
      providerId: r.id,
      pushedAt: r.pushed_at ?? null,
    }));
  }

  return {
    id: "github-app",
    // enumerable if we can act as the app (local) OR we are a scoped cell (remote)
    canEnumerate: creds !== undefined || tenantInstallationId !== undefined,

    async listConnectedRepos() {
      const snapshot: ConnectionSnapshot = {
        repos: [],
        knownRefs: new Set(),
        enumeratedRefs: new Set(),
        suspendedRefs: new Set(),
      };

      // REMOTE cell mode: no app key here — just list this tenant's repos via a
      // minted token. Suspension is enforced upstream (mint refuses a suspended
      // installation), so a mint failure keeps last state rather than pruning.
      if (!creds) {
        if (tenantInstallationId === undefined) {
          throw new Error("no app credentials and no tenant installation — cannot enumerate");
        }
        snapshot.knownRefs.add(tenantInstallationId);
        snapshot.enumeratedRefs.add(tenantInstallationId);
        snapshot.repos.push(...(await reposFor(tenantInstallationId)));
        return snapshot;
      }

      // LOCAL mode: enumerate installations via the app JWT, which tells the watch
      // whether GitHub takes the app's key
      let installations: Array<{ id: number; suspended_at: string | null }>;
      try {
        if (tenantInstallationId) {
          const res = await appRest(creds, `/app/installations/${tenantInstallationId}`);
          if (!res.ok) throw new GitHubHttpError(`installation ${tenantInstallationId}`, res.status, await res.text());
          installations = [(await res.json()) as { id: number; suspended_at: string | null }];
        } else {
          installations = (await paginate(githubApi(api), "/app/installations?per_page=100", {
            key: creds,
          })) as typeof installations;
        }
      } catch (e) {
        tellKeyRequest(watch, e);
        throw e;
      }
      tellKeyRequest(watch);
      for (const inst of installations) {
        snapshot.knownRefs.add(inst.id);
        if (inst.suspended_at !== null) {
          snapshot.suspendedRefs.add(inst.id);
          snapshot.enumeratedRefs.add(inst.id); // suspension is authoritative, not a failure
          continue;
        }
        try {
          snapshot.repos.push(...(await reposFor(inst.id)));
          snapshot.enumeratedRefs.add(inst.id);
        } catch (e) {
          // transient failure — this installation's repos must NOT be pruned this round
          console.log(
            `installation ${inst.id}: repository listing failed (${(e as Error).message.split("\n")[0]}) — kept as-is`,
          );
        }
      }
      return snapshot;
    },

    async cloneToken(connectionRef) {
      if (connectionRef === null) return undefined;
      return tokens.mint(connectionRef);
    },

    async checkUserPermission(connectionRef, username, repo) {
      // GitHub gave no answer within the last 30 s: this check would most likely get
      // none either. Every gated request asks about every connected repository
      // (application/authz.ts), so asking each time sent GitHub N checks per request
      // while it was down, each waiting for its time-out
      if (watch?.unreachable()) {
        throw new GitHubUnreachable("GitHub did not answer within the last 30 s, not asked again yet");
      }
      // GET /repos/{owner}/{repo}/collaborators/{username}/permission works with
      // Metadata (read) — the mandatory baseline permission — via the installation
      // token, and returns the EFFECTIVE permission incl. team-derived rights.
      let token: string;
      try {
        token = await tokens.mint(connectionRef);
      } catch (e) {
        // the installation is gone (404): a no, not an outage
        if (e instanceof GitHubHttpError && e.status === 404) {
          throw new DefiniteDenial(`installation ${connectionRef}: ${e.message.split("\n")[0]}`);
        }
        // the mint's pause while GitHub refuses the app's key (app-watch.ts watchedMint)
        if (e instanceof PlatformCredentialRefused || e instanceof ProviderUnreachable) throw e;
        // GitHub refused the app's key (401): no answer about this person (the watch says why)
        if (e instanceof GitHubHttpError && e.status === 401) {
          throw new GitHubAppKeyRefused(`GitHub refused the GitHub App's key (${e.message.split("\n")[0]})`, e);
        }
        if (noAnswer(e)) {
          throw new GitHubUnreachable(`installation token for ${connectionRef}: no answer (${describeError(e)})`, e);
        }
        throw e;
      }
      let res: Response;
      try {
        res = await fetch(`${api}/repos/${repo}/collaborators/${encodeURIComponent(username)}/permission`, {
          signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${token}`,
            "user-agent": "designiq-live-host",
          },
        });
      } catch (e) {
        watch?.unanswered(describeError(e));
        throw new GitHubUnreachable(`permission check ${repo}/${username}: no answer (${describeError(e)})`, e);
      }
      if (res.status >= 500) {
        const text = await res.text();
        watch?.unanswered(`${res.status} ${text.slice(0, 200)}`);
        throw new GitHubUnreachable(`permission check ${repo}/${username} → ${res.status} ${text}`);
      }
      watch?.answered();
      // 404 = user is not a collaborator / app not installed on this repo → no access
      if (res.status === 404) return "none";
      // a revoked token, or a refusal that is no rate limit: a no for good
      const rateLimited = res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after");
      if (res.status === 401 || (res.status === 403 && !rateLimited)) {
        throw new DefiniteDenial(`permission check ${repo}/${username} → ${res.status} ${await res.text()}`);
      }
      if (!res.ok) throw new Error(`permission check ${repo}/${username} → ${res.status} ${await res.text()}`);
      const body = (await res.json()) as { permission?: string; role_name?: string };
      return effectivePermission(body);
    },

    connectUrl() {
      return appSlug ? `${baseUrl}/apps/${appSlug}/installations/new` : undefined;
    },

    verifyWebhook(headers, rawBody) {
      // FAIL CLOSED: without a configured secret we cannot verify authenticity
      if (!webhookSecret) return undefined;
      const sig = headers["x-hub-signature-256"];
      const expected = `sha256=${createHmac("sha256", webhookSecret).update(rawBody).digest("hex")}`;
      const authentic =
        typeof sig === "string" &&
        sig.length === expected.length &&
        timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
      const event = headers["x-github-event"];
      // a repository renamed, transferred, given another default branch, archived or
      // deleted (`repository`) changes a connected repository too: the sync follows a
      // rename with its unreleased work (review M9)
      return {
        authentic,
        membershipChanged:
          authentic && (event === "installation" || event === "installation_repositories" || event === "repository"),
      };
    },
  };
}

const ROLES: ReadonlySet<string> = new Set(["admin", "maintain", "write", "read"]);

/**
 * GitHub's collaborator permission as a RepoPermission. `role_name` names the role:
 * one of the five built-in ones, or an organization's custom role ("content-editor").
 * `permission` is the base level every role maps to (admin, write, read, none;
 * maintain counts as write, triage as read). A custom role is read through its base
 * level, or a writer with one was refused as "none".
 */
export function effectivePermission(body: { permission?: string; role_name?: string }): RepoPermission {
  const role = body.role_name?.toLowerCase();
  if (role && ROLES.has(role)) return role as RepoPermission;
  if (role === "triage") return "read";
  const base = body.permission?.toLowerCase();
  return base && ROLES.has(base) ? (base as RepoPermission) : "none";
}
