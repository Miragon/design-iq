/**
 * designIQ local's origin line (docs/local-designiq-design.md "Widget changes"
 * 10): while a modeler shows another model than the one Claude opened in it
 * (after a chat reload restored what it showed last, or after the user's own
 * Open…), a line under the menu button says which one Claude opened, so the
 * chat and the canvas never disagree unsaid, and its button opens that model
 * again. Hidden while the canvas shows it, under a state card (chrome.css),
 * and for the rest of the mount once its button found the file gone.
 *
 * The line names the file Claude opened, or its repo-relative path when the
 * model shown has the same file name, and its title the path (promptPath: a
 * hidden or format character shows as a space in both). The button checks that the file is still there
 * (model_version), then switches as Open… does (core/switch.ts): the canvas
 * is saved first, and a switch the canvas holds back says why.
 *
 * DOM-free (`.ts` relative imports): node --test loads it; chrome/origin.ts
 * renders it.
 */
import type { DocRef, ToastSpec } from "./lifecycle.ts";
import { promptPath } from "./local.ts";
import type { ModelerMemory } from "./modeler-memory.ts";
import { fileOf, type SwitchHost, switchModel } from "./switch.ts";

/** what the line shows, and what its button does */
export interface OriginView {
  /** the file name Claude opened, or its path when the model shown has the same file name */
  file: string;
  /** the repo-relative path Claude opened, for the eye as the file is (promptPath: the button's title) */
  path: string;
  onOpen(): void;
}

/** the line's words for `opened` while the canvas shows `shown`; undefined when there is nothing to say */
export function originText(
  opened: string | undefined,
  shown: string | undefined,
): Omit<OriginView, "onOpen"> | undefined {
  if (opened === undefined || shown === undefined || opened === shown) return undefined;
  const file = fileOf(opened);
  const path = promptPath(opened);
  return { file: file === fileOf(shown) ? path : file, path };
}

export interface OriginDeps {
  memory: ModelerMemory;
  /** the document the canvas shows (lifecycle.document) */
  document(): DocRef | undefined;
  /** model_version of `doc`: null when the file is gone */
  version(doc: DocRef): Promise<string | null>;
  /** the composition's switch host (the same Open… uses) */
  host: SwitchHost;
  /** the file shown is gone: the switch discards the canvas, as its card said */
  discard(): boolean;
  toast(t: ToastSpec): void;
  /** a load that did not land (shell.ts showLoadFailure) */
  loadFailed(err: unknown): void;
  /** the switch went ahead (the model hears which file the modeler shows now) */
  switched?(doc: DocRef): void;
  /** the line to show, or undefined to hide it (WidgetChrome.setOrigin) */
  show(view: OriginView | undefined): void;
}

/** mounts the line on the memory's changes; returns the unmount */
export function originLine(deps: OriginDeps): () => void {
  /** the file Claude opened was found gone: no line for the rest of the mount */
  let gone = false;
  let busy = false;
  let shownKey: string | undefined;

  async function open(): Promise<void> {
    const doc = deps.document();
    const opened = deps.memory.opened();
    if (busy || !doc || opened === undefined) return;
    busy = true;
    try {
      let version: string | null | undefined;
      try {
        version = await deps.version({ repo: doc.repo, path: opened });
      } catch {
        version = undefined; // no answer: the switch's own read says what is wrong
      }
      if (version === null) {
        gone = true;
        deps.toast({
          tone: "warning",
          title: `${fileOf(opened)} is gone`,
          detail: "It was moved, renamed or deleted since Claude opened it here.",
          key: "origin",
        });
        paint();
        return;
      }
      deps.memory.expect("open");
      const verdict = await switchModel(
        deps.host,
        { repo: doc.repo, path: opened },
        deps.discard() ? { discard: true } : {},
      );
      if (verdict.ok) deps.switched?.(verdict.doc);
      // a newer load took the widget: its own landing speaks, not a Stayed on over another model
      else if (!verdict.superseded)
        deps.toast({ tone: "warning", title: `Stayed on ${fileOf(doc.path)}`, detail: verdict.reason, key: "origin" });
    } catch (err) {
      deps.loadFailed(err);
    } finally {
      busy = false;
    }
  }

  function paint(): void {
    const text = gone ? undefined : originText(deps.memory.opened(), deps.document()?.path);
    const key = text ? `${text.file}\n${text.path}` : undefined;
    if (key === shownKey) return;
    shownKey = key;
    deps.show(text ? { ...text, onOpen: () => void open() } : undefined);
  }

  paint();
  return deps.memory.onChange(paint);
}
