/**
 * designIQ local's "Open…" and "New <noun>…" as the models panel calls them
 * (models-panel.ts: folder, list, open, handOff, create), and the menu's
 * "Back", composed from the switch rules (core/switch.ts), the bridge's calls
 * (widget_list_folder, widget_list_models, widget_create_model,
 * model_version) and the switch report. core/widget.ts binds it to the panel
 * and the chrome; node --test drives it on the real lifecycle.
 *
 * Back (docs/local-designiq-design.md "Widget changes" 11) returns to the
 * model this modeler showed before, the newest of its `back`
 * (core/modeler-memory.ts: the record's, else the mirror's): it saves the
 * canvas first, as a switch does, and stays with the reason when that left
 * something unsaved; then it asks `model_version` of each model before, newest
 * first, passes over one that is gone (null, or a path the server refuses:
 * another spelling of its name on macOS or Windows) and opens the first that
 * is there, as a switch, written as `back` so the stack pops. A toast says which
 * models it passed over, or that none is left; nothing is written then.
 * A model the user opens while Back saves or checks (Open…, the origin line)
 * wins: Back gives up and says nothing, and one opened while Back's own read
 * runs is written as the open it is.
 *
 * What the model hears of a switch or a create is decided here: one context
 * line with the path of the document the lifecycle shows after the load and
 * the folder the server named in its list or create answer. Never a model's
 * name from the list, never an argument of the open call (its `root`, its
 * title), never the file, never what the user typed into the tree's filter
 * (it goes to the server only, as the list's query) and nothing of the folders
 * the tree opened; nothing when the switch did not happen. A model of another
 * notation is handed to Claude instead: one ui/message with its
 * repo-relative path in backticks (handOffText), which may wait up to ten
 * minutes for the user's approval (HAND_OFF_TIMEOUT_MS), no context line, and
 * a toast says whether the host took it; so is a new model of another
 * notation, once created. A path that cannot be sent as it is (a hidden character, very
 * long) sends nothing, saves nothing and creates nothing: the panel says why.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import type { WidgetFolderWire, WidgetListModelsWire } from "@designiq/contracts/live-host";
import type { App } from "@modelcontextprotocol/ext-apps";

import {
  askAssistant,
  modelVersion,
  reportSwitch,
  ToolRefusal,
  widgetCreateModel,
  widgetListFolder,
  widgetListModels,
} from "../bridge.ts";
import type { DocRef, ModelInput, ToastSpec } from "./lifecycle.ts";
import type { ModelerMemory } from "./modeler-memory.ts";
import {
  createThenHandOff,
  createThenOpen,
  type CreateVerdict,
  fileOf,
  HAND_OFF_UNSENDABLE,
  handOff,
  handOffFailed,
  handOffSent,
  handOffText,
  NEW_UNSENDABLE,
  settle,
  type SwitchHost,
  switchModel,
  type SwitchVerdict,
} from "./switch.ts";

/** Back went to `to`, passing over the models in `skipped` (newest first), which are gone */
export function backSkipped(to: string, skipped: readonly string[]): ToastSpec {
  const [first, second] = skipped.map(fileOf);
  const gone =
    skipped.length === 1
      ? `${first} is gone: it was moved, renamed or deleted.`
      : skipped.length === 2
        ? `${first} and ${second} are gone: they were moved, renamed or deleted.`
        : `${first} and ${skipped.length - 1} other models are gone: they were moved, renamed or deleted.`;
  return { tone: "info", title: `Back went to ${fileOf(to)}`, detail: gone, key: "back" };
}

/** every model Back could go to is gone: the modeler stays */
export const BACK_NONE_LEFT: ToastSpec = {
  tone: "warning",
  title: "No earlier model to go back to",
  detail: "The models this modeler showed before were moved, renamed or deleted.",
  key: "back",
};

/** the server refused every check of the models Back could go to, none for being gone (`words`, its first refusal:
 *  the folder this server does not have open now, a widget key rotated): the modeler stays */
export const backRefused = (words: string): ToastSpec => ({
  tone: "warning",
  title: "Back did not go",
  detail: words,
  key: "back",
});

/** the canvas holds work that does not save (`reason`, the switch's words: unsavedReason's, or the DMN Checks
 *  card's for its unsaved test case): Back stays on `path` */
