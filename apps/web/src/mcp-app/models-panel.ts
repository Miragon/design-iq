/**
 * designIQ local's "Open…" picker and "New <noun>…" name form
 * (docs/local-designiq-design.md "Widget changes" 9): ONE panel of the
 * widget's own (chrome/panel.ts) in two modes, opened from the menu and
 * without a toggle. The rules are core/switch.ts's; this module renders them.
 *
 *  - Open…: the models of the widget's notation in the folder
 *    (widget_list_models), sorted by path, the open one marked "Open now"
 *    and never chosen. A filter field (WAI-ARIA combobox) keeps the focus:
 *    ↓/↑ move through the list (aria-activedescendant), PageUp/PageDown jump
 *    to the ends, Enter opens, Escape closes and the focus goes back to the
 *    menu button. A list with nothing to choose says so. An answer that left
 *    models out (`more`, past the server's cap) says "Showing <shown> of
 *    <total>. Type to filter." and the filter, once the typing pauses
 *    (debounceMs), asks the server again with its text as the query: every
 *    model stays reachable. Meanwhile the rows the newest answer holds are
 *    filtered at once; only the newest request's answer is shown. A text
 *    typed while the first answer loads counts once it arrives. Without
 *    `more` the picker filters its one answer, as it always did.
 *  - New <noun>…: a name, the new model's path beside it (the open model's
 *    folder and extension); the server's refusal shows its words and the
 *    typed name stays.
 *
 * What a choice does is the composition's (core/widget.ts): `open` and
 * `create` resolve with the reason the model stays open, or undefined when
 * the switch went ahead, and the panel closes then.
 * Colours from chrome.css and models.css on the ui-kit aliases.
 */
import type { WidgetListModelsWire } from "@designiq/contracts/live-host";

import type { PanelHandle, WidgetChrome } from "./chrome/contracts.ts";
import { h } from "./chrome/dom.ts";
import {
  firstChoice,
  modelStem,
  newModelPath,
  newModelPlace,
  type NewPlace,
  pickerMove,
  pickerNote,
  type PickerRow,
  pickerRows,
  withArticle,
} from "./core/switch.ts";
import { icon } from "./icons.ts";

export interface ModelsPanelDeps {
  chrome: WidgetChrome;
  /** the widget's registry notation */
  notation: string;
  /** "Wardley Map" */
  noun: string;
  /** "Wardley Maps" */
  plural: string;
  /** the path of the model the canvas shows */
  current(): string | undefined;
  /** widget_list_models; `query`: the filter text, sent once an answer left models out */
  list(query?: string): Promise<WidgetListModelsWire>;
  /** how long the filter waits for the typing to pause before it asks the server; default 250 ms */
  debounceMs?: number;
  /** open the listed model `path` (of the list answer's `repo` and `root`);
   *  the reason when the model stays open */
  open(to: { repo: string; path: string; root: string }): Promise<string | undefined>;
  /** create `path` and open it; the reason (the server's refusal) when not */
  create(path: string): Promise<string | undefined>;
  /** where the focus goes back on close (null: nowhere, a card takes it);
   *  default the menu button */
  returnFocus?(): HTMLElement | null;
  /** the panel closed (Escape, Close, a switch that went ahead) */
  onClose?(): void;
}

export interface ModelsPanel {
  /** the picker: lists the folder afresh */
  showOpen(): void;
  /** the name form */
  showNew(): void;
  close(): void;
  isOpen(): boolean;
}

type Mode = "open" | "new";

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** the filter text as a query: what decides whether two texts ask the same */
const asQuery = (text: string): string => text.trim().replace(/\s+/g, " ");

