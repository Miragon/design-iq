/**
 * designIQ local's origin line in Chromium with the entry sheets (chrome/origin.ts,
 * core/layout.ts; docs/mcp-app-widget-chrome.md §3): the real chrome (shell.ts
 * mountChrome) of a BPMN and a Miragon widget in frames of the side panel's widths and
 * one wider, a palette in the canvas where the entry sheet puts the renderer's, and the
 * line naming a long file. It truncates, stays between the insets, starts above the
 * palette (the BPMN column and the Miragon tier-2 row; behind Tools in compact mode
 * once Tools is pressed), and Tab reaches it after the menu button, before the right
 * cluster.
 */
import "../../src/mcp-app/styles.css";
import "../../src/mcp-app/miragon-styles.css";

import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import bpmnSkeleton from "../../mcp-app.html?raw";
import miragonSkeleton from "../../mcp-app-miragon.html?raw";
import type { ChromeActions } from "../../src/mcp-app/chrome/contracts.ts";
import type { ViewControls } from "../../src/mcp-app/core/engine.ts";
import { mountChrome } from "../../src/mcp-app/shell.ts";

const REPO = "models@1a2b3c4d";
const LONG = `processes/${"a-process-with-a-name-that-is-much-longer-than-the-frame-".repeat(4)}2019`;
const WIDTHS = [320, 400, 560, 720];
const H = 600;

const KINDS = {
  bpmn: { skeleton: bpmnSkeleton, notation: "bpmn", noun: "model", ext: "bpmn", palette: { w: 94, h: 300 } },
  miragon: {
    skeleton: miragonSkeleton,
    notation: "wardley",
    noun: "Wardley Map",
    ext: "owm",
    palette: { w: 600, h: 44 },
  },
} as const;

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
  models: { open() {}, openAt() {}, create() {}, back() {}, previous: () => undefined },
};

const frames: HTMLElement[] = [];
afterEach(() => {
  for (const f of frames.splice(0)) f.remove();
});

const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** the view of an engine whose palette is `el`, sized as the renderer's own */
function viewWith(el: HTMLElement): ViewControls {
  let open = true;
  return {
    hasViewport: () => true,
    fit() {},
    stepZoom() {},
    zoomTo() {},
    level: () => 1,
    isTouched: () => false,
    onChange: () => () => {},
    palette: {
      open: () => void (open = true),
      close: () => void (open = false),
      isOpen: () => open,
      size: () => {
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height };
      },
    },
  };
}

async function mount(kind: keyof typeof KINDS, W: number) {
  const k = KINDS[kind];
  const host = document.createElement("div");
  host.style.cssText = `position: relative; width: ${W}px; height: ${H}px`;
  const app = new DOMParser().parseFromString(k.skeleton, "text/html").getElementById("app")!;
  host.append(document.adoptNode(app));
  document.body.append(host);
  frames.push(host);
  const fakeApp = {
    addEventListener() {},
    getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
    getHostCapabilities: () => ({}),
    requestDisplayMode: async () => ({ mode: "inline" }),
    sendSizeChanged: async () => ({}),
    openLink: async () => ({ isError: false }),
  };
  const chrome = mountChrome({
    app: fakeApp as never,
    notation: k.notation,
    noun: k.noun,
    readonly: false,
    local: true,
    actions: idle,
  });
  chrome.setDocument({ repo: REPO, path: `processes/coffee.${k.ext}` });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const palette = document.createElement("div");
  palette.className = "djs-palette";
  palette.style.cssText = `position: absolute; width: ${k.palette.w}px; height: ${k.palette.h}px`;
  app.querySelector("#canvas")!.append(palette);
  chrome.setZoom(viewWith(palette));
  chrome.setOrigin({ file: `${LONG}.${k.ext}`, path: `${LONG}.${k.ext}`, onOpen() {} });
  await frame();
  return { app, chrome, palette };
}

for (const kind of ["bpmn", "miragon"] as const) {
  for (const W of WIDTHS) {
    test(`${kind} at ${W} px: the line truncates, stays in the frame, starts above the palette, and Tab reaches it after the menu button`, async () => {
      const { app, palette } = await mount(kind, W);
      const line = app.querySelector<HTMLElement>("#origin")!;
      const button = line.querySelector<HTMLButtonElement>("button")!;
      const text = button.querySelector<HTMLElement>(".origin-text")!;
      expect(line.hidden).toBe(false);
      expect(text.scrollWidth, "the long name truncates").toBeGreaterThan(text.clientWidth);

      const frameBox = app.getBoundingClientRect();
      const inset = 12;
      const box = button.getBoundingClientRect();
      expect(box.left, "from the left inset").toBeGreaterThanOrEqual(frameBox.left + inset - 0.5);
      expect(box.right, "up to the right inset").toBeLessThanOrEqual(frameBox.right - inset + 0.5);
      expect(box.height, "one .pb row").toBeCloseTo(28, 0);
      const trigger = app.querySelector<HTMLElement>("#menu-trigger")!.getBoundingClientRect();
      expect(box.top, "under the menu button").toBeGreaterThanOrEqual(trigger.bottom);

      if (app.dataset.palette === "tools") {
        app.querySelector<HTMLButtonElement>("#tools")!.click();
        await frame();
        expect(app.hasAttribute("data-palette-open"), "Tools shows the palette at its slot").toBe(true);
      } else {
        expect(app.dataset.palette).toBe(kind === "bpmn" ? "column" : "tier2");
      }
      expect(getComputedStyle(palette).display).not.toBe("none");
      expect(palette.getBoundingClientRect().top, "the palette starts below the line").toBeGreaterThanOrEqual(
        button.getBoundingClientRect().bottom,
      );

      // Tab: the menu button, what else the left cluster shows (Tools), then the line, before the right cluster
      app.querySelector<HTMLElement>("#menu-trigger")!.focus();
      const tr = app.querySelector<HTMLElement>("#tr")!;
      for (let i = 0; i < 3 && document.activeElement !== button; i++) {
        await userEvent.tab();
        expect(tr.contains(document.activeElement), "the right cluster comes after the line").toBe(false);
      }
      expect(document.activeElement).toBe(button);
    });
  }
}

test("the open menu takes the line's place: no strip above it and no end beside it to click, and the line is back once the menu closes", async () => {
  const { app } = await mount("bpmn", 600);
  const line = app.querySelector<HTMLElement>("#origin")!;
  const button = line.querySelector<HTMLButtonElement>("button")!;
  const menu = app.querySelector<HTMLElement>("#menu")!;
  app.querySelector<HTMLButtonElement>("#menu-trigger")!.click();
  await frame();
  expect(menu.hidden, "fixture: the menu is open").toBe(false);
  const lineBox = button.getBoundingClientRect();
  const menuBox = menu.getBoundingClientRect();
  expect(lineBox.right, "fixture: the long name runs past the menu").toBeGreaterThan(menuBox.right + 20);
  // the strip of the line above the menu's top, and its end right of the menu
  for (const [x, y] of [
    [lineBox.left + 40, lineBox.top + 2],
    [menuBox.right + 10, lineBox.top + 14],
  ] as const) {
    expect(button.contains(document.elementFromPoint(x, y)), `nothing of the line at ${x},${y}`).toBe(false);
  }
  app.querySelector<HTMLButtonElement>("#menu-trigger")!.click();
  await frame();
  expect(menu.hidden, "the trigger closes it again").toBe(true);
  expect(getComputedStyle(line).visibility, "the line is back").toBe("visible");
});
