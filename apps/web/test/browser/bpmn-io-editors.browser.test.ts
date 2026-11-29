/**
 * The SPA's bpmn-js and dmn-js editors as the live editor mounts them
 * (notations/bpmn-editor.ts, dmn-editor.ts), in Chromium:
 *
 *  - review L94: the DMN's first import fits the DRD where ⇧1 puts it, clear
 *    of the definitions card. The example decision's drill-down icon, the way
 *    into its decision table, sat under that card and took no click;
 *  - review M71: two real bpmn-js canvases on one document. After a peer's
 *    change re-imported the person's canvas, which erases bpmn-js's command
 *    stack, Cmd/Ctrl+Z on the canvas still takes the person's edit back, and
 *    only theirs: the peer's change stays. The person is told whose change it was;
 *  - review L93: BPMN's ⋯ menu brings Export as PNG and SVG and Keyboard
 *    shortcuts…, which opens the modeler shell's dialog with bpmn-js's keys;
 *  - review M71 in the decision table: its cells take Cmd/Ctrl+Z for the
 *    table's command stack, which a re-import empties as bpmn-js's. After a
 *    peer's change the key in a cell still takes the person's edit back.
 */
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "bpmn-js/dist/assets/bpmn-font/css/bpmn.css";
import "dmn-js/dist/assets/dmn-js-shared.css";
import "dmn-js/dist/assets/dmn-js-drd.css";
import "dmn-js/dist/assets/dmn-js-decision-table.css";
import "dmn-js/dist/assets/dmn-font/css/dmn.css";
import "@emaarco/dmn-js-simulation/assets/dmn-js-simulation.css";
import "../../src/index.css";

import { CONTENT_KEY } from "@designiq/contracts/live";
import type { PeerAwareness } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import * as Y from "yjs";

import credit from "../../../../process-documentation/processes/credit-limit-check.dmn?raw";
import order from "../../../../process-documentation/processes/order-to-cash.bpmn?raw";
import { mountBpmnEditor } from "../../src/notations/bpmn-editor.ts";
import { mountDmnEditor } from "../../src/notations/dmn-editor.ts";
import type { EditorContext, MountedEditor } from "../../src/notations/registry.ts";

const CASE_MS = 60_000;

const mounted: Array<{ editor: MountedEditor; container: HTMLElement }> = [];
afterEach(() => {
  for (const { editor, container } of mounted.splice(0)) {
    editor.destroy();
    container.remove();
  }
});

/** a canvas host the size of a laptop's editor area */
function host(): HTMLElement {
  const container = document.createElement("div");
  container.className = "bpmn-canvas";
  container.style.cssText = "position: relative; width: 1280px; height: 780px";
  document.body.append(container);
  return container;
}

function context(doc: Y.Doc, docPath: string, extra: Partial<EditorContext> = {}): EditorContext {
  return {
    ytext: doc.getText(CONTENT_KEY),
    doc,
    repo: "acme/models",
    docPath,
    onSyncError: (message) => console.error(`sync error: ${message}`),
    onImportFailed: (message) => console.error(`import failed: ${message}`),
    onBadgeClick: () => undefined,
    onSelectionChanged: () => undefined,
    ...extra,
  };
}

