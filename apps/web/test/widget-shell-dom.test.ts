/**
 * The widget chrome as shell.ts composes it (mountChrome), under jsdom on the
 * real skeletons (mcp-app-miragon.html, mcp-app.html): what only the
 * composition decides. Every widget binds the zoom keys and ⇧1 to the view
 * on its whole document, keeps them off behind a state card and names them
 * on the zoom buttons, the tooltip's chip and aria-keyshortcuts alike, for
 * the US and the German layout; the bpmn widget also hands the same keys to
 * its engine for its canvas (WidgetChrome.canvasKeys). The menu's Legend
 * toggles the registered panel, and a renderer's web link in the canvas
 * goes through the host instead of the sandbox's blocked new window.
 * designIQ local's one widget mounts a chrome without a notation, and each
 * engine it mounts names its own (WidgetChrome.setNotation): #app[data-kind],
 * the layout, the menu's header and New <noun>…, the empty card and the
 * state cards follow it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";

import { ariaKeyShortcutsFromLabel } from "@miragon/modeler-shell/core";
import { JSDOM } from "jsdom";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { ViewControls } from "../src/mcp-app/core/engine.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";

after(closeDom);

const ENTRIES = { miragon: "mcp-app-miragon.html", bpmn: "mcp-app.html" } as const;

/** one widget page: the skeleton's body, the globals the chrome reads, a host that records */
function page(kind: keyof typeof ENTRIES, platform?: string) {
  const html = readFileSync(new URL(`../${ENTRIES[kind]}`, import.meta.url), "utf8").replace(
    /<script[\s\S]*?<\/script>/g,
    "",
  );
  const dom = new JSDOM(html, { url: "http://localhost/", pretendToBeVisual: true });
  const { window } = dom;
  if (platform) Object.defineProperty(window.navigator, "platform", { value: platform, configurable: true });
  const globals = globalThis as Record<string, unknown>;
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "KeyboardEvent",
    "MouseEvent",
    "Event",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ]) {
    Object.defineProperty(globals, key, {
      value: (window as unknown as Record<string, unknown>)[key],
      configurable: true,
      writable: true,
    });
  }
  globals.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  const links: string[] = [];
  const app = {
    addEventListener() {},
    getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
    getHostCapabilities: () => ({ openLinks: {} }),
    requestDisplayMode: async () => ({ mode: "inline" }),
    sendSizeChanged: async () => ({}),
    openLink: async ({ url }: { url: string }) => {
      links.push(url);
      return { isError: false };
    },
  };
  return { window, document: window.document, app, links, close: () => window.close() };
}

async function chromeOf(kind: keyof typeof ENTRIES, platform?: string) {
  const p = page(kind, platform);
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    notation: kind === "miragon" ? "context-map" : "bpmn",
    noun: "model",
    readonly: false,
    actions: {
      save() {},
      reload() {},
      flushNow: async () => {},
      openInDesignIQ() {},
      deepLink: () => false,
      retry() {},
      askAssistant() {},
      state: () => ({ dirty: false, live: true, saving: false, paused: false, inactive: false, editable: true }),
      displayName: () => undefined,
      modelerMenu: () => undefined,
    },
  });
  const zoomed: string[] = [];
  const view: ViewControls = {
    hasViewport: () => true,
    fit: () => void zoomed.push("fit"),
    stepZoom: (direction) => void zoomed.push(direction > 0 ? "in" : "out"),
    zoomTo: (level) => void zoomed.push(`to ${level}`),
    level: () => 1,
    isTouched: () => false,
    onChange: () => () => {},
  };
  chrome.setDocument({ repo: "r", path: "processes/conference.cm.json" });
  chrome.setZoom(view);
  chrome.setSync({ kind: "live" } as never);
  const press = (key: string, code: string, mods: Partial<KeyboardEventInit>): boolean => {
    const event = new p.window.KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods });
    p.document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const zoomNames = (): Array<[string, string | null]> =>
    ["zoom-out", "zoom-pct", "zoom-in", "zoom-fit"].map((id) => {
      const button = p.document.getElementById(id)!;
      return [button.title, button.getAttribute("aria-keyshortcuts")];
    });
  return { ...p, chrome, zoomed, press, zoomNames };
}

