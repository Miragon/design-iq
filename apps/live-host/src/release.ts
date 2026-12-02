/**
 * Release-as-PR (ADR 0001): worktree → push → open PR. Extracted from api.ts.
 * Two entry points share one publish core:
 *
 *   release(id)          — the classic per-process release: a process is a
 *                          single .bpmn file (repos/content.ts), the release
 *                          publishes the live state of exactly that file.
 *   releaseFiles(body)   — file selection: ship exactly the files the caller
 *                          picked from GET /changes. The workspace is SHARED
 *                          per repo, so selection is the safety mechanism —
 *                          colleagues' in-progress files stay behind unless
 *                          explicitly chosen. Only files that actually differ
 *                          from origin may ship (this gate also rules out
 *                          traversal — git never reports foreign paths), and
 *                          a file deleted in the workspace ships as a delete.
 *
 * A MOVED model (#182) is a delete + add pair in the workspace; both entry
 * points ship such a pair whole (moveUnits), so git records a rename and the
 * default branch never holds the model twice — or not at all.
 *
 * The git + network orchestration is integration-tested by test/release-e2e.sh;
 * the pure sub-logic below (push-token redaction, attribution strings, slugs)
 * is unit-tested in test/release.test.ts.
 *
 * Bot-authored: push + PR run with the app INSTALLATION token, so the PR is opened
 * by the platform bot — which lets the releasing human approve their own release
 * (merge = approval). The commit carries the human as git author (+ Co-authored-by)
 * for attribution. No user token exists anywhere (ADR 0001, completed by ADR 0007):
 * a repository without an app installation cannot be released.
 *
 * Error convention: user-actionable release GATES throw typed AppErrors
 * (http-kit), which the http catch-all maps to 400/404/409/501 with their
 * message exposed, in English like every API answer, the files a gate names
 * also as `details.files`. A failure of the git host (a push, the pull request, a
 * rate limit, no answer) is an AppError too, in English, saying what happened to
 * the release and what to do, never a command line with the checkout's path
 * (review M69).
 *
 * The git steps that read or write the workspace (the fetch, the catch-up, the
 * guards, cutting the release branch from the fetched commit, staging, the commit)
 * run in the repository's chain (WorkspaceManager.withRepo): no catch-up, mark,
 * reset, structural operation or second release of the repository runs beside them,
 * and the guard and the branch see the same origin commit (review L16, L18). The
 * push and the pull request run outside it.
 */
import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { moveSources, moveUnits, type ReleaseResult } from "@designiq/contracts/live-host";
import { AppError } from "@designiq/http-kit";
import { modelStem, processIdFromName } from "@designiq/notations";

import {
  gitCredentialRefused,
  gitEnv,
  gitReason,
  gitRemoteRefusal,
  runGit,
  transientRefusal,
} from "./adapters/git/run.ts";
import type { Session } from "./adapters/sqlite/sessions.ts";
import { decisionImpact } from "./application/decision-impact.ts";
import { validationSection } from "./application/model-problems.ts";
import {
  referenceImpact,
  strandedLine,
  type StrandedReference,
  strandedReferences,
  strandedSection,
} from "./application/reference-impact.ts";
import { describeError } from "./domain/error-detail.ts";
import { codeSpan, lineText, titleText } from "./domain/inert-markdown.ts";
import type { RepoConnectionSource } from "./ports/connection-source.ts";
import {
  type EarlierRelease,
  GitHostError,
  type GitProvider,
  hostPerson,
  type PullRequestRef,
} from "./ports/git-provider.ts";
import { type ContentConfig, discoverProcesses, loadContentConfig, notAContentRepoReason } from "./repos/content.ts";
import type { ConnectedRepo } from "./repos/registry.ts";
import { type HeldRepo, RELEASE_WORKTREE_PREFIX, type WorkspaceManager } from "./repos/workspaces.ts";

// ── pure helpers (unit-tested in test/release.test.ts) ──────────────────────

const fileCount = (n: number): string => `${n} file${n === 1 ? "" : "s"}`;

/**
 * The release gate for files in CONFLICT (#185): changed on the default branch
 * while the workspace held unreleased edits of them. Its message names the
 * files for an API or MCP caller; `details.files` lists them for the web
 * client, which says the rest in its own words by the code.
 */
export function releaseConflictError(files: string[], branch: string): AppError {
  return new AppError(
    "release/conflict",
    `${fileCount(files.length)} changed on ${branch} while this workspace held unreleased edits of them: ` +
      `${files.join(", ")}. Releasing them now would silently revert those changes on ${branch}. ` +
      `Resolve each conflict first (take ${branch}'s version, or deliberately keep this one), then release again.`,
    { status: 409, expose: true, details: { files } },
  );
}

/**
 * The release gate for files whose upstream changes the workspace has not
 * taken in yet (its catch-up failed or has not run since the fetch, and the
 * host's own checkout never catches up). `changes` = each file with the commits
 * on the default branch it has not taken in, newest first; `rewritten`: none to
 * name, the file's version at HEAD is not the default branch's because its
 * history was rewritten.
 */
export function releaseUpstreamError(
  changes: Array<{ path: string; commits: string[]; rewritten?: boolean }>,
  branch: string,
): AppError {
  const named = changes.map(({ path, commits, rewritten }) => {
    if (rewritten) return `${path} (the history of ${branch} was rewritten)`;
    const n = commits.length;
    return `${path} (${n} new commit${n === 1 ? "" : "s"} on ${branch}${n > 0 ? `: ${commits.join("; ")}` : ""})`;
  });
  return new AppError(
    "release/upstream-changed",
    `${fileCount(changes.length)} changed on ${branch} since this workspace last caught up: ${named.join(", ")}. ` +
      `Releasing them now would silently revert those changes. The workspace takes them in on its own once ` +
      `none of these files is open in an editor; release again then.`,
    { status: 409, expose: true, details: { files: changes.map((c) => c.path) } },
  );
}