export function mountModelsPanel(deps: ModelsPanelDeps): ModelsPanel {
  const { chrome, notation, noun, plural } = deps;
  let mode: Mode = "open";
  /** the answer without a query; undefined while it loads or when it failed */
  let first: WidgetListModelsWire | undefined;
  /** the answer the rows come from: `first`, or the newest answer to a query */
  let listed: WidgetListModelsWire | undefined;
  /** the query `listed` answers ("" for `first`) */
  let listedFor = "";
  /** the query whose request failed, until the field's text changes: no search is under way for it, and it is
   *  asked again only when typed again */
  let failedFor: string | undefined;
  let rows: PickerRow[] = [];
  let active = -1;
  /** a list request in flight is answered only while it is the newest */
  let listEpoch = 0;
  /** the filter's pause before it asks the server */
  let typing: ReturnType<typeof setTimeout> | undefined;
  /** the error callout shows a failed list request (a newer answer clears it) */
  let listFailed = false;
  const debounceMs = deps.debounceMs ?? 250;
  /** a switch or a create is under way: nothing else is chosen meanwhile */
  let busy = false;
  let place: NewPlace = { folder: "", extension: "" };

  const title = h("span", {});
  const heading = h("h2", { id: "models-h" }, icon("folder-open"), title);
  const close = h(
    "button",
    { class: "pb icon ghost", type: "button", title: "Close (Esc)", "aria-label": "Close" },
    icon("x"),
  );
  const error = h("div", { class: "callout models-error", role: "alert", hidden: "" });

  // ── Open… ──
  const filter = h("input", {
    id: "models-filter",
    class: "input",
    type: "text",
    role: "combobox",
    autocomplete: "off",
    spellcheck: "false",
    "aria-autocomplete": "list",
    "aria-expanded": "true",
    "aria-controls": "models-list",
    placeholder: "Filter by name or path",
    "aria-label": `Filter ${plural}`,
  });
  const list = h("ul", { id: "models-list", role: "listbox", "aria-label": `${plural} in this folder` });
  const note = h("p", { class: "models-note", role: "status" });
  const pick = h(
    "div",
    { class: "models-open" },
    h("div", { class: "models-row" }, filter),
    h("div", { class: "panel-scroll" }, list, note),
  );

  // ── New <noun>… ──
  const name = h("input", {
    id: "models-name",
    class: "input",
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
  });
  const where = h("p", { class: "models-where", id: "models-where" });
  name.setAttribute("aria-describedby", "models-where");
  const cancel = h("button", { class: "pb", type: "button" }, "Cancel");
  const submit = h("button", { class: "pb primary", type: "submit" }, "Create");
  const form = h(
    "form",
    { id: "models-new", class: "models-form", novalidate: "" },
    h("label", { for: "models-name" }, "Name"),
    name,
    where,
    h("div", { class: "form-actions" }, cancel, submit),
  );

  const panel = h(
    "aside",
    { id: "models", class: "panel", hidden: "", "aria-labelledby": "models-h" },
    h("div", { class: "panel-head" }, heading, h("span", { class: "spacer" }), close),
    error,
    pick,
    form,
  );
  chrome.els.lane.before(panel);

  const say = (text: string | undefined): void => {
    listFailed = false;
    error.hidden = text === undefined;
    error.textContent = text ?? "";
  };
  const listFailure = (err: unknown): void => {
    say(`Could not list the ${plural}: ${errorText(err)}`);
    listFailed = true;
  };

  // ── the picker ──
  const optionId = (i: number): string => `models-opt-${i}`;
  function paintActive(): void {
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((li, i) => {
      li.setAttribute("aria-selected", String(i === active));
    });
    if (active < 0) filter.removeAttribute("aria-activedescendant");
    else {
      filter.setAttribute("aria-activedescendant", optionId(active));
      document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
    }
  }

  function renderRows(): void {
    const models = listed?.models ?? [];
    rows = pickerRows(models, deps.current(), filter.value);
    list.replaceChildren(
      ...rows.map((row, i) => {
        // a long path loses its folders first, never the file name that tells two models apart
        const cut = row.path.lastIndexOf("/") + 1;
        const li = h(
          "li",
          { id: optionId(i), role: "option", class: "models-option", "aria-selected": "false", title: row.path },
          h("span", { class: "models-name" }, row.name ?? modelStem(row.path, notation)),
          h(
            "span",
            { class: "models-path" },
            cut > 0 ? h("span", { class: "models-dir" }, row.path.slice(0, cut)) : undefined,
            h("span", { class: "models-file" }, row.path.slice(cut)),
          ),
          row.current ? h("span", { class: "models-tag" }, "Open now") : undefined,
        );
        if (row.current) li.setAttribute("aria-disabled", "true");
        // the focus stays in the filter field
        li.addEventListener("mousedown", (e) => e.preventDefault());
        li.addEventListener("click", () => {
          if (!row.current) void choose(i);
        });
        return li;
      }),
    );
    if (listed) {
      const text = noteText();
      note.hidden = text === undefined;
      note.textContent = text ?? "";
    }
    paintActive();
  }

  /** the first answer left models out: the filter asks the server */
  const capped = (): boolean => (first?.more ?? 0) > 0;
  /** the newest answer is to another filter text than the field's */
  const pending = (): boolean => capped() && asQuery(filter.value) !== listedFor;

  function noteText(): string | undefined {
    if (!listed || !first) return undefined;
    if (pending() && rows.length === 0 && asQuery(filter.value) !== failedFor)
      return `Searching the ${plural} in this folder…`;
    if (listed.more > 0) return `Showing ${rows.length} of ${listed.models.length + listed.more}. Type to filter.`;
    return pickerNote({
      // the folder's models, whatever the newest answer's query
      total: first.models.length + first.more,
      shown: rows.length,
      choices: rows.filter((r) => !r.current).length,
      filter: filter.value,
      plural,
    });
  }

  /** the field's text changed: the rows at once, the server once the typing pauses */
  function filtered(): void {
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    // typed: a text whose query failed is a new try
    failedFor = undefined;
    const query = asQuery(filter.value);
    if (capped()) {
      // a request in flight answers a text the field no longer holds: its answer is dropped
      listEpoch++;
      if (query === "") {
        // back to the first answer: no request
        listed = first;
        listedFor = "";
      }
    }
    renderRows();
    active = filter.value.trim() === "" ? -1 : firstChoice(rows);
    paintActive();
    if (pending()) typing = setTimeout(() => void ask(query), debounceMs);
  }

  /** widget_list_models with the filter's text; its answer only while it is the newest request */
  async function ask(query: string): Promise<void> {
    typing = undefined;
    const epoch = ++listEpoch;
    let answer: WidgetListModelsWire;
    try {
      answer = await deps.list(query);
    } catch (err) {
      if (epoch !== listEpoch) return;
      // the rows stay; the text typed again, also the same one, asks again
      failedFor = query;
      listFailure(err);
      renderRows();
      return;
    }
    if (epoch !== listEpoch) return;
    if (listFailed) say(undefined);
    const was = active >= 0 ? rows[active]?.path : undefined;
    listed = answer;
    listedFor = query;
    renderRows();
    // the row the keys chose stays chosen when the answer has it
    const kept = was === undefined ? -1 : rows.findIndex((r) => r.path === was && !r.current);
    active = kept >= 0 ? kept : filter.value.trim() === "" ? -1 : firstChoice(rows);
    paintActive();
  }

  async function load(): Promise<void> {
    const epoch = ++listEpoch;
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    first = undefined;
    listed = undefined;
    listedFor = "";
    failedFor = undefined;
    rows = [];
    active = -1;
    list.replaceChildren();
    note.hidden = false;
    note.textContent = `Loading the ${plural} in this folder…`;
    paintActive();
    let answer: WidgetListModelsWire;
    try {
      answer = await deps.list();
    } catch (err) {
      if (epoch !== listEpoch) return;
      note.hidden = true;
      note.textContent = "";
      listFailure(err);
      return;
    }
    if (epoch !== listEpoch) return;
    first = answer;
    listed = answer;
    // a text typed while the list loaded counts as typed now: its rows, its choice, and the server asked for it
    // when this answer left models out
    filtered();
  }

  async function choose(i: number): Promise<void> {
    const row = rows[i];
    if (busy || !listed || !row || row.current) return;
    busy = true;
    say(undefined);
    let reason: string | undefined;
    try {
      reason = await deps.open({ repo: listed.repo, path: row.path, root: listed.root });
    } catch (err) {
      reason = errorText(err);
    } finally {
      busy = false;
    }
    if (reason === undefined) handle.close();
    else say(reason);
  }

  filter.addEventListener("input", filtered);
  filter.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const key = e.key === "PageUp" ? "Home" : e.key === "PageDown" ? "End" : e.key;
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") {
      e.preventDefault();
      active = pickerMove(rows, active, key);
      paintActive();
    } else if (key === "Enter") {
      e.preventDefault();
      const at = active >= 0 ? active : firstChoice(rows);
      if (at >= 0) void choose(at);
    }
  });

  // ── the name form ──
  function renderWhere(): void {
    const at = newModelPath(place, name.value, notation);
    where.textContent = `Creates ${"path" in at ? at.path : `${place.folder}…${place.extension}`}`;
  }
  name.addEventListener("input", renderWhere);
  cancel.onclick = () => handle.close();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void createNow();
  });

  async function createNow(): Promise<void> {
    if (busy) return;
    const at = newModelPath(place, name.value, notation);
    if ("error" in at) {
      say(at.error);
      name.focus();
      return;
    }
    busy = true;
    say(undefined);
    submit.disabled = true;
    submit.textContent = "Creating…";
    let reason: string | undefined;
    try {
      reason = await deps.create(at.path);
    } catch (err) {
      reason = errorText(err);
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = "Create";
    }
    if (reason === undefined) {
      name.value = "";
      handle.close();
    } else say(reason);
  }

  // ── the panel ──
  function setMode(next: Mode): void {
    mode = next;
    // the picker's requests still out and its typing's pause belong to the mode left: their answers are dropped
    listEpoch++;
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    say(undefined);
    title.textContent = next === "open" ? `Open ${withArticle(noun)}` : `New ${noun}`;
    heading.replaceChild(icon(next === "open" ? "folder-open" : "file-plus"), heading.firstChild!);
    pick.hidden = next !== "open";
    form.hidden = next !== "new";
    if (next === "open") {
      filter.value = "";
      void load();
    } else {
      place = newModelPlace(deps.current(), notation);
      renderWhere();
    }
  }

  const field = (): HTMLElement => (mode === "open" ? filter : name);
  const handle: PanelHandle = chrome.registerPanel({
    id: "models",
    panel,
    heading,
    focus: field,
    returnFocus: () => (deps.returnFocus ? deps.returnFocus() : chrome.els.trigger),
    onClose() {
      listEpoch++;
      if (typing !== undefined) clearTimeout(typing);
      typing = undefined;
      deps.onClose?.();
    },
  });
  close.onclick = () => handle.close();

  function show(next: Mode): void {
    if (busy) return;
    setMode(next);
    if (handle.isOpen()) field().focus({ preventScroll: true });
    else handle.open();
  }

  return {
    showOpen: () => show("open"),
    showNew: () => show("new"),
    close: () => handle.close(),
    isOpen: () => handle.isOpen(),
  };
}
