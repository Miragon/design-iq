/**
 * designIQ local's change probe (ADR 0010, docs/local-designiq-design.md
 * "Widget changes" 4). Without live sync, an edit the assistant makes to the
 * file (edit_model, edit_text) would reach an open widget only as a conflict
 * on its next save. So while the widget is visible it asks the server for the
 * file's version (model_version) every few seconds, again whenever the widget
 * becomes visible or takes the focus, and reloads when the version moved and
 * nothing is at stake here: no unsaved edit, no save in flight, no decision
 * card. With an unsaved edit it does nothing; the conflict card of the next
 * save decides. Hidden, it stops polling.
 *
 * A file that is gone (moved, renamed or deleted: the version is null) is
 * said once (onGone), and once more when it is back (onBack); the widget
 * shows its card meanwhile ("Widget changes" 9). A save that failed is
 * asked about too, since a gone file is why such a save fails, but it never
 * reloads over the unsaved edit.
 *
 * DOM-free (the visibility and focus signals are injected; chrome/visibility.ts
 * is the DOM adapter): node --test drives it with fakes and real timers.
 */
import type { DocRef, LifecycleState } from "./lifecycle.ts";

/** how often a visible widget asks for the file's version */
export const PROBE_MS = 3000;

/** when the widget can be seen, and when the user turns to it */
export interface ProbeSignals {
  /** the page is shown and the widget lies in the chat's viewport */
  visible(): boolean;
  /** visible() may have changed; returns the unsubscribe */
  onVisibility(cb: () => void): () => void;
  /** the widget took the focus; returns the unsubscribe */
  onFocus(cb: () => void): () => void;
}

/** the lifecycle as the probe sees it */
export interface ProbeTarget {
  /** the document shown, or the one whose import failed (lifecycle.linkTarget);
   *  undefined while a read is in flight or after it failed */
  doc(): DocRef | undefined;
  state(): LifecycleState;
  /** read the document again (lifecycle.reload); false: it did not land,
   *  and the caller has shown why */
  reload(): Promise<boolean>;
}

export interface ChangeProbeDeps {
  target: ProbeTarget;
  /** the file's current version token (ModelVersionWire.baseVersion); null when it is gone */
  version(doc: DocRef): Promise<string | null>;
  signals: ProbeSignals;
  /** a reload the probe started landed */
  onReloaded?(doc: DocRef): void;
  /** the file of the document shown is gone (once, until it is back) */
  onGone?(doc: DocRef): void;
  /** the file the probe found gone is there again */
  onBack?(doc: DocRef): void;
  /** test seam: production keeps PROBE_MS */
  intervalMs?: number;
}

export interface ChangeProbe {
  /** ask now (the timer, a visibility change and the focus call it) */
  check(): Promise<void>;
  stop(): void;
}

/** nothing a reload would discard or race: no unsaved edit, no save in flight
 *  or failed, no decision card, not superseded, not live */
export const probeMayReload = (s: LifecycleState): boolean =>
  !s.dirty && !s.saving && !s.failed && !s.paused && !s.inactive && !s.live;

/** the probe may ask about the file: also while a save failed (a file that is
 *  gone is why), never under a decision card, with a save in flight, in a
 *  superseded copy or live */
export const probeMayAsk = (s: LifecycleState): boolean =>
  probeMayReload(s) || (s.failed && !s.saving && !s.paused && !s.inactive && !s.live);

const sameDoc = (a: DocRef | undefined, b: DocRef): boolean =>
  a !== undefined && a.repo === b.repo && a.path === b.path;

export function startChangeProbe(deps: ChangeProbeDeps): ChangeProbe {
  const { target, signals } = deps;
  const intervalMs = deps.intervalMs ?? PROBE_MS;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false; // one question at a time: a slow answer is never overtaken
  let stopped = false;
  /** the document whose file the probe found gone */
  let gone: DocRef | undefined;

  async function check(): Promise<void> {
    if (stopped || busy || !signals.visible()) return;
    const doc = target.doc();
    const before = target.state();
    if (gone && !sameDoc(doc, gone)) gone = undefined; // another document is shown
    if (!doc || !probeMayAsk(before)) return;
    busy = true;
    try {
      const version = await deps.version(doc);
      if (stopped) return;
      const now = target.state();
      // the widget moved on while the question was out: a save landed (with a
      // version of its own), an edit began, another document loaded
      if (!sameDoc(target.doc(), doc) || now.baseVersion !== before.baseVersion || !probeMayAsk(now)) return;
      // gone (moved, renamed or deleted): the canvas keeps what it shows, and
      // the widget says so once
      if (version === null) {
        if (!gone) {
          gone = doc;
          deps.onGone?.(doc);
        }
        return;
      }
      if (gone) {
        gone = undefined;
        deps.onBack?.(doc);
      }
      if (version === now.baseVersion || !probeMayReload(now)) return;
      if (await target.reload()) deps.onReloaded?.(doc);
    } catch {
      // a failed question says nothing about the file: the next one asks again
    } finally {
      busy = false;
    }
  }

  /** poll while visible, and ask at once on becoming visible */
  function follow(): void {
    if (stopped) return;
    if (signals.visible()) {
      if (timer !== undefined) return;
      timer = setInterval(() => void check(), intervalMs);
      void check();
    } else if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  const offVisibility = signals.onVisibility(follow);
  const offFocus = signals.onFocus(() => void check());
  follow();

  return {
    check,
    stop() {
      stopped = true;
      clearInterval(timer);
      timer = undefined;
      offVisibility();
      offFocus();
    },
  };
}
