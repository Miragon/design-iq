/**
 * What the mounted editors hold that the Live Host has not confirmed yet, for
 * everything that would throw an editor away, and its changes with it:
 *
 * - closing or reloading the tab: the browser asks first (guardUnload, which
 *   routes/root.tsx installs once);
 * - leaving the editor's route inside the app (a breadcrumb, another model,
 *   Back): the router blocker of routes/root.tsx asks first, after waiting a
 *   moment for changes on their way over a socket that is up (unconfirmedAfter);
 * - a sign-out (a 401 from /api/me, a session that ended on the socket): the
 *   root layout keeps the editor, with a banner to sign in again, instead of
 *   putting the login in its place;
 * - the header's Logout: it asks first (lib/sign-out.ts), and once the person
 *   chose to sign out anyway, nothing asks again on the way out (abandon);
 * - a reload for a new version of the app (lib/new-version.ts): it waits until
 *   the changes reached the Live Host, the ones held over a socket that is down
 *   too, whose reconnect it hurries (reconnect), and asks before it drops any.
 *
 * A mounted editor registers its check and says when the answer may have
 * changed. A check answers "none", "sending" (changes on their way over a
 * socket that is up: the host confirms them in a moment) or "held" (changes
 * only this tab has: the socket is down, or the room refused or closed).
 *
 * Pure: no React, no window (test/unconfirmed-changes.test.ts).
 */

export type Unconfirmed = "none" | "sending" | "held";

export interface UnconfirmedSource {
  /** the check's answer may have changed: the listeners read it again */
  changed(): void;
  /** the editor unmounted: its check is gone */
  release(): void;
}

export interface UnconfirmedChanges {
  /** a mounted editor's check, and how its sockets that are down try again now */
  register(check: () => Unconfirmed, reconnect?: () => void): UnconfirmedSource;
  /** the strongest answer of the registered checks ("held" over "sending" over "none") */
  state(): Unconfirmed;
  /** whether an editor is registered (mounted) */
  mounted(): boolean;
  /** called back on every register, release and change; returns the unsubscribe */
  subscribe(listener: () => void): () => void;
  /** every mounted editor whose socket is down tries again now, instead of after
   *  its backoff: the host answered (a new version of the app), what the tab
   *  holds can reach it */
  reconnect(): void;
  /** whether something is still unconfirmed `withinMs` from now: false at once when
   *  nothing is, or as soon as what was on its way is confirmed; true at once for
   *  changes only this tab has, and for changes still on their way at the end */
  unconfirmedAfter(withinMs: number): Promise<boolean>;
  /** the person chose to leave what the mounted editors hold (a logout anyway): they
   *  count as holding nothing from now on, so the page's way out asks no second
   *  time. An editor mounted later counts again */
  abandon(): void;
}

const RANK: Record<Unconfirmed, number> = { none: 0, sending: 1, held: 2 };

export function unconfirmedChanges(): UnconfirmedChanges {
  const checks = new Set<() => Unconfirmed>();
  /** each check's way to reconnect its editor's sockets */
  const reconnects = new Map<() => Unconfirmed, () => void>();
  const listeners = new Set<() => void>();
  /** the checks of editors whose changes the person chose to leave */
  const abandoned = new WeakSet<() => Unconfirmed>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const state = (): Unconfirmed => {
    let strongest: Unconfirmed = "none";
    for (const check of checks) {
      if (abandoned.has(check)) continue;
      const answer = check();
      if (RANK[answer] > RANK[strongest]) strongest = answer;
    }
    return strongest;
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    register(check, reconnect) {
      // its own identity, so one function registered twice stays two sources
      const entry = (): Unconfirmed => check();
      checks.add(entry);
      if (reconnect) reconnects.set(entry, reconnect);
      notify();
      return {
        changed: notify,
        release() {
          reconnects.delete(entry);
          if (checks.delete(entry)) notify();
        },
      };
    },
    state,
    mounted: () => checks.size > 0,
    subscribe,
    reconnect() {
      for (const reconnect of [...reconnects.values()]) reconnect();
    },
    unconfirmedAfter(withinMs) {
      const now = state();
      if (now !== "sending") return Promise.resolve(now === "held");
      return new Promise((resolve) => {
        const finish = (still: boolean): void => {
          clearTimeout(timer);
          off();
          resolve(still);
        };
        const off = subscribe(() => {
          const next = state();
          if (next !== "sending") finish(next === "held");
        });
        const timer = setTimeout(() => finish(state() !== "none"), withinMs);
      });
    },
    abandon() {
      for (const check of checks) abandoned.add(check);
      notify();
    },
  };
}

/** the app's one: the live editor registers into it, routes/root.tsx reads it */
export const editorChanges = unconfirmedChanges();

/** how long leaving an editor waits for changes on their way before it asks */
export const LEAVE_WAIT_MS = 1500;

/** closing or reloading the tab asks first while `changes` holds anything; returns the uninstall */
export function guardUnload(
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  changes: UnconfirmedChanges,
): () => void {
  const guard = (event: Event): void => {
    if (changes.state() === "none") return;
    event.preventDefault();
    // the older browsers ask only for a returnValue
    (event as BeforeUnloadEvent).returnValue = "";
  };
  target.addEventListener("beforeunload", guard);
  return () => target.removeEventListener("beforeunload", guard);
}
