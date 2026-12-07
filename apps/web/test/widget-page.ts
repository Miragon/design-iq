/**
 * One widget page under jsdom for the DOM suites that compose the whole
 * chrome (shell.ts mountChrome): the skeleton's body (mcp-app*.html without
 * its scripts), the globals the chrome reads, and a host App that records
 * the links it opened. Import test/renderer-dom.ts first: it resolves the
 * "@/" alias the chrome's modules import through.
 */
import { readFileSync } from "node:fs";

import { JSDOM } from "jsdom";

import type { ChromeActions } from "../src/mcp-app/chrome/contracts.ts";

export const ENTRIES = { miragon: "mcp-app-miragon.html", bpmn: "mcp-app.html", dmn: "mcp-app-dmn.html" } as const;

export function page(kind: keyof typeof ENTRIES, platform?: string) {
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
    "HTMLInputElement",
    "Element",
    "Node",
    "KeyboardEvent",
    "MouseEvent",
    "Event",
    "SubmitEvent",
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

/** the chrome actions of a widget whose lifecycle is out of the picture: no-ops, a clean editable canvas */
export function idleActions(overrides: Partial<ChromeActions> = {}): ChromeActions {
  return {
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
    ...overrides,
  };
}
