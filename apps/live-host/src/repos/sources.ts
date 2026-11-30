/**
 * Several git connections behind one RepoConnectionSource: a host that serves
 * github.com (the GitHub App) and a GitLab at once. Each repository belongs to the
 * connection its reference names (a GitHub installation id, the GitLab's negative
 * reference); the first source is the default, the owner of every reference no
 * other claims (and of the static fallback repository, whose reference is null).
 *
 * Only ports: the registry, the access cache, the workspaces and the release see
 * one source, and ask it which git host, which token and which release half a
 * repository's connection has.
 */
import { describeError } from "../domain/error-detail.ts";
import type { ConnectionSnapshot, RepoConnectionSource, WebhookVerdict } from "../ports/connection-source.ts";
import type { IssueTracker } from "../ports/issue-tracker.ts";

/** a source, and the references it owns besides the default's */
export interface MountedSource {
  source: RepoConnectionSource;
  /** the connection references this source answers for */
  owns(ref: number | null): boolean;
  /** references it always has, kept (not pruned) when its listing fails this round;
   *  absent: a failed listing fails the whole sync */
  fixedRefs?: readonly number[];
}

export function composeSources(primary: RepoConnectionSource, others: readonly MountedSource[]): RepoConnectionSource {
  const ownerOf = (ref: number | null): RepoConnectionSource => others.find((m) => m.owns(ref))?.source ?? primary;
  const all: MountedSource[] = [{ source: primary, owns: () => false }, ...others];

  return {
    id: all.map((m) => m.source.id).join("+"),
    canEnumerate: all.some((m) => m.source.canEnumerate),

    async listConnectedRepos(): Promise<ConnectionSnapshot> {
      const merged: ConnectionSnapshot = {
        repos: [],
        knownRefs: new Set(),
        enumeratedRefs: new Set(),
        suspendedRefs: new Set(),
      };
      const results = await Promise.allSettled(
        all.map((m) => (m.source.canEnumerate ? m.source.listConnectedRepos() : Promise.resolve(undefined))),
      );
      results.forEach((result, i) => {
        const mount = all[i]!;
        if (result.status === "fulfilled") {
          if (!result.value) return;
          merged.repos.push(...result.value.repos);
          for (const key of ["knownRefs", "enumeratedRefs", "suspendedRefs"] as const) {
            for (const ref of result.value[key]) merged[key].add(ref);
          }
          return;
        }
        // its repositories stay as they are this round: known, not enumerated
        if (!mount.fixedRefs) throw result.reason;
        const reason = describeError(result.reason);
        console.log(`${mount.source.id}: repository listing failed (${reason}) — kept as-is`);
        for (const ref of mount.fixedRefs) merged.knownRefs.add(ref);
        (merged.failed ??= []).push({ source: mount.source.id, reason });
      });
      return merged;
    },

    cloneToken: (ref) => ownerOf(ref).cloneToken(ref),

    connectUrl() {
      for (const m of all) {
        const url = m.source.connectUrl();
        if (url) return url;
      }
      return undefined;
    },

    verifyWebhook(headers, rawBody): WebhookVerdict | undefined {
      // each source checks its own scheme (a GitHub signature, a GitLab token): the
      // first that recognizes the delivery decides, else the first that has webhooks
      let first: WebhookVerdict | undefined;
      for (const m of all) {
        const verdict = m.source.verifyWebhook(headers, rawBody);
        if (verdict?.authentic) return verdict;
        first ??= verdict;
      }
      return first;
    },

    async checkUserPermission(ref, username, repo, user) {
      const owner = ownerOf(ref);
      if (!owner.checkUserPermission) return "none";
      return owner.checkUserPermission(ref, username, repo, user);
    },

    gitBaseUrl: (ref) => ownerOf(ref).gitBaseUrl?.(ref),
    providerFor: (ref) => ownerOf(ref).providerFor?.(ref),
  };
}

/** one issue tracker per repository's connection: `pick` names the tracker of a repository */
export function routeTrackers(pick: (repoFullName: string) => IssueTracker): IssueTracker {
  return {
    id: "routed-issues",
    listTodoTypes: (repo) => pick(repo).listTodoTypes(repo),
    createTodo: (repo, input) => pick(repo).createTodo(repo, input),
    listTodos: (repo, model) => pick(repo).listTodos(repo, model),
    closeTodo: (repo, id, by) => pick(repo).closeTodo(repo, id, by),
    retargetTodo: (repo, id, from, to) => pick(repo).retargetTodo(repo, id, from, to),
  };
}
