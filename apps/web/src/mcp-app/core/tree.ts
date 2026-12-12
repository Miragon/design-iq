/**
 * designIQ local's "Open…" tree (docs/local-designiq-design.md "Widget
 * changes" 9) as DOM-free rules: what choosing a model does in this widget,
 * the rows of the browsed folders (one widget_list_folder answer each, a
 * folder asked for when it first opens), the rows of a filter
 * (widget_list_models across notations: its matches under their folders,
 * every folder open), the WAI-ARIA tree keys, type-ahead, the folders
 * down to the open model, which open when the tree shows, and whether the
 * answers list a folder (Open… at a folder, listsFolder). models-panel.ts
 * renders the rows; the panel is one flat list of treeitems whose level,
 * set size and place the rows carry.
 *
 * Above the folders, while the filter is blank, the group "Recent": the
 * models the models folder's answer names as shown there recently
 * (WidgetFolderWire.recent, designIQ local's, from the modelers' records),
 * newest first, without the model the widget shows, at most five, each with
 * its folder beside its name (none for a model directly in the models
 * folder). It folds as a folder does, on the client alone.
 *
 * A row's label is the model's own name, else its file stem; two models of
 * one folder with the same label show their file names too. A model row
 * carries its action (modelAction), so the panel says beforehand what
 * choosing it does. Every row can be reached by the keys, the ones without
 * an action (the open model, a Markdown document, a board, a note) as well:
 * they never trap the focus.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetFolderWire, WidgetModelWire } from "@designiq/contracts/live-host";
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { modelStem } from "@designiq/notations";

/**
 * What choosing a model does here: nothing for the one open now ("Open now"),
 * a switch in place for one of the widget's own notation, a hand-off to
 * Claude for one another designIQ modeler opens ("Opens through Claude"),
 * nothing for one no designIQ modeler opens yet (Markdown, a board: "No
 * modeler yet", and the line under the tree says to ask Claude in the chat).
 */
export type ModelAction = "current" | "switch" | "hand-off" | "none";

/** the notations a designIQ modeler opens, in the widgets' order: what New… offers */
export const MODELER_NOTATIONS: readonly string[] = MCP_APP_WIDGETS.map((w) => w.notation);

const MODELERS: ReadonlySet<string> = new Set(MODELER_NOTATIONS);

/** whether a designIQ modeler opens the notation */
export const hasModeler = (notation: string): boolean => MODELERS.has(notation);

/** where the widget is: its notation and the path of the model it shows */
export interface Here {
  notation: string;
  current: string | undefined;
}

export function modelAction(model: { path: string; notation: string }, here: Here): ModelAction {
  if (model.path === here.current) return "current";
  if (model.notation === here.notation) return "switch";
  return hasModeler(model.notation) ? "hand-off" : "none";
}

interface RowBase {
  /** stable across renders: the active row is kept by it */
  key: string;
  /** aria-level, 1 for the models folder's own rows */
  level: number;
  /** the index of the row's folder row, -1 at the top level */
  parent: number;
  /** aria-setsize and aria-posinset: the rows of the same folder */
  setsize: number;
  posinset: number;
}

export interface FolderRow extends RowBase {
  kind: "folder";
  path: string;
  label: string;
  /** the models below it (a filter's: the matches below it) */
  count: number;
  expanded: boolean;
}

/** the group "Recent" above the folders: the models shown there recently */
export interface GroupRow extends RowBase {
  kind: "group";
  label: string;
  /** the models in it */
  count: number;
  expanded: boolean;
}

export interface ModelRow extends RowBase {
  kind: "model";
  path: string;
  notation: string;
  label: string;
  /** the file name, when another model of its folder has the same label */
  file?: string;
  /** a Recent row's folder, relative to the models folder; absent for one directly in it and in the tree */
  folder?: string;
  action: ModelAction;
  /** the root id and the folder of the answer that listed it: where a switch opens it */
  repo: string;
  root: string;
}

/** a line in a folder that is no model: it loads, it holds more than its answer, it is empty */
export interface NoteRow extends RowBase {
  kind: "note";
  text: string;
}

