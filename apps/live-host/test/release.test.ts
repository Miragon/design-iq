/**
 * Release pure sub-logic (src/release.ts) — the security/attribution decisions
 * that used to be buried inside the release() orchestration and were only covered
 * by the release-e2e.sh integration test. The git/network orchestration stays
 * e2e-tested; these cover the branch points a wrong edit could silently break.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError, errorBody } from "@designiq/http-kit";

import { GitHostError, hostPerson } from "../src/ports/git-provider.ts";
import {
  commitName,
  hostFailure,
  noConnectionError,
  noreplyEmail,
  parseStagedFiles,
  pushFailure,
  redactToken,
  releaseBranch,
  releaseBusyError,
  releaseCommitBody,
  releaseCommitMessage,
  releaseConflictError,
  releaseFilesBranch,
  releaseFilesPrBody,
  releaseFilesSlug,
  releaseFilesSubject,
  releasePrBody,
  releaseSubject,
  releaseUpstreamError,
  withoutCredentials,
  worktreeFailure,
} from "../src/release.ts";
import { outsideCode } from "./outside-code.ts";

/** no German, no em dash as a connector: the API speaks English like the UI (review L86) */
const assertEnglish = (text: string): void => {
  assert.doesNotMatch(text, /[äöüß]|Diese|Dateien|geändert|Änderung/, text);
  assert.doesNotMatch(text, / — /, text);
};

test("the release gates answer in English, the files they name also as details.files (review L86)", () => {
  const conflict = errorBody(releaseConflictError(["processes/a.bpmn", "processes/b.dmn"], "main"));
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "release/conflict");
  assert.deepEqual(conflict.body.details, { files: ["processes/a.bpmn", "processes/b.dmn"] });
  assert.match(conflict.body.error, /^2 files changed on main while this workspace held unreleased edits of them: /);
  assert.match(conflict.body.error, /processes\/a\.bpmn, processes\/b\.dmn\./);
  assertEnglish(conflict.body.error);

  const upstream = errorBody(
    releaseUpstreamError([{ path: "processes/a.bpmn", commits: ["1a2b3c4 tweak the offer"] }], "trunk"),
  );
  assert.equal(upstream.status, 409);
  assert.equal(upstream.body.code, "release/upstream-changed");
  assert.deepEqual(upstream.body.details, { files: ["processes/a.bpmn"] });
  assert.match(
    upstream.body.error,
    /^1 file changed on trunk since this workspace last caught up: processes\/a\.bpmn \(1 new commit on trunk: 1a2b3c4 tweak the offer\)\./,
  );
  assertEnglish(upstream.body.error);
  // exposed: an anonymous caller (an MCP client before its token) reads it too
  assert.equal(errorBody(releaseConflictError(["x.bpmn"], "main")).body.error.startsWith("1 file changed"), true);
});

test("a release without a git connection says what is missing, as a typed refusal (review L95)", () => {
  const { status, body } = errorBody(noConnectionError("acme/models"));
  assert.equal(status, 501);
  assert.equal(body.code, "release/no-connection");
  assert.match(body.error, /git connection \(a GitHub App or a GitLab\).*acme\/models/);
  assertEnglish(body.error);
});

test("releaseBranch: stamps the branch to the minute (UTC), and makes it its own", () => {
  assert.equal(
    releaseBranch("order-flow", new Date("2026-07-14T08:45:30.123Z"), "a1b2c3"),
    "release/order-flow-2026-07-14-08-45-a1b2c3",
  );
  const at = new Date("2026-07-14T08:45:30.123Z");
  assert.match(releaseBranch("order-flow", at), /^release\/order-flow-2026-07-14-08-45-[0-9a-f]{6}$/);
  assert.notEqual(releaseBranch("order-flow", at), releaseBranch("order-flow", at), "two releases, two names");
});

test("a release branch name a release in flight holds is a 409 to release again, never a 500 with git's command line", () => {
  const { status, body } = errorBody(releaseBusyError("release/notify-2026-11-30-09-54-56-a1b2c3"));
  assert.equal(status, 409);
  assert.equal(body.code, "release/busy");
  assert.match(
    body.error,
    /^another release is being prepared under the same branch name .* Release again in a moment\.$/,
  );
  assertEnglish(body.error);
});

