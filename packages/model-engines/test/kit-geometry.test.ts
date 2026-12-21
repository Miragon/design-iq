/**
 * The kit's geometry (src/kit/geometry.ts) where an engine's own tests do not
 * reach it: RectIndex on rects whose grid cells lie past what a double counts
 * one by one. A schema model that takes any finite coordinate (the Team
 * Topology's) hands it such rects; a walk over their cells would never end and
 * hold the stdio server's thread for good, so each case runs in a child
 * process the test stops after a while.
 *
 * And RectIndex against the index it replaced (FlatRectIndex below, a copy of
 * src/kit/geometry.ts's RectIndex as of 96f374d, which checked a rect larger
 * than 256 of its cells on every query): every `first` and `all` answers what
 * the old one answered, over random rects of every size, from a point to far
 * past the engines' coordinate bounds, at those bounds, with fractions, with
 * the negative sizes a board file may hold and past a safe integer, every
 * query asked between the adds as an engine's walk asks it; with margins up to
 * a coarse cell and edges within a margin of a coarse cell's edge, so that a
 * query's margin counts in every grid.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { type Rect, Rectangle, RectIndex } from "../src/kit/geometry.ts";
import { KIT_BOUND_MS, kitBoundOn, kitTimed, kitTook } from "./engine-level.ts";

const PACKAGE = join(import.meta.dirname, "..");
const GEOMETRY = new URL("../src/kit/geometry.ts", import.meta.url).href;

/** how long a child may take: milliseconds where it answers, so a loaded runner has room to spare */
const CHILD_TIMEOUT_MS = 20_000;

/** `code` (an ES module) in a fresh node process, stopped after CHILD_TIMEOUT_MS; what it reported on stderr */
function inChild(code: string): unknown {
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", code], {
    cwd: PACKAGE,
    encoding: "utf8",
    timeout: CHILD_TIMEOUT_MS,
  });
  assert.equal(child.signal, null, `the child answered within ${CHILD_TIMEOUT_MS} ms`);
  assert.equal(child.status, 0, `the child ran to its end: ${child.stderr}`);
  return JSON.parse(child.stderr.trimEnd().split("\n").at(-1)!);
}

test("RectIndex answers rects whose grid cells lie past a safe integer, without walking their cells", () => {
  const out = inChild(`
    import { RectIndex } from ${JSON.stringify(GEOMETRY)};
    const index = new RectIndex();
    index.add({ x: 0, y: 0, width: 240, height: 96 }, "near");
    index.add({ x: 5e18, y: 0, width: 4096, height: 96 }, "far");
    index.add({ x: 0, y: -1e19, width: 240, height: 2e19 }, "tall");
    index.add({ x: 0, y: 0, width: Number.MAX_VALUE, height: 96 }, "widest");
    const all = (r) => index.all(r).map((h) => h.value);
    process.stderr.write(JSON.stringify({
      near: all({ x: 10, y: 10, width: 10, height: 10 }),
      far: all({ x: 5e18, y: 10, width: 4096, height: 10 }),
      farFirst: index.first({ x: 5e18, y: 10, width: 4096, height: 10 })?.value ?? null,
      beyond: all({ x: 1e300, y: 10, width: 1e300, height: 10 }),
      nothing: all({ x: 1e19, y: 1e19, width: 4096, height: 4096 }),
    }));
  `);
  assert.deepEqual(out, {
    near: ["near", "tall", "widest"],
    far: ["far", "widest"],
    farFirst: "far",
    beyond: ["widest"],
    nothing: [],
  });
});

