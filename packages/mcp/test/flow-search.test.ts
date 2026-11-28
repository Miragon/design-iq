/**
 * find_cycles and enumerate_paths stay bounded on a model with many branches
 * (review M16, L22): both used to walk every path, exponential in the number of
 * gateways, on the server's one thread.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { toolText } from "@designiq/mcp-kit/testing";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";

import { createMcpServer } from "../tools.ts";

/** a Wardley map of `n` diamonds in a row (a → b, a → c, b → next a, c → next a) after an
 *  entry S; `back`: the last one flows to the first, so no path ever ends */
function diamonds(n: number, back: boolean): string {
  const lines: string[] = ["component S [0.5, 0.5]", "S -> A0"];
  for (let i = 0; i <= n; i++)
    lines.push(`component A${i} [0.5, 0.5]`, `component B${i} [0.5, 0.5]`, `component C${i} [0.5, 0.5]`);
  for (let i = 0; i < n; i++)
    lines.push(`A${i} -> B${i}`, `A${i} -> C${i}`, `B${i} -> A${i + 1}`, `C${i} -> A${i + 1}`);
  if (back) lines.push(`A${n} -> A0`);
  return lines.join("\n") + "\n";
}

let client: Client;
before(async () => {
  const root = mkdtempSync(join(tmpdir(), "designiq-mcp-flow-"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "processes", "wide.owm"), diamonds(30, false));
  writeFileSync(join(root, "processes", "rework.owm"), diamonds(30, true));
  const server = createMcpServer(root);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "flow-test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});
after(() => client.close());

const timed = async (name: string, args: Record<string, unknown>) => {
  const started = performance.now();
  const result = toolText(await client.callTool({ name, arguments: args }));
  return { ...result, ms: performance.now() - started };
};

test("find_cycles: 30 diamonds (2^30 paths) in linear time; the loop is found once", async () => {
  const none = await timed("find_cycles", { id: "wide" });
  assert.match(none.text, /No cycles/);
  assert.ok(none.ms < 2000, `${none.ms} ms`);
  const loop = await timed("find_cycles", { id: "rework" });
  assert.ok(loop.ms < 2000, `${loop.ms} ms`);
  const { cycles } = JSON.parse(loop.text) as { cycles: string[][] };
  assert.ok(cycles.length >= 1 && cycles.length <= 100);
  assert.ok(
    cycles.every((c) => c[0] === c.at(-1)),
    "each cycle closes on itself",
  );
});

test("enumerate_paths: branches that only end in a loop are bounded too, and say so", async () => {
  const paths = await timed("enumerate_paths", { id: "rework", max: 1 });
  assert.ok(paths.ms < 5000, `${paths.ms} ms`);
  const out = JSON.parse(paths.text) as { pathCount: number; truncated: boolean };
  assert.deepEqual([out.pathCount, out.truncated], [0, true], "the step budget ended the search");
  const wide = JSON.parse((await timed("enumerate_paths", { id: "wide", max: 5 })).text) as {
    pathCount: number;
    truncated: boolean;
  };
  assert.deepEqual([wide.pathCount, wide.truncated], [5, true], "the path cap as before");
});
