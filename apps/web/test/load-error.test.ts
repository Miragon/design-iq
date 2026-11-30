/**
 * The words for a load that failed (src/lib/load-error.ts, review M70, M72):
 * the Live Host's refusals of a repository by their code, anything else with
 * the subject, the host's reason and that nothing is lost.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError, UNREACHABLE } from "@designiq/api-client";

import { loadErrorText } from "../src/lib/load-error.ts";

const subject = { what: "acme/models", repo: "acme/models" };

test("a repository the Live Host does not know, or the person cannot write to, is said as such", () => {
  const unknown = loadErrorText(
    new ApiError("not a connected repository: acme/models", 404, "repo/not-connected"),
    subject,
  );
  // also the answer for a repository the person has no access to (finding 17)
  assert.equal(unknown.title, "acme/models is not connected to this Live Host, or not open to you");
  assert.equal(unknown.reason, undefined, "the title says it already");
  const denied = loadErrorText(
    new ApiError("@ada: no write access to acme/models", 403, "repo/no-write-access"),
    subject,
  );
  assert.equal(denied.title, "You have no write access to acme/models");
  assert.match(denied.hint, /Ask the repository's owner for write access/);
});

test("anything else names the subject and the host's reason, and that nothing is lost", () => {
  const clone = loadErrorText(new ApiError("clone of acme/models failed: could not resolve host", 500), subject);
  assert.equal(clone.title, "acme/models could not be loaded");
  assert.equal(clone.reason, "clone of acme/models failed: could not resolve host");
  assert.match(clone.hint, /^Nothing is lost/);
  const offline = loadErrorText(new Error(UNREACHABLE), { what: "The repository list" });
  assert.equal(offline.title, "The repository list could not be loaded");
  assert.equal(offline.reason, UNREACHABLE);
  // a 404 that is no repository's (another route) is no "not connected"
  const other = loadErrorText(new ApiError("no such commit", 404, "history/unknown"), subject);
  assert.equal(other.title, "acme/models could not be loaded");
});

test("an ended session asks to sign in, whatever the subject", () => {
  assert.equal(loadErrorText(new ApiError("not logged in", 401), subject).title, "Your session ended");
});