export type TreeRow = FolderRow | GroupRow | ModelRow | NoteRow;

/** the key of the group "Recent" */
export const RECENT_KEY = "group:recent";

/** how many models Recent shows at most */
export const RECENT_SHOWN = 5;

/** a folder of the browsed tree: its newest answer, whether one is under way, whether it shows open */
export interface FolderState {
  answer?: WidgetFolderWire;
  loading: boolean;
  expanded: boolean;
}

/** a row before its place in the list is known */
type Item =
  | { kind: "folder"; path: string; count: number; expanded: boolean; children?: () => Item[] }
  | { kind: "group"; key: string; label: string; expanded: boolean; models: Item[] }
  | { kind: "model"; model: WidgetModelWire; repo: string; root: string; key?: string; folder?: string }
  | { kind: "note"; key: string; text: string };

const lastSegment = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** code point order: the same on every platform and locale */
const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

const labelOf = (model: WidgetModelWire): string => model.name ?? modelStem(lastSegment(model.path));

/** the items as rows, depth first: an open folder's children right below it */
function flatten(items: readonly Item[], here: Here): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (group: readonly Item[], level: number, parent: number): void => {
    // the labels two models of this folder share: their rows name the file too
    const seen = new Map<string, number>();
    for (const item of group) {
      if (item.kind !== "model") continue;
      const label = labelOf(item.model).toLowerCase();
      seen.set(label, (seen.get(label) ?? 0) + 1);
    }
    group.forEach((item, i) => {
      const base = { level, parent, setsize: group.length, posinset: i + 1 };
      if (item.kind === "note") {
        rows.push({ ...base, kind: "note", key: item.key, text: item.text });
        return;
      }
      if (item.kind === "model") {
        const { model } = item;
        const label = labelOf(model);
        rows.push({
          ...base,
          kind: "model",
          key: item.key ?? `model:${model.path}`,
          path: model.path,
          notation: model.notation,
          label,
          ...((seen.get(label.toLowerCase()) ?? 0) > 1 ? { file: lastSegment(model.path) } : {}),
          ...(item.folder ? { folder: item.folder } : {}),
          action: modelAction(model, here),
          repo: item.repo,
          root: item.root,
        });
        return;
      }
      if (item.kind === "group") {
        const at = rows.length;
        rows.push({
          ...base,
          kind: "group",
          key: item.key,
          label: item.label,
          count: item.models.length,
          expanded: item.expanded,
        });
        if (item.expanded) walk(item.models, level + 1, at);
        return;
      }
      const at = rows.length;
      rows.push({
        ...base,
        kind: "folder",
        key: `folder:${item.path}`,
        path: item.path,
        label: lastSegment(item.path),
        count: item.count,
        expanded: item.expanded,
      });
      if (item.expanded && item.children) walk(item.children(), level + 1, at);
    });
  };
  walk(items, 1, -1);
  return rows;
}

/** "Showing 500 of 812. Type to filter.": the folder holds more than its answer */
export const moreNote = (shown: number, total: number): string => `Showing ${shown} of ${total}. Type to filter.`;

/** one folder answer's items: its folders, its models, and a note when it left some out or holds nothing */
function folderItems(answer: WidgetFolderWire, folders: ReadonlyMap<string, FolderState>): Item[] {
  const shown = answer.folders.length + answer.models.length;
  const left = answer.moreFolders + answer.more;
  const items: Item[] = [
    ...answer.folders.map((f): Item => {
      const state = folders.get(f.path);
      const sub = state?.answer;
      return {
        kind: "folder",
        path: f.path,
        count: f.models,
        expanded: state?.expanded === true,
        children: () =>
          sub
            ? folderItems(sub, folders)
            : state?.loading
              ? [{ kind: "note", key: `note:${f.path}:loading`, text: "Loading…" }]
              : [],
      };
    }),
    ...answer.models.map((model): Item => ({ kind: "model", model, repo: answer.repo, root: answer.root })),
  ];
  if (left > 0) items.push({ kind: "note", key: `note:${answer.folder}:more`, text: moreNote(shown, shown + left) });
  else if (shown === 0) items.push({ kind: "note", key: `note:${answer.folder}:empty`, text: "No models here." });
  return items;
}

