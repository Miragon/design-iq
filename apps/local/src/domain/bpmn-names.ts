/**
 * Free text in the BPMN engine's outline (docs/local-designiq-design.md#outline-budget):
 * every view but `element` cuts an item's free text to ITEM_TEXT_CAP characters
 * and ends in a line that points to view element, as the other notations'
 * outlines do. bpmn-cli cuts documentation, annotation texts and conditions
 * itself, but not a name, and its find prints a hit's label whole (a text
 * annotation's text, line breaks included).
 *
 * Which texts are names comes from what the engine saw (show's view data, find's
 * hits): each one longer than the cap is replaced where the engine quotes it, so
 * the line keeps its ids, flags and flows. Pure: no I/O.
 */
import type { EngineSeen } from "./bpmn-vendor.ts";
import { cut, ITEM_TEXT_CAP } from "./outline/index.ts";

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
