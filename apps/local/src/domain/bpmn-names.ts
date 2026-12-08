/**
 * Free text in the BPMN engine's outline (docs/local-designiq-design.md#outline-budget):
 * every view but `element` cuts an item's free text to ITEM_TEXT_CAP characters
 * and ends in a line that points to view element, as the other notations'
 * outlines do. bpmn-cli cuts documentation, annotation texts and conditions
 * itself, but not a name, not a property it shows on a node's line (a Zeebe job
 * type, a script, a form, an assignee, a message's name: `props`), and its find
 * prints a hit's label whole (a text annotation's text, line breaks included).
 *
 * Which texts are names and properties comes from what the engine saw (show's
 * view data, find's hits): each one longer than the cap is replaced where the
 * engine writes it, so the line keeps its ids, flags and flows. Pure: no I/O.
 */
import type { EngineSeen } from "./bpmn-vendor.ts";
import { cut, CUT_MARK, ITEM_TEXT_CAP } from "./outline/index.ts";

/** every `name` the engine's view data holds, at any depth */
function namesIn(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) namesIn(item, into);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "name" && typeof item === "string") into.add(item);
      else namesIn(item, into);
    }
  }
  return into;
}

/** how bpmn-cli quotes a name in a view line (Phrase.quoted: one line, its quotes escaped) */
const engineQuoted = (text: string): string => `"${text.replace(/\s+/g, " ").trim().replace(/"/g, '\\"')}"`;

/**
 * The engine's outline with every name longer than ITEM_TEXT_CAP characters cut
 * (view element keeps them); `cut` says whether it cut one.
 */
export function cutLongNames(outline: string, seen: EngineSeen | undefined): { text: string; cut: boolean } {
  if (seen === undefined || ("view" in seen && seen.view.kind === "element")) return { text: outline, cut: false };
  const names =
    "hits" in seen ? new Set(seen.hits.flatMap((h) => (h.name ? [h.name] : []))) : namesIn(seen.view, new Set());
  const long = [...names]
    .filter((name) => cut(name, ITEM_TEXT_CAP) !== name.replace(/\s+/g, " ").trim())
    .sort((a, b) => b.length - a.length);
  let text = outline;
  let didCut = false;
  for (const name of long) {
    const short = `"${cut(name, ITEM_TEXT_CAP).replace(/"/g, '\\"')}"`;
    // a view line quotes the name as Phrase does, a find hit as it is
    for (const form of [engineQuoted(name), `"${name}"`]) {
      if (!text.includes(form)) continue;
      text = text.split(form).join(short);
      didCut = true;
    }
  }
  return { text, cut: didCut };
}

/** a property's value as bpmn-cli writes it on a node's line (ElementLine.scalar) */
function scalar(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? value.join(", ") : JSON.stringify(value);
}

/** every `key=value` of a `props` the engine's view data holds, at any depth, as the engine writes it */
function propsIn(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) propsIn(item, into);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "props" && item !== null && typeof item === "object" && !Array.isArray(item)) {
        for (const [prop, v] of Object.entries(item)) if (v !== undefined) into.add(`${prop}=${scalar(v)}`);
      } else propsIn(item, into);
    }
  }
  return into;
}

/**
 * The engine's outline with every property of a node's line (`job=...`, `script=...`)
 * whose value is longer than ITEM_TEXT_CAP characters cut there (view element keeps
 * them, find shows none); `cut` says whether it cut one.
 */
export function cutLongProps(outline: string, seen: EngineSeen | undefined): { text: string; cut: boolean } {
  if (seen === undefined || "hits" in seen || seen.view.kind === "element") return { text: outline, cut: false };
  const long = [...propsIn(seen.view, new Set())]
    .map((written) => {
      const at = written.indexOf("=");
      return { written, short: `${written.slice(0, at + 1)}${cut(written.slice(at + 1), ITEM_TEXT_CAP)}` };
    })
    .filter(({ written, short }) => short.endsWith(CUT_MARK) && written !== short)
    .sort((a, b) => b.written.length - a.written.length);
  let text = outline;
  let didCut = false;
  for (const { written, short } of long) {
    if (!text.includes(written)) continue;
    text = text.split(written).join(short);
    didCut = true;
  }
  return { text, cut: didCut };
}