/** the folder of `path` relative to the models folder `root` ("." the repository); "" directly in it */
function folderIn(path: string, root: string): string {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (root === ".") return dir;
  if (dir === root) return "";
  return dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : dir;
}

/** the models Recent shows of the models folder's answer: its `recent` without the model the widget shows, at
 *  most RECENT_SHOWN, newest first */
export function recentModels(root: WidgetFolderWire, here: Here): WidgetModelWire[] {
  return (root.recent ?? []).filter((model) => model.path !== here.current).slice(0, RECENT_SHOWN);
}

/**
 * The browsed tree's rows: the group "Recent" first when it has models
 * (recentModels; folded unless `recentOpen`), each keyed `recent:<path>`, then
 * the models folder's answer at the top level, and below each open folder its
 * own answer, a "Loading…" note while it is asked for, a note when it holds
 * more than its answer or nothing at all. The models folder holding nothing
 * has no rows (the panel says so).
 */
export function browseRows(
  root: WidgetFolderWire,
  folders: ReadonlyMap<string, FolderState>,
  here: Here,
  recentOpen = true,
): TreeRow[] {
  if (root.folders.length + root.models.length + root.moreFolders + root.more === 0) return [];
  const recent = recentModels(root, here);
  const group: Item[] =
    recent.length === 0
      ? []
      : [
          {
            kind: "group",
            key: RECENT_KEY,
            label: "Recent",
            expanded: recentOpen,
            models: recent.map((model): Item => ({
              kind: "model",
              model,
              repo: root.repo,
              root: root.root,
              key: `recent:${model.path}`,
              folder: folderIn(model.path, root.folder),
            })),
          },
        ];
  return flatten([...group, ...folderItems(root, folders)], here);
}

interface Dir {
  path: string;
  dirs: Map<string, Dir>;
  models: WidgetModelWire[];
  count: number;
}

/**
 * A filter's rows: the matches (widget_list_models across notations) under
 * their folders below the models folder `root` ("." the repository), every
 * folder open but those in `collapsed`, each with the count of matches below
 * it; folders first, then models, each by path.
 */
export function searchRows(
  matches: readonly WidgetModelWire[],
  root: string,
  collapsed: ReadonlySet<string>,
  where: { repo: string; root: string },
  here: Here,
): TreeRow[] {
  const top: Dir = { path: root, dirs: new Map(), models: [], count: 0 };
  for (const model of matches) {
    const inside = root === "." || model.path.startsWith(`${root}/`);
    const rel = !inside ? lastSegment(model.path) : root === "." ? model.path : model.path.slice(root.length + 1);
    const segments = rel.split("/");
    let dir = top;
    for (const segment of segments.slice(0, -1)) {
      const path = dir.path === "." ? segment : `${dir.path}/${segment}`;
      let next = dir.dirs.get(segment);
      if (!next) {
        next = { path, dirs: new Map(), models: [], count: 0 };
        dir.dirs.set(segment, next);
      }
      next.count++;
      dir = next;
    }
    dir.models.push(model);
  }
  const items = (dir: Dir): Item[] => [
    ...[...dir.dirs.values()].sort(byPath).map((d): Item => ({
      kind: "folder",
      path: d.path,
      count: d.count,
      expanded: !collapsed.has(d.path),
      children: () => items(d),
    })),
    ...[...dir.models].sort(byPath).map((model): Item => ({ kind: "model", model, ...where })),
  ];
  return flatten(items(top), here);
}

/** what a tree key does: the row it moves to, and the folder (its path) or the group (its key) it opens or closes */
export type TreeMove = { active: number; expand?: string; collapse?: string };

/**
 * The WAI-ARIA tree keys (APG tree view) on the visible rows: ↓/↑ one row,
 * stopping at the ends; Home/End the first and the last; → opens a closed
 * folder, enters an open one (its first row), does nothing on a model; ←
 * closes an open folder, else goes to the row's folder. The group "Recent"
 * opens and closes as a folder does. `active` -1: none yet. undefined: not a
 * tree key.
 */
