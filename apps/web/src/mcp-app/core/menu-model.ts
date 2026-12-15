/**
 * The document menu (spec §3) as pure data: what the widget can do right now
 * → groups of items (empty groups collapse), the header identity, and the
 * WAI-ARIA menu-button key model. chrome/menu.ts renders and wires it; the
 * item ids are the contract between the two.
 *
 * A Miragon renderer brings its own Model, Export and Help entries (Wardley
 * `mapMenu`, Event Storming `boardMenu`, Context Maps `contextMapMenu`, Team
 * Topologies and Value Chain `diagramMenu`), typed for the modeler shell's menu: they join
 * designIQ's groups as `modeler:` items, so a renderer release that adds or
 * renames an entry needs no change here (runModelerItem dispatches them
 * back).
 *
 * designIQ local adds "Open…", "New <noun>…" and "Back" at the head of the
 * document group (MenuContext.models): another model of the notation, a new
 * one, or the one this modeler showed before, in this widget. The folders of
 * the header's path are menu items there too, above the commands: each
 * opens Open… at that folder (`folder:` items, pathFolders). The Live
 * Host's composition never asks for them, and its path stays text.
 *
 * On purpose NOT here: undo/redo (keyboard, like the SPA), Rename, Duplicate,
 * History, Notes, Diagram|Source — web-app moves one click away through Open
 * in designIQ. Superseded: Open only (the instance is a viewer now).
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import { byId, modelStem } from "@designiq/notations";
import { defaultMessages } from "@miragon/modeler-shell/core";

import type { DecisionView } from "./engine.ts";
import type { DocLabel } from "./lifecycle.ts";
import { promptPath } from "./local.ts";

export type { WidgetKind } from "./layout.ts";
import type { DisplayMode, WidgetKind } from "./layout.ts";

/** icons.ts names the menu draws */
export type MenuIcon =
  | "arrow-left"
  | "external-link"
  | "folder-open"
  | "file-plus"
  | "save"
  | "refresh-cw"
  | "sticky-note"
  | "list-todo"
  | "shield-check"
  | "table-2"
  | "network"
  | "scan"
  | "maximize-2"
  | "minimize-2"
  | "book-open"
  | ModelerMenuIcon;

/** "open" | "open-model" | "new-model" | "back" | "save" | "reload" | "workshop" |
 *  "todos" | "checks" | "legend" | "fit" | "fullscreen" | `view:<dmn view id>`
 *  | `modeler:<entry id>` (a radio option: `modeler:<group id>:<value>`)
 *  | `folder:<repo-relative folder>` (designIQ local: a folder of the header's path) */
export type MenuItemId =
  | "open"
  | "open-model"
  | "new-model"
  | "back"
  | "save"
  | "reload"
  | "workshop"
  | "todos"
  | "checks"
  | "legend"
  | "fit"
  | "fullscreen"
  | `view:${string}`
  | `modeler:${string}`
  | `folder:${string}`;

export interface MenuItem {
  id: MenuItemId;
  label: string;
  /** absent: the icon column stays empty, so the labels still line up */
  icon?: MenuIcon;
  role: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  /** checkbox / radio state */
  checked?: boolean;
  /** the check shows the state where no count, verdict or switch does;
   *  hidden while unchecked, so the width stays */
  checkMark?: boolean;
  /** it opens a dialog or popover (aria-haspopup) */
  dialog?: boolean;
  /** a radio option: its group's heading and accessible name */
  radioGroup?: { id: string; label: string };
  disabled?: boolean;
  /** why it is disabled ("All changes saved") — also the title */
  hint?: string;
  /** the title while no hint says why it is off (Back: the path it goes to) */
  title?: string;
  /** trailing keyboard hint ("⌘S", "⇧1") */
  kbd?: string;
  /** the Todos count chip */
  count?: number;
  /** the Checks verdict chip text ("7/7", "1 failing") */
  verdict?: { text: string; tone: "ok" | "bad" | "muted" };
  /** activation expands this inline confirm first (CI §9 destructive confirm) */
  confirm?: { question: string; cancel: string; confirm: string };
  /** checkbox items toggle and stay open (Space/Enter) */
  keepsOpen?: boolean;
}

export interface MenuGroup {
  id: "document" | "work" | "model" | "export" | "view" | "help";
  items: MenuItem[];
}

// ── a renderer's own menu content (typed structurally, as for the shell) ────

export type ModelerMenuIcon = "file-image" | "file-code-corner" | "keyboard";

