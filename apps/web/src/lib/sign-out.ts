/**
 * The header's Logout (review H24, L58, L82). The Live Host ends the session
 * and every live connection of it; the page then goes away whole, by a full
 * navigation to the start page (or first to the identity provider's sign-out,
 * LIVE_OIDC_LOGOUT=idp), so no editor stays mounted on a session that is gone,
 * and the next person at this browser starts from a page that holds nothing of
 * the last one. Clearing the query cache in place left the editor mounted,
 * reading Live, the avatar in the header.
 *
 * An editor that holds changes the Live Host has not confirmed asks first, as
 * leaving it does (components/leave-guard.tsx): signing out drops them. Once
 * the person chose to sign out anyway, the tab's unload guard asks no second
 * time.
 *
 * signOut is pure, no React and no window (test/sign-out.test.ts); the page's
 * way out is `navigation`.
 */
import type { LogoutResult } from "@designiq/contracts/live-host";

import { LEAVE_WAIT_MS, type UnconfirmedChanges } from "./unconfirmed-changes.ts";

export interface SignOutDeps {
  /** what the mounted editors hold (lib/unconfirmed-changes editorChanges) */
  changes: Pick<UnconfirmedChanges, "unconfirmedAfter" | "abandon">;
  /** asks whether to sign out with changes that are not saved: true goes on */
  confirm(): Promise<boolean>;
  /** POST /api/logout */
  logout(): Promise<LogoutResult>;
  /** what this browser keeps of the account: the repository snapshot, the query cache */
  forget(): void;
  /** a full navigation: the page and every live session on it go */
  navigate(url: string): void;
}

/** sign out; false when the person stayed for their changes */
export async function signOut(deps: SignOutDeps): Promise<boolean> {
  if ((await deps.changes.unconfirmedAfter(LEAVE_WAIT_MS)) && !(await deps.confirm())) return false;
  const { redirect } = await deps.logout();
  deps.forget();
  deps.changes.abandon();
  deps.navigate(redirect ?? "/");
  return true;
}

/** the page's way out (a test stands in for it: jsdom navigates nowhere) */
export const navigation = {
  assign: (url: string): void => window.location.assign(url),
};