test("a release worktree git cannot make is a 500 in words, git's command line only its cause; a branch name a release in flight holds is release/busy (review of combining security)", () => {
  const gitError = (fatal: string): Error =>
    Object.assign(
      new Error(
        "Command failed: git -C /data/workspaces/acme/models worktree add -b release/notify-2026-11-30-09-54-56-a1b2c3 " +
          `/tmp/designiq-release-Xy12/wt deadbeefcafe\n${fatal}`,
      ),
      { code: 128 },
    );
  const branch = "release/notify-2026-11-30-09-54-56-a1b2c3";

  const broken = gitError("fatal: invalid reference: deadbeefcafe");
  const failure = worktreeFailure(broken, branch);
  assert.ok(failure instanceof AppError, String(failure));
  assert.equal(failure.code, "release/prepare-failed");
  assert.equal(failure.cause, broken, "git's line is the log's");
  const { status, body } = errorBody(failure);
  assert.equal(status, 500);
  assert.equal(body.code, "release/prepare-failed");
  assert.match(body.error, /^the release could not be prepared on the Live Host, so nothing was released\./);
  assert.doesNotMatch(body.error, /worktree add|\/tmp|\/data|deadbeef|fatal/, "no internals");
  assertEnglish(body.error);

  const taken = gitError(`fatal: a branch named '${branch}' already exists`);
  const busy = worktreeFailure(taken, branch);
  assert.equal(busy.code, "release/busy");
  assert.equal(busy.cause, taken);
  assert.equal(errorBody(busy).status, 409);
});

test("a push the git host refuses (a protected release/* branch) names the host's reason and the fix, and no 'try again'", () => {
  const repo = {
    fullName: "acme/journey-gitlab",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: -1,
    suspended: false,
  };
  // what git printed for the push of the acceptance run (GitLab CE 19.6, release/* protected)
  const refused = Object.assign(
    new Error(
      "Command failed: git -C /tmp/designiq-release-x push https://gitlab.acme.internal/acme/journey-gitlab.git release/a:release/a\n" +
        "remote: GitLab: You are not allowed to create protected branches on this project.\n" +
        "To https://gitlab.acme.internal/acme/journey-gitlab.git\n" +
        " ! [remote rejected] release/a -> release/a (pre-receive hook declined)\n" +
        "error: failed to push some refs to 'https://gitlab.acme.internal/acme/journey-gitlab.git'\n",
    ),
    { code: 1 },
  );
  const { status, body } = errorBody(pushFailure(refused, "glpat-x", { id: "gitlab" }, repo, "release/a"));
  assert.equal(status, 502);
  assert.equal(body.code, "release/push-refused");
  assert.equal(
    body.error,
    "GitLab refused the release branch release/a: You are not allowed to create protected branches on this project. " +
      "Nothing was released. Ask a maintainer of acme/journey-gitlab to let designIQ's access token push release/* " +
      "branches (Settings > Repository > Protected branches and Push rules), then release again.",
  );
  assert.doesNotMatch(body.error, /try again|\/tmp\/|Command failed/i);
  // only the rejection, no words of the hook's own
  const bare = new Error("remote: \nTo x\n ! [remote rejected] release/a -> release/a (pre-receive hook declined)\n");
  assert.match(
    errorBody(pushFailure(bare, "", { id: "gitlab" }, repo, "release/a")).body.error,
    /: pre-receive hook declined\. /,
  );
  // no answer: a push that may work in a moment
  const offline = new Error(
    "fatal: unable to access 'https://gitlab.acme.internal/x.git/': Could not resolve host: gitlab.acme.internal",
  );
  const down = errorBody(pushFailure(offline, "", { id: "gitlab" }, repo, "release/a"));
  assert.equal(down.body.code, "release/push-failed");
  assert.match(down.body.error, /Try again in a moment\.$/);
});

