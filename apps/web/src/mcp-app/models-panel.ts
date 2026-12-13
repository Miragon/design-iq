/**
 * designIQ local's "Open…" tree and "New <noun>…" name form
 * (docs/local-designiq-design.md "Widget changes" 9): ONE panel of the
 * widget's own (chrome/panel.ts) in two modes, opened from the menu and
 * without a toggle. The rules are core/tree.ts's and core/switch.ts's; this
 * module renders them.
 *
 *  - Open…: the models of every notation in the folder as a tree (WAI-ARIA
 *    tree view, one flat list of treeitems with level, set size and place).
 *    The models folder comes first (widget_list_folder), then the folders
 *    down to the open model, which show open with it marked "Open now"; any
 *    other folder is asked for when it first opens. Above the folders, while
 *    the filter is blank, the group "Recent" holds the models the models
 *    folder's answer names as shown there recently on this computer (from
 *    the modelers' records), newest first, at most five and never the open
 *    one, each with its folder beside its name (none for a model directly
 *    in the models folder); it folds as a folder does, without a server
 *    call. Its first row is active, the list scrolled to the top; without
 *    Recent the open model is the active row. Open… at a folder (a folder of
 *    the menu's path, showOpen(at)) opens the folders down to that one
 *    instead, with it the active row and in view, Recent still above; at the
 *    models folder itself or a folder outside it, the top: no folder opens,
 *    the first row is active (Recent's when it has one). A folder the
 *    answers do not list (gone since, holding no model the listing names,
 *    or left out of an answer that holds more) gives way to the top too,
 *    once the folders down to it have answered, and the callout says why.
 *    A row shows
 *    the notation's icon and the model's name (its file name too where two
 *    of a folder share one), and says beforehand what choosing it does: a
 *    model of another notation a designIQ modeler opens says "Opens through
 *    Claude" and is handed to Claude; a Markdown document or a board says
 *    "No modeler yet" and sends nothing. While either is active, the line
 *    under the tree says what to expect: the hand-off, or to ask Claude in
 *    the chat. Each kind has its own line with its own text, the description
 *    of every row of that kind, active or not. The filter field (a WAI-ARIA
 *    combobox whose popup is the tree, aria-activedescendant on both) keeps
 *    the focus while typed in: ↓/↑ go into the tree, Enter chooses the
 *    active row. In the tree: ↓/↑, → and ← (open, enter, close a folder, or
 *    go to its folder), Home/End, Enter and Space choose, type-ahead; Escape
 *    closes the panel and the focus goes back to the menu button. A folder
 *    holding more than its answer says "Showing <shown> of <total>. Type to
 *    filter." The filter narrows the rows at hand at once (the server's word
 *    rule, every word in the path or the name) and, once the typing pauses
 *    (debounceMs), asks widget_list_models across notations with its text,
 *    unless every folder is in and none holds more than its answer: the
 *    matches show under their folders, every folder open. Only the newest
 *    request's answer is shown, a failed one is asked again when typed
 *    again, and a text typed while the models folder loads counts once it
 *    arrives.
 *  - New <noun>…: a name and a notation (the seven a designIQ modeler
 *    opens, the widget's own chosen), the new model's path beside it (the
 *    open model's folder, the extension of the open model when it is of the
 *    chosen notation, else that notation's first); the heading follows the
 *    choice. The server's refusal shows its words and the typed name stays.
 *    A model of the widget's notation opens in place, one of another
 *    notation is handed to Claude once created.
 *
 * What a choice does is the composition's (core/widget.ts): `open`,
 * `handOff` and `create` resolve with the reason the model stays open, or
 * undefined when the switch or the hand-off went ahead, and the panel closes
 * then.
 * The copy says Claude: only Claude Desktop starts the desktop extension
 * whose modelers have this panel (local mode).
 * Colours from chrome.css and models.css on the ui-kit aliases.
 */
