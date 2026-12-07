/**
 * The menu content of the BPMN and DMN widget engines (src/mcp-app/engines/bpmn.ts
 * and dmn.ts, through notations/bpmn-io-menu.ts), on real canvases under jsdom
 * (test/renderer-dom.ts): with a menu host they bring Export as PNG and SVG and the
 * modeler shell's Keyboard shortcuts…, as the Miragon renderers do, in the editor
 * and the viewer; without one, none. An SVG export hands the host the canvas's own
 * picture, named after the model's file. The DMN picture is the decision
 * requirements diagram's: in a decision table or a literal expression the two
 * exports show disabled with the reason, and choosing one builds nothing. A
 * dialog the menu opened goes with destroy().
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, mock, test } from "node:test";

import type { ExportFile, MenuHost } from "../src/mcp-app/core/engine.ts";
import { buildMenu, type MenuContext, type ModelerMenu, runModelerItem } from "../src/mcp-app/core/menu-model.ts";
import { closeDom, host } from "./renderer-dom.ts";

after(closeDom);

// bpmn-js asks a 2D canvas for nothing it needs here; jsdom has none and logs each call
(HTMLCanvasElement.prototype as unknown as { getContext(): null }).getContext = () => null;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const model = (name: string): string =>
  readFileSync(new URL(`../../../process-documentation/processes/${name}`, import.meta.url), "utf8");
const insets = () => ({ top: 56, right: 16, bottom: 56, left: 16 });

/** the chrome around a mount: a menu trigger in the page, a download that records */
function chrome(stem: string) {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  const files: ExportFile[] = [];
  const failures: string[] = [];
  const menuHost: MenuHost = {
    trigger,
    fileStem: () => stem,
    async download(build) {
      try {
        files.push(await build());
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    },
  };
  return { trigger, files, failures, menuHost };
}

/** the host's download has answered, with a file or a failure */
async function settled(files: readonly ExportFile[], failures: readonly string[], count: number): Promise<void> {
  for (let i = 0; i < 100 && files.length + failures.length < count; i++) await wait(10);
}

const ids = (menu: ModelerMenu | undefined) =>
  menu && {
    model: menu.model.map((e) => e.id),
    export: menu.export.map((e) => e.id),
    help: menu.help.map((e) => e.id),
  };

/** the widget menu's items of a renderer's entries, as chrome/menu.ts gets them */
function modelerItems(kind: "bpmn" | "dmn", menu: ModelerMenu, editable: boolean) {
  const ctx: MenuContext = {
    kind,
    editable,
    live: false,
    dirty: false,
    saving: false,
    paused: false,
    inactive: false,
    viewport: true,
    fullscreenOffered: false,
    displayMode: "inline",
    deepLink: false,
    modeler: menu,
  };
  return buildMenu(ctx)
    .flatMap((g) => g.items)
    .filter((i) => i.id.startsWith("modeler:"))
    .map((i) => ({ id: i.id, label: i.label, ...(i.disabled ? { disabled: true, hint: i.hint } : {}) }));
}

const ENABLED = [
  { id: "modeler:export-png", label: "Export as PNG" },
  { id: "modeler:export-svg", label: "Export as SVG" },
  { id: "modeler:keyboard-shortcuts", label: "Keyboard shortcuts…" },
];

/** opens Keyboard shortcuts… and checks destroy() takes the dialog with the mount */
function shortcutsGoWithTheMount(menu: ModelerMenu, container: HTMLElement, destroy: () => void, label: string): void {
  const showModal = mock.method(HTMLDialogElement.prototype, "showModal");
  try {
    assert.ok(runModelerItem(menu, "modeler:keyboard-shortcuts"), `${label}: the dialog's entry`);
  } finally {
    showModal.mock.restore();
  }
  const dialog = container.querySelector<HTMLDialogElement>("dialog[open]");
  assert.ok(dialog?.matches(".cd-shell-dialog.cd-shell-shortcuts"), `${label}: the shell's dialog in the canvas host`);
  destroy();
  assert.equal(container.querySelector("dialog"), null, `${label}: an open dialog goes with the mount`);
}

test("the BPMN widget engine: with a menu host Export as PNG and SVG and Keyboard shortcuts…, in the editor and the viewer", async () => {
  const { mountBpmnEngine } = await import("../src/mcp-app/engines/bpmn.ts");
  for (const readonly of [false, true]) {
    const label = readonly ? "bpmn viewer" : "bpmn editor";
    const container = host("bpmn-canvas");
    const around = chrome("order-to-cash");
    const engine = mountBpmnEngine(container, readonly, { insets, menuHost: around.menuHost });
    await engine.importText(model("order-to-cash.bpmn"));
    assert.deepEqual(
      ids(engine.menu),
      { model: [], export: ["export-png", "export-svg"], help: ["keyboard-shortcuts"] },
      label,
    );
    assert.deepEqual(modelerItems("bpmn", engine.menu!, !readonly), ENABLED, `${label}: every entry on`);
    assert.ok(runModelerItem(engine.menu!, "modeler:export-svg"));
    await settled(around.files, around.failures, 1);
    assert.deepEqual(around.failures, [], `${label}: the export fails`);
    const [file] = around.files;
    assert.deepEqual([file?.name, file?.mimeType], ["order-to-cash.svg", "image/svg+xml"], label);
    assert.match(String(file?.data), /<svg[\s\S]*djs-element[\s\S]*<\/svg>/, `${label}: the canvas's picture`);
    shortcutsGoWithTheMount(engine.menu!, container, () => engine.destroy(), label);
    container.remove();
    around.trigger.remove();
  }
  const container = host("bpmn-canvas");
  const plain = mountBpmnEngine(container, false, { insets });
  assert.equal(plain.menu, undefined, "no menu host: no menu content");
  plain.destroy();
  container.remove();
});

test("the DMN widget engine: the DRD's picture; in a decision table the exports are off with the reason, and build nothing", async () => {
  const { mountDmnEngine } = await import("../src/mcp-app/engines/dmn.ts");
  for (const readonly of [false, true]) {
    const label = readonly ? "dmn viewer" : "dmn editor";
    const container = host("dmn-canvas");
    const around = chrome("credit-limit-check");
    const engine = mountDmnEngine(container, readonly, { insets, menuHost: around.menuHost });
    await engine.importText(model("credit-limit-check.dmn"));
    await wait(0);
    assert.equal(engine.activeView()?.type, "drd", `${label}: the DRD first`);
    assert.deepEqual(
      ids(engine.menu),
      { model: [], export: ["export-png", "export-svg"], help: ["keyboard-shortcuts"] },
      label,
    );
    assert.deepEqual(modelerItems("dmn", engine.menu!, !readonly), ENABLED, `${label}: on the DRD every entry on`);
    assert.ok(runModelerItem(engine.menu!, "modeler:export-svg"));
    await settled(around.files, around.failures, 1);
    assert.deepEqual(around.failures, [], `${label}: the export fails`);
    const [file] = around.files;
    assert.deepEqual([file?.name, file?.mimeType], ["credit-limit-check.svg", "image/svg+xml"], label);
    assert.match(String(file?.data), /<svg[\s\S]*djs-element[\s\S]*<\/svg>/, `${label}: the DRD's picture`);

    assert.equal(await engine.openDecisionTable(), true, `${label}: to the decision table`);
    assert.equal(engine.activeView()?.type, "decisionTable");
    const off = { disabled: true, hint: "Open the DRD to export an image" };
    assert.deepEqual(
      modelerItems("dmn", engine.menu!, !readonly),
      [{ ...ENABLED[0]!, ...off }, { ...ENABLED[1]!, ...off }, ENABLED[2]!],
      `${label}: a table has no picture; the shortcuts stay`,
    );
    for (const id of ["modeler:export-png", "modeler:export-svg"] as const) {
      assert.ok(runModelerItem(engine.menu!, id), `${label}: ${id} is the menu's`);
    }
    await wait(30);
    assert.equal(around.files.length + around.failures.length, 1, `${label}: a disabled export builds nothing`);

    assert.equal(await engine.openView("drd"), true, `${label}: back to the DRD`);
    assert.deepEqual(modelerItems("dmn", engine.menu!, !readonly), ENABLED, `${label}: on again`);
    shortcutsGoWithTheMount(engine.menu!, container, () => engine.destroy(), label);
    container.remove();
    around.trigger.remove();
  }
  const container = host("dmn-canvas");
  const plain = mountDmnEngine(container, false, { insets });
  assert.equal(plain.menu, undefined, "no menu host: no menu content");
  plain.destroy();
  container.remove();
});