test("RectIndex answers a rect with no row of cells (a negative height beside a huge width) without walking its columns", () => {
  // a board file may hold such a note; its cells from left to right once had an empty column each, walked one by one
  const out = inChild(`
    import { RectIndex } from ${JSON.stringify(GEOMETRY)};
    const index = new RectIndex();
    index.add({ x: 0, y: 0, width: 240, height: 96 }, "near");
    index.add({ x: 100, y: 1000, width: 1e15, height: -600 }, "flat");
    index.add({ x: 1000, y: 100, width: -600, height: 1e15 }, "thin");
    const all = (r, margin) => index.all(r, margin).map((h) => h.value);
    process.stderr.write(JSON.stringify({
      flat: all({ x: 0, y: 0, width: 1e15, height: -600 }),
      flatFirst: index.first({ x: 0, y: 0, width: 1e15, height: -600 })?.value ?? null,
      thin: all({ x: 0, y: 0, width: -600, height: 1e15 }),
      shrunk: all({ x: 10, y: 10, width: 1e15, height: 100 }, -600),
      near: all({ x: 10, y: 10, width: 10, height: 10 }),
      large: all({ x: -5000, y: -5000, width: 2e6, height: 2e6 }),
    }));
  `);
  assert.deepEqual(out, {
    // under no cell, so a walk meets neither; a query too large for the finest grid checks them, as it checks every rect
    flat: [],
    flatFirst: null,
    thin: [],
    shrunk: [],
    near: ["near"],
    large: ["near", "flat", "thin"],
  });
});

// ── RectIndex against the index it replaced ─────────────────────────────────

/** the old index's cell size, and the most cells it filed one rect under */
const FLAT_CELL = 512;
const FLAT_MAX_CELLS = 256;

/**
 * RectIndex as of 96f374d (src/kit/geometry.ts), the answers the new one keeps:
 * one grid of FLAT_CELL; a rect that covers more than FLAT_MAX_CELLS cells, or
 * whose cells a double cannot count one by one, filed under no cell and checked
 * on every query, and a query such as that looking at every rect.
 */
class FlatRectIndex<T> {
  readonly #cells = new Map<string, number[]>();
  readonly #oversized: number[] = [];
  readonly #items: { rect: Rect; value: T }[] = [];