const chipOf = (title: string): string => /\(([^()]+)\)$/.exec(title)?.[1] ?? "";

/** guide §5.6: aria-keyshortcuts names the keys that type the chip's character
 *  on the US and the German layout, so the tooltip's chip, read the shell's
 *  way, and the button's aria-keyshortcuts must agree */
function assertChipsNameTheirKeys(names: Array<[string, string | null]>): void {
  for (const [title, keys] of names) assert.equal(ariaKeyShortcutsFromLabel(chipOf(title)), keys, title);
}

for (const kind of ["miragon", "bpmn"] as const) {
  test(`a ${kind} widget: the zoom keys run the view on the whole document, a state card leaves them to the browser, the buttons name them`, async () => {
    const w = await chromeOf(kind);
    assert.equal(w.press("=", "Equal", { ctrlKey: true }), true, "the page does not zoom");
    assert.equal(w.press("-", "Minus", { ctrlKey: true }), true);
    assert.equal(w.press("0", "Digit0", { ctrlKey: true }), true);
    assert.deepEqual(w.zoomed, ["in", "out", "to 1"]);

    w.chrome.showState({ kind: "read-failed", error: "gone" });
    assert.equal(w.press("=", "Equal", { ctrlKey: true }), false, "a state card hides the diagram");
    assert.deepEqual(w.zoomed, ["in", "out", "to 1"]);

    assert.deepEqual(
      w.zoomNames(),
      [
        ["Zoom out (Ctrl+Minus)", "Control+-"],
        ["Zoom to 100% (Ctrl+0)", "Control+0"],
        ["Zoom in (Ctrl+Plus)", "Control+= Control+Plus"],
        ["Fit to view (Shift+1)", "Shift+1"],
      ],
      "jsdom's navigator is no Mac: the Ctrl names",
    );
    assertChipsNameTheirKeys(w.zoomNames());
    assert.equal(w.document.getElementById("zoom-fit")!.getAttribute("aria-label"), "Fit to view");
    w.close();
  });

  test(`a ${kind} widget on a Mac: the zoom buttons name ⌘ and Meta, each chip the keys of the US and the German layout`, async () => {
    const w = await chromeOf(kind, "MacIntel");
    assert.deepEqual(w.zoomNames(), [
      ["Zoom out (⌘−)", "Meta+-"],
      ["Zoom to 100% (⌘0)", "Meta+0"],
      ["Zoom in (⌘+)", "Meta+= Meta+Plus"],
      ["Fit to view (⇧1)", "Shift+1"],
    ]);
    assertChipsNameTheirKeys(w.zoomNames());
    w.close();
  });
}

test("the bpmn widget: its engine gets the chrome's keys for the canvas, off behind a state card", async () => {
  const w = await chromeOf("bpmn");
  const keys = w.chrome.canvasKeys;
  assert.equal(keys.viewport(), true);
  for (const key of ["zoomIn", "zoomOut", "zoomToActual", "fit"] as const) keys.run(key);
  assert.deepEqual(w.zoomed, ["in", "out", "to 1", "fit"], "the engine's canvas runs them as the zoom group does");
  w.chrome.showState({ kind: "read-failed", error: "gone" });
  assert.equal(keys.viewport(), false, "a state card hides the diagram: the browser keeps them");
  w.close();
});

