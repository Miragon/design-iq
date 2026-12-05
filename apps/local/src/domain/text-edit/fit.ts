/**
 * The text lane's answers stay small (docs/local-designiq-design.md#ci-tests:
 * an edit report over 4 KB fails the leak test): every name is cut like an
 * outline item, and a long list keeps its first entries and ends in
 * "+N more". Pure.
 */
import { ITEM_TEXT_CAP } from "../outline/types.ts";
import type { TextEditReport, TextEditResult } from "./types.ts";

/** an edit report's or refusal's JSON at most, in bytes (UTF-8) */
export const ANSWER_LIMIT = 4096;
/** entries a list keeps before fitting the bytes: the rest is "+N more" at once */
const LIST_CAP = 64;

const encoder = new TextEncoder();
const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** a name or label cut to the outline's item length */
export function cut(text: string): string {
  return text.length <= ITEM_TEXT_CAP ? text : `${text.slice(0, ITEM_TEXT_CAP - 1)}…`;
}

/** a few items for a message, joined: "a, b, c and 4 more" */
export function listed(items: readonly string[], max = 5): string {
  const shownItems = items.slice(0, max).map(cut).join(", ");
  return items.length > max ? `${shownItems} and ${items.length - max} more` : shownItems;
}

/** a list of which the first `keep` entries show, then one marker for the rest */
interface Shown<T> {
  keep: number;
  readonly list: T[];
}

function shown<T>(items: readonly T[], marker: (rest: number) => T): Shown<T> {
  return {
    keep: Math.min(items.length, LIST_CAP),
    get list(): T[] {
      const rest = items.length - this.keep;
      return rest > 0 ? [...items.slice(0, this.keep), marker(rest)] : [...items];
    },
  };
}

const more = (rest: number): string => `+${rest} more`;

/** drops entries from the list that weighs most until `render` fits ANSWER_LIMIT */
function shrink<R>(lists: ReadonlyArray<Shown<unknown>>, render: () => R): R {
  let answer = render();
  while (bytesOf(answer) > ANSWER_LIMIT) {
    let heaviest: Shown<unknown> | undefined;
    let weight = -1;
    for (const list of lists) {
      const w = list.keep > 0 ? bytesOf(list.list) : -1;
      if (w > weight) {
        heaviest = list;
        weight = w;
      }
    }
    if (!heaviest) break;
    heaviest.keep--;
    answer = render();
  }
  return answer;
}

/** the report with every name cut and its JSON within ANSWER_LIMIT */
export function fitReport(report: TextEditReport): TextEditReport {
  const names = (list: readonly string[]): Shown<string> => shown(list.map(cut), more);
  const added = names(report.added);
  const removed = names(report.removed);
  const edgesAdded = names(report.edgesAdded);
  const edgesRemoved = names(report.edgesRemoved);
  const warnings = names(report.warnings);
  const renamed = shown(
    report.renamed.map((r) => ({ from: cut(r.from), to: cut(r.to) })),
    (rest) => ({ from: more(rest), to: "" }),
  );
  return shrink([added, removed, renamed, edgesAdded, edgesRemoved, warnings], () => ({
    added: added.list,
    removed: removed.list,
    renamed: renamed.list,
    edgesAdded: edgesAdded.list,
    edgesRemoved: edgesRemoved.list,
    ...(report.section === undefined ? {} : { section: report.section }),
    warnings: warnings.list,
  }));
}

/** a refusal with its ids cut and its JSON within ANSWER_LIMIT */
export function fitRefusal(refusal: Extract<TextEditResult, { ok: false }>): Extract<TextEditResult, { ok: false }> {
  if (refusal.ids === undefined) return refusal;
  const ids = shown(refusal.ids.map(cut), more);
  return shrink([ids], () => ({ ...refusal, ids: ids.list }));
}