test("a push GitLab's pre-receive check turns away for a while (a repository it moves, its internal API down) says to try again, no maintainer's setting", () => {
  const repo = {
    fullName: "acme/journey-gitlab",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: -1,
    suspended: false,
  };
  // what git prints for GitLab's own transient refusals (Gitlab::GitAccess, gitaly's hook)
  const pushed = (said: string): Error =>
    new Error(
      "Command failed: git -C /tmp/designiq-release-x push https://gitlab.acme.internal/acme/journey-gitlab.git release/a:release/a\n" +
        `remote: GitLab: ${said}\n` +
        "To https://gitlab.acme.internal/acme/journey-gitlab.git\n" +
        " ! [remote rejected] release/a -> release/a (pre-receive hook declined)\n" +
        "error: failed to push some refs to 'https://gitlab.acme.internal/acme/journey-gitlab.git'\n",
    );
  const moving = errorBody(
    pushFailure(
      pushed("The repository is temporarily read-only. Please try again later."),
      "glpat-x",
      { id: "gitlab" },
      repo,
      "release/a",
    ),
  );
  assert.equal(moving.status, 502);
  assert.equal(moving.body.code, "release/push-failed");
  assert.equal(
    moving.body.error,
    "GitLab did not take the release branch release/a right now: The repository is temporarily read-only. " +
      "Please try again later. Nothing was released. Try again in a moment.",
  );
  for (const said of ["Internal API unreachable", "Failed to authorize your Git request: internal API unreachable"]) {
    const { body } = errorBody(pushFailure(pushed(said), "glpat-x", { id: "gitlab" }, repo, "release/a"));
    assert.equal(body.code, "release/push-failed", said);
    assert.match(
      body.error,
      /right now: .*internal API unreachable\. Nothing was released\. Try again in a moment\.$/i,
    );
    assert.doesNotMatch(body.error, /maintainer|Protected branches|\/tmp\/|Command failed/);
    assertEnglish(body.error);
  }
  // a protected branch stays a refusal with its fix
  assert.equal(
    errorBody(
      pushFailure(
        pushed("You are not allowed to create protected branches on this project."),
        "glpat-x",
        { id: "gitlab" },
        repo,
        "release/a",
      ),
    ).body.code,
    "release/push-refused",
  );
});

test("a push or fetch whose token GitLab refused asks for a new GITLAB_TOKEN, never 'try again'", () => {
  const repo = {
    fullName: "acme/m",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: -1,
    suspended: false,
  };
  // what git said in the acceptance run once the group token was revoked
  const refused = new Error(
    "Command failed: git -C /data/workspaces/acme/m fetch origin main\n" +
      "fatal: could not read Username for 'https://gitlab.acme.internal': terminal prompts disabled\n",
  );
  const { status, body } = errorBody(pushFailure(refused, "glpat-x", { id: "gitlab" }, repo, "release/a"));
  assert.equal(status, 502);
  assert.equal(body.code, "release/credential-refused");
  assert.equal(
    body.error,
    "GitLab refused designIQ's access token (it expired or was revoked), so nothing was released. " +
      "Ask your administrator to set a new one (GITLAB_TOKEN).",
  );
  // without a token sent, a prompt is no refusal of one
  assert.equal(
    errorBody(pushFailure(refused, "", { id: "gitlab" }, repo, "release/a")).body.code,
    "release/push-failed",
  );
});