test("the menu's Legend toggles the registered panel; a renderer's web link in the canvas opens through the host", async () => {
  const w = await chromeOf("miragon");
  const { mountLegend } = await import("../src/mcp-app/legend.ts");
  const legend = mountLegend(w.chrome, (body) => {
    body.textContent = "Core domain";
    return () => {};
  });
  legend.onDocument?.({ repo: "r", path: "processes/conference.cm.json" }, { repo: "r" });
  const panel = w.document.getElementById("legend")!;
  const legendItem = () => w.document.querySelector<HTMLElement>('#menu [data-key="legend"]');
  w.document.getElementById("menu-trigger")!.click();
  assert.ok(legendItem(), "the Model group lists the Legend");
  assert.equal(legendItem()!.getAttribute("aria-checked"), "false");
  assert.ok(
    legendItem()!.firstElementChild!.classList.contains("icon-gap"),
    "no icon, as the guide's Model entries go",
  );
  legendItem()!.click();
  assert.equal(panel.hidden, false, "selecting it opens the panel");
  w.document.getElementById("menu-trigger")!.click();
  assert.equal(legendItem()!.getAttribute("aria-checked"), "true");
  legendItem()!.click();
  assert.equal(panel.hidden, true, "and again closes it");

  const link = w.document.createElement("a");
  link.href = "https://learnwardleymapping.com/landscape/";
  link.target = "_blank";
  link.textContent = "Learn Wardley Mapping";
  w.document.getElementById("canvas")!.append(link);
  const click = new w.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true, "no new window the sandbox would block");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(w.links, ["https://learnwardleymapping.com/landscape/"], "the host opens it");
  legend.destroy();
  w.close();
});

test("externalLinkOf: a primary click on a web link, nothing else", async () => {
  const { externalLinkOf } = await import("../src/mcp-app/chrome/links.ts");
  const p = page("miragon");
  const { document } = p;
  const MouseEvent = p.window.MouseEvent;
  const scope = document.getElementById("canvas")!;
  const link = document.createElement("a");
  link.href = "https://learnwardleymapping.com/landscape/";
  const label = document.createElement("span");
  link.append(label);
  const mail = document.createElement("a");
  mail.href = "mailto:someone@example.com";
  scope.append(link, mail);
  const click = (target: Element, init: MouseEventInit = {}): string | undefined => {
    let seen: string | undefined;
    scope.addEventListener("click", (event) => void (seen = externalLinkOf(event)), { once: true });
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
    return seen;
  };
  assert.equal(click(label), "https://learnwardleymapping.com/landscape/", "the link around the clicked text");
  assert.equal(click(link, { button: 1 }), undefined, "not a primary click");
  assert.equal(click(mail), undefined, "not a web address");
  assert.equal(click(scope), undefined, "no link");
  p.close();
});

/** designIQ local's one widget: a chrome without a notation, Open… and New… in its menu */
async function kitChromeOf() {
  const p = page("miragon");
  // the local template leaves data-kind to the engine on screen
  p.document.getElementById("app")!.removeAttribute("data-kind");
  const app = p.document.getElementById("app")!;
  Object.defineProperty(app, "clientWidth", { value: 1000, configurable: true });
  Object.defineProperty(app, "clientHeight", { value: 700, configurable: true });
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    noun: "model",
    readonly: false,
    local: true,
    actions: {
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
    },
  });
  const view: ViewControls = {
    hasViewport: () => true,
    fit: () => {},
    stepZoom: () => {},
    zoomTo: () => {},
    level: () => 1,
    isTouched: () => false,
    onChange: () => () => {},
    palette: { open() {}, close() {}, isOpen: () => true, size: () => ({ w: 48, h: 320 }) },
  };
  const menuOpen = (): { head: string; items: string[] } => {
    const trigger = p.document.getElementById("menu-trigger")!;
    if (p.document.getElementById("menu")!.hidden) trigger.click();
    const head = p.document.querySelector("#menu .menu-head")?.textContent ?? "";
    const items = [...p.document.querySelectorAll<HTMLElement>("#menu [data-key]")].map((i) => i.textContent ?? "");
    trigger.click();
    return { head, items };
  };
  const cardTitle = (): string => p.document.getElementById("state-title")?.textContent ?? "";
  return { ...p, chrome, view, menuOpen, cardTitle, app };
}