/** a release on a host without a git connection: nothing can push or open the pull request */
export function noConnectionError(repo: string): AppError {
  return new AppError(
    "release/no-connection",
    `Releases need a git connection (a GitHub App or a GitLab), and this Live Host has none for ${repo}, ` +
      `so nothing was released. Ask your administrator to connect one.`,
    { status: 501, expose: true },
  );
}

/** what makes a release branch's name its own: two releases of the same slug in the
 *  same second (people releasing together at the end of a workshop) got the same
 *  name, and the second failed on it */
export const branchNonce = (): string => randomBytes(3).toString("hex");

/** the release branch for a slug, stamped to the minute, and its own (branchNonce) */
export function releaseBranch(id: string, now: Date, nonce: string = branchNonce()): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return `release/${id}-${stamp}-${nonce}`;
}

/** the branch slug of a file-selection release: title, else lone file stem, else
 * "changes" — capped so the ref name stays far below the filesystem's NAME_MAX */
export function releaseFilesSlug(files: string[], title?: string): string {
  const cap = (slug: string) => slug.slice(0, 60).replace(/-+$/, "");
  const fromTitle = title ? cap(processIdFromName(title)) : "";
  if (fromTitle) return fromTitle;
  if (files.length === 1) {
    const fromStem = cap(processIdFromName(modelStem(files[0] ?? "")));
    if (fromStem) return fromStem;
  }
  return "changes";
}

/**
 * The file-selection release branch — stamped to the SECOND: unlike process
 * releases (branch keyed by a unique process id), untitled selections share
 * the "changes" slug, so a minute stamp would collide for back-to-back
 * releases from the repo view. The nonce makes it its own in the same second too.
 */
export function releaseFilesBranch(slug: string, now: Date, nonce: string = branchNonce()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `release/${slug}-${stamp}-${nonce}`;
}

