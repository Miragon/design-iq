/**
 * The lifecycle's ports bound to the ext-apps App (core/widget.ts composes
 * them): the ModelBridge (get_model_content / save_model_content / the save
 * report), the live upgrade, and for designIQ local the file's version for the
 * change probe. One function per boot, so both servers' wire rules sit side by
 * side and a node --test suite drives them with a recording App:
 *
 *  - the Live Host: the read names the repo, the input's `id` and the
 *    widget's notation; a save report names repo and path; the live upgrade
 *    mints a ticket (mint_ws_ticket + tryLive).
 *  - designIQ local (ADR 0010): the read names the path and its notation
 *    (the widget's, or the path's own on the one widget, PortOptions.notation)
 *    plus the root id once a read resolved it (the lifecycle adopts it
 *    into the input), else the record's folder or the one the open result
 *    names (`exactRoot`) or the open call's `root`; the report is bridge.ts
 *    savedReport's one bounded line; no live upgrade; model_version answers
 *    the probe. The widget key rides on the app-only calls through bridge.ts
 *    (makeApp). Near the size cap a read comes in parts (bridge.ts
 *    getModelContent joins them) and a save's
 *    conflict without the file's text: the save reads their version in parts,
 *    so the lifecycle's conflict card gets it as from the Live Host.
 */
import type { App } from "@modelcontextprotocol/ext-apps";

import {
  type BootConfig,
  getModelContent,
  type LocalContentRef,
  mintWsTicket,
  type ModelRef,
  modelVersion,
  reportSaved,
  saveModelContent,
} from "../bridge.ts";
import type { DocRef, LiveUpgrade, ModelBridge, ModelInput } from "./lifecycle.ts";
import { tryLive } from "./live.ts";

export interface WidgetPorts {
  bridge: ModelBridge;
  /** absent in local mode: no upgrade is ever attempted */
  live?: LiveUpgrade;
  /** designIQ local: the file's current version (null when it is gone) */
  version?: (doc: DocRef) => Promise<string | null>;
}

export interface PortOptions {
  /** the registry notation a read of `path` names: the widget's own on the
   *  Live Host (an `id` resolves within it), the model's own on designIQ
   *  local's one widget (the server refuses a path of another notation) */
  notation: (path: string | undefined) => string;
  /** what a read waits for besides the server (the inlined fonts the canvas
   *  measures its labels with) */
  ready?: Promise<unknown>;
}

/** the Live Host's read: the tool input names the repo (wireApp refuses one without) */
const hostRef = (input: ModelInput, notation: string): ModelRef => ({
  repo: input.repo ?? "",
  id: input.id,
  path: input.path,
  notation,
});

/**
 * designIQ local's read: the adopted root id, else the record's folder or the
 * one the open result names (`exactRoot`, core/restore.ts planOpen) or the
 * open call's root, and the widget's notation, so the server refuses a path
 * of another one (a Wardley modeler opened on a .bpmn would otherwise load it
 * and autosave over it)
 */
function localRef(input: ModelInput, notation: string): LocalContentRef {
  const path = input.path ?? "";
  if (input.repo !== undefined) return { repo: input.repo, path, notation };
  if (input.exactRoot !== undefined) return { exactRoot: input.exactRoot, path, notation };
  return input.root !== undefined ? { root: input.root, path, notation } : { path, notation };
}

export function widgetPorts(app: App, boot: BootConfig, o: PortOptions): WidgetPorts {
  const local = boot.local === true;
  const ready = o.ready ?? Promise.resolve();
  const bridge: ModelBridge = {
    // explicit keys: foreign tool args (a DMN scenario) never reach the read
    // the canvas measures its labels at import, so the import waits for the
    // fonts too — wrapped in Geist's metrics, not the fallback's (in practice
    // they are long registered: the read is a host round-trip)
    load: async (input) => {
      const [content] = await Promise.all([
        getModelContent(app, local ? localRef(input, o.notation(input.path)) : hostRef(input, o.notation(input.path))),
        ready,
      ]);
      return content;
    },
    save: async (doc, content, baseVersion) => {
      const result = await saveModelContent(app, doc, content, baseVersion);
      if (result.ok) return result;
      if (result.currentContent !== undefined) return { ...result, currentContent: result.currentContent };
      // designIQ local leaves the text out of a conflict near the size cap: their version, read in parts, with
      // the version of what was read
      const theirs = await getModelContent(app, { repo: doc.repo, path: doc.path, notation: o.notation(doc.path) });
      return { ...result, currentContent: theirs.content, baseVersion: theirs.baseVersion };
    },
    saved: (doc) => reportSaved(app, doc, local),
  };
  if (local) return { bridge, version: async (doc) => (await modelVersion(app, doc)).baseVersion };
  return {
    bridge,
    live: (doc, engine, hooks) => tryLive({ mint: () => mintWsTicket(app, doc) }, engine, hooks),
  };
}