test("designIQ local's one widget: the chrome follows the notation each engine names", async () => {
  const w = await kitChromeOf();
  w.chrome.showState({ kind: "renderer-failed", error: "no renderer" });
  assert.equal(w.cardTitle(), "The designIQ modeler could not start", "no engine yet: the chrome names designIQ");
  w.chrome.showState(undefined);

  w.chrome.setNotation("wardley");
  assert.equal(w.app.dataset.kind, "miragon");
  assert.equal(w.chrome.kind, "miragon");
  w.chrome.setDocument({ repo: "r", path: "maps/tea.owm" });
  w.chrome.setZoom(w.view);
  w.chrome.setSync({ kind: "saved", mode: "autosave-local" });
  assert.match(w.app.dataset.palette ?? "", /^tier[12]$/, "a renderer's palette: top centre");
  let menu = w.menuOpen();
  assert.match(menu.head, /Wardley Map/);
  assert.ok(menu.items.includes("New Wardley Map…"), menu.items.join(" | "));

  // Open… a .bpmn in the same modeler: bpmn-js mounts, and everything names BPMN
  w.chrome.setNotation("bpmn");
  w.chrome.setDocument({ repo: "r", path: "processes/order.bpmn" });
  assert.equal(w.app.dataset.kind, "bpmn");
  assert.equal(w.chrome.kind, "bpmn");
  assert.equal(w.app.dataset.palette, "column", "laid out anew: bpmn-js' palette in the left column");
  menu = w.menuOpen();
  assert.match(menu.head, /BPMN 2\.0/);
  assert.doesNotMatch(menu.head, /Wardley/);
  assert.ok(menu.items.includes("New process…"), menu.items.join(" | "));

  w.chrome.showState({ kind: "renderer-failed", error: "no renderer" });
  assert.equal(w.cardTitle(), "The BPMN 2.0 modeler could not start", "the notation on screen");
  w.chrome.showState({ kind: "renderer-failed", notation: "value-chain", error: "no renderer" });
  assert.equal(w.cardTitle(), "The Value Chain modeler could not start", "the card's own notation first");
  w.chrome.showState(undefined);

  w.chrome.setNotation("dmn");
  assert.equal(w.app.dataset.kind, "dmn");
  w.chrome.setEmpty?.(true);
  const empty = w.document.querySelector(".empty-card")?.textContent ?? "";
  assert.match(empty, /This decision is empty/);
  assert.match(empty, /table head/, "the decision table's hint");
  w.close();
});

test("designIQ local's one widget: a web link in the canvas opens through the host whichever engine shows", async () => {
  const w = await kitChromeOf();
  w.chrome.setNotation("bpmn");
  const link = w.document.createElement("a");
  link.href = "https://bpmn.io";
  link.target = "_blank";
  w.document.getElementById("canvas")!.append(link);
  const click = new w.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(w.links, ["https://bpmn.io/"]);
  w.close();
});

test("a Live Host widget keeps the kind of its page: the bpmn widget leaves its canvas's links alone", async () => {
  const w = await chromeOf("bpmn");
  assert.equal(w.chrome.kind, "bpmn");
  assert.equal(w.document.getElementById("app")!.dataset.kind, "bpmn");
  const link = w.document.createElement("a");
  link.href = "https://bpmn.io";
  w.document.getElementById("canvas")!.append(link);
  const click = new w.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(click);
  assert.equal(click.defaultPrevented, false);
  w.close();
});

test("an engine that would not start: its card names the notation of the incoming model, not the one on screen", async () => {
  const w = await kitChromeOf();
  const { showLoadFailure } = await import("../src/mcp-app/shell.ts");
  const { LoadError } = await import("../src/mcp-app/core/lifecycle.ts");
  w.chrome.setNotation("dmn");
  showLoadFailure(
    w.chrome,
    new LoadError("engine", new Error("Failed to fetch dynamically imported module"), "wardley"),
  );
  assert.equal(w.app.dataset.state, "renderer-failed");
  assert.equal(w.cardTitle(), "The Wardley Map modeler could not start");
  assert.match(w.document.querySelector(".state-card .err")?.textContent ?? "", /Failed to fetch/);
  assert.deepEqual(
    [...w.document.querySelectorAll(".state-card .actions button")].map((b) => b.textContent),
    ["Try again"],
  );
  w.close();
});