interface ModelerMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ModelerMenuIcon;
  /** a view-only entry (Type captions) stays usable on a read-only canvas */
  readonly keepEnabledWhenReadOnly?: boolean;
  /** why the entry is off right now (the DMN exports in a decision table:
   *  "Open the DRD to export an image"), read at every build of the menu;
   *  undefined = on. A disabled entry shows the reason and runs nothing.
   *  `true` and `false` are the modeler shell's own form (a renderer's menu,
   *  Wardley's mapMenu in Explore mode): off without a reason of its own, on */
  disabled?(): string | boolean | undefined;
}
export interface ModelerMenuAction extends ModelerMenuItem {
  readonly kind: "action";
  readonly shortcut?: string;
  onSelect(): void;
}
export interface ModelerMenuDialog extends ModelerMenuItem {
  readonly kind: "dialog";
  readonly shortcut?: string;
  onSelect(): void;
}
export interface ModelerMenuCheckbox extends ModelerMenuItem {
  readonly kind: "checkbox";
  checked(): boolean;
  onToggle(checked: boolean): void;
}
export interface ModelerMenuRadioGroup {
  readonly kind: "radio";
  readonly id: string;
  readonly label: string;
  readonly keepEnabledWhenReadOnly?: boolean;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  value(): string | undefined;
  onSelect(value: string): void;
}
export type ModelerMenuEntry = ModelerMenuAction | ModelerMenuDialog | ModelerMenuCheckbox | ModelerMenuRadioGroup;
export interface ModelerMenu {
  readonly model: readonly ModelerMenuEntry[];
  readonly export: readonly ModelerMenuEntry[];
  readonly help: readonly ModelerMenuEntry[];
}

const READ_ONLY_HINT = "Read-only";
/** an entry the renderer turned off (`disabled()` true) without saying why */
const OFF_HINT = "Not available";

/** why an entry is off right now, if it is (a radio group never is) */
function offReason(entry: ModelerMenuEntry): string | undefined {
  const off = entry.kind === "radio" ? undefined : entry.disabled?.();
  return off === true ? OFF_HINT : off === false ? undefined : off;
}

/**
 * A renderer's entries as items of one designIQ group. On a read-only canvas
 * the Model entries that change the document are disabled (guide §13.5),
 * view-only ones stay; Export and Help never change it. An entry that says
 * why it is off right now (`disabled()`) is disabled with that reason.
 */
function modelerItems(entries: readonly ModelerMenuEntry[], changesDocument: boolean): MenuItem[] {
  const items: MenuItem[] = [];
  for (const entry of entries) {
    const reason = changesDocument && entry.keepEnabledWhenReadOnly !== true ? READ_ONLY_HINT : offReason(entry);
    const off = reason !== undefined ? { disabled: true, hint: reason } : {};
    if (entry.kind === "radio") {
      const value = entry.value();
      for (const option of entry.options) {
        items.push({
          id: `modeler:${entry.id}:${option.value}`,
          label: option.label,
          role: "menuitemradio",
          checked: option.value === value,
          checkMark: true,
          keepsOpen: true,
          radioGroup: { id: entry.id, label: entry.label },
          ...off,
        });
      }
      continue;
    }
    const shared = {
      id: `modeler:${entry.id}` as const,
      label: entry.label,
      ...(entry.icon ? { icon: entry.icon } : {}),
    };
    if (entry.kind === "checkbox") {
      items.push({
        ...shared,
        role: "menuitemcheckbox",
        checked: entry.checked(),
        checkMark: true,
        keepsOpen: true,
        ...off,
      });
    } else {
      items.push({
        ...shared,
        role: "menuitem",
        ...(entry.kind === "dialog" ? { dialog: true } : {}),
        ...(entry.shortcut ? { kbd: entry.shortcut } : {}),
        ...off,
      });
    }
  }
  return items;
}

/** runs the renderer entry behind a `modeler:` item, unless it is off right
 *  now (`disabled()`); false for any other id */
export function runModelerItem(menu: ModelerMenu, id: MenuItemId): boolean {
  if (!id.startsWith("modeler:")) return false;
  const key = id.slice("modeler:".length);
  for (const entry of [...menu.model, ...menu.export, ...menu.help]) {
    if (entry.kind === "radio") {
      if (!key.startsWith(`${entry.id}:`)) continue;
      const value = key.slice(entry.id.length + 1);
      if (!entry.options.some((option) => option.value === value)) return false;
      if (entry.value() !== value) entry.onSelect(value);
      return true;
    }
    if (entry.id !== key) continue;
    if (offReason(entry) !== undefined) return true;
    if (entry.kind === "checkbox") entry.onToggle(!entry.checked());
    else entry.onSelect();
    return true;
  }
  return false;
}