export const backHeld = (path: string, reason: string): ToastSpec => ({
  tone: "warning",
  title: `Stayed on ${fileOf(path)}`,
  detail: reason,
  key: "back",
});

export interface ModelsActionsDeps {
  app: App;
  /** the registry notation on screen: the one it opens in place */
  notation: () => string;
  /** the lifecycle as a switch drives it (the composition's load also closes the panel) */
  host: SwitchHost;
  /** the document the widget shows or loads (lifecycle.linkTarget) */
  linkTarget(): DocRef | undefined;
  /** the latest tool input (lifecycle.lastInput) */
  lastInput(): ModelInput | undefined;
  /** the open file is gone: a switch discards the canvas, as its card said */
  gone(): boolean;
  /** a load that failed: its card shows, as for any load */
  loadFailed(err: unknown): void;
  /** the chrome's toast: what came of a hand-off, of a Back */
  toast(t: ToastSpec): void;
  /** what this modeler showed before, which Back walks (core/modeler-memory.ts); absent: Back does nothing */
  memory?: Pick<ModelerMemory, "back" | "expect" | "navigations">;
}

export interface ModelsActions {
  /** widget_list_folder in the folder the widget reads from: `path`, a folder an
   *  answer named, or the models folder without one */
  folder(path?: string): Promise<WidgetFolderWire>;
  /** widget_list_models of every notation in the folder the widget reads from;
   *  `query`, the tree's filter text, narrows it on the server (a blank one is none) */
  list(query: string): Promise<WidgetListModelsWire>;
  /** open a listed model; the reason when the model stays open, else undefined */
  open(to: { repo: string; path: string; root: string }): Promise<string | undefined>;
  /** ask Claude to open a listed model of another notation in its own
   *  modeler, after the canvas is saved: only `path` is sent. The reason when
   *  the canvas holds work that does not save, else undefined (a toast says
   *  whether the host took the message) */
  handOff(to: { path: string; name?: string | null }): Promise<string | undefined>;
  /** create `path` of `notation` (default the widget's own) and open it: in place for the widget's notation,
   *  else through Claude as handOff does; the reason (the server's refusal among them) when not */
  create(path: string, notation?: string): Promise<string | undefined>;
  /** the menu's Back: the model this modeler showed before, after the canvas is saved, passing over the ones that
   *  are gone; a toast says what came of it whenever it did not simply go (resolves once it settled) */
  back(): Promise<void>;
}