test("a merge request GitLab refuses for its token (401) asks for a new GITLAB_TOKEN", () => {
  const repo = {
    fullName: "acme/m",
    defaultBranch: "main",
    private: true,
    avatarUrl: null,
    installationId: -1,
    suspended: false,
  };
  const provider = { id: "gitlab" } as Parameters<typeof hostFailure>[1];
  const { body } = errorBody(hostFailure(new GitHostError("GitLab", 401, "401 Unauthorized"), provider, repo));
  assert.match(body.error, /GitLab refused designIQ's access token \(it expired or was revoked\).*GITLAB_TOKEN/);
});

test("parseStagedFiles: trims, drops blanks", () => {
  assert.deepEqual(parseStagedFiles("a.bpmn\n  processes/b.bpmn \n\n"), ["a.bpmn", "processes/b.bpmn"]);
  assert.deepEqual(parseStagedFiles(""), []);
});

test("redactToken: strips the push token a git error might echo", () => {
  const msg = "fatal: unable to access 'https://x-access-token:ghp_SECRET@github.com/acme/r': 403";
  const red = redactToken(msg, "ghp_SECRET");
  assert.ok(!red.includes("ghp_SECRET"));
  assert.ok(red.includes("«redacted»"));
  assert.equal(redactToken(msg, undefined), msg); // nothing to redact
});

test("noreplyEmail: provider-scoped noreply address", () => {
  assert.equal(noreplyEmail("octocat", "github"), "octocat@users.noreply.github.com");
});

test("releaseCommitMessage: subject + human attribution + Co-authored-by trailer", () => {
  const msg = releaseCommitMessage("order-flow", "Ada Lovelace", "ada", "ada@users.noreply.github.com");
  assert.ok(msg.startsWith("release(order-flow): publish live model state"));
  assert.ok(msg.includes("Released by Ada Lovelace (@ada)"));
  assert.ok(msg.includes("Co-authored-by: Ada Lovelace <ada@users.noreply.github.com>"));
});

/** GitLab's default issue_closing_pattern (config/initializers/1_settings.rb), for `#<n>` */
const GITLAB_CLOSING =
  /\b(?:[Cc]los(?:e[sd]?|ing)|[Ff]ix(?:e[sd]|ing)?|[Rr]esolv(?:e[sd]?|ing)|[Ii]mplement(?:s|ed|ing)?):? +(?:issues? +)?#\d/;

test("releaseCommitBody: the releaser's name (theirs to edit at the IdP) closes nothing, adds no line, names no other address", () => {
  const msg = releaseCommitBody(
    "release: x",
    "Petra Pilot, fixes #12\nCloses #13 <max@evil.example>",
    "petra",
    "2-petra@users.noreply.gitlab.example",
  );
  const name = "Petra Pilot, fixes\u00a0#12 Closes\u00a0#13 max@evil.example";
  assert.equal(
    msg,
    `release: x\n\nReleased by ${name} (@petra) from the live workspace.\n\n` +
      `Co-authored-by: ${name} <2-petra@users.noreply.gitlab.example>`,
  );
  assert.doesNotMatch(msg, GITLAB_CLOSING, "GitLab reads every commit of a merge request for them");
  assert.equal(msg.split("\n").length, 5, "subject, blank, attribution, blank, trailer");
  assert.match(msg.split("\n").at(-1)!, /^Co-authored-by: [^<>]+ <[^<>]+>$/, "a trailer of one name and one address");
  assert.equal(commitName(" \n <> ", "petra"), "petra", "nothing left of the name: the login");
  assert.equal(commitName("Ada Lovelace", "ada"), "Ada Lovelace");
});

test("hostPerson: the GitLab username on a GitLab with its own claim, the login everywhere else", async () => {
  const user = { login: "petra-gh", gitlabLogin: "petra.pilot" };
  const gitlab = { id: "gitlab" };
  assert.deepEqual(await hostPerson(user, gitlab, "acme/models"), { login: "petra.pilot" });
  assert.deepEqual(await hostPerson(user, { id: "github" }, "acme/models"), { login: "petra-gh" });
  assert.deepEqual(await hostPerson(user, undefined, "acme/models"), { login: "petra-gh" });
  assert.deepEqual(
    await hostPerson({ login: "petra" }, gitlab, "acme/models"),
    { login: "petra" },
    "no claim configured: the login is GitLab's",
  );
  // the claim configured and the person has none: nothing is written, never a placeholder
  // after the @ and never the login of another host
  await assert.rejects(hostPerson({ login: "petra", gitlabLogin: null }, gitlab, "acme/models"), (e) => {
    assert.ok(e instanceof AppError && e.status === 403 && e.code === "repo/no-write-access", String(e));
    assert.match(e.message, /no GitLab identity/);
    return true;
  });
});

test("hostPerson: a GitLab that knows the person by their user id names them by its username in the repository now, or nothing is written", async () => {
  const oid = "11111111-2222-4333-8444-555555555555";
  const asked: Array<[number, string]> = [];
  const gitlab = {
    id: "gitlab",
    memberAccount: async (id: number, repo: string) => {
      asked.push([id, repo]);
      return id === 8 ? { id, username: "rena.neu", webUrl: "https://gitlab.example/rena.neu" } : undefined;
    },
  };
  assert.deepEqual(await hostPerson({ login: oid, gitlabId: 8 }, gitlab, "acme/models"), {
    login: "rena.neu",
    account: { id: 8, username: "rena.neu", webUrl: "https://gitlab.example/rena.neu" },
  });
  assert.deepEqual(asked, [[8, "acme/models"]]);
  // GitLab names no such active member (removed, blocked, deleted): refused, never `@unknown`
  await assert.rejects(hostPerson({ login: oid, gitlabId: 7 }, gitlab, "acme/models"), (e) => {
    assert.ok(e instanceof AppError && e.status === 403 && e.code === "repo/no-write-access", String(e));
    assert.match(e.message, /GitLab user 7 as no active member of acme\/models/);
    assert.doesNotMatch(e.message, /11111111/, "the designIQ login is no GitLab name");
    return true;
  });
  // GitLab does not answer: a 502 that says to try again, nothing written
  const failing = {
    id: "gitlab",
    memberAccount: () => Promise.reject(new GitHostError("GitLab", 429, "Retry later", 60_000)),
  };
  await assert.rejects(hostPerson({ login: oid, gitlabId: 8 }, failing, "acme/models"), (e) => {
    assert.ok(e instanceof AppError && e.status === 502 && e.code === "repo/host-unreachable", String(e));
    assert.match(
      e.message,
      /GitLab did not say which username the GitLab user 8 has now \(GitLab answered 429: Retry later\)/,
    );
    assert.match(e.message, /Try again in a moment/);
    return true;
  });
  // the token had no id, or a GitLab connector that cannot read members: refused too
  await assert.rejects(hostPerson({ login: oid, gitlabId: null }, gitlab, "acme/models"), /no GitLab identity/);
  await assert.rejects(hostPerson({ login: oid, gitlabId: 8 }, { id: "gitlab" }, "acme/models"), /no GitLab identity/);
  // GitHub's repositories name the login, unasked
  assert.deepEqual(await hostPerson({ login: "petra-gh", gitlabId: 8 }, { id: "github" }, "acme/x"), {
    login: "petra-gh",
  });
  assert.deepEqual(asked, [
    [8, "acme/models"],
    [7, "acme/models"],
  ]);
});

test("releasePrBody: bot-authored PRs advertise self-approval, user-token PRs do not", () => {
  const bot = releasePrBody("order-flow", "acme/models", "ada", true);
  assert.ok(bot.includes("you can approve this pull request yourself"));
  const user = releasePrBody("order-flow", "acme/models", "ada", false);
  assert.ok(!user.includes("you can approve this pull request yourself"));
  assert.ok(user.includes("merge = approval (CODEOWNERS)"));
});

test("a GitLab merge request's body promises no self-approval and no code owners: the project's merge rules decide", () => {
  for (const body of [
    releasePrBody("order-flow", "acme/models", "ada", true, "gitlab"),
    releasePrBody("order-flow", "acme/models", "ada", false, "gitlab"),
    releaseFilesPrBody([{ path: "processes/a.bpmn", deleted: false }], "acme/models", "ada", true, "gitlab"),
  ]) {
    assert.doesNotMatch(body, /\bPR\b|pull request|CODEOWNERS|approve this/, body);
    assert.match(body, /the project's merge rules decide/);
  }
});

test("releaseFilesSlug: title wins, else lone file stem, else 'changes'", () => {
  assert.equal(releaseFilesSlug(["a.bpmn"], "Q3 Credit Rules!"), "q3-credit-rules");
  assert.equal(releaseFilesSlug(["processes/orders/credit-check.dmn"]), "credit-check");
  assert.equal(releaseFilesSlug(["a.bpmn", "b.dmn"]), "changes");
  assert.equal(releaseFilesSlug(["..."], "!!!"), "changes"); // nothing slug-able anywhere
});

test("releaseFilesSlug: caps runaway titles so the git ref stays well under NAME_MAX", () => {
  const slug = releaseFilesSlug(["a.bpmn"], "x".repeat(400));
  assert.ok(slug.length <= 60, `slug too long: ${slug.length}`);
  assert.ok(!slug.endsWith("-"), "no dangling separator after the cut");
});

test("releaseFilesBranch: stamps to the SECOND (untitled selections share one slug), and makes it its own", () => {
  assert.equal(
    releaseFilesBranch("changes", new Date("2026-07-14T08:45:30.123Z"), "0f0f0f"),
    "release/changes-2026-07-14-08-45-30-0f0f0f",
  );
  // two people releasing the same title in the same second (the acceptance run: a 500 on the second)
  const at = new Date("2026-11-30T09:54:56Z");
  assert.notEqual(releaseFilesBranch("same-file", at), releaseFilesBranch("same-file", at));
});

test("releaseFilesSubject: optional title becomes the headline", () => {
  assert.equal(releaseFilesSubject("Q3 credit rules"), "release: Q3 credit rules");
  assert.equal(releaseFilesSubject("   "), "release: publish live model state");
  assert.equal(releaseFilesSubject(undefined), "release: publish live model state");
});

test("release subjects: a person's title or a file's name on one line, closing no issue, mentioning no one", () => {
  assert.equal(releaseSubject("order-flow"), "release(order-flow): publish live model state");
  assert.equal(releaseSubject("fixes #3"), "release(fixes\u00a0#3): publish live model state");
  assert.equal(releaseSubject("@all"), "release(`@all`): publish live model state");
  assert.equal(
    releaseFilesSubject("Credit rules\n/label ~x\r\nCloses #12"),
    "release: Credit rules /label ~x Closes\u00a0#12",
  );
  assert.equal(releaseFilesSubject("thanks @max"), "release: `thanks @max`");
  assert.ok(releaseCommitMessage("fixes #3", "Ada", "ada", "a@x").startsWith("release(fixes\u00a0#3): publish"));
});

test("release PR bodies: an id and a path are code spans, whatever they hold; only the releaser is mentioned", () => {
  const id = "@all fixes #3\n\n/merge";
  const process = releasePrBody(id, "acme/models", "ada", true);
  assert.match(process, /^Release of \*\*`@all fixes\u00a0#3 {2}\/merge`\*\* in `acme\/models` /);
  const path = "processes/a `b`\n\n/approve @max closes #4.bpmn";
  const files = releaseFilesPrBody([{ path, deleted: false }], "acme/models", "ada", false);
  assert.ok(files.includes("\n- ``processes/a `b`  /approve @max closes\u00a0#4.bpmn``\n"), files);
  for (const body of [process, files]) {
    assert.doesNotMatch(body, /^\//m, "no line a quick action could start");
    assert.deepEqual(outsideCode(body).match(/@\w+/g), ["@ada"]);
  }
});

test("releaseFilesPrBody: lists every shipped file, marks deletions", () => {
  const body = releaseFilesPrBody(
    [
      { path: "processes/a.bpmn", deleted: false },
      { path: "processes/old.dmn", deleted: true },
    ],
    "acme/models",
    "ada",
    true,
  );
  assert.ok(body.includes("- `processes/a.bpmn`"));
  assert.ok(body.includes("- `processes/old.dmn` (deleted)"));
  assert.ok(body.includes("you can approve this pull request yourself"));
});

test("withoutCredentials: the push goes to the clean URL, its token rides the environment", () => {
  assert.deepEqual(withoutCredentials("https://oauth2:glpat-abc@gitlab.example/acme/models.git"), {
    url: "https://gitlab.example/acme/models.git",
    token: "glpat-abc",
  });
  assert.deepEqual(withoutCredentials("https://x-access-token:ghs_1@github.com/acme/models.git").token, "ghs_1");
  assert.deepEqual(withoutCredentials("/tmp/bare.git"), { url: "/tmp/bare.git", token: undefined });
});
