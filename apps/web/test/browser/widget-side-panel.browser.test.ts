/**
 * A modeler in Claude's side panel, in Chromium with the chrome's stylesheet: the panel reports
 * displayMode fullscreen, is at least about 320 px wide, and Claude reports a safe-area inset on
 * the edge next to the conversation (claude.com/docs/connectors/building/mcp-apps/display-modes,
 * read 2026-12-09). The document menu, filled by the real menu module, and the sync popover keep
 * between the insets the layout computes from that (core/layout.ts insetsFor) at every side-panel
 * width, and what they hold stays inside them.
 */
import "../../src/mcp-app/chrome.css";

import { afterEach, expect, test } from "vitest";

import skeleton from "../../mcp-app-miragon.html?raw";
import { mountMenu } from "../../src/mcp-app/chrome/menu.ts";
import { insetsFor } from "../../src/mcp-app/core/layout.ts";
import type { MenuContext } from "../../src/mcp-app/core/menu-model.ts";

const H = 760;
const WIDTHS = [320, 400, 560];
/** Claude does not document the inset's size: no inset, one on the conversation's side (left), one on the other */
const SAFE = [{}, { left: 24 }, { right: 24 }];

const frames: HTMLElement[] = [];
afterEach(() => {
  for (const f of frames.splice(0)) f.remove();
});

/** the widget's #app from its skeleton, in a frame of the panel's size, laid out as the side panel reports it */
function frame(width: number, safe: { left?: number; right?: number }): HTMLElement {
  const host = document.createElement("div");
  host.style.cssText = `position: relative; width: ${width}px; height: ${H}px`;
  const app = new DOMParser().parseFromString(skeleton, "text/html").getElementById("app")!;
  host.append(document.adoptNode(app));
  document.body.append(host);
  frames.push(host);
  const inset = insetsFor("fullscreen", safe);
  app.dataset.display = "fullscreen";
  for (const [k, v] of [
    ["--inset-t", inset.top],
    ["--inset-r", inset.right],
    ["--inset-b", inset.bottom],
    ["--inset-l", inset.left],
    ["--under-row", inset.top + 44],
  ] as const)
    app.style.setProperty(k, `${v}px`);
  return app;
}

const context: MenuContext = {
  kind: "miragon",
  editable: true,
  live: false,
  dirty: false,
  saving: false,
  paused: false,
  inactive: false,
  viewport: true,
  fullscreenOffered: true,
  displayMode: "fullscreen",
  deepLink: false,
  models: { noun: "map", create: true },
};

function between(el: Element, left: number, right: number): void {
  const r = el.getBoundingClientRect();
  expect(r.left, `${el.className} starts at the left inset`).toBeGreaterThanOrEqual(left - 0.5);
  expect(r.right, `${el.className} ends at the right inset`).toBeLessThanOrEqual(right + 0.5);
}

for (const W of WIDTHS) {
  for (const safe of SAFE) {
    test(`side panel ${W} px, safe area ${JSON.stringify(safe)}: the menu and the popover keep between the insets`, () => {
      const app = frame(W, safe);
      const inset = insetsFor("fullscreen", safe);
      const left = app.getBoundingClientRect().left + inset.left;
      const right = app.getBoundingClientRect().left + W - inset.right;

      const menu = app.querySelector<HTMLElement>("#menu")!;
      const chrome = mountMenu({
        els: {
          trigger: app.querySelector<HTMLButtonElement>("#menu-trigger")!,
          docName: app.querySelector<HTMLElement>("#doc-name")!,
          menu,
        },
        notation: () => "wardley",
        context: () => context,
        displayName: () => "Tea shop value chain for the new store",
        onSelect() {},
      });
      chrome.setDocument({ path: "processes/tea-shop-value-chain-for-the-new-store.wmap" });
      app.querySelector<HTMLButtonElement>("#menu-trigger")!.click();
      expect(chrome.isOpen()).toBe(true);
      expect(menu.querySelectorAll(".mi").length, "the menu holds its items").toBeGreaterThan(5);
      between(menu, left, right);
      expect(menu.scrollWidth, "nothing in the menu scrolls sideways").toBeLessThanOrEqual(menu.clientWidth);
      for (const item of menu.querySelectorAll(".mi, .menu-head")) between(item, left, right);

      const popover = app.querySelector<HTMLElement>("#sync-popover")!;
      popover.innerHTML = "<h3>Saved</h3><p>Every change is in the file on your computer.</p>";
      popover.hidden = false;
      between(popover, left, right);
    });
  }
}
