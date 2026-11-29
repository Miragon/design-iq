/**
 * The reload a tab offers after a deploy (src/lib/new-version.ts, review of
 * M67), with sonner's Toaster and the app's ReloadGuard rendered with React
 * under jsdom (test/component-dom.ts), over a stand-in editor that registers
 * what it holds (src/lib/unconfirmed-changes.ts).
 *
 * Right after a deploy the Live Host answers the version check (plain HTTP)
 * while the editor still reconnects: what was typed meanwhile is held in the
 * tab. The notice promised "Your changes are saved first", but its Reload went
 * ahead at once for changes held over a socket that is down, and the browser's
 * generic question was all that stood between them and the reload.
 *
 * - the notice says when the reload has changes to wait for, and follows them;
 * - Reload waits for held changes too, hurries the editor's reconnect, keeps
 *   saying it waits (sonner took a toast away once its action ran), and
 *   reloads once they reached the host;
 * - what is still not saved when the wait is over: the app's own question,
 *   Stay keeps the page and the offer, Reload anyway reloads and the browser
 *   does not ask a second time.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { Unconfirmed } from "../src/lib/unconfirmed-changes.ts";
import { closeDom } from "./component-dom.ts";

after(closeDom);

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { toast, Toaster } = await import("sonner");
const { ReloadGuard } = await import("../src/components/reload-guard.tsx");
const { reloading, startVersionWatch } = await import("../src/lib/new-version.ts");
const { editorChanges, guardUnload } = await import("../src/lib/unconfirmed-changes.ts");

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(10);
  }
}

// the page this tab runs, and a Live Host that serves another build since a deploy
const script = document.createElement("script");
script.type = "module";
script.src = "/assets/index-OLD.js";
document.head.append(script);
const realFetch = globalThis.fetch;
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ web: "/assets/index-NEW.js" }), {
    headers: { "content-type": "application/json" },
  })) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

/** how often the page reloaded (jsdom reloads nothing); a test waits no 20 s */
let reloads = 0;
reloading.reload = () => void reloads++;

/** the stand-in editor: what it holds, and how often the reload hurried its reconnect */
const editor = { holds: "held" as Unconfirmed, reconnects: 0 };
const source = editorChanges.register(
  () => editor.holds,
  () => void editor.reconnects++,
);
function hold(state: Unconfirmed): void {
  editor.holds = state;
  source.changed();
}

const element = document.createElement("div");
document.body.append(element);
const root = createRoot(element);
flushSync(() =>
  root.render([createElement(Toaster, { key: "toaster" }), createElement(ReloadGuard, { key: "guard" })]),
);
after(() => {
  root.unmount();
  element.remove();
  toast.dismiss();
});

const notice = () =>
  toast.getToasts().find((t) => "id" in t && t.id === "designiq-new-version") as
    { title?: unknown; description?: unknown; type?: unknown } | undefined;
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]");
const named = (name: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === name);
/** the button once React rendered it (the Toaster renders a toast after its state changed) */
async function button(name: string): Promise<HTMLElement> {
  await until(`a button named ${name}`, () => named(name) !== undefined);
  return named(name)!;
}
/** what the tab's unload guard does now: true when the browser would ask */
function browserAsks(): boolean {
  // a jsdom target: the page's Event is jsdom's (test/component-dom.ts)
  const target = document.createElement("span");
  const off = guardUnload(target, editorChanges);
  const event = new Event("beforeunload", { cancelable: true });
  target.dispatchEvent(event);
  off();
  return event.defaultPrevented;
}

test("the notice says when the reload has changes to wait for, and follows them", async () => {
  // the editor reconnects after the deploy: what was typed meanwhile is held in the tab
  startVersionWatch();
  await until("the notice", () => notice() !== undefined);
  assert.equal(notice()?.title, "A new version of designIQ is available");
  assert.doesNotMatch(String(notice()?.description), /saved first/, "no promise the reload cannot keep at once");
  assert.match(String(notice()?.description), /have not reached the Live Host yet: the reload waits for them/);
  hold("none");
  await until("the notice reworded", () => /saved first/.test(String(notice()?.description)));
  hold("sending");
  await settle();
  assert.match(String(notice()?.description), /saved first/, "changes on their way: the reload waits a moment");
  hold("held");
  await until("the notice reworded again", () => /waits for them/.test(String(notice()?.description)));
});

test("Reload waits for the changes held while the socket is down, hurries the reconnect, then reloads", async () => {
  // long enough to outlast a slow machine: the changes arrive within it
  reloading.waitMs = 5000;
  (await button("Reload")).click();
  await settle();
  assert.equal(reloads, 0, "not while the changes are held");
  assert.equal(editor.reconnects, 1, "the editor's reconnect is hurried: the host answered");
  assert.equal(notice()?.title, "Reloading once your changes are saved");
  // sonner takes a toast away once its action ran (200 ms later): the wait must stay in view
  await settle(300);
  assert.equal(notice()?.title, "Reloading once your changes are saved", "the wait stays in view");
  hold("none");
  await until("the reload", () => reloads === 1);
  assert.equal(dialog(), null, "saved: nothing to ask");
});

test("still not saved when the wait is over: the app asks; Stay keeps the page, Reload anyway reloads once", async () => {
  reloading.waitMs = 300;
  hold("held");
  // the browser stayed on the page (it asked, the person stayed): the offer comes back
  await until("the offer back", () => notice()?.title === "A new version of designIQ is available");
  const before = reloads;
  (await button("Reload")).click();
  await until("the question", () => dialog() !== null);
  assert.match(dialog()!.textContent ?? "", /Reload with unsaved changes\?/);
  assert.match(dialog()!.textContent ?? "", /If you reload now, they are lost\./);
  assert.equal(document.activeElement?.textContent, "Stay", "it opens on Stay");
  assert.equal(reloads, before, "no reload while it asks");
  (await button("Stay")).click();
  await until("the question gone", () => dialog() === null);
  await until("the offer back after Stay", () => notice()?.title === "A new version of designIQ is available");
  assert.equal(reloads, before, "Stay: no reload");
  assert.equal(browserAsks(), true, "the changes are still guarded");

  (await button("Reload")).click();
  await until("the question again", () => dialog() !== null);
  (await button("Reload anyway")).click();
  await until("the reload", () => reloads === before + 1);
  assert.equal(dialog(), null);
  assert.equal(browserAsks(), false, "the person chose to drop them: the browser does not ask a second time");
});