  #span(r: Rect): { x0: number; x1: number; y0: number; y1: number } | undefined {
    const s = {
      x0: Math.floor(r.x / FLAT_CELL),
      x1: Math.floor((r.x + r.width) / FLAT_CELL),
      y0: Math.floor(r.y / FLAT_CELL),
      y1: Math.floor((r.y + r.height) / FLAT_CELL),
    };
    if (![s.x0, s.x1, s.y0, s.y1].every(Number.isSafeInteger)) return undefined;
    return (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) > FLAT_MAX_CELLS ? undefined : s;
  }

  add(rect: Rect, value: T): void {
    const i = this.#items.push({ rect, value }) - 1;
    const s = this.#span(rect);
    if (s === undefined) {
      this.#oversized.push(i);
      return;
    }
    for (let x = s.x0; x <= s.x1; x++) {
      for (let y = s.y0; y <= s.y1; y++) {
        const key = `${x},${y}`;
        const cell = this.#cells.get(key);
        if (cell) cell.push(i);
        else this.#cells.set(key, [i]);
      }
    }
  }

  #candidates(rect: Rect, margin: number, visit: (i: number) => void): void {
    const grown = {
      x: rect.x - margin,
      y: rect.y - margin,
      width: rect.width + 2 * margin,
      height: rect.height + 2 * margin,
    };
    for (const i of this.#oversized) visit(i);
    const s = this.#span(grown);
    if (s === undefined) {
      for (let i = 0; i < this.#items.length; i++) visit(i);
    } else {
      for (let x = s.x0; x <= s.x1; x++) {
        for (let y = s.y0; y <= s.y1; y++) for (const i of this.#cells.get(`${x},${y}`) ?? []) visit(i);
      }
    }
  }

  first(rect: Rect, margin = 0): { rect: Rect; value: T } | undefined {
    let best = Number.POSITIVE_INFINITY;
    this.#candidates(rect, margin, (i) => {
      if (i < best && new Rectangle(rect).overlaps(this.#items[i]!.rect, margin)) best = i;
    });
    return Number.isFinite(best) ? this.#items[best] : undefined;
  }

  all(rect: Rect, margin = 0): { rect: Rect; value: T }[] {
    const found = new Set<number>();
    this.#candidates(rect, margin, (i) => {
      if (!found.has(i) && new Rectangle(rect).overlaps(this.#items[i]!.rect, margin)) found.add(i);
    });
    return [...found].sort((a, b) => a - b).map((i) => this.#items[i]!);
  }
}

/** a seeded generator of numbers in [0, 1) (mulberry32), so a failure names a seed that repeats it */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** `x` a few roundings off: the double `steps` places from it in bit order (for a negative `x`, away from zero) */
function ulps(x: number, steps: number): number {
  const bits = new BigInt64Array(new Float64Array([x]).buffer);
  bits[0]! += BigInt(steps);
  return new Float64Array(bits.buffer)[0]!;
}

/** the cell widths of the finest grid and the next two coarser ones */
const GRID_CELLS = [512, 8_192, 131_072] as const;

/** the coordinate bound of the Context Map, Team Topology and Board engines, and the Value Chain's */
const BOUND = 1_000_000;
const VC_BOUND = 1_000_000_000;

/** a rect of every size and place, as `rnd` picks them: the classes the old index and the new one treat apart */
function anyRect(rnd: () => number): Rect {
  const int = (lo: number, hi: number): number => Math.floor(lo + rnd() * (hi - lo + 1));
  const pick = <V>(...options: (() => V)[]): V => options[Math.floor(rnd() * options.length)]!();
  const extent = (): number =>
    pick(
      () => 0,
      () => int(1, 64),
      () => int(64, 2_048),
      // about 16 cells of 512 a side: the finest grid's limit
      () => int(7_000, 9_300),
      () => int(2_048, 40_000),
      () => int(40_000, 400_000),
      () => int(400_000, 2 * BOUND),
      () => int(2 * BOUND, 2 * VC_BOUND),
      () => int(1, 2_000) + 0.25,
      // a negative size: a board file may hold one
      () => -int(1, 20_000),
    );
  const width = extent();
  const height = extent();
  const near = (): number => int(-30_000, 30_000);
  const coordinate = (size: number): number =>
    pick(
      near,
      near,
      near,
      () => int(-BOUND, BOUND),
      // at the bound: a far edge on it, or a near edge on its other side
      () => BOUND - size,
      () => -BOUND,
      () => int(-VC_BOUND, VC_BOUND),
      () => VC_BOUND - size,
      // on a cell's edge, of the finest grid or a coarser one
      () => int(-64, 64) * 512,
      () => int(-64, 64) * 8_192,
      // a near or a far edge within a margin of a coarse cell's edge, on either side, or a rounding off it
      () => int(-64, 64) * GRID_CELLS[int(1, 2)]! + int(-64, 64),
      () => int(-64, 64) * GRID_CELLS[int(1, 2)]! - size + int(-64, 64),
      () => ulps(int(1, 64) * GRID_CELLS[int(1, 2)]! - size, int(-3, 3)),
      () => near() + 0.5,
      // past a safe integer of cells
      () =>
        pick(
          () => 5e18,
          () => -1e19,
          () => 1e300,
        ),
    );
  return { x: coordinate(width), y: coordinate(height), width, height };
}

/** the values of a query's hits, in their order, as one string to compare */
const values = (hits: readonly { value: number }[]): string => hits.map((h) => h.value).join(",");

/**
 * a margin as the engines pass one (none mostly, a placement's room), a fraction, one no engine passes, or one on
 * the scale of a coarse cell (a cell of a grid, half of one, a rounding off one): a query grown by it crosses the
 * edges of coarse cells
 */
function anyMargin(rnd: () => number): number {
  const margins = [0, 0, 0, 32, 60, 0.5, -8, 4_096, 8_192, 131_072];
  const margin = margins[Math.floor(rnd() * (margins.length + 2))];
  return margin ?? ulps(GRID_CELLS[1 + Math.floor(rnd() * 2)]!, 1 + Math.floor(rnd() * 3));
}

test("RectIndex grows a query by its margin in every grid: boxes past a coarse cell's edge, within the margin", () => {
  // a box of 9,000 by 9,000 lies in the grid of cells of 8,192, a small one in the finest grid (and, for a large
  // query, under that grid's coarse cells too); each lies past a coarse cell's edge from the query, closer than the
  // margin: on the query's far side and on its near side, for a query of the finest grid and one too large for it
  const MARGIN = 32;
  const large = (x: number, y: number): Rect => ({ x, y, width: 9_000, height: 9_000 });
  const small = (x: number, y: number): Rect => ({ x, y, width: 100, height: 100 });
  const cases: [what: string, box: Rect, query: Rect][] = [
    ["a small query, a large box right", large(8_202, 0), small(8_075, 100)],
    ["a small query, a large box below", large(0, 8_202), small(100, 8_075)],
    ["a small query, a large box left", large(-9_010, 0), small(0, 100)],
    ["a small query, a large box above", large(0, -9_010), small(100, 0)],
    ["a large query, a large box right", large(16_390, 0), large(7_364, 0)],
    ["a large query, a large box below", large(0, 16_390), large(0, 7_364)],
    ["a large query, a large box left", large(-9_010, 0), large(10, 0)],
    ["a large query, a large box above", large(0, -9_010), large(0, 10)],
    ["a large query, a small box right", small(16_390, 100), large(7_364, 0)],
    ["a large query, a small box below", small(100, 16_390), large(0, 7_364)],
    ["a large query, a small box left", small(-110, 100), large(10, 0)],
    ["a large query, a small box above", small(100, -110), large(0, 10)],
  ];
  for (const [what, box, query] of cases) {
    assert.ok(
      new Rectangle(query).overlaps(box, MARGIN) && !new Rectangle(query).overlaps(box),
      `${what}: closer than the margin, apart without`,
    );
    const flat = new FlatRectIndex<string>();
    const index = new RectIndex<string>();
    for (const [rect, value] of [
      [large(40_000, 40_000), "far"],
      [box, "box"],
    ] as const) {
      flat.add(rect, value);
      index.add(rect, value);
    }
    assert.deepEqual(
      index.all(query, MARGIN).map((h) => h.value),
      ["box"],
      `${what}: found within the margin`,
    );
    assert.deepEqual(
      index.all(query, MARGIN).map((h) => h.value),
      flat.all(query, MARGIN).map((h) => h.value),
      `${what}: as the index it replaced`,
    );
    assert.equal(index.first(query, MARGIN)?.value, "box", `${what}: first`);
    assert.deepEqual(
      index.all(query).map((h) => h.value),
      [],
      `${what}: none without the margin`,
    );
  }
});

test("RectIndex answers every query as the index it replaced, over random rects of every size", () => {
  const ADDS = 800;
  for (let seed = 1; seed <= 8; seed++) {
    const rnd = random(seed);
    const flat = new FlatRectIndex<number>();
    const index = new RectIndex<number>();
    let queries = 0;
    for (let i = 0; i < ADDS; i++) {
      // a few queries before each add, as a walk asks before it keeps a box, the box to add among them
      const next = anyRect(rnd);
      for (const q of [next, anyRect(rnd), anyRect(rnd)]) {
        const margin = anyMargin(rnd);
        const where = `seed ${seed}, add ${i}, query ${JSON.stringify(q)}, margin ${margin}`;
        assert.equal(index.first(q, margin)?.value, flat.first(q, margin)?.value, `first: ${where}`);
        assert.equal(values(index.all(q, margin)), values(flat.all(q, margin)), `all: ${where}`);
        queries++;
      }
      flat.add(next, i);
      index.add(next, i);
    }
    assert.equal(queries, 3 * ADDS);
  }
});

test("RectIndex answers as the index it replaced where large boxes crowd small ones, at the bound", () => {
  // a dense field near the origin: small boxes, boxes about the finest grid's limit, and boxes far larger, so
  // that most queries find something and a large query meets many small boxes in its coarse cells
  for (let seed = 101; seed <= 106; seed++) {
    const rnd = random(seed);
    const int = (lo: number, hi: number): number => Math.floor(lo + rnd() * (hi - lo + 1));
    const flat = new FlatRectIndex<number>();
    const index = new RectIndex<number>();
    const box = (): Rect => {
      const size = [() => int(1, 400), () => int(6_000, 12_000), () => int(20_000, 300_000)][int(0, 2)]!();
      const other = [() => int(1, 400), () => size, () => int(6_000, 12_000)][int(0, 2)]!();
      const edge = rnd() < 0.2;
      return {
        x: edge ? BOUND - size : int(-200_000, 200_000),
        y: edge ? -BOUND : int(-200_000, 200_000),
        width: size,
        height: other,
      };
    };
    for (let i = 0; i < 1_200; i++) {
      const next = box();
      for (const q of [next, box()]) {
        const margin = anyMargin(rnd);
        const where = `seed ${seed}, add ${i}, query ${JSON.stringify(q)}, margin ${margin}`;
        assert.equal(index.first(q, margin)?.value, flat.first(q, margin)?.value, `first: ${where}`);
        assert.equal(values(index.all(q, margin)), values(flat.all(q, margin)), `all: ${where}`);
      }
      flat.add(next, i);
      index.add(next, i);
    }
  }
});

test("RectIndex answers as the index it replaced where thin boxes crowd the cells, stacked closer than a cell", () => {
  // rows of thin boxes in one region, each stacked along its thin side closer than a cell of the grid it lies in
  // (the finest or a coarser one), so that the cells a query covers hold far more entries than the grid holds
  // boxes and the grid is scanned; among them small boxes, most of a negative size (in the finest grid, the scan
  // checks only those its walk would meet); edges and lengths on a cell's edge or a rounding off it
  for (let seed = 201; seed <= 212; seed++) {
    const rnd = random(seed);
    const int = (lo: number, hi: number): number => Math.floor(lo + rnd() * (hi - lo + 1));
    const pick = <V>(...options: (() => V)[]): V => options[Math.floor(rnd() * options.length)]!();
    const cell = (): number => GRID_CELLS[int(0, 2)]!;
    const origin = (): number =>
      pick(
        () => int(-BOUND / 2, BOUND / 2),
        () => cell() * int(-20, 20),
        () => ulps(cell() * int(1, 20), int(-3, 3)),
      );
    const [ox, oy] = [origin(), origin()];
    const row = (): ((k: number) => Rect) => {
      const long = pick(
        () => int(600, 130_000),
        () => int(130_000, 2 * BOUND),
        () => ulps(cell() * int(1, 20), int(-3, 3)),
      );
      const thin = pick(
        () => 0,
        () => 1,
        () => int(1, 40),
        () => 0.5,
      );
      const gap =
        thin +
        pick(
          () => 0,
          () => 1,
          () => int(1, 600),
          () => 0.25,
        );
      const [along, across] = [int(-20_000, 0), int(-2_000, 2_000)];
      return rnd() < 0.5
        ? (k) => ({ x: ox + along, y: oy + across + k * gap, width: long, height: thin })
        : (k) => ({ x: ox + across + k * gap, y: oy + along, width: thin, height: long });
    };
    const side = (): number =>
      pick(
        () => -int(1, 400),
        () => -int(1, 400),
        () => int(0, 400),
      );
    const scattered = (): Rect => ({
      x: ox + int(-20_000, 140_000),
      y: oy + int(-20_000, 20_000),
      width: side(),
      height: side(),
    });
    const rows = Array.from({ length: int(1, 3) }, row);
    const made = rows.map(() => 0);
    const flat = new FlatRectIndex<number>();
    const index = new RectIndex<number>();
    const kept: Rect[] = [];
    for (let i = 0; i < 500; i++) {
      const r = int(0, rows.length);
      const next = r < rows.length ? rows[r]!(made[r]!++) : scattered();
      const queries = [next];
      const k = kept[int(0, kept.length - 1)];
      if (k !== undefined) {
        const [w, h] = [Math.abs(k.width), Math.abs(k.height)];
        queries.push({ ...k, x: ulps(k.x, int(-2, 2)), y: ulps(k.y + k.height, int(-2, 2)) });
        // around a kept box, over a few cells of the finest grid
        queries.push({ x: k.x - int(600, 1_200), y: k.y - int(600, 1_200), width: w + 2_400, height: h + 2_400 });
        queries.push({
          x: k.x + int(-9_000, 9_000),
          y: k.y + int(-9_000, 9_000),
          width: pick(
            () => int(0, 600),
            () => int(600, 300_000),
            () => k.width,
          ),
          height: pick(
            () => int(0, 600),
            () => int(600, 300_000),
            () => k.height,
          ),
        });
      }
      for (const q of queries) {
        const margin = anyMargin(rnd);
        const where = `seed ${seed}, add ${i}, query ${JSON.stringify(q)}, margin ${margin}`;
        assert.equal(index.first(q, margin)?.value, flat.first(q, margin)?.value, `first: ${where}`);
        assert.equal(values(index.all(q, margin)), values(flat.all(q, margin)), `all: ${where}`);
      }
      flat.add(next, i);
      index.add(next, i);
      kept.push(next);
    }
  }
});

// ── RectIndex's cost where thin boxes crowd its cells ───────────────────────

/**
 * Thin boxes stacked closer than a cell lie under the same cells, each under
 * many of them: a box of 2,000,000 by 1 under 245 cells of 8,192, so a walk of
 * those cells for the next box met each box kept 245 times, where a scan meets
 * it once. A walk as tidy asks (a query for a box, then the box kept), none
 * overlapping, timed against G9's 2 s with the figures printed: each takes a
 * few hundred milliseconds on a loaded runner when no query costs more than a
 * scan of the grids it asks.
 */
test("RectIndex checks thin boxes stacked closer than a cell at the cost of a scan at most, as tidy asks", async (t) => {
  const bound = kitBoundOn(KIT_BOUND_MS);
  const shapes: [what: string, count: number, at: (i: number) => Rect][] = [
    [
      "boxes of 2,000,000 by 1, 2 apart (in cells of 8,192)",
      5_000,
      (i) => ({ x: -BOUND, y: i * 2, width: 2 * BOUND, height: 1 }),
    ],
    [
      "boxes of 140,000 by 1, 1 apart (in cells of 8,192)",
      10_000,
      (i) => ({ x: -BOUND, y: i, width: 140_000, height: 1 }),
    ],
    [
      "lines of 1 by 300,000, 2 apart (in cells of 8,192)",
      10_000,
      (i) => ({ x: -990_000 + i * 2, y: -500_000, width: 1, height: 300_000 }),
    ],
    [
      "boxes of 130,000 by 1, 2 apart (in cells of 512)",
      10_000,
      (i) => ({ x: -990_000, y: -990_000 + i * 2, width: 130_000, height: 1 }),
    ],
  ];
  const slow: string[] = [];
  for (const [what, count, at] of shapes) {
    // each run walks an index of its own
    const timing = await kitTimed(
      bound,
      (index) => {
        let hits = 0;
        for (let i = 0; i < count; i++) {
          const rect = at(i);
          if (index.first(rect) !== undefined) hits++;
          index.add(rect, i);
        }
        return hits;
      },
      { input: new RectIndex<number>(), fresh: () => new RectIndex<number>() },
    );
    t.diagnostic(`${process.platform}: ${count} ${what}: ${kitTook(timing)} (under ${bound} ms)`);
    assert.equal(timing.out, 0, `${what}: none overlaps another`);
    if (timing.ms >= bound) slow.push(`${what}: ${kitTook(timing)}`);
  }
  assert.deepEqual(slow, [], `every walk under ${bound} ms`);
});
