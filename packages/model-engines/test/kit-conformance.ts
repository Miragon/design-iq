/**
 * The engine checks of the engine kit (docs/local-designiq-phase-2.md, section 7):
 * K1 to K11, K13 to K15, K17 and K18, as functions over a KitSubject (the engine,
 * its fixtures and the few hooks only its notation can answer) and a KitHost,
 * the host's part: how it runs the engine and what it makes of a refusal (run,
 * refusal, provoke, notesDroppedFields), and what its reading of the notation
 * says (KitReading: template, graphIds, graphChanges, errors, catalogNames,
 * jsonDocument). Not a test file itself: kit-conformance.test.ts runs every
 * check on the toy engine (kit-toy.ts) through directHost, which runs an engine
 * directly, without a gate, and designIQ's engine kit (engine-kit.ts) runs them
 * on every registered engine through its gate (DESIGNIQ_HOST) and on the four
 * Miragon engines through directHost with designIQ's reading
 * (engine-kit-direct.test.ts).
 *
 * A check throws an AssertionError that names the check, the fixture and the op
 * index or id, never a fixture's text or a canary. K5 and K6 run the engine
 * itself, whatever the host.
 * K17 holds the lines to what changed: a drawing line that says an element moved
 * names one whose box moved, and an answer that changes nothing has no line of
 * change, a move sent again where it put what it moves included. K18 holds an
 * add and a move to one gap: a line that places an element next to a neighbour
 * puts it where a move of it next to that neighbour leaves it.
 *
 * Like the engine-level tests (engine-level.ts), this file imports nothing of
 * designIQ, so that Miragon/modeler-suite takes it as the kit's ./conformance
 * in S1 of ADR 0011 (pnpm arch: engine-level-tests-import-nothing-of-designiq).
 * What only a host has stays the host's to test: designIQ's change loop (K12,
 * the loop's half of K1 and K10), its worker (K16) and the AppError a refusal
 * becomes are engine-kit.ts's.
 */
import assert from "node:assert/strict";

import { catalogText } from "../src/core/catalog.ts";
import { isEngineRefusal } from "../src/core/contract.ts";
import { droppedFields } from "../src/core/fields.ts";
import { lf } from "../src/kit/canonical.ts";
import {
  DirectEngineRun,
  type EngineTask,
  KIT_BOUND_MS,
  KIT_MAX_DOC_BYTES,
  KIT_WORDS,
  kitBoundOn,
  kitTimed,
  kitTook,
  type Ops,
} from "./engine-level.ts";
import { DrawingUnderCheck } from "./kit-drawing.ts";
import {
  assertNoLeak,
  type ConformanceCheck,
  docKeys,
  KIT_CATALOG_CAP,
  KIT_LINE_CAP,
  type KitHost,
  type KitReading,
  KitRun,
  type KitSubject,
  thrown,
} from "./kit-subject.ts";

// what the engine checks run on, which the hosts and the toy take from here
export {
  assertNoLeak,
  type Box,
  type ConformanceCheck,
  docKeys,
  KIT_CANARY_PART,
  KIT_CATALOG_CAP,
  KIT_LINE_CAP,
  type KitFixture,
  type KitHost,
  type KitLint,
  type KitReading,
  type KitRefusal,
  KitRun,
  type KitSubject,
  type KitText,
  thrown,
} from "./kit-subject.ts";

