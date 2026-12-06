/**
 * designIQ local's empty card (core/feedback.ts emptyCopy): a model that
 * holds create_model's starter alone says so over its canvas, and how this
 * engine adds the first element. Unlike the state cards it blocks nothing:
 * it takes no pointer (chrome.css `.empty-card`), the canvas under it stays
 * live, and the lifecycle takes it away with the first edit
 * (ChromePort.setEmpty). A state card hides it like the rest of the chrome.
 * Shown, it speaks once through the polite live region.
 */
import type { EmptyCopy } from "../core/feedback.ts";
import { h } from "./dom.ts";

export interface EmptyCard {
  set(empty: boolean): void;
}

export function mountEmptyCard(deps: {
  /** the card goes into the DOM right before it (the lane) */
  before: HTMLElement;
  copy: () => EmptyCopy;
  announce(text: string): void;
}): EmptyCard {
  let card: HTMLElement | undefined;
  return {
    set(empty) {
      if (!empty) {
        if (card) card.hidden = true;
        return;
      }
      const { title, hint } = deps.copy();
      card ??= h("div", { id: "empty-card", class: "empty-card" });
      deps.before.before(card);
      card.replaceChildren(h("div", { class: "body" }, h("p", { class: "t" }, title), h("p", { class: "hint" }, hint)));
      card.hidden = false;
      deps.announce(`${title}. ${hint}`);
    },
  };
}
