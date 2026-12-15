/**
 * The four widget templates in step: designIQ local's one widget
 * (mcp-app-local.html) is the skeleton every Live Host widget shares
 * (mcp-app.html, mcp-app-miragon.html) without the Todos card, which only
 * the Live Host carries, plus the Checks card of the decision widget
 * (mcp-app-dmn.html), which its DMN modeler mounts. The chrome finds every
 * control by its id (shell.ts els), so an id one template gains and another
 * lacks is a control that never shows there, with a green build. Each
 * element is compared by its tag and attributes; `#app` carries no
 * `data-kind` in the local template, the chrome sets it per engine
 * (shell.ts setNotation). The boot marker the servers replace is in each
 * template exactly once, in the head (designIQ local replaces the first).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { JSDOM } from "jsdom";

const read = (file: string): Document =>
  new JSDOM(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).window.document;

const LOCAL = read("mcp-app-local.html");
const BPMN = read("mcp-app.html");
const DMN = read("mcp-app-dmn.html");
const MIRAGON = read("mcp-app-miragon.html");

const idsOf = (doc: Document): string[] => [...doc.querySelectorAll("[id]")].map((el) => el.id);
/** the Todos card and its toggle: the Live Host's only */
const isTodo = (id: string): boolean => /^todos?(-|$)/.test(id);

/** an element's tag and its attributes, sorted: what the chrome and the sheets read of it */
function startTag(el: Element): string {
  const attrs = [...el.attributes].map((a) => `${a.name}="${a.value}"`).sort();
  return [el.tagName.toLowerCase(), ...attrs].join(" ");
}

test("the local template holds every control of the Live Host widgets but the Todos card, as they hold it", () => {
  const local = new Set(idsOf(LOCAL));
  for (const [name, doc] of [
    ["mcp-app.html", BPMN],
    ["mcp-app-miragon.html", MIRAGON],
  ] as const) {
    for (const id of idsOf(doc).filter((i) => !isTodo(i))) {
      assert.ok(local.has(id), `${name} #${id}`);
      if (id === "app") continue;
      assert.equal(startTag(LOCAL.getElementById(id)!), startTag(doc.getElementById(id)!), `${name} #${id}`);
    }
  }
});

test("the local template holds the decision widget's Checks card and its toggle, as it holds them", () => {
  const checks = idsOf(DMN).filter((id) => !idsOf(BPMN).includes(id));
  assert.deepEqual(checks.sort(), [
    "checks",
    "checks-cases",
    "checks-findings",
    "checks-h",
    "checks-scenario",
    "checks-toggle",
    "checks-verdict",
    "test-hide",
    "test-run",
  ]);
  for (const id of checks) {
    const el = LOCAL.getElementById(id);
    assert.ok(el, `#${id}`);
    assert.equal(startTag(el), startTag(DMN.getElementById(id)!), `#${id}`);
  }
});

test("the local template has no Todos card, and nothing the other templates lack", () => {
  const known = new Set([...idsOf(BPMN), ...idsOf(DMN), ...idsOf(MIRAGON)]);
  assert.deepEqual(
    idsOf(LOCAL).filter((id) => isTodo(id) || !known.has(id)),
    [],
  );
});

test("the local template's #app names no kind: the chrome sets it for the engine on screen", () => {
  const app = LOCAL.getElementById("app")!;
  assert.equal(app.getAttribute("data-kind"), null);
  for (const doc of [BPMN, DMN, MIRAGON]) assert.ok(doc.getElementById("app")!.getAttribute("data-kind"));
});

test("each template carries the boot marker once, in the head, and loads its own entry", () => {
  for (const [file, entry] of [
    ["mcp-app-local.html", "/src/mcp-app/local-main.ts"],
    ["mcp-app.html", "/src/mcp-app/main.ts"],
    ["mcp-app-dmn.html", "/src/mcp-app/dmn-main.ts"],
    ["mcp-app-miragon.html", "/src/mcp-app/miragon-main.ts"],
  ] as const) {
    const html = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.equal(html.split("__DESIGNIQ_BOOT__").length - 1, 1, file);
    const doc = read(file);
    assert.match(doc.head.textContent ?? "", /window\.DESIGNIQ_BOOT = "__DESIGNIQ_BOOT__";/, file);
    assert.deepEqual(
      [...doc.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
      [entry],
      file,
    );
  }
});

test("the local template's title names no notation until an engine shows", () => {
  assert.equal(LOCAL.title, "designIQ modeler");
});
