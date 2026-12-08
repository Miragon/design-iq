/**
 * The kit's geometry (src/kit/geometry.ts) where an engine's own tests do not
 * reach it: RectIndex on rects whose grid cells lie past what a double counts
 * one by one. A schema model that takes any finite coordinate (the Team
 * Topology's) hands it such rects; a walk over their cells would never end and
 * hold the stdio server's thread for good, so each case runs in a child
 * process the test stops after a while.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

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
