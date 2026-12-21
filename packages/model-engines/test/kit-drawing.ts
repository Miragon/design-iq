/**
 * The engine checks of the kit that read a text's drawing (KitSubject.boxes):
 * K6 (an add and its remove), K7 (no overlap added), K8 (what changed is
 * declared, what moved is named), K17 (a line says only what changed) and K18
 * (an add and a move keep one gap). kit-conformance.ts lists them in CONFORMANCE.
 * Like kit-conformance.ts, this file imports nothing of designIQ.
 */
import assert from "node:assert/strict";

import type { EngineOutput } from "../src/core/contract.ts";
import { lf } from "../src/kit/canonical.ts";
import { cut } from "../src/kit/report.ts";
import type { Ops } from "./engine-level.ts";
import { type Box, type KitHost, KitRun, type KitSubject } from "./kit-subject.ts";

/** an answer K7, K8 and K17 look at; `steps`: the ops of its batch, 1 for a layout mode */
interface Change {
  readonly where: string;
  readonly before: string;
  readonly out: EngineOutput;
  readonly steps: number;
}

/** K17: at most this many elements of a text move, each next to each other one: a large fixture stays quick */
const KIT_MOVERS = 14;

/**
 * The words a drawing line opens with when it says that an element's place, size
 * or route changed, and the element it names, cut as the line cuts it: "moved
 * team_a right of team_b", "re-seated int_a_b on ...", "rounded ctx_a's position
 * ...", "grew n_group to hold n_a". A line that says an element stayed ("put n_a
 * into n_group, where it was") opens with another word.
 */