async function until(found: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!found()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const center = (box: DOMRect): [number, number] => [box.left + box.width / 2, box.top + box.height / 2];

test(
  "the DMN opens with its decision's drill-down clear of the definitions card: a click there opens the decision table",
  async () => {
    const doc = new Y.Doc();
    doc.getText(CONTENT_KEY).insert(0, credit);
    const container = host();
    container.className = "dmn-canvas";
    const editor = await mountDmnEditor(container, context(doc, "processes/credit-limit-check.dmn"));
    mounted.push({ editor, container });
    await until(() => container.querySelector(".drill-down-overlay") !== null);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const card = container.querySelector(".dmn-definitions")?.getBoundingClientRect();
    const icon = container.querySelector(".drill-down-overlay")?.getBoundingClientRect();
    expect(card && icon).toBeTruthy();
    expect(icon!.top, "the icon is below the card").toBeGreaterThanOrEqual(card!.bottom);
    const [x, y] = center(icon!);
    expect(document.elementFromPoint(x, y)?.closest(".drill-down-overlay"), "the icon takes the click").not.toBeNull();
    await userEvent.click(container.querySelector(".drill-down-overlay")!);
    await until(() => container.querySelector(".tjs-table") !== null);
  },
  CASE_MS,
);

/** two clients of one room, synced update by update; the peer announces itself as Bea */
function room(text = order): { mine: Y.Doc; peer: Y.Doc; awareness: PeerAwareness } {
  const mine = new Y.Doc();
  const peer = new Y.Doc();
  mine.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(peer, update, "wire");
  });
  peer.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "wire") Y.applyUpdate(mine, update, "wire");
  });
  mine.getText(CONTENT_KEY).insert(0, text);
  const awareness: PeerAwareness = {
    on: () => undefined,
    off: () => undefined,
    getStates: () => new Map([[peer.clientID, { user: { name: "Bea", color: "#0b6bcb" } }]]),
  };
  return { mine, peer, awareness };
}

test(
  "after a peer's change Ctrl+Z on the canvas takes back the person's edit, and only theirs",
  async () => {
    const { mine, peer, awareness } = room();
    const resets: string[][] = [];
    const refused: string[] = [];
    const containers = [host(), host()];
    const [a, b] = await Promise.all([
      mountBpmnEditor(
        containers[0]!,
        context(mine, "processes/order-to-cash.bpmn", {
          sync: {
            awareness,
            undo: { onReset: (by) => resets.push(by), onRefused: (message) => refused.push(message) },
          },
        }),
      ),
      mountBpmnEditor(containers[1]!, context(peer, "processes/order-to-cash.bpmn", { sync: {} })),
    ]);
    mounted.push({ editor: a, container: containers[0]! }, { editor: b, container: containers[1]! });
    await until(() => containers.every((c) => c.querySelector('[data-element-id="Task_validate_order"]') !== null));
    await new Promise((resolve) => setTimeout(resolve, 800));

    // the person renames a task on their canvas: a double-click opens the label editor
    const task = (container: HTMLElement, id: string) =>
      container.querySelector<SVGGElement>(`.djs-element[data-element-id="${id}"]`)!;
    await userEvent.dblClick(task(containers[0]!, "Task_validate_order"));
    await userEvent.keyboard("{Control>}a{/Control}Check the order{Enter}");
    await until(() => mine.getText(CONTENT_KEY).toString().includes('name="Check the order"'));

    // the peer renames another one on theirs
    await new Promise((resolve) => setTimeout(resolve, 700));
    await userEvent.dblClick(task(containers[1]!, "Task_fulfill_order"));
    await userEvent.keyboard("{Control>}a{/Control}Fulfill it (Bea){Enter}");
    await until(() => mine.getText(CONTENT_KEY).toString().includes("Fulfill it (Bea)"));
    // the person's canvas takes the peer's change in: bpmn-js's history starts afresh
    await until(() => task(containers[0]!, "Task_fulfill_order").textContent?.includes("(Bea)") === true);
    await until(() => resets.length > 0);
    expect(resets).toEqual([["Bea"]]);

    // Ctrl+Z on the person's canvas
    await userEvent.click(containers[0]!.querySelector("svg")!, { position: { x: 5, y: 700 } });
    await userEvent.keyboard("{Control>}z{/Control}");
    await until(() => !mine.getText(CONTENT_KEY).toString().includes('name="Check the order"'));
    const text = mine.getText(CONTENT_KEY).toString();
    expect(text).toContain("Fulfill it (Bea)");
    expect(peer.getText(CONTENT_KEY).toString()).toBe(text);
    await until(() => task(containers[0]!, "Task_validate_order").textContent?.includes("Check the order") === false);
    expect(refused).toEqual([]);
  },
  CASE_MS,
);

