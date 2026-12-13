/**
 * The Map and Set calls a piece of work makes with a string key longer than
 * 16,383 code units, by method (`Map.get`, `Set.add`, ...): the keys V8 hashes
 * by their length alone, so each one compares the key with every string as
 * long that was looked up before (text-numbers.ts). A test counts them instead
 * of timing the work. The methods are patched while `work` runs, and put back.
 */
/** the most code units of a string V8 hashes whole (MAX_HASHED_UNITS of text-numbers.ts) */
const HASHED_UNITS = 16_383;

/** the Map and Set calls made with a string key longer than HASHED_UNITS while `work` runs, by method */
export function longKeys(work: () => void): Record<string, number> {
  const asked: Record<string, number> = {};
  const methods = [
    [Map.prototype, "get"],
    [Map.prototype, "set"],
    [Map.prototype, "has"],
    [Map.prototype, "delete"],
    [Set.prototype, "add"],
    [Set.prototype, "has"],
    [Set.prototype, "delete"],
  ] as const;
  const originals = methods.map(
    ([prototype, name]) => (prototype as unknown as Record<string, (...args: unknown[]) => unknown>)[name]!,
  );
  methods.forEach(([prototype, name], n) => {
    const original = originals[n]!;
    Object.defineProperty(prototype, name, {
      configurable: true,
      writable: true,
      value(this: unknown, ...args: unknown[]) {
        const key = args[0];
        if (typeof key === "string" && key.length > HASHED_UNITS) {
          const at = `${prototype === Map.prototype ? "Map" : "Set"}.${name}`;
          asked[at] = (asked[at] ?? 0) + 1;
        }
        return original.apply(this, args);
      },
    });
  });
  try {
    work();
  } finally {
    methods.forEach(([prototype, name], n) => {
      Object.defineProperty(prototype, name, { configurable: true, writable: true, value: originals[n] });
    });
  }
  return asked;
}