const MOVED_LINE =
  /^(?:moved|pushed|placed|re-seated|seated|widened|redrew|drew|re-routed|rounded|grew) (\S+?)(?:'s)?(?=[ ,;]|$)/;

/**
 * A drawing line that places an element on a side of a neighbour: the element,
 * the side and the neighbour, cut as the line cuts them ("placed ctx_b right of
 * ctx_a", "placed team_p as the next column, right of team_f, the first slot
 * ..."). A neighbour that is no element ("right of the board's content") names
 * no id of the text.
 */
const PLACED_LINE = /^placed (\S+) (?:[^,;]*, )?(right of|left of|below|above) (\S+?)(?=[ ,;]|$)/;

/** the neighbour key of a side's words */
const SIDE_KEY: Readonly<Record<string, string>> = {
  "right of": "rightOf",
  "left of": "leftOf",
  below: "below",
  above: "above",
};

/**
 * The engine under check, as its drawing shows it: a subject run through a host,
 * with what K6, K7, K8, K17 and K18 share (the answers they look at, the moves
 * K17 sends, a box's place as a key).
 */
export class DrawingUnderCheck {
  readonly #subject: KitSubject;
  readonly #host: KitHost;
  readonly #run: KitRun;

  constructor(subject: KitSubject, host: KitHost) {
    this.#subject = subject;
    this.#host = host;
    this.#run = new KitRun(subject);
  }

  /** the ids whose node or edge differs between the model graphs of two texts, as the host's reading compares them */
  #graphChanges(before: string, after: string): ReadonlySet<string> {
    return this.#host.graphChanges(this.#subject, lf(before), lf(after));
  }

  /** at most ten ids, then how many more */
  static #idList(ids: readonly string[]): string {
    return ids.length > 10 ? `${ids.slice(0, 10).join(", ")} and ${ids.length - 10} more` : ids.join(", ");
  }

  static #boxKey(b: Box): string {
    return `${b.layer} ${b.x} ${b.y} ${b.width} ${b.height}`;
  }

  /** the pairs of boxes of one layer that overlap (a shared edge is no overlap) */
  static #overlaps(boxes: readonly Box[]): Set<string> {
    const out = new Set<string>();
    const sorted = [...boxes].sort((a, b) => a.id.localeCompare(b.id));
    for (const [i, a] of sorted.entries()) {
      for (const b of sorted.slice(i + 1)) {
        if (a.layer !== b.layer) continue;
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        if (!apart) out.add(`${a.id} ${b.id}`);
      }
    }
    return out;
  }

  /** `id` as a word of `line` */
  static #names(line: string, id: string): boolean {
    return new RegExp(`(^|[^A-Za-z0-9_$-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`).test(line);
  }

  /** K6: an add then a remove of what it created gives the input back, where the add moved nothing else */
  async k6(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    let ran = 0;
    for (const [i, ex] of s.engine.catalog.examples.entries()) {
      const text = lf(this.#run.target(host, ex.on));
      const canonical = (await this.#run.apply(text, [])).text;
      const added = await this.#run.apply(canonical, ex.ops);
      if (added.ids.created.length === 0) continue;
      const created = new Set(added.ids.created);
      const before = new Map(s.boxes(canonical).map((b) => [b.id, DrawingUnderCheck.#boxKey(b)]));
      const moved = s
        .boxes(added.text)
        .some((b) => !created.has(b.id) && before.get(b.id) !== DrawingUnderCheck.#boxKey(b));
      const changedOther =
        added.ids.changed.length +
          added.ids.removed.length +
          added.report.changed.length +
          added.report.removed.length >
        0;
      if (moved || changedOther) continue;
      ran++;
      const removed = await this.#run.apply(added.text, [{ op: "remove", ids: [...created], ifExists: true }]);
      assert.equal(removed.text, canonical, `K6 example ${i}: removing what it created gives ${ex.on} back`);
    }
    assert.ok(ran > 0, "K6: an example adds without moving anything else");
  }

  /** the outputs K7, K8 and K17 look at: every example on its target, every layout mode on every text */
  async #changes(): Promise<Change[]> {
    const s = this.#subject;
    const host = this.#host;
    const out: Change[] = [];
    for (const [i, ex] of s.engine.catalog.examples.entries()) {
      const text = this.#run.target(host, ex.on);
      out.push({
        where: `example ${i}`,
        before: lf(text),
        out: await host.run(s, text, { kind: "apply", ops: ex.ops }),
        steps: ex.ops.length,
      });
    }
    for (const f of this.#run.texts(host)) {
      for (const mode of s.engine.layoutModes) {
        let laid: EngineOutput;
        try {
          laid = await host.run(s, f.text, { kind: "layout", mode });
        } catch (e) {
          // a mode may refuse a text it cannot lay out (Team Topology: a pair it would break); an engine bug is a 500
          const refusal = host.refusal(s, e);
          if (refusal !== undefined && refusal.category !== "internal") continue;
          throw e;
        }
        out.push({ where: `${mode} on ${f.name}`, before: lf(f.text), out: laid, steps: 1 });
      }
    }
    return out;
  }

  /** K7: no overlap within a layer that a change added; after tidy and redraw none at all */
  async k7(): Promise<void> {
    const s = this.#subject;
    for (const c of await this.#changes()) {
      const before = DrawingUnderCheck.#overlaps(s.boxes(c.before));
      const after = DrawingUnderCheck.#overlaps(s.boxes(c.out.text));
      for (const pair of after) assert.ok(before.has(pair), `K7 ${c.where}: no overlap added (${pair})`);
      if (/^(tidy|redraw) /.test(c.where)) assert.equal(after.size, 0, `K7 ${c.where}: no overlap left`);
    }
  }

  /**
   * K8: the graph changes by the declared ids, and every box that moved is created or named in format. Every id
   * whose node or edge differs between a text and the answer on it, as the host's reading compares them
   * (graphChanges), is one the answer declares created, changed or removed (EngineOutput.ids), which is what a
   * host's safety net holds a change to. The check asserts it itself, so it holds on a host without a safety net
   * (directHost) as on designIQ's gate, which refuses such a change before the check sees its answer.
   */
  async k8(): Promise<void> {
    const s = this.#subject;
    for (const c of await this.#changes()) {
      const declared = new Set([...c.out.ids.created, ...c.out.ids.changed, ...c.out.ids.removed]);
      const undeclared = [...this.#graphChanges(c.before, c.out.text)].filter((id) => !declared.has(id)).sort();
      assert.ok(
        undeclared.length === 0,
        `K8 ${c.where}: the answer's ids declare what changed in the graph (${DrawingUnderCheck.#idList(undeclared)})`,
      );
      const before = new Map(s.boxes(c.before).map((b) => [b.id, DrawingUnderCheck.#boxKey(b)]));
      const created = new Set(c.out.ids.created);
      const format = c.out.report.format ?? [];
      for (const b of s.boxes(c.out.text)) {
        if (created.has(b.id) || before.get(b.id) === DrawingUnderCheck.#boxKey(b) || !before.has(b.id)) continue;
        assert.ok(
          format.some((line) => DrawingUnderCheck.#names(line, b.id)),
          `K8 ${c.where}: ${b.id} moved and the report's format names it`,
        );
      }
    }
  }

  /** whether a schema value takes an id (a string) */
  static #takesId(value: unknown): boolean {
    return (value as { safeParse?: (v: unknown) => { success: boolean } }).safeParse?.("kit_id").success === true;
  }

  /**
   * K17's moves on `text`: each of its first KIT_MOVERS elements by id next to each
   * other one, by every neighbour key of the catalog's `move` that takes an id;
   * none for an engine without a move
   */
  #movesOn(text: string): Ops[] {
    const s = this.#subject;
    const move = s.engine.catalog.ops.find((o) => o.op === "move");
    if (move === undefined) return [];
    const keys = Object.keys(move.schema.shape).filter(
      (k) => k !== "ids" && s.engine.catalog.placement.includes(k) && DrawingUnderCheck.#takesId(move.schema.shape[k]),
    );
    const ids = [...new Set(s.boxes(text).map((b) => b.id))].sort().slice(0, KIT_MOVERS);
    return ids.flatMap((id) =>
      ids
        .filter((anchor) => anchor !== id)
        .flatMap((anchor) => keys.map((k) => [{ op: "move", ids: [id], [k]: anchor }])),
    );
  }

  /** a move on a text through the gate, or undefined where the engine refuses it; one it fails on (a 500) throws */
  async #moved(text: string, ops: Ops): Promise<EngineOutput | undefined> {
    const s = this.#subject;
    const host = this.#host;
    try {
      return await host.run(s, text, { kind: "apply", ops }, "warn");
    } catch (e) {
      const refusal = host.refusal(s, e);
      if (refusal !== undefined && refusal.category !== "internal") return undefined;
      throw e;
    }
  }

  /**
   * K17: a line says only what changed. An answer that leaves the text as it was
   * has no line of change (created, changed, removed or format), and every format
   * line of a one-step answer (one op, or a layout mode) that says an element moved
   * (MOVED_LINE) names a new element or one whose box changed: over every example,
   * every layout mode, a move of each element next to each other one by every
   * neighbour key of the catalog's move (movesOn) on every text and every canaried
   * one (their ids past the cut included), the subject's own moves, and each of
   * these moves sent again on what it gave, where the element stands already. A
   * line names an id as the outline cuts it. In a batch of more ops a later op may
   * put an element back where an earlier one took it from, each line saying its
   * own op, so there only the first holds. A move the engine refuses is no answer;
   * one it fails on (a 500) fails the check.
   */
  async k17(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const answers = await this.#changes();
    const moves = [
      ...[...this.#run.texts(host), ...s.canaried].map((f) => ({ ...f, batches: this.#movesOn(f.text) })),
      ...(s.moves ?? []).map((m) => ({ ...m, name: `${m.name} (own moves)` })),
    ];
    for (const f of moves) {
      for (const ops of f.batches) {
        const where = `${JSON.stringify(ops[0])} on ${f.name}`;
        const out = await this.#moved(f.text, ops);
        if (out === undefined) continue;
        answers.push({ where, before: lf(f.text), out, steps: ops.length });
        if (out.unchanged) continue;
        // the same move again, where it put what it moves
        const again = await this.#moved(out.text, ops);
        if (again !== undefined)
          answers.push({ where: `${where}, again`, before: out.text, out: again, steps: ops.length });
      }
    }
    assert.ok(answers.length > 0, "K17: the engine answers something to check");
    for (const c of answers) {
      const format = c.out.report.format ?? [];
      if (c.out.unchanged) {
        const { created, changed, removed } = c.out.report;
        assert.deepEqual(
          { created, changed, removed, format },
          { created: [], changed: [], removed: [], format: [] },
          `K17 ${c.where}: an answer that changes nothing has no line of change`,
        );
      }
      if (c.steps !== 1) continue;
      const before = new Map(s.boxes(c.before).map((b) => [b.id, DrawingUnderCheck.#boxKey(b)]));
      const after = new Map(s.boxes(c.out.text).map((b) => [b.id, DrawingUnderCheck.#boxKey(b)]));
      // a line names an id as the outline cuts it
      const byLine = new Map([...before.keys()].map((id) => [cut(id), id]));
      for (const line of format) {
        const named = MOVED_LINE.exec(line)?.[1];
        const id = named === undefined ? undefined : (byLine.get(named) ?? named);
        if (id === undefined || !before.has(id) || c.out.ids.created.includes(id)) continue;
        assert.notEqual(
          after.get(id),
          before.get(id),
          `K17 ${c.where}: "${line}" names ${id}, whose box did not change`,
        );
      }
    }
  }

  /**
   * K18: an add and a move keep one gap. A line that places an element on a side
   * of a neighbour (PLACED_LINE) puts it where a move of it to that side of that
   * neighbour leaves it, so the move changes nothing: over every example and
   * every layout mode on every fixture (`changes`), by the neighbour key of the
   * catalog's move. A line that says the element swept on
   * ("further along where it was free") names a neighbour it does not stand next
   * to and is left out, and so is one of an element a later line of the answer
   * moves again. A move the engine refuses there fails the check, as one it fails
   * on does.
   */
  async k18(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const move = s.engine.catalog.ops.find((o) => o.op === "move");
    if (move === undefined) return;
    const keys = new Set(
      Object.keys(move.schema.shape).filter(
        (k) =>
          k !== "ids" && s.engine.catalog.placement.includes(k) && DrawingUnderCheck.#takesId(move.schema.shape[k]),
      ),
    );
    for (const c of await this.#changes()) {
      const format = c.out.report.format ?? [];
      const ids = new Set(s.boxes(c.out.text).map((b) => b.id));
      const byLine = new Map([...ids].map((id) => [cut(id), id]));
      for (const line of format) {
        const placed = PLACED_LINE.exec(line);
        if (placed === null || /\bfurther\b/.test(line)) continue;
        const [, shown, words, near] = placed as unknown as [string, string, string, string];
        const key = SIDE_KEY[words]!;
        const id = byLine.get(shown) ?? shown;
        const anchor = byLine.get(near) ?? near;
        if (!keys.has(key) || !ids.has(id) || !ids.has(anchor)) continue;
        if (format.filter((l) => MOVED_LINE.exec(l)?.[1] === shown).length > 1) continue;
        const ops = [{ op: "move", ids: [id], [key]: anchor }];
        let out: EngineOutput;
        try {
          out = await host.run(s, c.out.text, { kind: "apply", ops }, "warn");
        } catch (e) {
          assert.fail(
            `K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} is answered (${(e as Error).message})`,
          );
        }
        assert.ok(out.unchanged, `K18 ${c.where}: "${line}", then ${JSON.stringify(ops[0])} changes nothing`);
      }
    }
  }
}
