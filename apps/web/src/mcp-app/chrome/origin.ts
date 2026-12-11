/**
 * designIQ local's origin line (core/origin.ts decides what it says and
 * does): one button in #origin, right after the TL cluster in every
 * skeleton, so Tab reaches it after the menu button and before the right
 * cluster. "Claude opened <file> here" with a corner-up-left icon, the path
 * in its title, and a visually hidden description of what it does. Its
 * click moves the focus to the menu button first (the line goes once the
 * model it names shows). Shown, it speaks once through the polite live
 * region; an unchanged line is left as it is, focus included. Its place
 * under the menu button is chrome.css `.origin`, the room it takes
 * core/layout.ts (ORIGIN_H).
 */
import type { OriginView } from "../core/origin.ts";
import { icon } from "../icons.ts";
import { h } from "./dom.ts";

export interface OriginChrome {
  /** the line to show, or undefined to hide it */
  set(view: OriginView | undefined): void;
}

export function mountOrigin(deps: {
  /** #origin */
  el: HTMLElement;
  /** where the focus goes on a click: the menu button */
  trigger: HTMLElement;
  announce(text: string): void;
}): OriginChrome {
  const { el } = deps;
  let current: OriginView | undefined;
  let spoken: string | undefined;
  return {
    set(view) {
      current = view;
      if (!view) {
        el.hidden = true;
        el.replaceChildren();
        spoken = undefined;
        return;
      }
      const text = `Claude opened ${view.file} here`;
      const title = `Open ${view.path}`;
      const button = el.querySelector("button");
      if (button?.title !== title || button.textContent !== text) {
        const next = h(
          "button",
          { class: "pb", type: "button", title, "aria-describedby": "origin-desc" },
          icon("corner-up-left", 14),
          h("span", { class: "origin-text" }, text),
        );
        next.addEventListener("click", () => {
          deps.trigger.focus();
          current?.onOpen();
        });
        el.replaceChildren(next, h("span", { id: "origin-desc", class: "sr-only" }, "Opens it in this modeler."));
      }
      el.hidden = false;
      if (spoken !== text) {
        spoken = text;
        deps.announce(text);
      }
    },
  };
}
