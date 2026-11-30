/**
 * A browser sign-in the Live Host could not finish (finding 26): the IdP's
 * callback is opened by a person in a browser, so whatever goes wrong there (a
 * state that is used or stale, an IdP that refused or cannot be reached, a token
 * without the login claim) is a page in the CI shell with the reason and a way
 * back, never the REST error JSON. The detail of an error the host did not
 * expect stays in the log; the page names the request id that finds it there.
 */
import { AppError } from "@designiq/http-kit";

import { brandPage, escapeHtml, REFUSED_ICON } from "./brand-page.ts";

/** what the page says, and the status it is answered with */
export interface SignInRefusal {
  status: number;
  /** the reason, a sentence for the person in front of the browser */
  reason: string;
}

/** the error a callback step threw, as the person reads it: an AppError the host
 *  words for people (expose) says itself, anything else only that it happened */
export function signInRefusal(e: unknown): SignInRefusal {
  if (e instanceof AppError && e.expose) return { status: e.status, reason: sentence(e.message) };
  return {
    status: e instanceof AppError ? e.status : 500,
    reason: "The Live Host could not finish the sign-in because of an error on its side.",
  };
}

const sentence = (text: string): string => {
  const first = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};

/** the page: `editor` when the sign-in was started from an editor, which starts it again there */
export function signInRefusedPage(refusal: SignInRefusal, requestId: string, editor: boolean): string {
  const again = editor
    ? "<p>Start the sign-in again from your editor.</p>"
    : '<p><a href="/auth/oidc">Sign in again</a>, or go to the <a href="/">start page</a>.</p>';
  return brandPage({
    title: "designIQ: sign-in failed",
    body: [
      REFUSED_ICON,
      "<h1>The sign-in did not work</h1>",
      `<p>${escapeHtml(refusal.reason)}</p>`,
      again,
      `<p class="note">If it keeps failing, give your administrator the request id ${escapeHtml(requestId)}: ` +
        "the Live Host's log has the details under it.</p>",
    ].join("\n"),
  });
}
