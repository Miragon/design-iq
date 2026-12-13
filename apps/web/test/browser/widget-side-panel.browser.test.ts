/**
 * A modeler in Claude's side panel, in Chromium with the chrome's stylesheet: the panel reports
 * displayMode fullscreen, is at least about 320 px wide, and Claude reports a safe-area inset on
 * the edge next to the conversation (claude.com/docs/connectors/building/mcp-apps/display-modes,
 * read 2026-12-09). The document menu, filled by the real menu module, and the sync popover keep
 * between the insets the layout computes from that (core/layout.ts insetsFor) at every side-panel
 * width, and what they hold stays inside them.
 *
 * designIQ local's one widget too: its template (mcp-app-local.html) and its one sheet
 * (local-styles.css, every kind's rules in one), the real chrome mounted on it, once for each kind
 * of engine it shows (setNotation): BPMN with its Workshop chip, DMN with its DRD | Table switch and
 * its Checks toggle, a Miragon renderer. The corner clusters, the menu and the popover keep between
 * the insets at every side-panel width.
 */
import "../../src/mcp-app/local-styles.css";

import { afterEach, expect, test } from "vitest";

import localSkeleton from "../../mcp-app-local.html?raw";
import skeleton from "../../mcp-app-miragon.html?raw";
import type { ChromeActions, WidgetChrome } from "../../src/mcp-app/chrome/contracts.ts";
import { mountMenu } from "../../src/mcp-app/chrome/menu.ts";
import type { DecisionView, DecisionViews } from "../../src/mcp-app/core/engine.ts";
import { insetsFor } from "../../src/mcp-app/core/layout.ts";
import type { MenuContext } from "../../src/mcp-app/core/menu-model.ts";
import { mountChrome } from "../../src/mcp-app/shell.ts";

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

// ── designIQ local's one widget, each kind of engine on screen ──────────────

/** the notation setNotation names for each kind, a long path of it, as the menu's header shows it */
const LOCAL = [
  { kind: "bpmn", notation: "bpmn", path: "processes/order-to-cash-for-the-new-store-in-the-harbour.bpmn" },
  { kind: "dmn", notation: "dmn", path: "decisions/credit-limit-for-the-new-store-in-the-harbour.dmn" },
  { kind: "miragon", notation: "wardley", path: "maps/tea-shop-value-chain-for-the-new-store.owm" },
] as const;

const idle: ChromeActions = {
  save() {},
  reload() {},
  flushNow: async () => {},
  openInDesignIQ() {},
  deepLink: () => false,
  retry() {},
  askAssistant() {},
  state: () => ({ dirty: false, live: false, saving: false, paused: false, inactive: false, editable: true }),
  displayName: () => undefined,
  modelerMenu: () => undefined,
  models: { open() {}, openAt() {}, create() {}, back() {}, previous: () => "maps/tea-shop.owm" },
};

/** a decision's two views, as the DMN engine offers them: its DRD and its one table */
function decisionViews(): DecisionViews {
  const views: DecisionView[] = [
    { id: "drd", name: "Credit limit for the new store", type: "drd" },
    { id: "limit", name: "Credit limit for the new store", type: "decisionTable" },
  ];
  return {
    views: () => views,
    activeView: () => views[1],
    openView: async () => true,
    onViewsChanged: () => () => {},
  };
}

/** the local template's #app in a frame of the panel's size, the real chrome on it as the side panel reports it */
function localFrame(
  width: number,
  safe: { left?: number; right?: number },
): { app: HTMLElement; chrome: WidgetChrome } {
  const host = document.createElement("div");
  host.style.cssText = `position: relative; width: ${width}px; height: ${H}px`;
  const app = new DOMParser().parseFromString(localSkeleton, "text/html").getElementById("app")!;
  host.append(document.adoptNode(app));
  document.body.append(host);
  frames.push(host);
  const fakeApp = {
    addEventListener() {},
    getHostContext: () => ({
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      safeAreaInsets: safe,
    }),
    getHostCapabilities: () => ({}),
    requestDisplayMode: async () => ({ mode: "fullscreen" }),
    sendSizeChanged: async () => ({}),
    openLink: async () => ({ isError: false }),
  };
  const chrome = mountChrome({ app: fakeApp as never, noun: "model", readonly: false, local: true, actions: idle });
  chrome.connected();
  return { app, chrome };
}