import type { WidgetFolderWire, WidgetListModelsWire } from "@designiq/contracts/live-host";
import { MODELER_NOTATIONS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import type { PanelHandle, WidgetChrome } from "./chrome/contracts.ts";
import { h } from "./chrome/dom.ts";
import { newModelPath, newModelPlace, type NewPlace } from "./core/switch.ts";
import {
  ancestorsOf,
  browseRows,
  filterModels,
  type FolderState,
  listsFolder,
  type ModelAction,
  moreNote,
  recentModels,
  searchRows,
  treeKey,
  type TreeMove,
  type TreeRow,
  typeAhead,
} from "./core/tree.ts";
import { icon, notationIcon } from "./icons.ts";

export interface ModelsPanelDeps {
  chrome: WidgetChrome;
  /** the registry notation on screen, read at every use (designIQ local's
   *  one widget swaps it): the tree's own, New…'s default */
  notation(): string;
  /** its noun, "Wardley Map" */
  noun(): string;
  /** the path of the model the canvas shows */
  current(): string | undefined;
  /** widget_list_folder: `path`, a folder an answer named, or the models folder without one */
  folder(path?: string): Promise<WidgetFolderWire>;
  /** widget_list_models across notations with the filter's text */
  list(query: string): Promise<WidgetListModelsWire>;
  /** how long the filter waits for the typing to pause before it asks the server; default 250 ms */
  debounceMs?: number;
  /** open the listed model `path` (of its answer's `repo` and `root`); the reason when the model stays open */
  open(to: { repo: string; path: string; root: string }): Promise<string | undefined>;
  /** ask Claude to open the listed model `path` of another notation in its own modeler; the reason when the
   *  canvas holds work that does not save */
  handOff(to: { path: string; notation: string }): Promise<string | undefined>;
  /** create `path` of `notation` and open it (in place for the widget's own, else through Claude); the
   *  reason (the server's refusal) when not */
  create(path: string, notation: string): Promise<string | undefined>;
  /** where the focus goes back on close (null: nowhere, a card takes it);
   *  default the menu button */
  returnFocus?(): HTMLElement | null;
  /** the panel closed (Escape, Close, a switch that went ahead) */
  onClose?(): void;
}

export interface ModelsPanel {
  /** the tree: lists the folder afresh; `at`, a repo-relative folder: opened down to it, with it active */
  showOpen(at?: string): void;
  /** the name form */
  showNew(): void;
  close(): void;
  isOpen(): boolean;
}

type Mode = "open" | "new";

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** a notation as New… offers it, in the SPA's words ("BPMN process", "Wardley Map") */
const choiceLabel = (id: string): string =>
  id === "bpmn" ? "BPMN process" : id === "dmn" ? "DMN decision" : (byId(id)?.label ?? id);

/** the filter text as a query: what decides whether two texts ask the same */
const asQuery = (text: string): string => text.trim().replace(/\s+/g, " ");

/** how long type-ahead keeps what was typed */
const TYPE_AHEAD_MS = 500;

/** what choosing a model row does, said on the row before anyone chooses it; a row of the widget's own notation
 *  opens in place and says nothing */
const TAGS: Readonly<Partial<Record<ModelAction, string>>> = {
  current: "Open now",
  "hand-off": "Opens through Claude",
  none: "No modeler yet",
};

/** the line under the tree while such a row is active, and the description of every such row, active or not */
const HINTS: Readonly<Partial<Record<ModelAction, string>>> = {
  "hand-off": "Choosing it asks Claude in the chat to open it in its own designIQ modeler.",
  none: "No designIQ modeler opens it yet. To work on it, ask Claude in the chat.",
};

/** the id of the line a row of `action` is described by */
const hintId = (action: string): string => `models-hint-${action}`;

export function mountModelsPanel(deps: ModelsPanelDeps): ModelsPanel {
  const { chrome } = deps;
  let mode: Mode = "open";
  /** the models folder's answer; undefined while it loads or when it failed */
  let root: WidgetFolderWire | undefined;
  /** the folders below it the tree asked for or shows open */
  const folders = new Map<string, FolderState>();
  /** an answer of an older load (the panel shown again) is dropped */
  let loadEpoch = 0;
  /** the models folder's answer failed: no "Loading…" any more */
  let loadFailed = false;
  let rows: TreeRow[] = [];
  /** the active row, by its key: kept across renders */
  let activeKey: string | undefined;
  /** the row the folders' tree had active before the filter took over */
  let browseKey: string | undefined;
  /** the keys or a click moved the active row since the filter's text changed */
  let touched = false;
  /** the filter's text is not blank: its rows show */
  let searching = false;
  /** the newest answer of the filter, and the query it answers */
  let search: { query: string; answer: WidgetListModelsWire } | undefined;
  /** folders the filter's tree shows closed */
  const collapsed = new Set<string>();
  /** the group "Recent" shows open: folded and unfolded here alone, open again on each Open… */
  let recentOpen = true;
  /** the query whose request failed, until the field's text changes */
  let failedFor: string | undefined;
  /** a list request in flight is answered only while it is the newest */
  let listEpoch = 0;
  /** the filter's pause before it asks the server */
  let typing: ReturnType<typeof setTimeout> | undefined;
  /** the error callout shows a failed list request (a newer answer clears it) */
  let listFailed = false;
  const debounceMs = deps.debounceMs ?? 250;
  /** type-ahead: what was typed, and when */
  let typed = "";
  let typedAt = 0;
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
  // a combobox over the tree (ARIA 1.2): the field points to the active row too, so a screen reader hears the row
  // Enter in it chooses and that row's description (a model of another notation goes to Claude, one no modeler
  // opens yet is Claude's to work on in the chat)
  const filter = h("input", {
    id: "models-filter",
    class: "input",
    type: "text",
    role: "combobox",
    autocomplete: "off",
    spellcheck: "false",
    "aria-haspopup": "tree",
    "aria-expanded": "true",
    "aria-autocomplete": "list",
    "aria-controls": "models-tree",
    placeholder: "Filter by name or path",
    "aria-label": "Filter models",
  });
  const tree = h("ul", { id: "models-tree", role: "tree", tabindex: "0", "aria-label": "Models in this folder" });
  const note = h("p", { class: "models-note", role: "status" });
  const scroller = h("div", { class: "panel-scroll" }, tree, note);
  // what choosing the active row does, when it is a model of another notation or one no modeler opens yet: one line
  // per kind with its own text (HINTS), the description of each row of that kind whichever row is active, and shown
  // while one of them is
  const hints = Object.entries(HINTS).map(([action, text]) => ({
    action,
    line: h("p", { id: hintId(action), class: "models-hint", hidden: "" }, text),
  }));
  const pick = h(
    "div",
    { class: "models-open" },
    h("div", { class: "models-row" }, filter),
    scroller,
    ...hints.map((hint) => hint.line),
  );
  // ── New <noun>… ──
  const name = h("input", {
    id: "models-name",
    class: "input",
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
  });
  // the notations a designIQ modeler opens, the widget's own chosen when the form shows
  const kind = h(
    "select",
    { id: "models-notation", class: "input" },
    ...MODELER_NOTATIONS.map((id) => h("option", { value: id }, choiceLabel(id))),
  );
  const where = h("p", { class: "models-where", id: "models-where" });
  name.setAttribute("aria-describedby", "models-where");
  kind.setAttribute("aria-describedby", "models-where");
  const cancel = h("button", { class: "pb", type: "button" }, "Cancel");
  const submit = h("button", { class: "pb primary", type: "submit" }, "Create");
  const form = h(
    "form",
    { id: "models-new", class: "models-form", novalidate: "" },
    h("label", { for: "models-name" }, "Name"),
    name,
    h("label", { for: "models-notation" }, "Notation"),
    kind,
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
    say(`Could not list the models: ${errorText(err)}`);
    listFailed = true;
  };

  // ── the tree ──
  const here = (): { notation: string; current: string | undefined } => ({
    notation: deps.notation(),
    current: deps.current(),
  });
  /** the filter's query; "" when the tree shows the folders */
  const query = (): string => asQuery(filter.value);
  /** the newest filter answer, when it answers the field's text */
  const answered = (): WidgetListModelsWire | undefined =>
    search !== undefined && search.query === query() ? search.answer : undefined;
  const rowId = (i: number): string => `models-row-${i}`;
  let active = -1;

  /** every model an answer brought, Recent's, the folders' and the filter's: what the filter narrows at once */
  function atHand(): WidgetFolderWire["models"] {
    const out = [...(root?.recent ?? []), ...(root?.models ?? [])];
    for (const state of folders.values()) out.push(...(state.answer?.models ?? []));
    out.push(...(search?.answer.models ?? []));
    return out;
  }

  /** every folder below the models folder is in and none holds more than its answer (a folder the tree cannot open
   *  counts in its folder's moreFolders): the filter needs no server */
  function complete(): boolean {
    if (!root) return false;
    const todo = [root];
    for (let at = todo.pop(); at; at = todo.pop()) {
      if (at.more > 0 || at.moreFolders > 0) return false;
      for (const f of at.folders) {
        const sub = folders.get(f.path)?.answer;
        if (!sub) return false;
        todo.push(sub);
      }
    }
    return true;
  }

  function computeRows(): TreeRow[] {
    if (!root) return [];
    const text = query();
    if (text === "") return browseRows(root, folders, here(), recentOpen);
    const answer = answered();
    const where = answer ?? root;
    const matches = answer ? answer.models : filterModels(atHand(), text);
    return searchRows(matches, root.folder, collapsed, { repo: where.repo, root: where.root }, here());
  }

  function noteText(): string | undefined {
    if (!root) return loadFailed ? undefined : "Loading the models in this folder…";
    const text = query();
    if (text === "") return rows.length === 0 ? "No models in this folder yet." : undefined;
    const answer = answered();
    if (answer && answer.more > 0) return moreNote(answer.models.length, answer.models.length + answer.more);
    // a failed request: the callout says so
    if (rows.length > 0 || failedFor === text) return undefined;
    if (answer || complete()) return `No models match “${filter.value.trim()}”.`;
    return "Searching the models in this folder…";
  }

  const actionable = (row: TreeRow | undefined): boolean =>
    row?.kind === "model" && (row.action === "switch" || row.action === "hand-off");
  /** a folder or the group "Recent": Enter, Space, a click and the arrow keys open and close it */
  type Foldable = TreeRow & { kind: "folder" | "group" };
  const foldable = (row: TreeRow | undefined): row is Foldable => row?.kind === "folder" || row?.kind === "group";

  function rowNode(row: TreeRow, i: number): HTMLElement {
    const li = h("li", {
      id: rowId(i),
      role: "treeitem",
      class: `tree-row tree-${row.kind}`,
      "aria-level": String(row.level),
      "aria-setsize": String(row.setsize),
      "aria-posinset": String(row.posinset),
      "aria-selected": "false",
    });
    li.style.setProperty("--level", String(row.level));
    if (row.kind === "folder" || row.kind === "group") {
      li.setAttribute("aria-expanded", String(row.expanded));
      li.setAttribute("aria-label", `${row.label}, ${row.count} ${row.count === 1 ? "model" : "models"}`);
      li.title = row.kind === "folder" ? row.path : "Models shown recently in this folder on this computer";
      const glyph = row.kind === "group" ? "rotate-ccw-clock" : row.expanded ? "folder-open" : "folder";
      li.append(
        icon("chevron-right", 14, "tree-chevron"),
        h("span", { class: "tree-icon" }, icon(glyph)),
        h("span", { class: "tree-label" }, row.label),
        h("span", { class: "tree-count" }, String(row.count)),
      );
    } else if (row.kind === "model") {
      li.title = row.path;
      if (!actionable(row)) li.setAttribute("aria-disabled", "true");
      if (HINTS[row.action] !== undefined) li.setAttribute("aria-describedby", hintId(row.action));
      const tag = TAGS[row.action];
      li.append(
        h("span", { class: "tree-icon" }, icon(notationIcon(row.notation))),
        h("span", { class: "tree-label" }, row.label),
        row.file !== undefined ? h("span", { class: "tree-file" }, row.file) : "",
        // a Recent row's folder, so two models of one name in two folders tell apart
        row.folder !== undefined ? h("span", { class: "sr-only" }, ", in ") : "",
        row.folder !== undefined ? h("span", { class: "tree-dir" }, row.folder) : "",
        h("span", { class: "sr-only" }, `, ${byId(row.notation)?.noun.singular ?? row.notation}`),
        tag ? h("span", { class: "models-tag" }, tag) : "",
      );
    } else {
      li.setAttribute("aria-disabled", "true");
      li.append(h("span", { class: "tree-label" }, row.text));
    }
    li.addEventListener("click", () => {
      active = i;
      activeKey = row.key;
      touched = true;
      // the line under the tree may show now and take room from the rows: the row clicked stays in view
      paintActive(true);
      if (foldable(row)) toggle(row);
      else if (actionable(row)) void choose(row);
    });
    return li;
  }

  /** the active row's look and the pointers to it, the tree's and the filter field's */
  function paintActive(scroll = false): void {
    tree.querySelectorAll<HTMLElement>('[role="treeitem"]').forEach((li, i) => {
      li.setAttribute("aria-selected", String(i === active));
    });
    const row = rows[active];
    const shows = row?.kind === "model" ? row.action : undefined;
    for (const hint of hints) hint.line.hidden = hint.action !== shows;
    if (active < 0) {
      tree.removeAttribute("aria-activedescendant");
      filter.removeAttribute("aria-activedescendant");
    } else {
      tree.setAttribute("aria-activedescendant", rowId(active));
      filter.setAttribute("aria-activedescendant", rowId(active));
      if (scroll) document.getElementById(rowId(active))?.scrollIntoView?.({ block: "nearest" });
    }
  }

  /** the rows afresh from the answers, the active row kept by its key */
  function render(): void {
    rows = computeRows();
    tree.replaceChildren(...rows.map(rowNode));
    if (query() !== "" && !touched) {
      // the filter chooses its first match this modeler opens in place, else the first it hands to Claude;
      // Enter in the field chooses it
      const inPlace = rows.findIndex((r) => r.kind === "model" && r.action === "switch");
      active = inPlace >= 0 ? inPlace : rows.findIndex(actionable);
      if (active >= 0) activeKey = rows[active]!.key;
    } else active = activeKey === undefined ? -1 : rows.findIndex((r) => r.key === activeKey);
    const text = noteText();
    note.hidden = text === undefined;
    note.textContent = text ?? "";
    paintActive(true);
  }

  /** a folder of the tree asked for: its rows once its answer is in, the newest load's only */
  async function loadFolder(path: string): Promise<void> {
    const epoch = loadEpoch;
    const state = folders.get(path) ?? { loading: false, expanded: true };
    state.loading = true;
    folders.set(path, state);
    let answer: WidgetFolderWire;
    try {
      answer = await deps.folder(path);
    } catch (err) {
      if (epoch !== loadEpoch) return;
      state.loading = false;
      state.expanded = false;
      say(`Could not list the models in ${path}: ${errorText(err)}`);
      render();
      return;
    }
    if (epoch !== loadEpoch) return;
    state.loading = false;
    state.answer = answer;
    render();
  }

  /** open or close a folder: the filter's in its own set, the folders' asked for when first opened; the group
   *  "Recent" here alone, never asking the server */
  function setExpanded(row: Foldable, open: boolean): void {
    if (row.kind === "group") {
      recentOpen = open;
      render();
      return;
    }
    if (query() !== "") {
      if (open) collapsed.delete(row.path);
      else collapsed.add(row.path);
      render();
      return;
    }
    const state = folders.get(row.path) ?? { loading: false, expanded: false };
    state.expanded = open;
    folders.set(row.path, state);
    if (open && !state.answer && !state.loading) void loadFolder(row.path);
    render();
  }
  const toggle = (row: Foldable): void => setExpanded(row, !row.expanded);

  /** the models folder, then the folders down to the open model, which show open; the first Recent row active,
   *  else the open model. `at` (Open… at a folder): the folders down to it instead, it active; the top when it is
   *  the models folder or lies outside it, and once the answers are in when they do not list it, with a line why */
  async function load(at?: string): Promise<void> {
    const epoch = ++loadEpoch;
    listEpoch++;
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    root = undefined;
    folders.clear();
    collapsed.clear();
    recentOpen = true;
    loadFailed = false;
    search = undefined;
    failedFor = undefined;
    touched = false;
    const current = deps.current();
    activeKey = at !== undefined ? `folder:${at}` : current === undefined ? undefined : `model:${current}`;
    browseKey = undefined;
    render();
    let answer: WidgetFolderWire;
    try {
      answer = await deps.folder();
    } catch (err) {
      if (epoch !== loadEpoch) return;
      loadFailed = true;
      listFailure(err);
      render();
      return;
    }
    if (epoch !== loadEpoch) return;
    root = answer;
    const recent = recentModels(answer, here());
    // the folders that open: down to the open model, or to `at` itself
    const down = at === undefined ? ancestorsOf(current, answer.folder) : ancestorsOf(`${at}/_`, answer.folder);
    // Open…: Recent above the tree, its first row; Open… at the models folder itself or one outside it: the top,
    // Recent's first row or else the tree's. The list at its top, so the group shows whole above it
    if (at === undefined ? recent.length > 0 : down.length === 0) {
      activeKey = topKey();
      // a text typed while the folder loaded kept the row active before as the one to return to: a cleared
      // filter comes back to this row instead
      if (searching) browseKey = activeKey;
      scroller.scrollTop = 0;
    }
    for (const path of down) folders.set(path, { loading: true, expanded: true });
    // a text typed while the folder loaded counts as typed now
    if (query() !== "") filtered();
    else render();
    await Promise.all(down.map((path) => loadFolder(path)));
    if (at === undefined || down.length === 0 || epoch !== loadEpoch || listsFolder(answer, folders, at)) return;
    // Open… at a folder the answers do not list: the top, as at the models folder, and why. A folder whose answer
    // failed said so already
    if (down.every((path) => folders.get(path)?.answer !== undefined)) {
      const own = folders.get(at)!.answer!;
      const holds = own.folders.length + own.models.length + own.moreFolders + own.more > 0;
      // gone since, or holding no model the tree lists, the server answers empty; else an answer above left it out
      say(holds ? `${at} is not among the folders shown. Type to filter.` : `The tree lists no model in ${at}.`);
    }
    // the folder's row stays the one to go to until a key, a click or the filter moved on
    const was = `folder:${at}`;
    if (searching) {
      if (browseKey === was) browseKey = topKey();
    } else if (activeKey === was) {
      activeKey = topKey();
      scroller.scrollTop = 0;
    }
    render();
  }

  /** the tree's top: Recent's first row while the group shows open, else the tree's first */
  function topKey(): string | undefined {
    if (!root) return undefined;
    const recent = recentModels(root, here());
    return recent.length > 0 && recentOpen
      ? `recent:${recent[0]!.path}`
      : browseRows(root, folders, here(), recentOpen)[0]?.key;
  }

  /** the field's text changed: the rows at hand at once, the server once the typing pauses */
  function filtered(): void {
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    // typed: a text whose query failed is a new try; a request in flight answers a text the field no longer holds
    failedFor = undefined;
    listEpoch++;
    const text = query();
    if (text === "") {
      if (searching) activeKey = browseKey;
      searching = false;
      touched = false;
      render();
      return;
    }
    if (!searching) {
      browseKey = activeKey;
      collapsed.clear();
      searching = true;
    }
    touched = false;
    render();
    if (root && answered() === undefined && !complete()) typing = setTimeout(() => void ask(text), debounceMs);
  }

  /** widget_list_models across notations with the filter's text; its answer only while it is the newest request */
  async function ask(text: string): Promise<void> {
    typing = undefined;
    const epoch = ++listEpoch;
    let answer: WidgetListModelsWire;
    try {
      answer = await deps.list(text);
    } catch (err) {
      if (epoch !== listEpoch) return;
      // the rows stay; the text typed again, also the same one, asks again
      failedFor = text;
      listFailure(err);
      render();
      return;
    }
    if (epoch !== listEpoch) return;
    if (listFailed) say(undefined);
    search = { query: text, answer };
    render();
  }

  /** a model of the widget's notation opens in place, one of another notation through Claude */
  async function choose(row: TreeRow): Promise<void> {
    if (busy || !actionable(row) || row.kind !== "model") return;
    busy = true;
    say(undefined);
    let reason: string | undefined;
    try {
      reason =
        row.action === "switch"
          ? await deps.open({ repo: row.repo, path: row.path, root: row.root })
          : await deps.handOff({ path: row.path, notation: row.notation });
    } catch (err) {
      reason = errorText(err);
    } finally {
      busy = false;
    }
    if (reason === undefined) handle.close();
    else say(reason);
  }

  /** a tree key: the active row, and the folder it opens or closes */
  function move(to: TreeMove): void {
    active = to.active;
    activeKey = rows[active]?.key;
    touched = true;
    const row = rows[active];
    if (foldable(row) && (to.expand !== undefined || to.collapse !== undefined))
      setExpanded(row, to.expand !== undefined);
    else paintActive(true);
  }

  filter.addEventListener("input", filtered);
  filter.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // into the tree, at its active row
      e.preventDefault();
      if (active < 0 && rows.length > 0) move({ active: 0 });
      tree.focus({ preventScroll: true });
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (foldable(row)) toggle(row);
      else if (row) void choose(row);
    }
  });
  tree.addEventListener("keydown", (e) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = treeKey(rows, active, e.key);
    if (to) {
      e.preventDefault();
      e.stopPropagation();
      move(to);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      const row = rows[active];
      if (foldable(row)) toggle(row);
      else if (row) void choose(row);
      return;
    }
    // type-ahead: a printable character
    if ([...e.key].length !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    const now = Date.now();
    typed = now - typedAt > TYPE_AHEAD_MS ? e.key : typed + e.key;
    typedAt = now;
    // the same letter again goes round the rows that start with it
    const same = [...typed].every((c) => c === typed[0]);
    move({ active: typeAhead(rows, active, same ? typed[0]! : typed) });
  });

  // ── the name form ──
  /** the notation the form creates: the one on screen until the user chooses another */
  let chosen = deps.notation();
  const nounOf = (id: string): string => (id === deps.notation() ? deps.noun() : (byId(id)?.noun.singular ?? id));
  function renderWhere(): void {
    const at = newModelPath(place, name.value, chosen);
    where.textContent = `Creates ${"path" in at ? at.path : `${place.folder}…${place.extension}`}`;
  }
  /** the heading and the path follow the chosen notation; the typed name stays */
  function pickNotation(id: string): void {
    chosen = id;
    kind.value = id;
    place = newModelPlace(deps.current(), id);
    title.textContent = `New ${nounOf(id)}`;
    renderWhere();
  }
  name.addEventListener("input", renderWhere);
  kind.addEventListener("change", () => pickNotation(kind.value));
  cancel.onclick = () => handle.close();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void createNow();
  });

  async function createNow(): Promise<void> {
    if (busy) return;
    const at = newModelPath(place, name.value, chosen);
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
      reason = await deps.create(at.path, chosen);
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
  /** `at`: Open… at that folder (load) */
  function setMode(next: Mode, at?: string): void {
    mode = next;
    // the tree's requests still out and its typing's pause belong to the mode left: their answers are dropped
    listEpoch++;
    loadEpoch++;
    if (typing !== undefined) clearTimeout(typing);
    typing = undefined;
    say(undefined);
    title.textContent = next === "open" ? "Open a model" : `New ${deps.noun()}`;
    heading.replaceChild(icon(next === "open" ? "folder-open" : "file-plus"), heading.firstChild!);
    pick.hidden = next !== "open";
    form.hidden = next !== "new";
    if (next === "open") {
      filter.value = "";
      searching = false;
      void load(at);
    } else pickNotation(deps.notation());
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
      loadEpoch++;
      if (typing !== undefined) clearTimeout(typing);
      typing = undefined;
      deps.onClose?.();
    },
  });
  close.onclick = () => handle.close();

  function show(next: Mode, at?: string): void {
    if (busy) return;
    setMode(next, at);
    if (handle.isOpen()) field().focus({ preventScroll: true });
    else handle.open();
  }

  return {
    showOpen: (at) => show("open", at),
    showNew: () => show("new"),
    close: () => handle.close(),
    isOpen: () => handle.isOpen(),
  };
}