/** parse `git diff --cached --name-only` output into a clean file list */
export function parseStagedFiles(gitOutput: string): string[] {
  return gitOutput
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** redact a push token a git error might echo, so it never reaches a client */
export function redactToken(message: string, token: string | undefined): string {
  return token ? message.split(token).join("«redacted»") : message;
}

/** "pull request" or GitLab's "merge request" */
const requestNoun = (provider: Pick<GitProvider, "id">): string =>
  provider.id === "gitlab" ? "merge request" : "pull request";

/**
 * A git host's refusal of the release request, or no answer, as the release's
 * AppError (review M69): a rate limit with how long to wait, a refusal with the
 * host's reason, no answer with the network's. Each says that nothing was released.
 */
export function hostFailure(e: unknown, provider: GitProvider, repo: ConnectedRepo): AppError {
  const noun = requestNoun(provider);
  const host = e instanceof GitHostError ? e.host : provider.id === "gitlab" ? "GitLab" : "GitHub";
  if (e instanceof GitHostError && e.retryAfterMs !== undefined) {
    const minutes = Math.max(1, Math.ceil(e.retryAfterMs / 60_000));
    return new AppError(
      "release/rate-limited",
      `${host} is limiting how many requests designIQ may make right now, so the ${noun} was not opened and ` +
        `nothing was released. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      { status: 429, expose: true, cause: e },
    );
  }
  if (e instanceof GitHostError && e.status !== 0) {
    const permission =
      e.status === 401 && host === "GitLab"
        ? " GitLab refused designIQ's access token (it expired or was revoked): ask your administrator to set a new one (GITLAB_TOKEN)."
        : e.status === 401 || e.status === 403
          ? ` designIQ may lack the right to open ${noun}s in ${repo.fullName}: ask an administrator to check its ${host} connection.`
          : "";
    return new AppError(
      "release/request-refused",
      `${host} refused to open the ${noun} (${e.status}: ${e.reason}), so nothing was released.${permission}`,
      { status: 502, expose: true, cause: e },
    );
  }
  const why = e instanceof GitHostError ? e.reason : describeError(e);
  return new AppError(
    "release/host-unreachable",
    `${host} did not answer (${why}), so the ${noun} was not opened and nothing was released. Try again in a moment.`,
    { status: 502, expose: true, cause: e },
  );
}

/** the noreply attribution email for a releasing user on a provider without its own
 *  (GitProvider.commitEmail): GitHub's */
export function noreplyEmail(login: string, providerId: string): string {
  return `${login}@users.noreply.${providerId}.com`;
}

/**
 * The releaser's name in their release commit: their IdP's `name`, which they may edit
 * themselves, so a person's text (lineText): one line, its closing keywords inert
 * (GitLab reads every commit of a merge request for them, and a `fixes #12` in the
 * name closed #12 on merge), without the angle brackets git and a Co-authored-by
 * trailer read an address from. No code span: a trailer is `Name <email>`. Empty, it
 * is the login.
 */
export function commitName(name: string, login: string): string {
  return lineText(name.replace(/[<>]/g, "")) || login;
}

/** a release commit message: subject + attribution body + Co-authored-by trailer, the
 *  name in both as commitName has it */
export function releaseCommitBody(subject: string, name: string, login: string, email: string): string {
  const who = commitName(name, login);
  return (
    `${subject}\n\n` +
    `Released by ${who} (@${login}) from the live workspace.\n\n` +
    `Co-authored-by: ${who} <${email}>`
  );
}

/** the per-process release subject, of its PR and its commit: the process id is a
 *  file's name, a person's text (titleText) */
export function releaseSubject(id: string): string {
  return `release(${titleText(id)}): publish live model state`;
}

/** the per-process release commit message (subject keyed by the process id) */
export function releaseCommitMessage(id: string, name: string, login: string, email: string): string {
  return releaseCommitBody(releaseSubject(id), name, login, email);
}

/** the file-selection release subject: the optional title becomes the headline, on
 *  one line, and closes no issue and mentions no one on the git host (titleText) */
export function releaseFilesSubject(title?: string): string {
  const headline = titleText(title ?? "");
  return headline.length > 0 ? `release: ${headline}` : "release: publish live model state";
}

/**
 * Who merges the request, in the git host's own terms. GitHub: the request is the
 * App's, so the releaser may approve it (a CODEOWNERS review counts, the merge is the
 * approval). GitLab: the project's protected branch and approval rules decide (on
 * GitLab Free a Developer cannot merge into a protected default branch, and code
 * owners need Premium), so the note claims neither.
 */
function approvalNote(providerId: string, botAuthored: boolean): string {
  if (providerId === "gitlab") {
    return botAuthored
      ? "- opened by designIQ on behalf of the releaser: the project's merge rules decide who merges it, and merging it is the approval"
      : "- merging it is the approval: the project's merge rules decide who may";
  }
  return botAuthored
    ? "- opened by designIQ on behalf of the releaser: **you can approve this pull request yourself** (merge = approval, CODEOWNERS)"
    : "- merge = approval (CODEOWNERS)";
}

/** the PR body: the bot-authored note differs (you can approve your own PR), and it is
 *  worded for the git host (`providerId`, GitHub by default). Every name in it but the
 *  releaser's is a code span: it mentions no one, closes nothing */
export function releasePrBody(
  id: string,
  repoFullName: string,
  login: string,
  botAuthored: boolean,
  providerId = "github",
): string {
  return [
    `Release of **${codeSpan(id)}** in ${codeSpan(repoFullName)} from the live collaboration workspace, by @${login}.`,
    "",
    approvalNote(providerId, botAuthored),
  ].join("\n");
}

/** the file-selection PR body: the shipped files, then the approval note */
export function releaseFilesPrBody(
  files: Array<{ path: string; deleted: boolean }>,
  repoFullName: string,
  login: string,
  botAuthored: boolean,
  providerId = "github",
): string {
  return [
    `Release from the live collaboration workspace in ${codeSpan(repoFullName)}, by @${login}.`,
    "",
    ...files.map((f) => `- ${codeSpan(f.path)}${f.deleted ? " (deleted)" : ""}`),
    "",
    approvalNote(providerId, botAuthored),
  ].join("\n");
}

// ── orchestration (integration-tested by test/release-e2e.sh) ───────────────

/** the subset of ApiOptions release() needs — keeps the dep one-way (api → release) */
export interface ReleaseDeps {
  workspaces: Pick<WorkspaceManager, "ensure" | "changedFiles"> &
    // optional: without fileAtCommit a release simply ships without its
    // decision-impact section; without the catch-up trio (#185) the upstream
    // guard alone protects foreign work; without withRepo the git steps run
    // unchained (tests and in-process fakes)
    Partial<
      Pick<
        WorkspaceManager,
        "fileAtCommit" | "reconcile" | "conflicts" | "markReleased" | "recordDefaultBranch" | "withRepo"
      >
    >;
  /** REST backend for the app installation clone token (bot-authored release) */
  connectionSource?: Pick<RepoConnectionSource, "cloneToken">;
  /** store the repository's loaded rooms now and wait for it: a release ships what
   *  the editors see, not what the debounced write-through wrote seconds before
   *  (review L17, L26). Absent: the files as they are */
  flush?: (repo: ConnectedRepo) => Promise<void>;
}

interface ReleaseFileEntry {
  /** repo-root-relative path */
  path: string;
  /** deleted in the workspace — ships as a `git rm` */
  deleted: boolean;
}

interface PublishArgs {
  branch: string;
  files: ReleaseFileEntry[];
  /** commit subject line; attribution body is appended with the session user */
  subject: string;
  prTitle: string;
  /** rendered after the commit, from it: `staged` is what it ships, `root` the release's
   *  worktree (the fetched default branch with the shipped files), never the workspace,
   *  which the editors go on writing meanwhile; `login` the releaser as the git host
   *  knows them, whom the body names */
  prBody: (botAuthored: boolean, staged: string[], root: string, login: string) => string | Promise<string>;
  /** what the release leaves behind (strandedReferences): the result and the PR body say it */
  stranded?: StrandedReference[];
}

/**
 * The release's worktree could not be made (finding 2): its git command line names the
 * data and temp paths and the commit, which are the log's (the cause). A release in
 * flight that holds the branch name (releaseBusyError) is under way.
 */
export function worktreeFailure(e: unknown, branch: string): AppError {
  const said = e instanceof Error ? e.message : String(e);
  if (/a branch named '[^'\n]*' already exists/.test(said)) return releaseBusyError(branch, e);
  return new AppError(
    "release/prepare-failed",
    "the release could not be prepared on the Live Host, so nothing was released. Try again in a moment; if it " +
      "keeps failing, the Live Host's log has the reason",
    { status: 500, expose: true, cause: e },
  );
}

/**
 * The shared worktree → push → PR core: fetch origin and catch the workspace
 * up with it, guard against silently reverting upstream changes (per file),
 * stage exactly `files` on a fresh branch off the fetched origin/<default>, commit
 * with human attribution (all of it in the repository's chain), push, open the PR
 * bot-authored when possible, and mark the shipped state in the workspace (#185),
 * so once the PR merges, what it shipped is no longer a change. A PR the host
 * refuses removes the pushed branch again, unless the PR was opened after all and
 * only its answer got lost (review M69). The branch is on record from before its
 * push until its fate is known: a host killed in between leaves it to its next
 * boot (settleInterruptedReleases). The PR body describes the commit, read from the
 * release's worktree.
 */
async function publish(
  opts: ReleaseDeps,
  session: Session,
  provider: GitProvider,
  repo: ConnectedRepo,
  workspace: string,
  args: PublishArgs,
): Promise<ReleaseResult> {
  // the credential for the whole release: fetch, push, PR — the app
  // installation token (bot-authored → the human can approve their own release).
  // A mint that fails ends the release here, naming why: swallowed, it sent the
  // fetch out without a credential, and a private repository answered with
  // "could not read Username" (review L59).
  let instToken: string | undefined;
  if (repo.installationId !== null && opts.connectionSource) {
    try {
      instToken = await opts.connectionSource.cloneToken(repo.installationId);
    } catch (e) {
      throw new AppError(
        "release/no-credential",
        `no token for ${repo.fullName} from its git connection, so nothing was released: ${describeError(e)}`,
        { status: 502, cause: e },
      );
    }
  }
  const releaseToken = instToken ?? "";
  const botAuthored = Boolean(instToken);
  // the person as the git host knows them: a GitLab may know them by another name, and
  // the PR body's mention of the releaser must name them there, nobody else (by the
  // username their user id has now, where the GitLab knows them by their id: read before
  // anything is done, and a GitLab that cannot tell it refuses the release)
  const person = await hostPerson(session.user, provider, repo.fullName);
  const login = person.login;
  // the git identity's name as the message has it: git reads an address from `<…>`
  const name = commitName(session.user.name, login);
  const branch = repo.defaultBranch;
  const worktree = await mkdtemp(join(tmpdir(), RELEASE_WORKTREE_PREFIX));
  /** the pushed branch's fate on the git host is known (its request is open, or the
   *  branch was removed again): its record goes */
  let known = false;
  /** the branch name is another release's under way (worktreeFailure): never removed here */
  let othersBranch = false;
  // in the repository's chain where the host has one (WorkspaceManager.withRepo)
  const chained = <T>(op: (held: HeldRepo | undefined) => Promise<T>): Promise<T> =>
    opts.workspaces.withRepo ? opts.workspaces.withRepo(repo, op) : op(undefined);
  try {
    const { stagedFiles, commit } = await chained(async (held) => {
      // authenticated like every WorkspaceManager fetch (gitEnv → http.extraHeader):
      // an anonymous fetch of a PRIVATE repo has no credential and no TTY in the
      // container — git dies on "could not read Username for 'https://github.com'"
      let base: string;
      try {
        if (held) {
          base = await held.fetch(instToken);
        } else {
          await runGit(["-C", workspace, "fetch", "origin", branch], { env: gitEnv(instToken) });
          base = (await runGit(["-C", workspace, "rev-parse", `origin/${branch}^{commit}`])).stdout.trim();
        }
      } catch (e) {
        if (instToken && gitCredentialRefused(e)) throw credentialRefused(provider, e);
        throw new AppError(
          "release/fetch-failed",
          `the latest state of ${branch} could not be fetched (${gitReason(e, releaseToken)}), so nothing was released. ` +
            "Try again in a moment.",
          { status: 502, expose: true, cause: e },
        );
      }
      // the fetch moved origin/<default> — the start page's "Updated" follows (#213)
      if (!held) await opts.workspaces.recordDefaultBranch?.(repo);
      // absorb what the default branch gained since the last catch-up — a
      // release merged seconds ago must not read as an upstream change of its
      // own files. A failed catch-up leaves HEAD behind: the guard below still holds.
      await (held ? held.catchUp() : opts.workspaces.reconcile?.(repo))?.catch((e: unknown) => {
        console.log(`release ${repo.fullName}: catch-up failed (${describeError(e)})`);
      });
      await guard(opts, repo, workspace, args.files, base, held);

      // the branch starts at the commit the guard read, not at whatever origin/<default>
      // points to by now: a fetch in between can no longer make it revert merged work
      await runGit(["-C", workspace, "worktree", "add", "-b", args.branch, worktree, base]).catch((e: unknown) => {
        const failure = worktreeFailure(e, args.branch);
        // a release of the same name in flight (its nonce makes that all but impossible):
        // the branch is that release's, and it stays to it
        if (failure.code === "release/busy") othersBranch = true;
        throw failure;
      });
      for (const file of args.files) {
        if (file.deleted) {
          // deleted in the workspace — ship the deletion (tracked on origin by definition)
          await runGit(["-C", worktree, "rm", "-q", "--ignore-unmatch", "--", file.path]);
        } else {
          // a brand-new file may not exist on origin yet — create its folder
          await mkdir(dirname(join(worktree, file.path)), { recursive: true });
          await cp(join(workspace, file.path), join(worktree, file.path));
          await runGit(["-C", worktree, "add", "--", file.path]);
        }
      }
      const { stdout: staged } = await runGit(["-C", worktree, "diff", "--cached", "--name-only"]);
      const stagedFiles = parseStagedFiles(staged);
      if (stagedFiles.length === 0) {
        throw new AppError("release/nothing-to-release", `nothing to release: live state equals origin/${branch}`, {
          status: 409,
          expose: true,
        });
      }
      if (!releaseToken && !process.env.LIVE_PUSH_URL_OVERRIDE) throw noConnectionError(repo.fullName);
      // the address the git host attributes to the person, never one they keep private (by
      // their user id, where the host knows them by it)
      const email = provider.commitEmail
        ? await provider.commitEmail(releaseToken, login, person.account).catch((e: unknown) => {
            throw hostFailure(e, provider, repo);
          })
        : noreplyEmail(login, provider.id);
      await runGit([
        "-C",
        worktree,
        "-c",
        `user.name=${name}`,
        "-c",
        `user.email=${email}`,
        "commit",
        "--author",
        `${name} <${email}>`, // attribution: the human authored it
        "-m",
        releaseCommitBody(args.subject, session.user.name, login, email),
      ]);
      const { stdout: commit } = await runGit(["-C", worktree, "rev-parse", "HEAD"]);
      // on record before the push: a host killed before it knows the pull request's
      // fate leaves the branch to its next boot. A record that fails costs only that
      await held
        ?.recordPush(args.branch)
        .catch((e: unknown) =>
          console.log(`release ${repo.fullName}: the branch ${args.branch} is not on record (${describeError(e)})`),
        );
      return { stagedFiles, commit: commit.trim() };
    });
    // the open requests of earlier releases of these files: the body names them, and
    // each this one supersedes is closed once it is open
    const shipped = new Set([...stagedFiles, ...args.files.map((f) => f.path)]);
    const earlier = await earlierReleases(provider, releaseToken, repo, shipped, args.branch);
    // what the commit ships, read from the worktree that holds it: the workspace may
    // have changed since (an editor's store that came after the commit)
    const body =
      (await args.prBody(botAuthored, stagedFiles, worktree, login)) +
      strandedSection(args.stranded ?? []) +
      earlierSection(earlier, provider, shipped);

    const { remote, pushEnv } = pushTarget(provider, releaseToken, repo);
    try {
      await runGit(["-C", worktree, "push", remote, `${args.branch}:${args.branch}`], pushEnv);
    } catch (e) {
      // refused or unreachable: nothing got there. Only a push its time limit ended may
      // have landed: its branch stays on record for the next start
      known = !(e as { killed?: unknown }).killed;
      throw pushFailure(e, releaseToken, provider, repo, args.branch);
    }
    let pr: PullRequestRef;
    try {
      pr = await provider.createPullRequest(releaseToken, repo.fullName, {
        branch: args.branch,
        base: branch,
        title: args.prTitle,
        body,
      });
    } catch (e) {
      // the request may have been opened and only its answer lost: then it is the release
      const opened = await provider.findPullRequest?.(releaseToken, repo.fullName, args.branch).catch(() => undefined);
      if (!opened) {
        // nothing is left behind: a branch without its request is litter, and every
        // retry would push another one
        await runGit(["-C", worktree, "push", remote, "--delete", args.branch], pushEnv).then(
          () => void (known = true),
          (d: unknown) =>
            console.log(
              `release ${repo.fullName}: the branch ${args.branch} could not be removed (${gitReason(d)}), ` +
                "the next start tries again",
            ),
        );
        throw hostFailure(e, provider, repo);
      }
      console.log(
        `release ${repo.fullName}: the ${requestNoun(provider)} was opened, its answer got lost: ${opened.url}`,
      );
      pr = opened;
    }
    known = true;
    await closeSuperseded(provider, releaseToken, repo, earlier, shipped, pr, login);
    // the PR exists — a failed mark must not fail the release; the only cost is
    // a false conflict on this file once the PR merges (never a silent revert)
    await opts.workspaces
      .markReleased?.(
        repo,
        commit,
        args.files.map((f) => f.path),
        // the files are in review with it: the release dialog says so (ChangedFileWire.inReview)
        { url: pr.url, number: pr.number, branch: args.branch },
      )
      .catch((e: unknown) => {
        console.log(
          `release ${repo.fullName}: marking the shipped state failed (${(e as Error).message.split("\n")[0]})`,
        );
      });
    return {
      pr: pr.url,
      branch: args.branch,
      by: session.user.login,
      repo: repo.fullName,
      botAuthored,
      files: stagedFiles,
      ...(args.stranded && args.stranded.length > 0 ? { warnings: args.stranded.map((s) => strandedLine(s)) } : {}),
    };
  } finally {
    await chained(async (held) => {
      await runGit(["-C", workspace, "worktree", "remove", "--force", worktree]).catch(() => undefined);
      await rm(worktree, { recursive: true, force: true }).catch(() => undefined);
      if (!othersBranch) await runGit(["-C", workspace, "branch", "-D", args.branch]).catch(() => undefined);
      // the branch's fate on the git host is known: its request is open, or it is gone
      // again, or it never got there. Otherwise (a push cut off, a removal that failed)
      // it stays on record
      if (known) await held?.forgetPush(args.branch).catch(() => undefined);
    });
  }
}

/** where a release pushes, and the push's environment: the token rides it (an auth
 *  header), never git's arguments, which every process of the host can read
 *  (/proc/<pid>/cmdline) while the push runs. LIVE_PUSH_URL_OVERRIDE: test/offline
 *  escape hatch (stub provider + local bare repo) */
function pushTarget(
  provider: GitProvider,
  token: string,
  repo: ConnectedRepo,
): { remote: string; pushEnv: { env?: NodeJS.ProcessEnv } } {
  const pushUrl = process.env.LIVE_PUSH_URL_OVERRIDE ?? provider.pushUrl(token, repo.fullName);
  const { url: remote, token: pushToken } = withoutCredentials(pushUrl);
  return { remote, pushEnv: pushToken ? { env: gitEnv(pushToken) } : {} };
}

/** the git host refused the connection's own credential (an expired or revoked token):
 *  no retry helps until an administrator sets a new one */
export function credentialRefused(provider: Pick<GitProvider, "id">, cause: unknown): AppError {
  return new AppError(
    "release/credential-refused",
    provider.id === "gitlab"
      ? "GitLab refused designIQ's access token (it expired or was revoked), so nothing was released. " +
          "Ask your administrator to set a new one (GITLAB_TOKEN)."
      : "GitHub refused the designIQ app's credential, so nothing was released. " +
          "Ask your administrator to check the app's installation and key.",
    { status: 502, expose: true, cause },
  );
}

/** a release branch whose name a release in flight has (releaseBranch); `cause`: git's
 *  refusal, the log's */
export function releaseBusyError(branch: string, cause?: unknown): AppError {
  return new AppError(
    "release/busy",
    `another release is being prepared under the same branch name (${branch}) right now, so nothing was released. ` +
      "Release again in a moment.",
    { status: 409, expose: true, ...(cause !== undefined ? { cause } : {}) },
  );
}

/**
 * A push the git host did not take, as the release's AppError: a refusal of the host's
 * own (a pre-receive hook: a protected branch name, a push rule) names the host's
 * reason and what to change, since trying again does not help; one that passes on its
 * own (a repository GitLab moves, its internal API down) names the reason and says to
 * try again, as anything else does (no answer, a dropped connection).
 */
export function pushFailure(
  e: unknown,
  token: string,
  provider: Pick<GitProvider, "id">,
  repo: ConnectedRepo,
  branch: string,
): AppError {
  if (token && gitCredentialRefused(e)) return credentialRefused(provider, e);
  const refusal = gitRemoteRefusal(e, token);
  const host = provider.id === "gitlab" ? "GitLab" : "GitHub";
  if (refusal && transientRefusal(refusal)) {
    return new AppError(
      "release/push-failed",
      `${host} did not take the release branch ${branch} right now: ${refusal.replace(/\.$/, "")}. ` +
        "Nothing was released. Try again in a moment.",
      { status: 502, expose: true, cause: e },
    );
  }
  if (refusal) {
    const fix =
      provider.id === "gitlab"
        ? `Ask a maintainer of ${repo.fullName} to let designIQ's access token push release/* branches ` +
          "(Settings > Repository > Protected branches and Push rules), then release again."
        : `Ask an administrator of ${repo.fullName} to let the designIQ app push release/* branches ` +
          "(branch protection and rulesets), then release again.";
    return new AppError(
      "release/push-refused",
      `${host} refused the release branch ${branch}: ${refusal.replace(/\.$/, "")}. Nothing was released. ${fix}`,
      { status: 502, expose: true, cause: e },
    );
  }
  return new AppError(
    "release/push-failed",
    `the release branch could not be pushed (${gitReason(e, token)}), so nothing was released. Try again in a moment.`,
    { status: 502, expose: true, cause: e },
  );
}

/** the open earlier releases that change a file this release ships; a host that cannot
 *  list them names none (the release goes on) */
async function earlierReleases(
  provider: GitProvider,
  token: string,
  repo: ConnectedRepo,
  shipped: ReadonlySet<string>,
  branch: string,
): Promise<EarlierRelease[]> {
  if (!provider.openReleases || !token) return [];
  try {
    const open = await provider.openReleases(token, repo.fullName);
    return open.filter((r) => r.branch !== branch && r.files.some((f) => shipped.has(f)));
  } catch (e) {
    console.log(`release ${repo.fullName}: the open releases could not be listed (${describeError(e)})`);
    return [];
  }
}

/** an earlier release that ships nothing this one does not: this one replaces it */
const superseded = (r: EarlierRelease, shipped: ReadonlySet<string>): boolean =>
  r.files.length > 0 && r.files.every((f) => shipped.has(f));

/** the body's section naming the open earlier releases of the same files */
export function earlierSection(
  earlier: readonly EarlierRelease[],
  provider: Pick<GitProvider, "id">,
  shipped: ReadonlySet<string>,
): string {
  if (earlier.length === 0) return "";
  const noun = requestNoun(provider);
  const lines = earlier.map((r) => {
    const files = r.files.filter((f) => shipped.has(f)).map((f) => codeSpan(f));
    return `- ${r.reference}: ${files.join(", ")}${superseded(r, shipped) ? " (closed: this one ships all of it)" : ""}`;
  });
  return [
    "",
    "",
    `### Earlier releases of these files`,
    "",
    `Still open when this ${noun} was opened. This one ships the files in their newer state.`,
    "",
    ...lines,
  ].join("\n");
}

/** close each open earlier release this one supersedes, with a note naming it; a close
 *  that fails is logged, the release stands */
async function closeSuperseded(
  provider: GitProvider,
  token: string,
  repo: ConnectedRepo,
  earlier: readonly EarlierRelease[],
  shipped: ReadonlySet<string>,
  pr: PullRequestRef,
  login: string,
): Promise<void> {
  if (!provider.closeRequest) return;
  const noun = requestNoun(provider);
  for (const r of earlier.filter((e) => superseded(e, shipped))) {
    const note =
      `Superseded by ${pr.url}, released from designIQ by @${login}: it ships the same files in their newer state, ` +
      `so this ${noun} is closed.`;
    await provider.closeRequest(token, repo.fullName, r.number, note).then(
      (closed) => {
        if (closed) console.log(`release ${repo.fullName}: ${r.reference} is closed, superseded by ${pr.url}`);
      },
      (e: unknown) => console.log(`release ${repo.fullName}: ${r.reference} could not be closed (${describeError(e)})`),
    );
  }
}

/**
 * The release branches a host killed between the push and the pull request left on
 * the git host (review M69; WorkspaceHooks.onInterruptedReleases, at the repository's
 * first ensure after the restart): one whose request is open is the release and
 * stays, one without is removed, as a release removes the branch of a request the
 * host refused. Answers the branches settled; one the host could not be asked about
 * stays on record for the next start. Without a way to look a request up nothing is
 * removed: the branch of an open request would close it.
 */
export async function settleInterruptedReleases(
  deps: { connectionSource?: Pick<RepoConnectionSource, "cloneToken"> },
  provider: GitProvider,
  repo: ConnectedRepo,
  dir: string,
  branches: string[],
): Promise<string[]> {
  const find = provider.findPullRequest?.bind(provider);
  if (!find) {
    console.log(
      `WARN: ${repo.fullName}: ${branches.join(", ")} may be on the git host without a ${requestNoun(provider)} ` +
        "(a release was cut off after its push): remove each one there that has none",
    );
    return [];
  }
  const token =
    repo.installationId !== null && deps.connectionSource
      ? ((await deps.connectionSource.cloneToken(repo.installationId)) ?? "")
      : "";
  const { remote, pushEnv } = pushTarget(provider, token, repo);
  const settled: string[] = [];
  for (const branch of branches) {
    try {
      const open = await find(token, repo.fullName, branch);
      if (open) {
        console.log(
          `${repo.fullName}: the interrupted release ${branch} has its ${requestNoun(provider)}: ${open.url}`,
        );
      } else {
        // a push that never got there left nothing to remove
        await runGit(["-C", dir, "push", remote, "--delete", branch], pushEnv).catch((e: unknown) => {
          if (!/remote ref does not exist/.test(String(e))) throw e;
        });
        console.log(
          `${repo.fullName}: removed ${branch} from the git host, pushed by a release that was cut off before ` +
            `its ${requestNoun(provider)}`,
        );
      }
      settled.push(branch);
    } catch (e) {
      const why = e instanceof GitHostError ? e.reason : gitReason(e, token);
      console.log(`${repo.fullName}: the interrupted release ${branch} stays for the next start (${why})`);
    }
  }
  return settled;
}

/**
 * The release's guards, against the fetched commit `base`, in the repository's
 * chain: a file on the conflict list (changed on both sides), a file main changed
 * while it was open (pending), and a file whose version at HEAD is not main's
 * (the catch-up did not get to it, or main's history was rewritten): releasing any
 * of them would quietly undo main's change.
 */
async function guard(
  opts: ReleaseDeps,
  repo: ConnectedRepo,
  workspace: string,
  files: ReleaseFileEntry[],
  base: string,
  held: HeldRepo | undefined,
): Promise<void> {
  const branch = repo.defaultBranch;
  const conflicted = new Set(held ? await held.conflicts() : ((await opts.workspaces.conflicts?.(repo)) ?? []));
  const blocked = files.filter((f) => conflicted.has(f.path)).map((f) => f.path);
  if (blocked.length > 0) throw releaseConflictError(blocked, branch);
  const pending = new Set(held ? await held.pending() : []);
  const waiting = files.filter((f) => pending.has(f.path)).map((f) => f.path);
  if (waiting.length > 0) {
    throw new AppError(
      "release/upstream-changed",
      `These files changed on ${branch} while they were open here:\n${waiting.join("\n")}\n` +
        `A release now would quietly undo that change. They take ${branch}'s version once nobody has them open ` +
        "(close them, or wait until your colleagues do); release again after that.",
      { status: 409, expose: true, details: { files: waiting } },
    );
  }
  // commits on origin touching a selected file that this workspace has never
  // absorbed would be silently REVERTED by the copy (the catch-up failed, or this
  // is the in-place host checkout, which never catches up); a clone's HEAD that
  // holds another version of the file than main does (main's history rewritten)
  // would revert just as well
  const behind: Array<{ path: string; commits: string[]; rewritten?: boolean }> = [];
  for (const file of files) {
    const { stdout: log } = await runGit(["-C", workspace, "log", "--oneline", `HEAD..${base}`, "--", file.path]);
    const commits = log
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const differs =
      held && !held.inPlace
        ? (await runGit(["-C", workspace, "diff", "--name-only", "HEAD", base, "--", file.path])).stdout.trim() !== ""
        : false;
    if (commits.length > 0) behind.push({ path: file.path, commits });
    else if (differs) behind.push({ path: file.path, commits, rewritten: true });
  }
  if (behind.length > 0) throw releaseUpstreamError(behind, branch);
}

function requireContentRepo(repo: ConnectedRepo, workspace: string): ContentConfig {
  const cfg = loadContentConfig(workspace);
  if (!cfg) {
    throw new AppError("release/not-a-content-repo", notAContentRepoReason(repo.fullName), {
      status: 404,
      expose: true,
    });
  }
  return cfg;
}

/** the classic per-process release: publish exactly the process's .bpmn file */
export async function release(
  opts: ReleaseDeps,
  session: Session,
  provider: GitProvider,
  repo: ConnectedRepo,
  id: string,
  now: Date = new Date(),
): Promise<ReleaseResult> {
  const workspace = await opts.workspaces.ensure(repo);
  const cfg = requireContentRepo(repo, workspace);
  // what the editors have, in the files: the pool and the copies read them
  await flushRooms(opts, repo);
  const proc = (await discoverProcesses(workspace, cfg)).find((p) => p.id === id);
  if (!proc) {
    throw new AppError("release/unknown-process", `unknown process: ${id} (${repo.fullName})`, {
      status: 404,
      expose: true,
    });
  }
  // the released artifact is exactly this repo-root-relative file — or, for a
  // moved process, the whole move (the new file AND the old one's deletion)
  const changed = await opts.workspaces.changedFiles(repo, cfg.processes);
  const deleted = new Set(changed.filter((c) => c.status === "deleted").map((c) => c.path));
  const paths = moveUnits(changed).get(proc.path) ?? [proc.path];
  return publish(opts, session, provider, repo, workspace, {
    branch: releaseBranch(id, now),
    files: paths.map((path) => ({ path, deleted: deleted.has(path) })),
    stranded: await stranded(opts, repo, workspace, changed, paths),
    subject: releaseSubject(id),
    prTitle: releaseSubject(id),
    prBody: async (botAuthored, staged, root, login) =>
      releasePrBody(id, repo.fullName, login, botAuthored, provider.id) +
      (await validationSection(root, staged)) +
      (await decisionImpact(opts, repo, root, staged, moveSources(changed))) +
      (await referenceImpact(root, staged)),
  });
}

/** store the repository's loaded rooms (ReleaseDeps.flush): a failure is logged,
 *  the release goes on with the files as they are */
async function flushRooms(opts: ReleaseDeps, repo: ConnectedRepo): Promise<void> {
  await opts
    .flush?.(repo)
    .catch((e: unknown) =>
      console.log(`release ${repo.fullName}: the open models could not be stored first (${describeError(e)})`),
    );
}

/** the callers a shipped rename or move leaves naming the old model on the default
 *  branch (strandedReferences), read against origin's version of each */
function stranded(
  opts: ReleaseDeps,
  repo: ConnectedRepo,
  workspace: string,
  pool: Parameters<typeof strandedReferences>[1],
  shipped: string[],
): Promise<StrandedReference[]> {
  const onMain = async (path: string): Promise<string | null> =>
    (await opts.workspaces.fileAtCommit?.(repo, path, `origin/${repo.defaultBranch}`)) ?? null;
  return strandedReferences(workspace, pool, shipped, onMain, repo.defaultBranch);
}

/** hard cap on one release's selection — far above any real content repo's churn */
const MAX_RELEASE_FILES = 200;

/**
 * File-selection release: ship exactly the selected files. The single gate is
 * "the file is currently changed vs origin" (GET /changes) — that refuses
 * no-op selections AND foreign paths in one check, since git only ever reports
 * repo-relative content paths.
 */
export async function releaseFiles(
  opts: ReleaseDeps,
  session: Session,
  provider: GitProvider,
  repo: ConnectedRepo,
  body: { files: string[]; title?: string },
  now: Date = new Date(),
  nonce: string = branchNonce(),
): Promise<ReleaseResult> {
  const workspace = await opts.workspaces.ensure(repo);
  const cfg = requireContentRepo(repo, workspace);
  // what the editors have, in the files: a model edited a second ago is in the pool
  await flushRooms(opts, repo);
  const requested = [...new Set(body.files.map((f) => f.trim()).filter(Boolean))];
  if (requested.length === 0) {
    throw new AppError("release/no-files", "select at least one changed file to release", {
      status: 400,
      expose: true,
    });
  }
  if (requested.length > MAX_RELEASE_FILES) {
    throw new AppError("release/too-many-files", `a release ships at most ${MAX_RELEASE_FILES} files`, {
      status: 400,
      expose: true,
    });
  }
  // the pool is confined to the contract file's content scope, like GET /changes
  const pool = await opts.workspaces.changedFiles(repo, cfg.processes);
  const changed = new Map(pool.map((c) => [c.path, c.status]));
  const unknown = requested.filter((f) => !changed.has(f));
  if (unknown.length > 0) {
    throw new AppError(
      "release/not-changed",
      `not changed vs origin/${repo.defaultBranch} (nothing to release): ${unknown.join(", ")}`,
      { status: 409, expose: true },
    );
  }
  // a selected half of a move brings the other half along
  const units = moveUnits(pool);
  const shipped = [...new Set(requested.flatMap((path) => units.get(path) ?? [path]))];
  const files = shipped.map((path) => ({ path, deleted: changed.get(path) === "deleted" }));
  return publish(opts, session, provider, repo, workspace, {
    branch: releaseFilesBranch(releaseFilesSlug(requested, body.title), now, nonce),
    files,
    stranded: await stranded(opts, repo, workspace, pool, shipped),
    subject: releaseFilesSubject(body.title),
    prTitle: releaseFilesSubject(body.title),
    // list what the commit actually ships — a file that healed to the origin
    // state between the gate and the staging must not be advertised
    prBody: async (botAuthored, staged, root, login) =>
      releaseFilesPrBody(
        files.filter((f) => staged.includes(f.path)),
        repo.fullName,
        login,
        botAuthored,
        provider.id,
      ) +
      // what the validator says about the models it ships: live edits are never gated (review M20)
      (await validationSection(root, staged)) +
      // a moved decision is compared against its old path, not reported new
      (await decisionImpact(opts, repo, root, staged, moveSources(pool))) +
      (await referenceImpact(root, staged)),
  });
}

/** a remote URL without the user and password in it, and the password (the token) */
export function withoutCredentials(remote: string): { url: string; token: string | undefined } {
  let parsed: URL;
  try {
    parsed = new URL(remote);
  } catch {
    return { url: remote, token: undefined }; // a path (a local bare repository in tests)
  }
  const token = parsed.password ? decodeURIComponent(parsed.password) : undefined;
  parsed.username = "";
  parsed.password = "";
  return { url: parsed.toString(), token };
}
