/**
 * Release pure sub-logic (src/release.ts) — the security/attribution decisions
 * that used to be buried inside the release() orchestration and were only covered
 * by the release-e2e.sh integration test. The git/network orchestration stays
 * e2e-tested; these cover the branch points a wrong edit could silently break.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { errorBody } from "@designiq/http-kit";

import { hostLogin } from "../src/ports/git-provider.ts";
import {
  commitName,
  noConnectionError,
  noreplyEmail,
  parseStagedFiles,
  redactToken,
  releaseBranch,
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

test("releaseBranch: stamps the branch to the minute (UTC)", () => {
  assert.equal(
    releaseBranch("order-flow", new Date("2026-07-14T08:45:30.123Z")),
    "release/order-flow-2026-07-14-08-45",
  );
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

test("hostLogin: the GitLab username on a GitLab with its own claim, the login everywhere else", () => {
  const user = { login: "petra-gh", gitlabLogin: "petra.pilot" };
  assert.equal(hostLogin(user, "gitlab"), "petra.pilot");
  assert.equal(hostLogin(user, "github"), "petra-gh");
  assert.equal(hostLogin(user, undefined), "petra-gh");
  assert.equal(hostLogin({ login: "petra" }, "gitlab"), "petra", "no claim configured: the login is GitLab's");
  assert.equal(
    hostLogin({ login: "petra", gitlabLogin: null }, "gitlab"),
    "unknown",
    "never the login of another host",
  );
});

test("releasePrBody: bot-authored PRs advertise self-approval, user-token PRs do not", () => {
  const bot = releasePrBody("order-flow", "acme/models", "ada", true);
  assert.ok(bot.includes("you can approve this PR yourself"));
  const user = releasePrBody("order-flow", "acme/models", "ada", false);
  assert.ok(!user.includes("you can approve this PR yourself"));
  assert.ok(user.includes("merge = approval (CODEOWNERS)"));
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

test("releaseFilesBranch: stamps to the SECOND (untitled selections share one slug)", () => {
  assert.equal(
    releaseFilesBranch("changes", new Date("2026-07-14T08:45:30.123Z")),
    "release/changes-2026-07-14-08-45-30",
  );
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
  assert.ok(body.includes("you can approve this PR yourself"));
});

test("withoutCredentials: the push goes to the clean URL, its token rides the environment", () => {
  assert.deepEqual(withoutCredentials("https://oauth2:glpat-abc@gitlab.example/acme/models.git"), {
    url: "https://gitlab.example/acme/models.git",
    token: "glpat-abc",
  });
  assert.deepEqual(withoutCredentials("https://x-access-token:ghs_1@github.com/acme/models.git").token, "ghs_1");
  assert.deepEqual(withoutCredentials("/tmp/bare.git"), { url: "/tmp/bare.git", token: undefined });
});
