/**
 * A release in the words of the git host the repository lives on (acceptance: a GitLab
 * host said "pull request", "Release → PR" and "Open PR" everywhere, and the merge
 * request's body promised a self-approval GitLab's protected branches do not allow).
 * GitLab's merge request is `!12`, GitHub's pull request `#12`. A repository whose
 * host is not known yet (the list still loads, an older Live Host) reads as GitHub's.
 * Node-loadable.
 */
import type { GitHostId } from "./api.ts";

export interface RequestWords {
  /** "pull request" or "merge request" */
  noun: string;
  /** "PR" or "MR" */
  short: string;
  /** "GitHub" or "GitLab" */
  host: string;
  /** the request's reference: `#12` or `!12` */
  ref(number: number): string;
}

const GITHUB: RequestWords = { noun: "pull request", short: "PR", host: "GitHub", ref: (n) => `#${n}` };
const GITLAB: RequestWords = { noun: "merge request", short: "MR", host: "GitLab", ref: (n) => `!${n}` };

export function requestWords(provider: GitHostId | undefined): RequestWords {
  return provider === "gitlab" ? GITLAB : GITHUB;
}

/** the words of the hosts a Live Host connects: GitLab's only where every repository is on a GitLab */
export function hostsWords(providers: ReadonlyArray<GitHostId | undefined>): RequestWords | undefined {
  if (providers.length === 0) return undefined;
  return providers.every((p) => p === "gitlab") ? GITLAB : providers.every((p) => p !== "gitlab") ? GITHUB : undefined;
}
