/**
 * designIQ local's "Open…" and "New <noun>…" (docs/local-designiq-design.md
 * "Widget changes" 9) as DOM-free rules: the switch itself, the hand-off of
 * a model of another notation to Claude, and where a new model goes
 * (the tree's rows and keys are core/tree.ts's). models-panel.ts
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
 * A hand-off saves first by the same rule, then sends Claude one line
 * with the repo-relative path in backticks (ui/message, which may wait up
 * to ten minutes for the user's approval: HAND_OFF_TIMEOUT_MS in
 * bridge.ts), never the model's name or its text, and nothing when the
 * path holds a hidden character or is very long; the other modeler opens
 * through Claude's own call. The copy says Claude: only Claude Desktop
 * starts the desktop extension whose modelers have Open… (local mode).
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */
import { byId } from "@designiq/notations";

import type { DocRef, LifecycleState, ModelInput, ToastSpec } from "./lifecycle.ts";
import { promptPath, quotablePath, QUOTED_PATH_MAX } from "./local.ts";

/** the lifecycle as a switch sees it */
export interface SwitchHost {
  /** waits for a save in flight, then saves a pending edit */
  flushNow(): Promise<void>;
  state(): LifecycleState;
  /** rejects with a LoadError: the caller shows its card. `back`: the menu's Back started it (the modeler memory
   *  writes its landing as one, core/modeler-memory.ts) */
  load(input: ModelInput, o?: { back?: boolean }): Promise<void>;
  /** the document the canvas shows */
  document(): DocRef | undefined;
  /** why a draft the notation's extras hold (the DMN Checks card's test
   *  case) keeps the model open; undefined when there is none */
  draft?(): string | undefined;
}

/** `superseded`: the switch's load ran, and a newer load took the widget meanwhile */
export type SwitchVerdict = { ok: true; doc: DocRef } | { ok: false; reason: string; superseded?: true };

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

/** save what the canvas holds; the reason it may not be left, if any (Back settles first, then checks where it
 *  goes: core/models-actions.ts) */
export async function settle(host: SwitchHost, discard: boolean): Promise<string | undefined> {
  // a draft beside the canvas first: the flush cannot save it (a file that is gone takes it along)
  const draft = discard ? undefined : host.draft?.();
  if (draft !== undefined) return draft;
  if (!discard) await host.flushNow();
  const s = host.state();
  // a file that is gone keeps no edit to save: only a superseded copy stays put
  return discard ? (s.inactive ? unsavedReason(s) : undefined) : unsavedReason(s);
}

/** the load the switch started is the one the canvas shows */
async function open(host: SwitchHost, to: DocRef, o: { back?: boolean } = {}): Promise<SwitchVerdict> {
  await host.load({ repo: to.repo, path: to.path }, o.back ? { back: true } : undefined);
  const doc = host.document();
  if (doc?.repo === to.repo && doc.path === to.path) return { ok: true, doc };
  // a newer load took the widget meanwhile (the change probe's, a tool input, the user's own)
  return { ok: false, reason: "Another model opened in this modeler meanwhile.", superseded: true };
}

/**
 * "Open…": the model `to` in this widget, after the canvas is saved.
 * `discard`: the open file is gone (its card said what that means).
 * `back`: the menu's Back switches (SwitchHost.load).
 */
