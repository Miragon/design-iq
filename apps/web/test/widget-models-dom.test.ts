/**
 * designIQ local's "Open…" and "New <noun>…" in the widget, under jsdom on
 * the real skeletons (docs/local-designiq-design.md "Widget changes" 9): the
 * two entries in the document menu of a local widget and in no Live Host
 * widget's, and what choosing them reaches.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { ChromeActions, WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";
import { type ENTRIES, idleActions, page } from "./widget-page.ts";

after(closeDom);

const NOTATION = { miragon: "wardley", bpmn: "bpmn", dmn: "dmn" } as const;

async function chromeOf(kind: keyof typeof ENTRIES, actions: Partial<ChromeActions>, o: { local?: boolean } = {}) {
  const p = page(kind);
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    notation: NOTATION[kind],
    noun: kind === "bpmn" ? "model" : kind === "dmn" ? "decision" : "Wardley Map",
    readonly: false,
    local: o.local ?? true,
    actions: idleActions(actions),
  });
  chrome.setDocument({ repo: "models@1a2b3c4d", path: "processes/one.owm" });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const trigger = p.document.getElementById("menu-trigger")!;
  const labels = (): string[] =>
    [...p.document.querySelectorAll<HTMLElement>("#menu .mi")].map((b) => b.textContent ?? "");
  const item = (key: string) => p.document.querySelector<HTMLElement>(`#menu [data-key="${key}"]`);
  return { ...p, chrome, trigger, labels, item };
}

test("a local widget's menu opens with Open… and New <noun>…; choosing one reaches the composition", async () => {
  for (const [kind, noun] of [
    ["miragon", "Wardley Map"],
    ["bpmn", "process"],
    ["dmn", "decision"],
  ] as const) {
    const chosen: string[] = [];
    const w = await chromeOf(kind, {
      models: { open: () => void chosen.push("open"), create: () => void chosen.push("create") },
    });
    w.trigger.click();
    assert.deepEqual(w.labels().slice(0, 2), ["Open…", `New ${noun}…`], kind);
    assert.equal(w.item("open-model")!.getAttribute("aria-haspopup"), "dialog", "it opens the picker");
    w.item("open-model")!.click();
    w.trigger.click();
    w.item("new-model")!.click();
    assert.deepEqual(chosen, ["open", "create"], kind);
    w.close();
  }
});

test("the Live Host's widgets: no Open… and no New … in the menu", async () => {
  for (const kind of ["miragon", "bpmn", "dmn"] as const) {
    const w = await chromeOf(kind, {}, { local: false });
    w.trigger.click();
    assert.equal(w.item("open-model"), null, kind);
    assert.equal(w.item("new-model"), null, kind);
    assert.ok(!w.labels().some((l) => /^(Open…|New )/.test(l)), kind);
    w.close();
  }
});
