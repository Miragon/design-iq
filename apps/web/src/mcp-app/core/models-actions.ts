/**
 * designIQ local's "Open…" and "New <noun>…" as the models panel calls them
 * (models-panel.ts: folder, list, open, handOff, create), composed from the switch rules
 * (core/switch.ts), the bridge's app-only calls (widget_list_folder,
 * widget_list_models, widget_create_model) and the switch report. core/widget.ts
 * binds it to the panel and the chrome; node --test drives it on the real lifecycle.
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

import { askAssistant, reportSwitch, widgetCreateModel, widgetListFolder, widgetListModels } from "../bridge.ts";
import type { DocRef, ModelInput, ToastSpec } from "./lifecycle.ts";
import {
  createThenHandOff,
  createThenOpen,
  type CreateVerdict,
  HAND_OFF_UNSENDABLE,
  handOff,
  handOffFailed,
  handOffSent,
  handOffText,
  NEW_UNSENDABLE,
  type SwitchHost,
  switchModel,
  type SwitchVerdict,
} from "./switch.ts";

export interface ModelsActionsDeps {
  app: App;
  /** the widget's registry notation: the one it opens in place */
  notation: string;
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
  /** the chrome's toast: what came of a hand-off */
  toast(t: ToastSpec): void;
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
    create: async (path, notation = d.notation) => {
      const { repo } = where();
      if (repo === undefined) return "This modeler has not opened a model yet.";
      const write = () => widgetCreateModel(d.app, { repo, path, notation });
      if (notation !== d.notation) {
        // a model Claude could not be asked to open is not created
        if (handOffText(path) === undefined) return NEW_UNSENDABLE;
        const v = await createThenHandOff(d.host, write, (made) => send(made, true), discard());
        return v.ok ? undefined : v.reason;
      }
      return after("created", createThenOpen(d.host, write, discard()), (v) => ("root" in v ? v.root : undefined));
    },
  };
}
