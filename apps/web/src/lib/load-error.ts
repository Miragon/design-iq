/**
 * The words for a load that failed (review M70, M72): a page, a list or a
 * dialog says what went wrong and what to do, and never shows a failed list
 * as an empty one. An answer of the Live Host's (a repository it does not
 * know, one the person cannot write to) is worded by its code; anything else
 * (a clone that failed, a host that does not answer) names the subject, the
 * host's reason and that nothing is lost. A 401 needs no words here: the
 * session-ended flow takes the page (lib/queries.ts sessionEnded).
 *
 * Pure (test/load-error.test.ts); components/load-error.tsx shows it.
 */
import { ApiError } from "@designiq/api-client";

export interface LoadErrorText {
  /** the card's heading: what failed, or what the answer means */
  title: string;
  /** the Live Host's own words, where they add to the title (a 5xx's reason) */
  reason?: string;
  /** what it means for the person and what they can do */
  hint: string;
}

const NOTHING_LOST =
  "Nothing is lost: the models stay in the repository and on the Live Host. Try again in a moment; if it keeps " +
  "failing, the Live Host's log has the details for your administrator.";

/**
 * `what` names the subject in a sentence's first place ("acme/models", "The
 * repository list", "The changes"); `repo`, where the load belonged to one,
 * words the host's refusals of it.
 */
export function loadErrorText(error: unknown, subject: { what: string; repo?: string }): LoadErrorText {
  const { what, repo } = subject;
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return { title: "Your session ended", hint: "Sign in again, then try again." };
    }
    // the Live Host answers a repository the person has no access to like one it does not
    // know (finding 17): the words cover both
    if (repo && error.status === 404 && (error.code === "repo/not-connected" || error.code === undefined)) {
      return {
        title: `${repo} is not connected to this Live Host, or not open to you`,
        hint:
          "Check the name in the address, or pick the repository from the list of repositories. A repository " +
          "shows up there once it is connected to the Live Host and you can write to it at its Git provider.",
      };
    }
    if (repo && error.status === 403 && error.code !== "auth/cross-origin") {
      return {
        title: `You have no write access to ${repo}`,
        hint:
          "designIQ opens a repository for the people who can write to it at its Git provider. Ask the " +
          "repository's owner for write access, then try again.",
      };
    }
  }
  const reason = error instanceof Error && error.message.length > 0 ? error.message : undefined;
  return { title: `${what} could not be loaded`, ...(reason ? { reason } : {}), hint: NOTHING_LOST };
}
