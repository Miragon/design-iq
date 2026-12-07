/**
 * designIQ local's "Open…" and "New <noun>…" (docs/local-designiq-design.md
 * "Widget changes" 9) as DOM-free rules: the switch itself, what the picker
 * lists and how its keys move, and where a new model goes. models-panel.ts
 * renders them; core/widget.ts binds them to the lifecycle and the app.
 *
 * A switch never drops unsaved work: it saves the canvas first
 * (lifecycle.flushNow) and goes ahead only when that left nothing unsaved,
 * and it waits for a draft the notation's extras hold beside the canvas (the
 * DMN Checks card's unsaved test case), which no flush saves. A
 * refused save, a conflict (its decision card), no connection: the model
 * stays open and the reason says why. Then lifecycle.load, which releases the
 * claim on the model it leaves and claims the new one; the change probe, the
 * title and the save report follow the document the lifecycle shows. A
 * create is held to the same rule before it writes anything, so a refused
 * save never leaves a new file behind that nobody switched to, and again
 * before it loads the new file: the canvas stays live while the server
 * writes, and an edit made then is saved first or keeps this model open.
 * The one exception is a file that is gone: its card says that opening
 * another model discards the canvas, which nothing can save any more.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetModelWire } from "@designiq/contracts/live-host";
import { byId } from "@designiq/notations";

import type { DocRef, LifecycleState, ModelInput } from "./lifecycle.ts";

/** the lifecycle as a switch sees it */
export interface SwitchHost {
  /** waits for a save in flight, then saves a pending edit */
  flushNow(): Promise<void>;
  state(): LifecycleState;
  /** rejects with a LoadError: the caller shows its card */
  load(input: ModelInput): Promise<void>;
  /** the document the canvas shows */
  document(): DocRef | undefined;
  /** why a draft the notation's extras hold (the DMN Checks card's test
   *  case) keeps the model open; undefined when there is none */
  draft?(): string | undefined;
}

export type SwitchVerdict = { ok: true; doc: DocRef } | { ok: false; reason: string };

/** why the canvas may not be left now; undefined when everything on it is saved */
export function unsavedReason(s: LifecycleState): string | undefined {
  if (s.inactive) {
    // another modeler of this chat opened the model last: maybe an older one, through its own Open…
    return "This copy is read-only now. Keep working in the modeler in this chat that opened this model last.";
  }
  if (s.paused) {
    return "Your last change is waiting for your decision on the card below, so this model stays open. Decide there first.";
  }
  if (s.failed) {
    return (
      "Your last change could not be saved, so this model stays open. " +
      "Save it with Save now, or discard it with Reload latest version."
    );
  }
  if (s.dirty || s.saving)
    return "Your last change is still being saved, so this model stays open. Try again in a moment.";
  return undefined;
}

/** save what the canvas holds; the reason it may not be left, if any */
async function settle(host: SwitchHost, discard: boolean): Promise<string | undefined> {
  // a draft beside the canvas first: the flush cannot save it (a file that is gone takes it along)
  const draft = discard ? undefined : host.draft?.();
  if (draft !== undefined) return draft;
  if (!discard) await host.flushNow();
  const s = host.state();
  // a file that is gone keeps no edit to save: only a superseded copy stays put
  return discard ? (s.inactive ? unsavedReason(s) : undefined) : unsavedReason(s);
}

/** the load the switch started is the one the canvas shows */
async function open(host: SwitchHost, to: DocRef): Promise<SwitchVerdict> {
  await host.load({ repo: to.repo, path: to.path });
  const doc = host.document();
  if (doc?.repo === to.repo && doc.path === to.path) return { ok: true, doc };
  // a newer load took the widget meanwhile (the change probe's, a tool input)
  return { ok: false, reason: "Another model opened in this modeler meanwhile." };
}

/**
 * "Open…": the model `to` in this widget, after the canvas is saved.
 * `discard`: the open file is gone (its card said what that means).
 */
export async function switchModel(host: SwitchHost, to: DocRef, o: { discard?: boolean } = {}): Promise<SwitchVerdict> {
  const held = await settle(host, o.discard === true);
  if (held !== undefined) return { ok: false, reason: held };
  return open(host, to);
}

/** what a create answers: the new model and the folder it went into */
export type CreateVerdict = { ok: true; doc: DocRef; root?: string } | { ok: false; reason: string; refused?: true };

/**
 * "New <noun>…": after the canvas is saved, `create` writes the new model (the
 * server's create, gated as create_model is), and the widget opens it. A
 * refusal comes back with the server's words (`refused`); nothing loads.
 * The canvas stays live while the server writes, so an edit made meanwhile is
 * saved before the load; when that save does not go through, the new model
 * exists but this one stays open, and the reason says both.
 */