/** an id of nanoid's shape: 21 characters of its alphabet with upper case, lower case and a digit */
const NANOID = /(?:^|[_-])(?=[A-Za-z0-9_-]{21}$)(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;

/**
 * A host that runs the engine directly, without a gate: an attempt answers the
 * engine's output with the verdict `unchanged` a host decides, from the text
 * after LF normalization (contract.ts EngineOutput.unchanged), not the engine's
 * own, so a check that reads the verdict holds the text, as it does through
 * designIQ's gate. A refusal is the EngineRefusal it throws, shown as its code,
 * message and details, and `reading` answers for the notation. It notes no
 * dropped field.
 */
export function directHost(reading: KitReading): KitHost {
  return {
    run: async (s, text, task) => {
      const out = await new DirectEngineRun(s.engine, new KitRun(s).context()).run(text, task);
      return { ...out, unchanged: lf(out.text) === lf(text) };
    },
    refusal: (_s, e) =>
      isEngineRefusal(e)
        ? { code: e.code, category: e.category, shown: `${e.code}\n${e.message}\n${JSON.stringify(e.details)}` }
        : undefined,
    template: (s) => reading.template(s),
    graphIds: (s, text) => reading.graphIds(s, text),
    graphChanges: (s, before, after) => reading.graphChanges(s, before, after),
    errors: (s, text) => reading.errors(s, text),
    catalogNames: (s) => reading.catalogNames(s),
    jsonDocument: (s) => reading.jsonDocument(s),
  };
}

// ── the checks ──────────────────────────────────────────────────────────────

/**
 * The engine under check: a subject run through a host, with the engine checks
 * of the kit that do not read its drawing (K1 to K5, K9 to K11, K13 to K15) as
 * methods; those that do are DrawingUnderCheck's (kit-drawing.ts).
 */
class EngineUnderCheck {
  readonly #subject: KitSubject;
  readonly #host: KitHost;
  readonly #run: KitRun;

  constructor(subject: KitSubject, host: KitHost) {
    this.#subject = subject;
    this.#host = host;
    this.#run = new KitRun(subject);
  }

  /** the ids of a text's model graph, nodes and edges, as the host's reading names them */
  #graphIds(text: string): ReadonlySet<string> {
    return this.#host.graphIds(this.#subject, lf(text));
  }

  /**
   * a catalog id pattern ("ctx_<slug>", "rel_<up>_<down>") as a regular expression; a placeholder
   * holds no `<`, so the split stays linear on any pattern
   */
  static #idPattern(pattern: string): RegExp {
    const parts = pattern.split(/<[^<>]+>/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp(`^${parts.join("[A-Za-z0-9_.-]+")}$`);
  }

  /** whether a schema value (zod) is optional, where it says so */
  static #optionalOf(value: unknown): boolean | undefined {
    const v = value as { isOptional?: () => boolean } | null;
    return typeof v?.isOptional === "function" ? v.isOptional() : undefined;
  }

  /** K1: an empty batch leaves a canonical text unchanged (CRLF too) and normalizes a non-canonical one, with a note */
  async k1(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    for (const f of this.#run.texts(host)) {
      const out = await host.run(s, f.text, { kind: "apply", ops: [] });
      if (f.canonical) {
        assert.equal(out.unchanged, true, `K1 ${f.name}: an empty batch on a canonical text is unchanged`);
        continue;
      }
      assert.equal(out.unchanged, false, `K1 ${f.name}: a non-canonical text changes to its canonical form`);
      assert.ok(out.report.notes.length > 0, `K1 ${f.name}: a note says the text was not in canonical form`);
      const again = await host.run(s, out.text, { kind: "apply", ops: [] });
      assert.equal(again.unchanged, true, `K1 ${f.name}: the changed text is canonical`);
    }
  }

  /** K2: a set of a name to its current value is unchanged */
  async k2(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    let ran = 0;
    for (const f of this.#run.texts(host).filter((t) => t.canonical)) {
      const ops = s.noop(f.text);
      if (ops === undefined) continue;
      ran++;
      const out = await host.run(s, f.text, { kind: "apply", ops });
      assert.equal(out.unchanged, true, `K2 ${f.name}: a no-op set is unchanged`);
    }
    assert.ok(ran > 0, "K2: a fixture has an element to set");
  }

  /** K3: every catalog example applies to its target: no added ERROR, the gate takes it, something changes */
  async k3(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const { examples } = s.engine.catalog;
    assert.ok(examples.length >= 2, "K3: the catalog has two examples");
    for (const [i, ex] of examples.entries()) {
      const text = this.#run.target(host, ex.on);
      const out = await host.run(s, text, { kind: "apply", ops: ex.ops });
      assert.equal(out.unchanged, false, `K3 example ${i}: it changes ${ex.on}`);
      const before = host.errors(s, lf(text));
      const after = host.errors(s, out.text);
      assert.ok(after <= before, `K3 example ${i}: no error added on ${ex.on}`);
    }
  }

  /** K4: the same batch twice gives the same bytes and report; new ids match the catalog's patterns, none is nanoid's shape */
  async k4(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const patterns = s.engine.catalog.ids.map(EngineUnderCheck.#idPattern);
    for (const [i, ex] of s.engine.catalog.examples.entries()) {
      const text = this.#run.target(host, ex.on);
      const a = await host.run(s, text, { kind: "apply", ops: ex.ops });
      const b = await host.run(s, text, { kind: "apply", ops: ex.ops });
      assert.equal(a.text, b.text, `K4 example ${i}: the same bytes twice`);
      assert.deepEqual(a.report, b.report, `K4 example ${i}: the same report twice`);
      for (const id of a.ids.created) {
        assert.ok(!NANOID.test(id), `K4 example ${i}: the new id ${id} is not of nanoid's shape`);
        assert.ok(
          patterns.some((p) => p.test(id)),
          `K4 example ${i}: the new id ${id} matches an id pattern of the catalog`,
        );
      }
    }
  }

  /** K5: every id an example does not remove survives it; a rename changes no id */
  async k5(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    for (const [i, ex] of s.engine.catalog.examples.entries()) {
      const text = this.#run.target(host, ex.on);
      const out = await this.#run.apply(text, ex.ops);
      const removed = new Set(out.ids.removed);
      const after = this.#graphIds(out.text);
      for (const id of this.#graphIds(text)) {
        if (!removed.has(id)) assert.ok(after.has(id), `K5 example ${i}: ${id} survives`);
      }
    }
    let ran = 0;
    for (const f of this.#run.texts(host)) {
      const ops = s.rename(f.text);
      if (ops === undefined) continue;
      ran++;
      const out = await this.#run.apply(f.text, ops);
      assert.equal(out.unchanged, false, `K5 ${f.name}: the rename changes the text`);
      assert.deepEqual(
        [...this.#graphIds(out.text)].sort(),
        [...this.#graphIds(f.text)].sort(),
        `K5 ${f.name}: a rename changes no id`,
      );
    }
    assert.ok(ran > 0, "K5: a fixture has an element to rename");
  }

  /** K9: no canary and no file syntax in any report or refusal; a 50-op batch is lines a host can cut */
  async k9(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    for (const t of s.canaried) {
      const batches: Ops[] = [
        [],
        ...[s.noop(t.text), s.rename(t.text)].filter((o): o is Ops => o !== undefined),
        s.batch(t.text, 50),
        ...s.engine.catalog.examples.map((e) => e.ops),
        ...Object.values(s.provoke).map((p) => p.ops),
        ...(t.batches ?? []),
      ];
      const tasks: EngineTask[] = [
        ...batches.map((ops): EngineTask => ({ kind: "apply", ops })),
        ...s.engine.layoutModes.map((mode): EngineTask => ({ kind: "layout", mode })),
      ];
      for (const [i, task] of tasks.entries()) {
        let shown: string;
        try {
          const out = await host.run(s, t.text, task, "warn");
          shown = JSON.stringify(out.report);
        } catch (e) {
          shown = host.refusal(s, e)?.shown ?? String(e);
        }
        assertNoLeak(`K9 ${t.name} task ${i}`, shown, t.canaries);
      }
      const big = await host.run(s, t.text, { kind: "apply", ops: s.batch(t.text, 50) }, "warn");
      for (const [key, value] of Object.entries(big.report)) {
        if (value === undefined) continue;
        const lines = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
        for (const line of lines) {
          assert.equal(typeof line, "string", `K9 ${t.name}: the 50-op report's ${key} holds lines only`);
          assert.ok(
            (line as string).length <= KIT_LINE_CAP,
            `K9 ${t.name}: a line of the 50-op report's ${key} fits ${KIT_LINE_CAP}`,
          );
        }
      }
    }
  }

  /** K10: an unreadable text is refused `parse` without its canary */
  async k10(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    assert.ok(s.unreadable.length > 0, "K10: the subject has an unreadable text");
    for (const t of s.unreadable) {
      const e = await thrown(() => host.run(s, t.text, { kind: "apply", ops: s.batch(host.template(s), 1) }));
      const refusal = host.refusal(s, e);
      assert.ok(refusal !== undefined, `K10 ${t.name}: refused`);
      assert.equal(refusal.code, "parse", `K10 ${t.name}: the parse refusal`);
      assertNoLeak(`K10 ${t.name}`, refusal.shown, [t.canary]);
    }
  }

  /** K11: the foreign fields the format keeps survive a change; a drop inside a position or size is a note with a count */
  async k11(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const foreign = s.fixtures.filter((f) => f.foreign);
    assert.ok(foreign.length > 0, "K11: the subject has a fixture with foreign fields");
    for (const f of foreign) {
      const out = await host.run(s, f.text, { kind: "apply", ops: [{ op: "title", name: "Kit title" }] });
      assert.equal(out.unchanged, false, `K11 ${f.name}: the title changed`);
      if (!host.jsonDocument(s)) continue;
      const dropped = droppedFields(JSON.parse(lf(f.text)), JSON.parse(out.text), new Set());
      for (const [place, n] of dropped) {
        assert.ok(/^inside an? (position|size)$/.test(place), `K11 ${f.name}: ${n} dropped ${place}`);
      }
      if (dropped.size > 0 && host.notesDroppedFields === true) {
        assert.ok(
          out.report.notes.some((n) => /^the write drops \d+ fields? /.test(n)),
          `K11 ${f.name}: the drop is a note with a count`,
        );
      }
    }
  }

  /** K13: one attempt near the size cap stays under the bound */
  async k13(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const text = s.large.text();
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes > KIT_MAX_DOC_BYTES * 0.9 && bytes <= KIT_MAX_DOC_BYTES, "K13: the text lies near the cap");
    const bound = kitBoundOn(s.large.boundMs ?? KIT_BOUND_MS);
    // the gate runs the engine inline, on this thread
    const timing = await kitTimed(bound, () => host.run(s, text, { kind: "apply", ops: s.large.ops }, "warn"));
    assert.equal(timing.out.unchanged, false, "K13: the operation changed the large text");
    assert.ok(timing.ms < bound, `K13: one attempt near the cap took ${kitTook(timing)}, the bound is ${bound} ms`);
  }

  /** K14: the catalog documents exactly the keys its schemas take, and renders within KIT_CATALOG_CAP */
  async k14(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const { ops } = s.engine.catalog;
    assert.ok(ops.length > 0, "K14: the catalog has operations");
    assert.equal(new Set(ops.map((o) => o.op)).size, ops.length, "K14: every operation once");
    for (const o of ops) {
      const documented = docKeys(o.doc);
      const keys = Object.keys(o.schema.shape).filter((k) => k !== "op");
      assert.deepEqual(
        documented.map((d) => d.key).sort(),
        [...keys].sort(),
        `K14 ${o.op}: the documented keys are the schema's`,
      );
      for (const d of documented) {
        const optional = EngineUnderCheck.#optionalOf(o.schema.shape[d.key]);
        if (optional !== undefined) assert.equal(d.required, !optional, `K14 ${o.op}: ${d.key} required as documented`);
      }
    }
    const text = catalogText(s.engine, KIT_WORDS, host.catalogNames(s));
    assert.ok(text.length <= KIT_CATALOG_CAP, `K14: the catalog renders in ${text.length} characters`);
    for (const o of ops) assert.ok(text.includes(o.op), `K14: the rendered catalog names ${o.op}`);
    for (const mode of s.engine.layoutModes) assert.ok(text.includes(mode), `K14: it names the layout mode ${mode}`);
  }

  /** K15: every refusal code of the catalog has a batch that provokes it */
  async k15(): Promise<void> {
    const s = this.#subject;
    const host = this.#host;
    const { refusals } = s.engine.catalog;
    assert.deepEqual(Object.keys(s.provoke).sort(), [...refusals].sort(), "K15: a provocation per refusal code");
    for (const code of refusals) {
      const p = s.provoke[code]!;
      const e = await thrown(() =>
        host.provoke ? host.provoke(s, code) : host.run(s, p.on, { kind: "apply", ops: p.ops }),
      );
      const refusal = host.refusal(s, e);
      assert.ok(refusal !== undefined, `K15 ${code}: refused`);
      assert.equal(refusal.code, code, `K15 ${code}: the code`);
    }
  }
}

/** every engine check of the kit, by its number */
export const CONFORMANCE = Object.freeze({
  K1: (s, host) => new EngineUnderCheck(s, host).k1(),
  K2: (s, host) => new EngineUnderCheck(s, host).k2(),
  K3: (s, host) => new EngineUnderCheck(s, host).k3(),
  K4: (s, host) => new EngineUnderCheck(s, host).k4(),
  K5: (s, host) => new EngineUnderCheck(s, host).k5(),
  K6: (s, host) => new DrawingUnderCheck(s, host).k6(),
  K7: (s, host) => new DrawingUnderCheck(s, host).k7(),
  K8: (s, host) => new DrawingUnderCheck(s, host).k8(),
  K9: (s, host) => new EngineUnderCheck(s, host).k9(),
  K10: (s, host) => new EngineUnderCheck(s, host).k10(),
  K11: (s, host) => new EngineUnderCheck(s, host).k11(),
  K13: (s, host) => new EngineUnderCheck(s, host).k13(),
  K14: (s, host) => new EngineUnderCheck(s, host).k14(),
  K15: (s, host) => new EngineUnderCheck(s, host).k15(),
  K17: (s, host) => new DrawingUnderCheck(s, host).k17(),
  K18: (s, host) => new DrawingUnderCheck(s, host).k18(),
}) satisfies Readonly<Record<string, ConformanceCheck>>;
