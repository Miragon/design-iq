/**
 * updateTestSuiteText (tests.ts) matches each case of the suite to a stored case: the one at its place, or else the
 * first unmatched one of the same name. The stored cases are indexed by name once, so a suite whose cases moved
 * costs about what an unchanged one does; a search of the stored cases for each case cost the square of the cases.
 * The tests count that work and pin which stored case a name takes, comments and all.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTestSuite, serializeTestSuite, type TestSuite, updateTestSuiteText } from "../tests.ts";

/** `work`, with the calls of Set.prototype.has and the predicate calls of Array.prototype.find and findIndex counted */
function counting<T>(work: () => T): { result: T; setHas: number; predicates: number } {
  const { find, findIndex } = Array.prototype;
  const has = Set.prototype.has;
  let setHas = 0;
  let predicates = 0;
  const counted = (search: typeof find | typeof findIndex) =>
    function (this: unknown[], predicate: (value: unknown, index: number, array: unknown[]) => unknown, at?: unknown) {
      return search.call(
        this,
        (value: unknown, index: number, array: unknown[]) => {
          predicates++;
          return predicate(value, index, array);
        },
        at,
      );
    };
  Array.prototype.find = counted(find) as typeof find;
  Array.prototype.findIndex = counted(findIndex) as typeof findIndex;
  Set.prototype.has = function (this: Set<unknown>, value: unknown) {
    setHas++;
    return has.call(this, value);
  };
  try {
    return { result: work(), setHas, predicates };
  } finally {
    Array.prototype.find = find;
    Array.prototype.findIndex = findIndex;
    Set.prototype.has = has;
  }
}

test("a suite whose 1,000 cases moved is matched to the stored ones without a search of them for each case", () => {
  const cases = Array.from({ length: 1_000 }, (_, i) => ({ name: `case-${i}`, given: { x: i } }));
  const raw = serializeTestSuite({ cases });
  // what the YAML library searches for an unchanged suite of as many cases: its own work, linear in them
  const unchanged = counting(() => updateTestSuiteText(raw, { cases }));
  const shapes: Record<string, TestSuite> = {
    "a new case first": { cases: [{ name: "new", given: { x: -1 } }, ...cases] },
    "the cases reversed": { cases: [...cases].reverse() },
    "every case renamed": { cases: cases.map((c) => ({ ...c, name: `renamed ${c.name}` })) },
  };
  for (const [shape, suite] of Object.entries(shapes)) {
    // a search for each case asked about 500,000 times whether a stored case was used (1,000,000 renamed)
    const moved = counting(() => updateTestSuiteText(raw, suite));
    assert.ok(moved.setHas <= 3 * suite.cases.length, `${shape}: ${moved.setHas} lookups of the used cases`);
    assert.ok(
      moved.predicates <= 2 * unchanged.predicates,
      `${shape}: ${moved.predicates} predicate calls, ${unchanged.predicates} for the unchanged suite`,
    );
    assert.deepEqual(parseTestSuite(moved.result), suite, shape);
  }
});

const STORED = `decision: rabatt
cases:
  # the first A
  - name: A
    given: { x: 1 }

  # the second A
  - name: A
    given: { x: 2 }

  - name: B
    given: { x: 3 }
`;

test("a case takes the stored one at its place, or else the first unmatched one of its name, with its comments", () => {
  const [a1, a2, b] = parseTestSuite(STORED).cases as [
    TestSuite["cases"][0],
    TestSuite["cases"][0],
    TestSuite["cases"][0],
  ];
  const write = (...cases: TestSuite["cases"]): string => updateTestSuiteText(STORED, { decision: "rabatt", cases });
  // B moves first; each A keeps its text and its comment
  assert.equal(
    write(b, a2, a1),
    "decision: rabatt\ncases:\n  - name: B\n    given: { x: 3 }\n\n  # the second A\n  - name: A\n    given: { x: 2 }\n\n  # the first A\n  - name: A\n    given: { x: 1 }\n",
  );
  // the first A changes at its place; the second A, the first unmatched one of the name, takes the last case
  assert.equal(
    write({ ...a1, given: { x: 2 } }, b, { ...a1, given: { x: 5 } }),
    "decision: rabatt\ncases:\n  # the first A\n  - name: A\n    given: { x: 2 }\n\n  - name: B\n    given: { x: 3 }\n\n  # the second A\n  - name: A\n    given: { x: 5 }\n",
  );
  // a third A has no stored case left: it is new, in the style of the file's first case
  assert.equal(
    write(a2, a2, a2),
    "decision: rabatt\ncases:\n  # the first A\n  - name: A\n    given: { x: 2 }\n\n  # the second A\n  - name: A\n    given: { x: 2 }\n\n  - name: A\n    given: { x: 2 }\n",
  );
});