export function modelsActions(d: ModelsActionsDeps): ModelsActions {
  /** the root the widget reads from: its root id once a read named it, else the record's folder or the one the
   *  open result named (exactly) or the open call's root */
  const where = (): { repo?: string; root?: string; exactRoot?: string } => {
    const repo = d.linkTarget()?.repo ?? d.lastInput()?.repo;
    if (repo !== undefined) return { repo };
    const exactRoot = d.lastInput()?.exactRoot;
    if (exactRoot !== undefined) return { exactRoot };
    const root = d.lastInput()?.root;
    return root !== undefined ? { root } : {};
  };
  const discard = (): { discard?: true } => (d.gone() ? { discard: true } : {});
  /** a Back runs: another click waits for nothing and does nothing */
  let backing = false;

  /** ask Claude to open `path` (ui/message); a toast says whether the host took it */
  const send = (path: string, created: boolean): void => {
    const text = handOffText(path);
    // the server named another path than the one checked before the create: said, not sent
    if (text === undefined) return d.toast(handOffFailed(path, HAND_OFF_UNSENDABLE, { created }));
    askAssistant(d.app, text).then(
      (result) =>
        d.toast(result.isError ? handOffFailed(path, undefined, { created }) : handOffSent(path, { created })),
      (err: unknown) => d.toast(handOffFailed(path, err instanceof Error ? err.message : String(err), { created })),
    );
  };

  /** undefined once the switch went ahead (or its load shows a card), else the reason */
  async function after(
    kind: "opened" | "created",
    verdict: Promise<SwitchVerdict | CreateVerdict>,
    root: (v: SwitchVerdict | CreateVerdict) => string | undefined,
  ): Promise<string | undefined> {
    let v: SwitchVerdict | CreateVerdict;
    try {
      v = await verdict;
    } catch (err) {
      d.loadFailed(err);
      return undefined;
    }
    if (!v.ok) return v.reason;
    const folder = root(v);
    reportSwitch(d.app, kind, { path: v.doc.path, ...(folder !== undefined ? { root: folder } : {}) });
    return undefined;
  }

  return {
    folder: (path) => widgetListFolder(d.app, { ...where(), ...(path !== undefined ? { folder: path } : {}) }),
    list: (query) => widgetListModels(d.app, { ...where(), ...(query.trim() !== "" ? { query } : {}) }),
    open: (to) => after("opened", switchModel(d.host, { repo: to.repo, path: to.path }, discard()), () => to.root),
    handOff: async ({ path }) => {
      // before the save: nothing to send, so nothing changes
      if (handOffText(path) === undefined) return HAND_OFF_UNSENDABLE;
      const v = await handOff(d.host, () => send(path, false), discard());
      return v.ok ? undefined : v.reason;
    },
    create: async (path, notation = d.notation()) => {
      const { repo } = where();
      if (repo === undefined) return "This modeler has not opened a model yet.";
      const write = () => widgetCreateModel(d.app, { repo, path, notation });
      if (notation !== d.notation()) {
        // a model Claude could not be asked to open is not created
        if (handOffText(path) === undefined) return NEW_UNSENDABLE;
        const v = await createThenHandOff(d.host, write, (made) => send(made, true), discard());
        return v.ok ? undefined : v.reason;
      }
      return after("created", createThenOpen(d.host, write, discard()), (v) => ("root" in v ? v.root : undefined));
    },
    back: async () => {
      const memory = d.memory;
      const doc = d.host.document();
      if (backing || !memory || !doc || memory.back().length === 0) return;
      backing = true;
      const since = memory.navigations();
      /** the canvas moved on while Back saved or checked (the user's Open… or origin line, a load in flight):
       *  that move stands, and the stack Back read is no longer the modeler's */
      const overtaken = (): boolean => {
        const now = d.host.document();
        return memory.navigations() !== since || now?.repo !== doc.repo || now.path !== doc.path;
      };
      try {
        // saved first: a canvas that keeps its model needs no model before checked
        const held = await settle(d.host, d.gone());
        if (overtaken()) return;
        if (held !== undefined) return d.toast(backHeld(doc.path, held));
        const skipped: string[] = [];
        let to: string | undefined;
        /** the server's words when it refused a check rather than answered it; whether any answer said gone */
        let refusal: string | undefined;
        let answeredGone = false;
        for (const path of [...memory.back()]) {
          let version: string | null | undefined;
          try {
            version = (await modelVersion(d.app, { repo: doc.repo, path })).baseVersion;
            if (version === null) answeredGone = true;
          } catch (err) {
            // the server refused the path (another spelling of the name on a file system that ignores case, a
            // folder there now): no model there, as gone; no answer at all: the switch's own read says what is wrong
            if (err instanceof ToolRefusal) {
              refusal ??= err.message;
              version = null;
            } else version = undefined;
          }
          if (overtaken()) return;
          if (version !== null) {
            to = path;
            break;
          }
          skipped.push(path);
        }
        // every check refused and none answered gone: a refusal of the folder or the key, which refuses every path,
        // says nothing of the files, so its own words say why Back stays
        if (to === undefined)
          return d.toast(answeredGone || refusal === undefined ? BACK_NONE_LEFT : backRefused(refusal));
        let verdict: SwitchVerdict;
        try {
          // its load is written as `back` (SwitchHost.load): the record drops `to` and what was newer than it
          verdict = await switchModel(d.host, { repo: doc.repo, path: to }, { ...discard(), back: true });
        } catch (err) {
          // the read or the import failed: Try again lands as an open, not as the Back that failed
          memory.expect(undefined);
          d.loadFailed(err);
          return;
        }
        // a newer load took the widget: its own landing speaks, not a Stayed on over another model
        if (!verdict.ok && verdict.superseded) return;
        if (!verdict.ok) return d.toast(backHeld(doc.path, verdict.reason));
        reportSwitch(d.app, "opened", { path: verdict.doc.path });
        if (skipped.length > 0) d.toast(backSkipped(to, skipped));
      } finally {
        backing = false;
      }
    },
  };
}