/** the panel (registerPanel) an item toggles: Todos, Checks, the Legend */
export function panelOfItem(id: MenuItemId): "todos" | "checks" | "legend" | undefined {
  return id === "todos" || id === "checks" || id === "legend" ? id : undefined;
}

/** a dmn view as the menu lists it (engines/dmn.ts views()) */
export type DmnView = DecisionView;

export interface MenuContext {
  kind: WidgetKind;
  /** an editable engine (not the read-only boot) */
  editable: boolean;
  /** the lifecycle's Save now availability (ChromePort.setSaveButton, merged
   *  by the adapter) — absent reads as offered */
  saveButton?: { visible: boolean; enabled: boolean };
  live: boolean;
  dirty: boolean;
  saving: boolean;
  /** a decision card owns the next step */
  paused: boolean;
  /** superseded — the menu holds Open only */
  inactive: boolean;
  /** bpmn editable: the Workshop switch */
  workshop?: { on: boolean };
  /** a widget with the Todos card (bpmn, the Miragon renderers), once the tracker answered */
  todos?: { count: number; open: boolean };
  /** dmn, once the tests tool answered */
  checks?: { open: boolean; verdict?: MenuItem["verdict"] };
  /** dmn: the views and the active one */
  views?: { items: DmnView[]; active?: string };
  /** a Miragon renderer's own entries */
  modeler?: ModelerMenu;
  /** context map, team topology: the Legend panel is offered */
  legend?: { open: boolean };
  /** a diagram view is shown (not the DMN table) — Fit is offered */
  viewport: boolean;
  /** availableDisplayModes includes "fullscreen" */
  fullscreenOffered: boolean;
  displayMode: DisplayMode;
  /** linkTarget() && publicUrl */
  deepLink: boolean;
  /** designIQ local: "Open…" another model of the notation, and on a canvas
   *  that writes "New <noun>…" (the descriptor's noun), then "Back" to the
   *  model this modeler showed before (backEntry; null: none, Back shows
   *  disabled; absent: no Back); the Live Host's composition never sets it */
  models?: { noun: string; create: boolean; back?: BackEntry | null };
  /** ⌘ vs Ctrl in the hints */
  mac?: boolean;
}

/** why an entry waits while a decision card owns the next step: Save now, and Open…, New <noun>…, Back and the
 *  path's folders, whose switch to another model saves the canvas first (Back's at once, the others' once a model
 *  is chosen in the panel they open) */
const WAIT_HINT = "Decide on the open question first";

/** where Back goes, as the menu names it */
export interface BackEntry {
  /** the file stem: "Back to order-to-cash" */
  stem: string;
  /** the repo-relative path, the entry's title */
  path: string;
}

/** why Back is off while this modeler has shown no other model (or none it still knows of) */
export const NO_BACK_HINT = "No earlier model in this modeler";

/**
 * Back's entry for `path`, the newest model the modeler showed before (the
 * record's `back`, core/modeler-memory.ts), for the eye as the origin line
 * and the toasts show a path (promptPath: a hidden character shows as a
 * space); null when there is none.
 */
export function backEntry(path: string | undefined): BackEntry | null {
  if (path === undefined) return null;
  return { stem: promptPath(modelStem(path)), path: promptPath(path) };
}

export const DISCARD_CONFIRM = {
  question: "Discard your unsaved change?",
  cancel: "Cancel",
  confirm: "Discard and reload",
} as const;

