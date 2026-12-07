/**
 * Edit reports stay small (docs/local-designiq-design.md#ci-tests: an edit
 * report over 4 KB fails the leak test). A report is an object of scalars and
 * string lists; fitLists cuts every listed string to a line's length and drops
 * entries from the list that weighs most until the whole report's JSON fits,
 * each shortened list ending in "+N more". Pure.
 */
import { ANSWER_LIMIT } from "./text-edit/fit.ts";

export { ANSWER_LIMIT };

/** a listed entry is cut to this many characters */
export const LINE_CAP = 400;

const encoder = new TextEncoder();
/** the UTF-8 length of `value`'s JSON */
export const jsonBytes = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** `text` cut to `cap` characters (code points), ending in "…" when cut */
export function capText(text: string, cap: number = LINE_CAP): string {
  const points = Array.from(text);
  return points.length <= cap ? text : `${points.slice(0, Math.max(1, cap - 1)).join("")}…`;
}

type Report = Record<string, unknown>;

/**
 * `report` with every string of its string lists (top level and one object
 * deep) cut to LINE_CAP and its JSON within `limit` bytes: the list that
 * weighs most loses entries first. A report that still does not fit (its
 * scalars alone are too long) is returned as fitted as its lists allow.
 */
export function fitLists<T extends Report>(report: T, limit: number = ANSWER_LIMIT): T {
  interface Slot {
    readonly owner: Report;
    readonly key: string;
    readonly items: string[];
    keep: number;
  }
  const slots: Slot[] = [];
  const copy = (value: Report): Report => {
    const out: Report = {};
    for (const [key, v] of Object.entries(value)) {
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
        const items = (v as string[]).map((x) => capText(x));
        slots.push({ owner: out, key, items, keep: items.length });
        out[key] = items;
      } else if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        out[key] = copy(v as Report);
      } else {
        out[key] = v;
      }
    }
    return out;
  };
  const result = copy(report);
  const render = (slot: Slot): void => {
    const rest = slot.items.length - slot.keep;
    slot.owner[slot.key] = rest > 0 ? [...slot.items.slice(0, slot.keep), `+${rest} more`] : slot.items;
  };
  for (let size = jsonBytes(result); size > limit; size = jsonBytes(result)) {
    let heaviest: Slot | undefined;
    let weight = -1;
    for (const slot of slots) {
      const w = slot.keep > 0 ? jsonBytes(slot.owner[slot.key]) : -1;
      if (w > weight) {
        heaviest = slot;
        weight = w;
      }
    }
    if (!heaviest) break;
    // drop from its end what the excess weighs (at least one entry), then measure again
    let excess = size - limit;
    do {
      heaviest.keep--;
      excess -= jsonBytes(heaviest.items[heaviest.keep]) + 1;
    } while (excess > 0 && heaviest.keep > 0);
    render(heaviest);
  }
  return result as T;
}
