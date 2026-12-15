/**
 * A widget engine's destroy leaves nothing on the page that outlives it (src/mcp-app/engines/),
 * in Chromium: designIQ local's one widget mounts an engine for every model it opens in place
 * and destroys the old one, so a listener an engine leaves behind on `document` or `window`
 * grows with every switch.
 *
 * The DMN engine with a decision table open: dmn-js's destroy runs table-js's Table.destroy,
 * which never unmounts the table's inferno root, so dmn-js-shared's InputSelect kept its
 * `mousedown` and `focusin` listeners on `document` once per mount. The engine clears every
 * decision-table viewer before it destroys dmn-js, which unmounts that root. A rule's cell the user
 * clicked holds dmn-js-shared's FEEL editor, a CodeMirror view whose component never destroys it
 * on unmount, so its `document` and `window` listeners stayed once per mount too: the engine
 * destroys the CodeMirror views in its container first. What stays is one-time: inferno's
 * delegated listeners, added by the first dmn-js mount of the page.
 */
import "../../src/mcp-app/dmn-styles.css";

import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import { mountDmnEngine } from "../../src/mcp-app/engines/dmn.ts";

const CASE_MS = 60_000;

/** a decision table of one rule, without DMNDI */
const ONE_RULE = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="Teardown" namespace="x">
  <decision id="dec" name="Decision">
    <decisionTable id="dt">
      <input id="i1" label="A"><inputExpression id="ie1" typeRef="string"><text>a</text></inputExpression></input>
      <output id="o1" name="r" typeRef="string"/>
      <rule id="r1"><inputEntry id="e1"><text>"x"</text></inputEntry><outputEntry id="oe1"><text>"y"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>
`;

type Target = "document" | "window";

/**
 * The listeners added to `document` and `window` while it runs and not removed since, by target and type: each
 * target's own addEventListener and removeEventListener are wrapped (dmn-js, inferno and table-js call them on the
 * object itself, never a reference taken before)
 */
function listenerCensus() {
  const live = new Map<string, { target: Target; type: string }>();
  const ids = new WeakMap<object, number>();
  let next = 0;
  const idOf = (fn: unknown): number => {
    if (typeof fn !== "function" && (typeof fn !== "object" || fn === null)) return -1;
    let id = ids.get(fn as object);
    if (id === undefined) ids.set(fn as object, (id = next++));
    return id;
  };
  const captureOf = (opts: unknown): boolean =>
    typeof opts === "boolean" ? opts : (opts as { capture?: boolean } | undefined)?.capture === true;
  const restores: Array<() => void> = [];
  for (const [name, target] of [
    ["document", document],
    ["window", window],
  ] as const) {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    target.addEventListener = function (this: EventTarget, type: string, fn: unknown, opts?: unknown) {
      live.set(`${name} ${type} ${idOf(fn)} ${captureOf(opts)}`, { target: name, type });
      return add.call(this, type, fn as EventListener, opts as AddEventListenerOptions);
    } as typeof add;
    target.removeEventListener = function (this: EventTarget, type: string, fn: unknown, opts?: unknown) {
      live.delete(`${name} ${type} ${idOf(fn)} ${captureOf(opts)}`);
      return remove.call(this, type, fn as EventListener, opts as EventListenerOptions);
    } as typeof remove;
    restores.push(() => {
      delete (target as { addEventListener?: unknown }).addEventListener;
      delete (target as { removeEventListener?: unknown }).removeEventListener;
    });
  }
  return {
    /** "document mousedown" and the like, sorted, once per listener */
    live: (): string[] => [...live.values()].map((l) => `${l.target} ${l.type}`).sort(),
    restore: () => restores.forEach((r) => r()),
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

/** one cycle: mount into a fresh canvas, import the one-rule table, open it, click into the rule's input cell (its
 *  FEEL editor mounts) and open its context menu, destroy, remove the canvas */
async function cycle(): Promise<void> {
  const canvas = document.createElement("div");
  canvas.style.cssText = "position: fixed; inset: 0";
  document.body.append(canvas);
  const engine = mountDmnEngine(canvas, false, { insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) });
  await engine.importText(ONE_RULE);
  expect(await engine.openDecisionTable(), "the table opens").toBe(true);
  await expect.poll(() => canvas.querySelector(".tjs-table"), { timeout: CASE_MS }).not.toBeNull();
  const cell = canvas.querySelector<HTMLElement>(".tjs-table tbody td.input-cell")!;
  await userEvent.click(cell);
  await expect.poll(() => canvas.querySelector(".cm-editor"), { timeout: CASE_MS }).not.toBeNull();
  await userEvent.click(cell, { button: "right" });
  await expect.poll(() => canvas.querySelector(".context-menu"), { timeout: CASE_MS }).not.toBeNull();
  engine.destroy();
  canvas.remove();
}

test(
  "a DMN modeler with a decision table open and a cell clicked leaves no document or window listener behind after its first mount",
  { timeout: CASE_MS },
  async () => {
    const census = listenerCensus();
    cleanups.push(census.restore);
    await cycle();
    // the first dmn-js mount of a page adds inferno's delegated listeners, once
    const afterFirst = census.live();
    await cycle();
    await cycle();
    expect(census.live(), "the same listeners after three mounts as after one").toEqual(afterFirst);
  },
);