export async function createThenOpen(
  host: SwitchHost,
  create: () => Promise<{ repo: string; path: string; root?: string }>,
  o: { discard?: boolean } = {},
): Promise<CreateVerdict> {
  const held = await settle(host, o.discard === true);
  if (held !== undefined) return { ok: false, reason: held };
  let made: { repo: string; path: string; root?: string };
  try {
    made = await create();
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err), refused: true };
  }
  const still = await settle(host, o.discard === true);
  if (still !== undefined)
    return { ok: false, reason: `Created ${made.path}. ${still} Open it from the menu's Open… afterwards.` };
  const opened = await open(host, { repo: made.repo, path: made.path });
  if (!opened.ok) return opened;
  return { ok: true, doc: opened.doc, ...(made.root !== undefined ? { root: made.root } : {}) };
}

// ── the picker ──────────────────────────────────────────────────────────────

export interface PickerRow {
  path: string;
  /** the model's own name, when it has one */
  name: string | null;
  /** the model open in this widget: marked, never chosen */
  current: boolean;
}

/** code point order: the same on every platform and locale */
const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * The list answer as the picker shows it: sorted by path, the open model
 * marked, narrowed by the filter: every word of it in the path or the name,
 * in any case.
 */
export function pickerRows(models: readonly WidgetModelWire[], open: string | undefined, filter: string): PickerRow[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  return [...models]
    .sort(byPath)
    .filter((m) => {
      const hay = `${m.path}\n${m.name ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((m) => ({ path: m.path, name: m.name, current: m.path === open }));
}

/** the first row that can be chosen, -1 when none can */
export const firstChoice = (rows: readonly PickerRow[]): number => rows.findIndex((r) => !r.current);

/**
 * The row the keys move to (WAI-ARIA listbox, the focus in the filter field):
 * ↓/↑ step over the open model and stop at the ends, Home/End jump. `active`
 * -1: nothing chosen yet. Any other key: `active`.
 */
export function pickerMove(rows: readonly PickerRow[], active: number, key: string): number {
  const choices = rows.flatMap((r, i) => (r.current ? [] : [i]));
  if (choices.length === 0) return -1;
  const at = choices.indexOf(active);
  switch (key) {
    case "ArrowDown":
      return at < 0 ? choices[0]! : choices[Math.min(at + 1, choices.length - 1)]!;
    case "ArrowUp":
      return at < 0 ? choices[0]! : choices[Math.max(at - 1, 0)]!;
    case "Home":
      return choices[0]!;
    case "End":
      return choices[choices.length - 1]!;
    default:
      return active;
  }
}

/** what the picker says when there is nothing to choose; undefined when there is */
export function pickerNote(o: {
  /** models of the notation in the folder */
  total: number;
  /** rows after the filter */
  shown: number;
  /** rows that can be chosen */
  choices: number;
  filter: string;
  /** "Wardley Maps" */
  plural: string;
}): string | undefined {
  if (o.total === 0) return `No ${o.plural} in this folder yet.`;
  if (o.shown === 0) return `No ${o.plural} match “${o.filter.trim()}”.`;
  if (o.choices === 0) return `No other ${o.plural} in this folder yet.`;
  return undefined;
}

// ── a new model ─────────────────────────────────────────────────────────────

export interface NewPlace {
  /** "maps/", or "" for the models folder's root */
  folder: string;
  /** ".owm" */
  extension: string;
}

/** the notation's extension `path` ends with, the longest first (".ttm.json" before ".json") */
function extensionOf(path: string, notation: string): string | undefined {
  const lower = path.toLowerCase();
  return (byId(notation)?.extensions ?? [])
    .filter((e) => lower.endsWith(e.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
}

/** what the picker calls a model without a name of its own: its file stem */
export function modelStem(path: string, notation: string): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const ext = extensionOf(file, notation);
  return ext ? file.slice(0, file.length - ext.length) : file;
}

/** "a Wardley Map", "an Event Storming board" */
export const withArticle = (noun: string): string => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/** where "New <noun>…" proposes the new model: the open model's folder and
 *  extension, else the notation's first extension */
export function newModelPlace(open: string | undefined, notation: string): NewPlace {
  const folder = open ? open.slice(0, open.lastIndexOf("/") + 1) : "";
  const fallback = byId(notation)?.extensions[0] ?? "";
  const own = open ? extensionOf(open, notation) : undefined;
  return { folder, extension: own ? open!.slice(open!.length - own.length) : fallback };
}

/**
 * The new model's path from the typed name: in the proposed folder, with the
 * proposed extension unless the name brings one of the notation's own, in
 * any letter case, which becomes the registry's spelling (the server matches
 * extensions exactly: "Coffee.OWM" would be no Wardley Map there). The
 * server's create gates the rest (names Windows cannot hold, a file that
 * exists) and says why.
 */
export function newModelPath(place: NewPlace, name: string, notation: string): { path: string } | { error: string } {
  const typed = name.trim();
  if (typed === "") return { error: "Enter a name." };
  if (/[/\\]/.test(typed)) return { error: "Enter a name without / or \\." };
  const own = extensionOf(typed, notation);
  const file = own ? `${typed.slice(0, typed.length - own.length)}${own}` : `${typed}${place.extension}`;
  return { path: `${place.folder}${file}` };
}
