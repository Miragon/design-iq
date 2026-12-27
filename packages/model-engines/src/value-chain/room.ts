/**
 * The room a batch makes and closes on the canvas (docs/local-designiq-phase-2.md,
 * 3.5's Value Chain row). Where a step goes into the sequence, every element that
 * starts right of the slot's line moves right by the room the slot needs (a push to
 * the right adds no overlap with what stays); a slot still taken sweeps down
 * (sweep.ts), else it is `no-room`; a removed step's gap closes by moving what
 * starts right of it left, where that puts nothing on anything. Nothing goes past
 * the format's bounds.
 *
 * No step scans every element more than a few times an op, and a batch moves at
 * most MOVE_BUDGET elements in all: past it, `no-room`, not a long wait.
 */
import { cut, type EngineRefusal, type Rect, Rectangle, RectIndex, type ToolWords } from "@miragon/modeler-operations";
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

import type { BatchOp } from "./batch-op.ts";
import type { ChainDraft } from "./draft.ts";
import type { ChainShape } from "./elements.ts";
import { APPEND_GAP } from "./place.ts";
import type { BatchReport } from "./report.ts";
import { Sweep, SWEEP_MARGIN, SWEEP_TRIES } from "./sweep.ts";

/** the element moves a batch may make in all: pushes, gaps closed and groups moved together */
const MOVE_BUDGET = 1_000_000;

/** where an op puts an element, or a group with its head: the words of the place, and the element that bounds it */
interface Slot {
  readonly box: Rect;
  readonly where: string;
  /** the element a refusal says to move when the box lies outside the bounds */
  readonly anchor: string;
}

export class Room {
  readonly #draft: ChainDraft;
  readonly #report: BatchReport;
  readonly #words: ToolWords;
  #moves = 0;

  constructor(draft: ChainDraft, report: BatchReport, words: ToolWords) {
    this.#draft = draft;
    this.#report = report;
    this.#words = words;
  }

  /** refuses a slot for `id` that lies outside the format's bounds, before anything is changed */
  insideBounds(op: BatchOp, id: string, { box, where, anchor }: Slot): void {
    if (!new Rectangle(box).within(COORDINATE_LIMIT)) throw this.#outside(op, id, where, anchor);
  }