const settle = (): Promise<void> =>
  new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));

for (const W of WIDTHS) {
  for (const safe of SAFE) {
    for (const local of LOCAL) {
      test(`designIQ local, ${local.kind}, side panel ${W} px, safe area ${JSON.stringify(safe)}: the corners, the menu and the popover keep between the insets`, async () => {
        const { app, chrome } = localFrame(W, safe);
        // what the composition does as the engine mounts and its model lands
        chrome.setNotation(local.notation);
        chrome.setDocument({ repo: "models@1a2b3c4d", path: local.path });
        chrome.setSync({ kind: "saved", mode: "autosave-local" });
        if (local.kind === "bpmn") {
          chrome.setModeChip({
            label: "Workshop",
            title: "Workshop mode",
            isOn: () => false,
            toggle() {},
            onChanged: () => () => {},
          });
        }
        if (local.kind === "dmn") {
          chrome.setViewSwitch(decisionViews());
          const checks = chrome.registerPanel({
            id: "checks",
            panel: app.querySelector<HTMLElement>("#checks")!,
            toggle: app.querySelector<HTMLButtonElement>("#checks-toggle")!,
            heading: app.querySelector<HTMLElement>("#checks-h")!,
          });
          checks.setAvailable(true);
          checks.setBadge({ verdict: { text: "12/12", tone: "ok" }, ariaLabel: "Checks, 12 of 12 pass" });
        }
        chrome.refresh();
        await settle();
        expect(app.dataset.kind).toBe(local.kind);
        expect(app.dataset.display).toBe("fullscreen");

        const inset = insetsFor("fullscreen", safe);
        const left = app.getBoundingClientRect().left + inset.left;
        const right = app.getBoundingClientRect().left + W - inset.right;
        const tl = app.querySelector<HTMLElement>("#tl")!;
        const tr = app.querySelector<HTMLElement>("#tr")!;
        expect(app.querySelector<HTMLElement>("#fullscreen")!.hidden, "the chrome offers Exit fullscreen").toBe(false);
        expect(app.querySelector<HTMLElement>("#checks-toggle")!.hidden, "the Checks toggle on DMN only").toBe(
          local.kind !== "dmn",
        );
        expect(app.querySelector("#mode-slot [role='switch']") !== null, "the Workshop chip on BPMN only").toBe(
          local.kind === "bpmn",
        );
        expect(app.querySelector("#mode-slot [role='group']") !== null, "the view switch on DMN only").toBe(
          local.kind === "dmn",
        );
        for (const cluster of [tl, tr]) {
          between(cluster, left, right);
          // what the measured degrade drops (an empty slot, fullscreen from step 8) has no box: the menu holds it
          for (const child of cluster.children) if (child.getClientRects().length > 0) between(child, left, right);
        }
        expect(tl.getBoundingClientRect().right, "the TL cluster ends before the TR cluster").toBeLessThanOrEqual(
          tr.getBoundingClientRect().left + 0.5,
        );

        app.querySelector<HTMLButtonElement>("#menu-trigger")!.click();
        const menu = app.querySelector<HTMLElement>("#menu")!;
        expect(menu.hidden, "the menu opens").toBe(false);
        // Open…, New …, Back, Reload and Fullscreen at least; DMN's views and Checks, BPMN's Workshop beside them
        expect(menu.querySelectorAll(".mi").length, "the menu holds its items").toBeGreaterThanOrEqual(5);
        between(menu, left, right);
        expect(menu.scrollWidth, "nothing in the menu scrolls sideways").toBeLessThanOrEqual(menu.clientWidth);
        for (const item of menu.querySelectorAll(".mi, .menu-head")) between(item, left, right);
        app.querySelector<HTMLButtonElement>("#menu-trigger")!.click();

        const popover = app.querySelector<HTMLElement>("#sync-popover")!;
        popover.innerHTML = "<h3>Saved</h3><p>Every change is in the file on your computer.</p>";
        popover.hidden = false;
        between(popover, left, right);
      });
    }
  }
}