export function buildMenu(ctx: MenuContext): MenuGroup[] {
  const document: MenuItem[] = [];
  const work: MenuItem[] = [];
  const model: MenuItem[] = [];
  const exports: MenuItem[] = [];
  const view: MenuItem[] = [];
  const help: MenuItem[] = [];

  if (ctx.deepLink) document.push({ id: "open", label: "Open in designIQ", icon: "external-link", role: "menuitem" });
  if (!ctx.inactive) {
    // designIQ local: another model of this notation, a new one, or the one
    // it showed before, in this widget. The switch each leads to saves the
    // canvas first, so they wait for an open decision
    if (ctx.models) {
      const wait = ctx.paused ? { disabled: true, hint: WAIT_HINT } : {};
      const entry = (id: "open-model" | "new-model", label: string, icon: MenuIcon): MenuItem => ({
        id,
        label,
        icon,
        role: "menuitem",
        dialog: true,
        ...wait,
      });
      document.push(entry("open-model", "Open…", "folder-open"));
      if (ctx.models.create) document.push(entry("new-model", `New ${ctx.models.noun}…`, "file-plus"));
      // always there once the composition knows the history: disabled while there is nothing before
      const to = ctx.models.back;
      if (to !== undefined) {
        document.push({
          id: "back",
          label: to ? `Back to ${to.stem}` : "Back",
          icon: "arrow-left",
          role: "menuitem",
          ...(to ? { title: to.path } : {}),
          ...(to ? wait : { disabled: true, hint: NO_BACK_HINT }),
        });
      }
    }
    // Save now: editable autosave mode only — live sync saves every edit
    if (ctx.editable && !ctx.live && ctx.saveButton?.visible !== false) {
      const save: MenuItem = {
        id: "save",
        label: "Save now",
        icon: "save",
        role: "menuitem",
        kbd: ctx.mac === false ? "Ctrl+S" : "⌘S",
      };
      if (ctx.saving) Object.assign(save, { disabled: true, hint: "Saving…" });
      else if (ctx.saveButton?.enabled === false) Object.assign(save, { disabled: true, hint: "Not available" });
      else if (ctx.paused) Object.assign(save, { disabled: true, hint: WAIT_HINT });
      else if (!ctx.dirty) Object.assign(save, { disabled: true, hint: "All changes saved" });
      document.push(save);
    }
    // not live: autosave, read-only, after a failure — a live room is the latest version
    // — not while a save is in flight: its result would land after the re-read
    if (!ctx.live) {
      document.push({
        id: "reload",
        label: "Reload latest version",
        icon: "refresh-cw",
        role: "menuitem",
        ...(ctx.saving
          ? { disabled: true, hint: "Saving…" }
          : ctx.dirty && ctx.editable
            ? { confirm: DISCARD_CONFIRM }
            : {}),
      });
    }

    if (ctx.kind === "bpmn" && ctx.editable && ctx.workshop) {
      work.push({
        id: "workshop",
        label: "Workshop mode",
        icon: "sticky-note",
        role: "menuitemcheckbox",
        checked: ctx.workshop.on,
        keepsOpen: true,
      });
    }
    if (ctx.todos) {
      work.push({
        id: "todos",
        label: "Todos",
        icon: "list-todo",
        role: "menuitemcheckbox",
        checked: ctx.todos.open,
        count: ctx.todos.count,
      });
    }
    if (ctx.kind === "dmn" && ctx.checks) {
      work.push({
        id: "checks",
        label: "Checks",
        icon: "shield-check",
        role: "menuitemcheckbox",
        checked: ctx.checks.open,
        ...(ctx.checks.verdict ? { verdict: ctx.checks.verdict } : {}),
      });
    }
    if (ctx.kind === "dmn" && ctx.views) {
      const tables = ctx.views.items.filter((v) => v.type !== "drd");
      for (const v of ctx.views.items) {
        work.push({
          id: `view:${v.id}`,
          // one table reads as "the" table; several list by decision name
          label:
            v.type === "drd"
              ? "Decision requirements (DRD)"
              : tables.length > 1
                ? v.name || v.id
                : v.type === "decisionTable"
                  ? "Decision table"
                  : v.name || "Literal expression",
          icon: v.type === "drd" ? "network" : "table-2",
          role: "menuitemradio",
          checked: v.id === ctx.views.active,
        });
      }
    }

    if (ctx.modeler) {
      model.push(...modelerItems(ctx.modeler.model, !ctx.editable));
      exports.push(...modelerItems(ctx.modeler.export, false));
      help.push(...modelerItems(ctx.modeler.help, false));
    }
    // the guide's Legend checkbox closes the Model group (§5.4), without an
    // icon as the group's entries go (§5.14). It closes the menu as Todos and
    // Checks do: the panel takes the focus as it opens
    if (ctx.legend) {
      model.push({
        id: "legend",
        label: "Legend",
        role: "menuitemcheckbox",
        checked: ctx.legend.open,
        checkMark: true,
      });
    }

    if (ctx.viewport) {
      view.push({
        id: "fit",
        // named as the modeler shell, the zoom group and the shell's Keyboard
        // shortcuts… dialog name it
        label: defaultMessages.fit,
        icon: "scan",
        role: "menuitem",
        kbd: "⇧1",
      });
    }
    if (ctx.fullscreenOffered) {
      const fs = ctx.displayMode === "fullscreen";
      view.push({
        id: "fullscreen",
        label: fs ? "Exit fullscreen" : "Open fullscreen",
        icon: fs ? "minimize-2" : "maximize-2",
        role: "menuitem",
      });
    }
  }
  // the guide's order (§5.4): Model, then Export, the display moves, Help last
  const groups: MenuGroup[] = [
    { id: "document", items: document },
    { id: "work", items: work },
    { id: "model", items: model },
    { id: "export", items: exports },
    { id: "view", items: view },
    { id: "help", items: help },
  ];
  return groups.filter((g) => g.items.length > 0);
}