export async function switchModel(
  host: SwitchHost,
  to: DocRef,
  o: { discard?: boolean; back?: boolean } = {},
): Promise<SwitchVerdict> {
  const held = await settle(host, o.discard === true);
  if (held !== undefined) return { ok: false, reason: held };
  return open(host, to, o.back ? { back: true } : {});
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

// ── a model of another notation ─────────────────────────────────────────────

/**
 * What Claude is asked (ui/message, as the user): the repo-relative path
 * in backticks, never a name or the file. Undefined when the path cannot be
 * quoted as it is (quotablePath in core/local.ts: a control or invisible
 * character, a joiner or a selector where it joins or selects nothing, a
 * backtick, longer than QUOTED_PATH_MAX). A hidden character could make the
 * approval prompt show another text than the model reads, and a cleaned path
 * would name another file, so such a path is not sent at all
 * (HAND_OFF_UNSENDABLE, NEW_UNSENDABLE say why).
 */
export function handOffText(path: string): string | undefined {
  if (!quotablePath(path)) return undefined;
  return `Open \`${path}\` in its designIQ modeler.`;
}

/** why "Open…" does not hand a model off whose path cannot be sent as it is */
export const HAND_OFF_UNSENDABLE =
  "The modeler does not send this path to Claude: it holds a control or invisible character or a backtick, " +
  `or is longer than ${QUOTED_PATH_MAX.toLocaleString("en-US")} characters. Ask Claude in the chat to open it.`;

/** why "New <noun>…" of another notation creates nothing when the new model's path cannot be sent as it is */
export const NEW_UNSENDABLE =
  "The modeler could not hand this model to Claude once created: the name holds a control or invisible " +
  `character or a backtick, or the path is longer than ${QUOTED_PATH_MAX.toLocaleString("en-US")} characters. ` +
  "Choose another name.";

/** the file name of `path` as a toast names it (promptPath: a hidden character shows as a space), taken before the
 *  line is cut, so a path longer than a line still names its file */
export const fileOf = (path: string): string => promptPath(path.slice(path.lastIndexOf("/") + 1));

const APPROVE = "Your chat client may ask you to approve the message first.";

/** the host took the message: where the model opens (`created`: New… made it just now) */
export function handOffSent(path: string, o: { created?: boolean } = {}): ToastSpec {
  return o.created
    ? {
        tone: "info",
        title: `Created ${fileOf(path)}`,
        detail: `Asked Claude to open it in its own designIQ modeler. ${APPROVE}`,
        key: "hand-off",
      }
    : {
        tone: "info",
        title: `Asked Claude to open ${fileOf(path)}`,
        detail: `It opens in its own designIQ modeler. ${APPROVE}`,
        key: "hand-off",
      };
}

/** why the host failed, as the first sentence of a toast's words: with its stop, which the SDK's "Request timed out"
 *  leaves out, and nothing when it says nothing */
function reasonSentence(message: string): string {
  const text = message.trim();
  if (!text) return "";
  return /[.!?…]$/.test(text) ? `${text} ` : `${text}. `;
}

/** the host refused the message, or it failed (`message`): the user asks Claude in the chat instead */
export function handOffFailed(path: string, message?: string, o: { created?: boolean } = {}): ToastSpec {
  const ask = o.created
    ? `Created ${promptPath(path)}. Ask Claude to open it in its designIQ modeler.`
    : `Ask Claude to open ${promptPath(path)} in its designIQ modeler.`;
  return message === undefined
    ? { tone: "danger", title: "Your client refused the message", detail: ask, key: "hand-off" }
    : {
        tone: "danger",
        title: "Could not ask Claude",
        detail: `${reasonSentence(message)}${ask}`,
        key: "hand-off",
      };
}

/**
 * "Open…" on a model of another notation a designIQ modeler opens: after the
 * canvas is saved, `send` asks Claude to open it in its own modeler;
 * this modeler keeps its model. The reason when the canvas holds work that
 * does not save. `discard`: the open file is gone, nothing to save.
 */
export async function handOff(
  host: SwitchHost,
  send: () => void,
  o: { discard?: boolean } = {},
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const held = await settle(host, o.discard === true);
  if (held !== undefined) return { ok: false, reason: held };
  send();
  return { ok: true };
}

/**
 * "New <noun>…" of another notation a designIQ modeler opens: gated as
 * createThenOpen is (saved before the server writes, and again after, since
 * the canvas stays live meanwhile), then `send` hands the new model to
 * Claude instead of loading it here. A refusal comes back with the
 * server's words (`refused`).
 */
export async function createThenHandOff(
  host: SwitchHost,
  create: () => Promise<{ repo: string; path: string }>,
  send: (path: string) => void,
  o: { discard?: boolean } = {},
): Promise<{ ok: true; path: string } | { ok: false; reason: string; refused?: true }> {
  const held = await settle(host, o.discard === true);
  if (held !== undefined) return { ok: false, reason: held };
  let made: { repo: string; path: string };
  try {
    made = await create();
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err), refused: true };
  }
  const still = await settle(host, o.discard === true);
  if (still !== undefined)
    return { ok: false, reason: `Created ${made.path}. ${still} Open it from the menu's Open… afterwards.` };
  send(made.path);
  return { ok: true, path: made.path };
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