  /**
   * Room right of `line` for `box`, where the first of `group` goes: the elements
   * that start at or right of the line and lie in the box's band (its height and
   * the sweep's margin) need to start 45 right of it; if one does not, every
   * element that starts at or right of the line moves right by as much as the first
   * of them needs. Nothing that stays is left of an element it was not left of
   * before, so the push adds no overlap. The group itself moves to the box, so it
   * is never pushed.
   */
  push(op: BatchOp, line: number, box: Rect, group: readonly ChainShape[]): void {
    const own = new Set(group);
    const cause = group[0]!.id;
    const top = box.y - SWEEP_MARGIN;
    const bottom = box.y + box.height + SWEEP_MARGIN;
    let need = 0;
    for (const s of this.#draft.shapes.values()) {
      if (own.has(s) || s.x < line || s.y >= bottom || s.y + s.height <= top) continue;
      need = Math.max(need, box.x + box.width + APPEND_GAP - s.x);
    }
    if (need <= 0) return;
    const by = Math.ceil(need);
    // in the order the file lists them, then the batch's new ones: the report's lines keep it, nothing is sorted
    const moving = [...this.#draft.shapes.values()].filter((s) => !own.has(s) && s.x >= line);
    this.#spend(op, moving.length, `making room for ${cut(cause)}`);
    const past = moving.find((s) => s.x + s.width + by > COORDINATE_LIMIT);
    if (past !== undefined) {
      const what =
        `making room for ${cut(cause)} would push ${cut(past.id)} past the value chain's bounds; ` +
        `move ${cut(past.id)} with ${this.#words.edit} first`;
      throw op.refusal("no-room", what, "model", { ids: [cause, past.id] });
    }
    for (const s of moving) {
      this.#draft.moveBy(s, by, 0);
      this.#report.pushed(s.id, "right", cause);
    }
  }

  /** a group moved along with its head, the first of it */
  carry(op: BatchOp, group: readonly ChainShape[], dx: number, dy: number): void {
    this.#spend(op, group.length, `moving ${cut(group[0]!.id)}`);
    for (const s of group) this.#draft.moveBy(s, dx, dy);
  }

  /**
   * The group at its slot, or swept down until it is free; the last slot must at
   * least overlap nothing, and every slot lies inside the format's bounds, else
   * no-room. Whether it had to move.
   */
  settle(op: BatchOp, group: readonly ChainShape[], where: string): boolean {
    const sweep = new Sweep(group, this.#draft.shapes.values());
    const swept = sweep.run((m, down) => this.#draft.moveBy(m, 0, down));
    const head = group[0]!;
    for (const m of group) {
      const on = sweep.under(m);
      if (on !== undefined) {
        const what =
          `no free place for ${cut(head.id)} ${where} within ${SWEEP_TRIES} slots down: ${cut(m.id)} would lie on ` +
          `${cut(on.id)}; move ${cut(on.id)} with ${this.#words.edit} first`;
        throw op.refusal("no-room", what, "model", { ids: [head.id, on.id] });
      }
      this.insideBounds(op, m.id, { box: m.rect, where, anchor: head.id });
    }
    return swept;
  }

  /**
   * The gap a removed step leaves in its row, closed: what starts right of it
   * moves left until the first of them in its band starts where it started,
   * unless that puts an element on one that stays (a note says so). `gone`: what
   * the op removes.
   */
  closeGap(op: BatchOp, step: ChainShape, gone: ReadonlySet<ChainShape>): void {
    const line = step.x + step.width;
    let next = Number.POSITIVE_INFINITY;
    for (const s of this.#draft.shapes.values()) {
      if (gone.has(s) || s.x < line || s.y >= step.y + step.height || s.y + s.height <= step.y) continue;
      next = Math.min(next, s.x);
    }
    // before any list is made: a remove can name thousands of steps with nothing right of them
    if (!Number.isFinite(next)) return;
    const by = next - step.x;
    const stay = [...this.#draft.shapes.values()].filter((s) => !gone.has(s));
    const moving = stay.filter((s) => s.x >= line);
    const kept = new RectIndex<ChainShape>();
    for (const s of stay) if (s.x < line) kept.add(s.rect, s);
    for (const s of moving) {
      const on = kept.first({ ...s.rect, x: s.x - by });
      if (on === undefined) continue;
      this.#report.note(
        `${op.words}: the gap ${cut(step.id)} leaves stays open: closing it would put ${cut(s.id)} on ` +
          `${cut(on.value.id)}`,
      );
      return;
    }
    this.#spend(op, moving.length, `closing the gap ${cut(step.id)} leaves`);
    for (const s of moving) {
      this.#draft.moveBy(s, -by, 0);
      this.#report.pushed(s.id, "left", step.id);
    }
  }

  /** `n` more moves for the batch, or no-room past the budget */
  #spend(op: BatchOp, n: number, what: string): void {
    this.#moves += n;
    if (this.#moves <= MOVE_BUDGET) return;
    throw op.refusal(
      "no-room",
      `${what} would move more than ${MOVE_BUDGET.toLocaleString("en-US")} elements in this batch; ` +
        "split the batch or move elements apart first",
      "model",
    );
  }

  #outside(op: BatchOp, id: string, where: string, anchor: string): EngineRefusal {
    const what = `${cut(id)} would leave the value chain's bounds ${where}; move ${cut(anchor)} with ${this.#words.edit} first`;
    return op.refusal("no-room", what, "model", { ids: [id, anchor] });
  }
}
