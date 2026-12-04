/**
 * The change probe's signals (core/change-probe.ts ProbeSignals) from the
 * widget's document: shown means the host's page is not hidden AND the widget
 * lies in the chat's viewport (an IntersectionObserver with the implicit root,
 * which a sandboxed iframe measures against the top-level viewport; without
 * one, in view is assumed). The focus is the window's: the user clicked or
 * tabbed into the widget.
 */
import type { ProbeSignals } from "../core/change-probe.ts";

export function pageSignals(watched: Element): ProbeSignals {
  let inView = true;
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const cb of listeners) cb();
  };
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (!last || last.isIntersecting === inView) return;
      inView = last.isIntersecting;
      emit();
    }).observe(watched);
  }
  document.addEventListener("visibilitychange", emit);
  return {
    visible: () => document.visibilityState !== "hidden" && inView,
    onVisibility(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onFocus(cb) {
      window.addEventListener("focus", cb);
      return () => window.removeEventListener("focus", cb);
    },
  };
}
