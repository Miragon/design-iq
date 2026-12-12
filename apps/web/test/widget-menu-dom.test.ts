/**
 * The widget menu (src/mcp-app/chrome/menu.ts) with a Miragon renderer's
 * own entries, under jsdom: the header names the document's title, a radio
 * group sits under its heading in a named group, a checkbox keeps its
 * check's room while unchecked, an entry without an icon keeps the icon
 * column, a dialog entry says so, and activating an entry reaches the
 * shell — a toggle with the menu open, a dialog after the menu closed and
 * gave the focus to the trigger. And designIQ local's Back in a whole local
 * chrome (shell.ts mountChrome on the real skeleton): the keys reach it and
 * run it, and the focus goes back to the menu button.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { MenuContext, MenuItemId, ModelerMenu } from "../src/mcp-app/core/menu-model.ts";
import { closeDom, host } from "./renderer-dom.ts";
import { idleActions, page } from "./widget-page.ts";

after(closeDom);

test("a renderer's entries in the open menu: headings, groups, checks, icons and what activating them does", async () => {
  const { mountMenu } = await import("../src/mcp-app/chrome/menu.ts");
  const { runModelerItem } = await import("../src/mcp-app/core/menu-model.ts");
  const root = host();
  const trigger = document.createElement("button");
  const name = document.createElement("span");
  const menu = document.createElement("div");
  menu.hidden = true;
  root.append(trigger, name, menu);

  let level = "design";
  let captions = false;
  const opened: string[] = [];
  const modeler: ModelerMenu = {
    model: [
      {
        kind: "radio",
        id: "level",
        label: "Level",
        options: [
          { value: "big-picture", label: "Big picture" },
          { value: "design", label: "Software design" },
        ],
        value: () => level,
        onSelect: (value) => void (level = value),
      },
      {
        kind: "checkbox",
        id: "type-captions",
        label: "Type captions",
        checked: () => captions,
        onToggle: (c) => void (captions = c),
      },
    ],
    export: [
      {
        kind: "action",
        id: "export-svg",
        label: "Export as SVG",
        icon: "file-code-corner",
        onSelect: () => opened.push("svg"),
      },
    ],
    help: [
      {
        kind: "dialog",
        id: "keyboard-shortcuts",
        label: "Keyboard shortcuts…",
        icon: "keyboard",
        onSelect: () => opened.push("shortcuts"),
      },
    ],
  };
  const context: MenuContext = {
    kind: "miragon",
    editable: true,
    live: true,
    dirty: false,
    saving: false,
    paused: false,
    inactive: false,
    viewport: false,
    fullscreenOffered: false,
    displayMode: "inline",
    deepLink: false,
    modeler,
  };
  const selected: MenuItemId[] = [];
  const chrome = mountMenu({
    els: { trigger, docName: name, menu },
    notation: "event-storming",
    context: () => context,
    displayName: () => "Checkout",
    onSelect: (id) => {
      selected.push(id);
      runModelerItem(modeler, id);
    },
  });
  chrome.setDocument({ repo: "Miragon/design-iq", path: "processes/checkout.storm" });
  trigger.click();
  assert.equal(chrome.isOpen(), true);
  assert.match(
    menu.querySelector(".menu-head")!.textContent!,
    /Checkout · Event Storming/,
    "the document's title names it",
  );

  const group = menu.querySelector<HTMLElement>('.mi-group[role="group"]')!;
  assert.equal(group.getAttribute("aria-label"), "Level");
  assert.deepEqual(
    [group.querySelector(".mi-heading")?.textContent, group.querySelector(".mi-heading")?.getAttribute("aria-hidden")],
    ["Level", "true"],
    "a heading the group's name already speaks",
  );
  assert.deepEqual(
    [...group.querySelectorAll<HTMLElement>(".mi")].map((b) => [
      b.getAttribute("role"),
      b.textContent,
      b.getAttribute("aria-checked"),
    ]),
    [
      ["menuitemradio", "Big picture", "false"],
      ["menuitemradio", "Software design", "true"],
    ],
  );
  const captionsItem = menu.querySelector<HTMLElement>('[data-key="modeler:type-captions"]')!;
  assert.equal(captionsItem.parentElement, menu, "the checkbox after the group, not in it");
  assert.ok(captionsItem.querySelector(".icon-gap"), "no icon: the column stays");
  assert.ok(captionsItem.querySelector(".icon.tick.off"), "unchecked: the check keeps its room, hidden");
  assert.equal(menu.querySelector('[data-key="modeler:keyboard-shortcuts"]')!.getAttribute("aria-haspopup"), "dialog");
  assert.ok(menu.querySelector('[data-key="modeler:export-svg"] svg.icon'), "the guide's icon");

  // a radio option and the checkbox toggle and keep the menu open, re-read
  menu.querySelector<HTMLButtonElement>('[data-key="modeler:level:big-picture"]')!.click();
  assert.equal(level, "big-picture");
  assert.equal(chrome.isOpen(), true);
  assert.equal(menu.querySelector('[data-key="modeler:level:big-picture"]')!.getAttribute("aria-checked"), "true");
  menu.querySelector<HTMLButtonElement>('[data-key="modeler:type-captions"]')!.click();
  assert.equal(captions, true);
  assert.ok(menu.querySelector('[data-key="modeler:type-captions"] .icon.tick:not(.off)'));

  // a dialog entry: the menu closes and the trigger holds the focus first
  menu.querySelector<HTMLButtonElement>('[data-key="modeler:keyboard-shortcuts"]')!.click();
  assert.equal(chrome.isOpen(), false);
  assert.equal(document.activeElement, trigger);
  assert.deepEqual(opened, ["shortcuts"]);
  assert.deepEqual(selected, ["modeler:level:big-picture", "modeler:type-captions", "modeler:keyboard-shortcuts"]);
});

/** a local bpmn widget's whole chrome on the real skeleton; `previous`: the model Back goes to */
async function localChrome(previous: string | undefined, chosen: string[]) {
  const p = page("bpmn");
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome = mountChrome({
    app: p.app as never,
    notation: "bpmn",
    noun: "model",
    readonly: false,
    local: true,
    actions: idleActions({
      models: {
        open: () => void chosen.push("open"),
        create: () => void chosen.push("create"),
        back: () => void chosen.push("back"),
        previous: () => previous,
      },
    }),
  });
  chrome.setDocument({ repo: "models@1a2b3c4d", path: "processes/billing.bpmn" });
  chrome.setSync({ kind: "saved", mode: "autosave-local" });
  const item = (key: string) => p.document.querySelector<HTMLElement>(`#menu [data-key="${key}"]`);
  const press = (target: Element, key: string): Event => {
    const event = new p.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  return {
    ...p,
    trigger: p.document.getElementById("menu-trigger")!,
    menu: p.document.getElementById("menu")!,
    item,
    press,
  };
}

test("type-ahead b reaches Back; the menu leaves Enter to the button, whose click runs it; focus returns to the menu button", async () => {
  const chosen: string[] = [];
  const w = await localChrome("processes/order-to-cash.bpmn", chosen);
  w.trigger.click();
  assert.equal(w.document.activeElement, w.item("open-model"), "the menu opens on Open…");
  assert.deepEqual(
    [...w.menu.querySelectorAll<HTMLElement>(".mi")].slice(0, 3).map((b) => b.textContent),
    ["Open…", "New process…", "Back to order-to-cash"],
  );
  w.press(w.document.activeElement!, "b");
  const back = w.item("back")!;
  assert.equal(w.document.activeElement, back, "b: the next item starting with it");
  assert.equal(back.title, "processes/order-to-cash.bpmn", "the path it goes to");
  assert.ok(back.querySelector("svg.icon"), "arrow-left");
  assert.equal(back.getAttribute("aria-haspopup"), null, "it opens no dialog");
  // the menu leaves Enter to the button, whose default action is a click: a browser makes it, this DOM does not,
  // so the test clicks
  assert.equal(w.press(back, "Enter").defaultPrevented, false);
  back.click();
  assert.deepEqual(chosen, ["back"]);
  assert.equal(w.menu.hidden, true, "the menu closed");
  assert.equal(w.document.activeElement, w.trigger, "the focus is back on the menu button");
  w.close();
});

test("nothing before: Back shows disabled with its hint, the type-ahead passes over it and a click runs nothing", async () => {
  const chosen: string[] = [];
  const w = await localChrome(undefined, chosen);
  w.trigger.click();
  const back = w.item("back")!;
  assert.equal(back.getAttribute("aria-disabled"), "true");
  assert.equal(back.querySelector(".label")?.textContent, "Back");
  assert.equal(back.querySelector(".hint")?.textContent, "No earlier model in this modeler");
  assert.equal(back.title, "No earlier model in this modeler");
  w.press(w.document.activeElement!, "b");
  assert.notEqual(w.document.activeElement, back);
  back.click();
  assert.deepEqual(chosen, []);
  assert.equal(w.menu.hidden, false, "the menu stays open");
  w.close();
});