test(
  "after a peer's change Ctrl+Z in a decision table's cell takes back the person's edit, and only theirs",
  async () => {
    const { mine, peer, awareness } = room(credit);
    const resets: string[][] = [];
    const refused: string[] = [];
    const container = host();
    container.className = "dmn-canvas";
    const editor = await mountDmnEditor(
      container,
      context(mine, "processes/credit-limit-check.dmn", {
        sync: {
          awareness,
          undo: { onReset: (by) => resets.push(by), onRefused: (message) => refused.push(message) },
        },
      }),
    );
    mounted.push({ editor, container });
    await until(() => container.querySelector(".drill-down-overlay") !== null);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await userEvent.click(container.querySelector(".drill-down-overlay")!);
    await until(() => container.querySelector(".tjs-table") !== null);

    // the person rewrites the first rule's annotation in its cell
    const cell = (row: string) =>
      container.querySelector<HTMLElement>(`td.annotation[data-row-id="${row}"] [contenteditable="true"]`)!;
    const text = () => mine.getText(CONTENT_KEY).toString();
    await userEvent.click(cell("Rule_blocked_customer"));
    await userEvent.keyboard("{Control>}a{/Control}Never serve a blocked customer.");
    await until(() => text().includes("Never serve a blocked customer."));

    // a peer's change of another rule: the table takes it in, its command stack starts afresh
    await new Promise((resolve) => setTimeout(resolve, 700));
    const theirs = peer.getText(CONTENT_KEY);
    updateText(theirs, theirs.toString().replace("Everything else goes to a human.", "Everything else goes to Bea."));
    await until(() => resets.length > 0);
    await until(() => cell("Rule_manual_review")?.textContent?.includes("goes to Bea") === true);
    expect(resets).toEqual([["Bea"]]);

    // Ctrl+Z in a cell of the table
    await userEvent.click(cell("Rule_small_order"));
    await userEvent.keyboard("{Control>}z{/Control}");
    await until(() => !text().includes("Never serve a blocked customer."));
    expect(text()).toContain("A blocked customer is never served, whatever the order looks like.");
    expect(text()).toContain("Everything else goes to Bea.");
    expect(peer.getText(CONTENT_KEY).toString()).toBe(text());
    expect(refused).toEqual([]);
  },
  CASE_MS,
);

test(
  "BPMN's ⋯ menu exports the diagram and opens Keyboard shortcuts… with bpmn-js's keys",
  async () => {
    const doc = new Y.Doc();
    doc.getText(CONTENT_KEY).insert(0, order);
    const container = host();
    const trigger = document.createElement("button");
    document.body.append(trigger);
    const editor = await mountBpmnEditor(
      container,
      context(doc, "processes/order-to-cash.bpmn", { menuTrigger: () => trigger }),
    );
    mounted.push({ editor, container });
    expect(editor.menu?.export.map((entry) => ("label" in entry ? entry.label : ""))).toEqual([
      "Export as PNG",
      "Export as SVG",
    ]);
    const help = editor.menu?.help[0];
    expect(help && "label" in help ? help.label : "").toBe("Keyboard shortcuts…");
    if (help?.kind !== "dialog") throw new Error("Keyboard shortcuts… opens a dialog");
    help.onSelect();
    const dialog = await (async () => {
      await until(() => document.querySelector("dialog[open]") !== null);
      return document.querySelector("dialog[open]")!;
    })();
    expect(dialog.textContent).toContain("Keyboard shortcuts");
    for (const row of ["Zoom in", "Undo", "Change type", "Edit label", "Lasso", "Connect"]) {
      expect(dialog.textContent, row).toContain(row);
    }
    trigger.remove();
  },
  CASE_MS,
);
