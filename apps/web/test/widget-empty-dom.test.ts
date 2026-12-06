/**
 * designIQ local's empty card in the widget, under jsdom on the real
 * skeletons (chrome/empty-card.ts through shell.ts): its copy per engine,
 * that it blocks nothing and speaks once, that it goes away, and that the
 * no-input state card still owns the screen as before.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";
import { type ENTRIES, idleActions, page } from "./widget-page.ts";

after(closeDom);

const NOTATION = { miragon: "event-storming", bpmn: "bpmn", dmn: "dmn" } as const;

async function chromeOf(kind: keyof typeof ENTRIES) {
  const p = page(kind);
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome: WidgetChrome = mountChrome({
    app: p.app as never,
    notation: NOTATION[kind],
    noun: kind === "bpmn" ? "model" : kind === "dmn" ? "decision" : "Event Storming board",
    readonly: false,
    local: true,
    actions: idleActions(),
  });
  chrome.setDocument({ repo: "models@1a2b3c4d", path: "boards/new.storm" });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const card = () => p.document.getElementById("empty-card");
  return { ...p, chrome, card };
}

test("the empty card names the model and how its engine adds the first element; it takes away nothing", async () => {
  for (const [kind, title, hint] of [
    ["bpmn", "This process is empty", "Click the start event to add the next step, or pick a shape from the palette."],
    [
      "dmn",
      "This decision is empty",
      "Name the input and the output in the table head, then click the + at the left of the table to add the first rule.",
    ],
    ["miragon", "This Event Storming board is empty", "Pick a tool from the palette to start."],
  ] as const) {
    const w = await chromeOf(kind);
    assert.equal(w.card(), null, "nothing before the lifecycle asks");
    w.chrome.setEmpty?.(true);
    const card = w.card()!;
    assert.equal(card.hidden, false, kind);
    assert.equal(card.querySelector(".t")?.textContent, title);
    assert.equal(card.querySelector(".hint")?.textContent, hint);
    assert.equal(card.querySelector("button, a, input, [tabindex]"), null, "nothing to click or tab to");
    assert.notEqual(w.chrome.els.canvas.inert, true, "the canvas stays live");
    assert.equal(w.document.getElementById("app")!.hasAttribute("data-state"), false, "no state card");
    assert.equal(w.document.getElementById("menu-trigger")!.hidden, false, "the menu stays");
    await new Promise((r) => setTimeout(r, 200));
    assert.match(w.document.getElementById("announce")!.textContent ?? "", new RegExp(`^${title}\\. `), "spoken once");
    w.chrome.setEmpty?.(false);
    assert.equal(card.hidden, true, "the first edit takes it away");
    w.close();
  }
});

test("the no-input state card still owns the screen over the empty card, with its own copy", async () => {
  const w = await chromeOf("miragon");
  w.chrome.setEmpty?.(true);
  w.chrome.showState({ kind: "no-input" });
  assert.equal(w.document.getElementById("app")!.hasAttribute("data-state"), true);
  assert.match(w.document.getElementById("state")!.textContent ?? "", /No model received/);
  assert.match(
    w.document.getElementById("state")!.textContent ?? "",
    /Ask the assistant to open the model again\./,
    "designIQ local's help line",
  );
  w.close();
});