// ── identity ────────────────────────────────────────────────────────────────

/** the trigger's name: the file stem (process or decision id) — known from
 *  the tool input at load start, so no title ever reads "Loading…" */
export function docName(doc: DocLabel | undefined): string {
  if (!doc) return "";
  if (doc.id) return doc.id;
  if (doc.path) return modelStem(doc.path);
  return doc.repo ?? "";
}

/** a part of the header's path: a folder with its repo-relative path, or the file */
export interface PathSegment {
  /** the folder's or the file's own name */
  label: string;
  /** a folder's repo-relative path ("processes/finance"); absent on the file */
  folder?: string;
}

export interface MenuHeader {
  /** 600 14px: the stem */
  name: string;
  /** "Order to Cash · BPMN 2.0" — or the notation label alone */
  sub: string;
  /** the repository (designIQ local: the root id); absent until a local read resolved it */
  repo?: string;
  /** the path (Geist Mono 11, wraps), its folders then its file; absent until the read resolved it. Put
   *  together with "/" the labels are the path */
  segments?: PathSegment[];
}

/** the path's folders, each with its repo-relative path, then its file */
function pathSegments(path: string): PathSegment[] {
  const parts = path.split("/");
  return parts.map((label, i) =>
    i < parts.length - 1 ? { label, folder: parts.slice(0, i + 1).join("/") } : { label },
  );
}

/** the one place the full identity shows (the trigger carries name + title);
 *  the notation of the model on screen, "designIQ" before an engine named one */
export function menuHeader(doc: DocLabel, notationId: string | undefined, displayName?: string): MenuHeader {
  const label = notationId === undefined ? "designIQ" : (byId(notationId)?.label ?? notationId);
  const shown = displayName?.trim();
  return {
    name: docName(doc),
    sub: shown ? `${shown} · ${label}` : label,
    ...(doc.repo !== undefined ? { repo: doc.repo } : {}),
    ...(doc.path ? { segments: pathSegments(doc.path) } : {}),
  };
}

/**
 * designIQ local: whether the header's folders are menu items, each opening
 * Open… at that folder. They are while Open… is offered (not on the Live
 * Host, not once superseded), and wait on an open decision as Open… does;
 * undefined where the path is text.
 */
export function pathFolders(ctx: MenuContext): { disabled?: true; hint?: string } | undefined {
  if (!ctx.models || ctx.inactive) return undefined;
  return ctx.paused ? { disabled: true, hint: WAIT_HINT } : {};
}

/** a folder item's accessible name: what choosing it does, with the whole folder */
export const folderName = (folder: string): string => `Show the folder ${folder}`;

/** the folder a `folder:` item opens Open… at; undefined for any other id */
export function folderOfItem(id: MenuItemId): string | undefined {
  return id.startsWith("folder:") ? id.slice("folder:".length) : undefined;
}

/** the trigger's accessible name and title */
export function triggerLabels(doc: DocLabel): { ariaLabel: string; title: string } {
  const where = [doc.repo, doc.path].filter((part): part is string => Boolean(part));
  return {
    ariaLabel: `Menu — ${docName(doc)}`,
    title: where.join(" · "),
  };
}

// ── the WAI-ARIA menu-button key model ──────────────────────────────────────

/**
 * Roving focus over the flat item list (disabled items are skipped): ↑/↓
 * wrap, Home/End jump, a printable character runs first-letter type-ahead
 * from the item after `current`. Returns the new index, or `current` when the
 * key does not move focus. `current = -1` = nothing focused yet.
 */
export function menuKeyNav(
  items: ReadonlyArray<Pick<MenuItem, "label" | "disabled">>,
  current: number,
  key: string,
): number {
  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  if (enabled.length === 0) return current;
  const pos = enabled.indexOf(current);
  switch (key) {
    case "ArrowDown":
      return enabled[(pos + 1) % enabled.length]!;
    case "ArrowUp":
      return enabled[pos <= 0 ? enabled.length - 1 : pos - 1]!;
    case "Home":
      return enabled[0]!;
    case "End":
      return enabled[enabled.length - 1]!;
    default: {
      if (key.length !== 1 || !/\S/.test(key)) return current;
      const ch = key.toLowerCase();
      for (let step = 1; step <= enabled.length; step++) {
        const i = enabled[(Math.max(pos, -1) + step + enabled.length) % enabled.length]!;
        if (items[i]!.label.toLowerCase().startsWith(ch)) return i;
      }
      return current;
    }
  }
}
