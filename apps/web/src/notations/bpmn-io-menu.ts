/**
 * The ⋯ menu content of the SPA's bpmn-js and dmn-js editors (review L93):
 * what every Miragon notation already offers, Export as PNG and SVG and the
 * modeler shell's Keyboard shortcuts… dialog, so the two main notations are
 * no longer the ones without them. Built on the same pieces as the Miragon
 * menus (miragon/menu-content.ts): the image exports without the presence
 * layer, named after the model's file, through the modeler shell's
 * `svgToPng` (Geist inside) on the canvas ground (guide §10.7), and the
 * shell's dialog with designIQ's zoom and fit keys leading the View group.
 * The tables name the keys bpmn-js 18, the dmn-js DRD and its decision
 * table bind (diagram-js's KeyboardBindings, BpmnKeyboardBindings,
 * DrdKeyboardBindings, the decision table's Keyboard). Loaded with the
 * editor's engine chunk, the shell's stylesheet with it. The widget's BPMN
 * and DMN engines (mcp-app/engines/bpmn.ts, dmn.ts) mount the same content
 * into the widget menu.
 */
import "@miragon/modeler-shell/shell.css";

import type { ShortcutGroup } from "@miragon/modeler-shell";
import { svgToPng } from "@miragon/modeler-shell/export";

import type { ModelerMenu } from "@/mcp-app/core/menu-model";

import { type dialogChrome, imageExports, PNG_BACKGROUND, shortcutsDialog } from "./miragon/menu-content";
import type { MiragonMenuHost } from "./miragon/spec";

type Chrome = ReturnType<typeof dialogChrome>;

const ARROWS = ["←", "↑", "→", "↓"];

/** the edit keys diagram-js binds, as the chips name them on the person's machine */
function editKeys({ platform, messages }: Chrome) {
  const { ctrl, shift } = messages.keyNames;
  const cmd = (key: string): string => (platform === "mac" ? `⌘${key}` : `${ctrl}+${key}`);
  return {
    cmd,
    undo: [cmd("Z")],
    redo: platform === "mac" ? ["⌘⇧Z", "⌘Y"] : [`${ctrl}+${shift}+Z`, `${ctrl}+Y`],
    remove: platform === "mac" ? ["⌫", "Del"] : ["Del", "Backspace"],
    coarseMove: ARROWS.map((arrow) => (platform === "mac" ? `⇧${arrow}` : `${shift}+${arrow}`)),
    moveCanvas: ARROWS.map(cmd),
    lassoDrag: [platform === "mac" ? "⇧ Drag" : `${shift}+Drag`],
  };
}

/** bpmn-js's keys: diagram-js's edit keys, BPMN's tools, label and type */
export function bpmnShortcuts(chrome: Chrome): ShortcutGroup[] {
  const keys = editKeys(chrome);
  return [
    { title: chrome.messages.shortcutsView, rows: [{ action: "Move the canvas", keys: keys.moveCanvas }] },
    {
      title: "Edit",
      rows: [
        { action: "Undo", keys: keys.undo },
        { action: "Redo", keys: keys.redo },
        { action: "Select all", keys: [keys.cmd("A")] },
        { action: "Copy", keys: [keys.cmd("C")] },
        { action: "Cut", keys: [keys.cmd("X")] },
        { action: "Paste", keys: [keys.cmd("V")] },
        { action: "Duplicate", keys: [keys.cmd("D")] },
        { action: "Delete", keys: keys.remove },
        { action: "Edit label", keys: ["E", "Double-click"] },
        { action: "Change type", keys: ["R"] },
        { action: "Find an element", keys: [keys.cmd("F")] },
        { action: "Move selection", keys: ARROWS },
        { action: "Move selection in large steps", keys: keys.coarseMove },
      ],
    },
    {
      title: "Tools",
      rows: [
        { action: "Lasso", keys: ["L"] },
        { action: "Lasso by dragging", keys: keys.lassoDrag },
        { action: "Hand", keys: ["H"] },
        { action: "Hand while held", keys: ["Space"] },
        { action: "Space", keys: ["S"] },
        { action: "Connect", keys: ["C"] },
      ],
    },
  ];
}

/** dmn-js's keys: the decision requirements diagram's (diagram-js), then the decision table's */
export function dmnShortcuts(chrome: Chrome): ShortcutGroup[] {
  const keys = editKeys(chrome);
  const { shift } = chrome.messages.keyNames;
  return [
    { title: chrome.messages.shortcutsView, rows: [{ action: "Move the canvas", keys: keys.moveCanvas }] },
    {
      title: "Decision requirements diagram",
      rows: [
        { action: "Undo", keys: keys.undo },
        { action: "Redo", keys: keys.redo },
        { action: "Select all", keys: [keys.cmd("A")] },
        { action: "Delete", keys: keys.remove },
        { action: "Edit label", keys: ["E", "Double-click"] },
        { action: "Find an element", keys: [keys.cmd("F")] },
        { action: "Move selection", keys: ARROWS },
        { action: "Lasso", keys: ["L"] },
        { action: "Hand", keys: ["H"] },
      ],
    },
    {
      title: "Decision table",
      rows: [
        { action: "Undo", keys: keys.undo },
        { action: "Redo", keys: keys.redo },
        { action: "Next cell", keys: ["Tab"] },
        { action: "Cell below, a new rule after the last", keys: ["Enter"] },
        { action: "Cell above", keys: [chrome.platform === "mac" ? "⇧Enter" : `${shift}+Enter`] },
      ],
    },
  ];
}

/**
 * The menu content of a bpmn-js or dmn-js editor: its picture (`svg`, the
 * canvas's own SVG; it throws where there is none to export) as PNG and
 * SVG, and its keys (`shortcuts`). No Model entries: those notations keep
 * their own in the canvas (the context pad, the properties of a table).
 * `exportOff` says why there is no picture right now (a DMN decision table),
 * for a menu that shows the exports disabled with the reason (the widget's).
 */
export function bpmnIoMenu(
  host: MiragonMenuHost,
  svg: () => Promise<string>,
  shortcuts: (chrome: Chrome) => readonly ShortcutGroup[],
  exportOff?: () => string | undefined,
): { groups: ModelerMenu; destroy(): void } {
  const exports = imageExports(host, svg, (picture) => svgToPng(picture, { background: PNG_BACKGROUND.ground }));
  const keys = shortcutsDialog(host, shortcuts);
  const off = exportOff ? { disabled: exportOff } : {};
  return {
    groups: {
      model: [],
      export: [
        { kind: "action", id: "export-png", label: "Export as PNG", icon: "file-image", ...off, ...exports.png },
        { kind: "action", id: "export-svg", label: "Export as SVG", icon: "file-code-corner", ...off, ...exports.svg },
      ],
      help: [
        {
          kind: "dialog",
          id: "keyboard-shortcuts",
          label: "Keyboard shortcuts…",
          icon: "keyboard",
          onSelect: () => keys.open(),
        },
      ],
    },
    destroy: () => keys.destroy(),
  };
}