export function treeKey(rows: readonly TreeRow[], active: number, key: string): TreeMove | undefined {
  const last = rows.length - 1;
  if (!["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"].includes(key)) return undefined;
  if (rows.length === 0) return { active: -1 };
  const at = Math.min(Math.max(active, -1), last);
  const row = rows[at];
  switch (key) {
    case "ArrowDown":
      return { active: at < 0 ? 0 : Math.min(at + 1, last) };
    case "ArrowUp":
      return { active: at < 0 ? 0 : Math.max(at - 1, 0) };
    case "Home":
      return { active: 0 };
    case "End":
      return { active: last };
    case "ArrowRight":
      if (row?.kind !== "folder" && row?.kind !== "group") return { active: Math.max(at, 0) };
      if (!row.expanded) return { active: at, expand: row.kind === "folder" ? row.path : row.key };
      return { active: rows[at + 1]?.parent === at ? at + 1 : at };
    default:
      // ArrowLeft
      if (!row) return { active: 0 };
      if ((row.kind === "folder" || row.kind === "group") && row.expanded) {
        return { active: at, collapse: row.kind === "folder" ? row.path : row.key };
      }
      return { active: row.parent >= 0 ? row.parent : at };
  }
}

const rowText = (row: TreeRow): string => (row.kind === "note" ? row.text : row.label).toLowerCase();

/**
 * Type-ahead (APG tree view): the next row whose name starts with `typed`, in
 * any case, from the row after the active one round the end; a text longer
 * than one character starts at the active row, so typing on keeps a row that
 * still matches. No match: the active row stays.
 */
export function typeAhead(rows: readonly TreeRow[], active: number, typed: string): number {
  const text = typed.toLowerCase();
  if (text === "" || rows.length === 0) return active;
  const start = text.length > 1 ? Math.max(active, 0) : active + 1;
  for (let i = 0; i < rows.length; i++) {
    const at = (((start + i) % rows.length) + rows.length) % rows.length;
    if (rowText(rows[at]!).startsWith(text)) return at;
  }
  return active;
}

/** a text as the filter compares it: lower case, then composed (NFC), as the server's rule does */
const fold = (text: string): string => text.toLowerCase().normalize("NFC");

/**
 * The filter's rule, widget_list_models' own (apps/local/src/domain/model-list.ts
 * matchesQuery): every word of `text` in the model's path or name, in any case
 * and either Unicode composition (a name macOS stores decomposed matches a word
 * typed composed). A model listed twice (by two answers) counts once.
 */
export function filterModels(models: readonly WidgetModelWire[], text: string): WidgetModelWire[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  return models.filter((model) => {
    if (seen.has(model.path)) return false;
    seen.add(model.path);
    const hay = fold(`${model.path}\n${model.name ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

/** the folders between the models folder `root` ("." the repository) and the model `path`, top down */
export function ancestorsOf(path: string | undefined, root: string): string[] {
  if (path === undefined) return [];
  if (root !== "." && !path.startsWith(`${root}/`)) return [];
  const rel = root === "." ? path : path.slice(root.length + 1);
  const segments = rel.split("/").slice(0, -1);
  const out: string[] = [];
  let at = root;
  for (const segment of segments) {
    at = at === "." ? segment : `${at}/${segment}`;
    out.push(at);
  }
  return out;
}

/**
 * Whether the answers at hand list the folder `at` below the models folder (`root`, its answer): each folder down to
 * it named in the answer of the one above, the models folder's first, so its row shows once they are open. Not a
 * folder gone since or one holding no model the tree lists (the server answers it empty and the answer above names
 * it not), one an answer left out (that answer holds more than it lists), nor one below a folder whose answer is not
 * in.
 */
export function listsFolder(root: WidgetFolderWire, folders: ReadonlyMap<string, FolderState>, at: string): boolean {
  let above: WidgetFolderWire | undefined = root;
  for (const path of ancestorsOf(`${at}/_`, root.folder)) {
    if (!above?.folders.some((f) => f.path === path)) return false;
    above = folders.get(path)?.answer;
  }
  return true;
}
