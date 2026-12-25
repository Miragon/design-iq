/**
 * The contract a modeler copies (api/design-iq-agents.ts) against the cases it copies with
 * it (api/design-iq-agents.cases.json): the folder of the records, and what a reader shows
 * for a folder's files, its real paths, a time and a document. And what the contract says
 * in prose and designIQ holds in code: the palette, the fields of a peer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PRESENCE_COLORS } from "@designiq/contracts/live";

import { agentPaths, agentPeers, agentsFolder, type AgentView, type Peer } from "../api/design-iq-agents.ts";

const read = (name: string): string => readFileSync(new URL(`../api/${name}`, import.meta.url), "utf8");
const cases = JSON.parse(read("design-iq-agents.cases.json")) as {
  folder: { name: string; system: Parameters<typeof agentsFolder>[0]; folder: string | null }[];
  reader: { name: string; view: AgentView; peers: Omit<Peer, "clientId">[]; paths?: string[] }[];
};

test("there are cases, each with a name of its own", () => {
  const names = [...cases.folder, ...cases.reader].map((c) => c.name);
  assert.ok(cases.folder.length >= 11 && cases.reader.length >= 45, `${names.length} cases`);
  assert.equal(new Set(names).size, names.length);
});

for (const { name, system, folder } of cases.folder) {
  test(`folder: ${name}`, () => assert.equal(agentsFolder(system) ?? null, folder));
}

for (const { name, view, peers, paths } of cases.reader) {
  test(`reader: ${name}`, () => {
    const got = agentPeers(view);
    assert.deepEqual(
      got.map(({ clientId: _, ...peer }) => peer),
      peers,
    );
    assert.equal(new Set(got.map((p) => p.clientId)).size, got.length, "a key per peer");
    if (paths !== undefined) assert.deepEqual(agentPaths(view), paths);
  });
}

test("the palette the contract names is designIQ's, in its order", () => {
  const line = read("design-iq-agents.ts").match(/ 0 #[0-9a-f]{6} .*$/m)?.[0] ?? "";
  assert.deepEqual(
    [...line.matchAll(/(\d) (#[0-9a-f]{6})/g)].map((m) => [Number(m[1]), m[2]]),
    PRESENCE_COLORS.map((color, slot) => [slot, color]),
  );
});

test("the contract file stands alone: a modeler copies it without any other module", () => {
  assert.doesNotMatch(read("design-iq-agents.ts"), /^\s*(?:import|export .* from)\b|\brequire\(|\bimport\(/m);
});
