/**
 * What designIQ local's own thread still reads during a change (G9,
 * docs/local-designiq-phase-2.md): the engines and their gate run in the change
 * worker, the store's save gate in its own, and the outline ids a sanitized
 * finding may keep (src/application/outline-ids.ts) of a text over
 * IDS_OFF_THREAD_CHARS in the store's worker too. So during edit_model and
 * layout_model on a model over that size the server's thread reads no model
 * graph at all: before, it read the graph of the text before the change, of the
 * text it saved and of what the save wrote, which near the cap took 0.15 to 0.9 s
 * each on that thread.
 *
 * Pinned without a time bound: the server runs as the plugin starts it, under
 * Node's CPU profiler (--cpu-prof, a sample every 0.1 ms; each thread writes its
 * own profile, the server's thread is thread 0), and its profile may hold no
 * sample inside extractModelGraph. A board of about 1 MB with a model node that
 * names a model the folder does not have, so the save reports a finding and its
 * ids are read too. How long the thread stands still is engine-stall.test.ts's.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { docCodecForPath } from "@designiq/notations/codecs";

import { IDS_OFF_THREAD_CHARS } from "../src/application/outline-ids.ts";
import { exampleCopy, type Recorded, SERVER, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const BOARD = "processes/large.board";

/** a board of `n` notes and a model node that names a model the folder does not have (a refs/dangling WARN) */
function board(n: number): string {
  const codec = docCodecForPath(BOARD)!;
  const elements: Record<string, Record<string, unknown>> = {
    n_gone: { kind: "node", type: "model", file: "processes/gone.bpmn", x: 0, y: 0, width: 800, height: 540, z: "a" },
  };
  for (let i = 0; i < n; i++) {
    const id = `n_${String(i).padStart(8, "0")}`;
    elements[id] = {
      kind: "node",
      type: "text",
      text: `Note ${id} of the large board.`,
      x: 1_000 + (i % 100) * 400,
      y: 1_000 + Math.floor(i / 100) * 240,
      width: 280,
      height: 160,
      z: "b",
    };
  }
  return codec.encode({ elements, meta: { title: "Large", version: 1 } });
}

interface ProfileNode {
  id: number;
  callFrame: { functionName: string };
  children?: number[];
}

/** the CPU profile of the server's thread (thread 0) in `dir`, once the process has written it */
async function serverProfile(dir: string): Promise<{ nodes: ProfileNode[]; samples: number[] }> {
  for (let waited = 0; ; waited += 100) {
    const main = readdirSync(dir).filter((f) => f.endsWith(".cpuprofile") && f.split(".")[4] === "0");
    if (main.length === 1) {
      try {
        return JSON.parse(readFileSync(join(dir, main[0]!), "utf8")) as { nodes: ProfileNode[]; samples: number[] };
      } catch {
        // still being written
      }
    }
    assert.ok(waited < 15_000, `the server wrote its thread's profile (${main.length} found)`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** the samples of `profile`, and those whose stack holds a frame of `fn` */
function samplesIn(profile: { nodes: ProfileNode[]; samples: number[] }, fn: string): { all: number; inside: number } {
  const parent = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const inside = new Map<number, boolean>();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const holds = (id: number | undefined): boolean => {
    if (id === undefined) return false;
    const known = inside.get(id);
    if (known !== undefined) return known;
    const answer = byId.get(id)?.callFrame.functionName === fn || holds(parent.get(id));
    inside.set(id, answer);
    return answer;
  };
  return { all: profile.samples.length, inside: profile.samples.filter((id) => holds(id)).length };
}

test("edit_model and layout_model on a board over the threshold read no model graph on the server's thread", async (t) => {
  const content = exampleCopy();
  const text = board(6_000);
  assert.ok(text.length > IDS_OFF_THREAD_CHARS * 2, "the board lies well over the threshold");
  writeFileSync(join(content, BOARD), text);
  const profiles = tempDir("designiq-cpu-prof-");
  const recorded: Recorded[] = [];
  const s = await Session.open("profiled", recorded, {
    kind: "plugin",
    env: { DESIGNIQ_ROOT: content },
    launch: {
      command: process.execPath,
      args: [
        "--cpu-prof",
        "--cpu-prof-dir",
        profiles,
        "--cpu-prof-interval",
        "100",
        SERVER,
        "--kind",
        "plugin",
        "--key-dir",
        tempDir("designiq-key-"),
      ],
    },
  });
  try {
    const edit = await s.call("edit_model", {
      path: BOARD,
      ops: [
        { op: "add", kind: "note", text: "Large", as: "$large" },
        { op: "connect", source: "n_00000000", target: "$large", label: "feeds" },
      ],
    });
    assert.equal(edit.isError, false, `edit_model answered (${String(edit.structured?.code ?? "")})`);
    assert.equal(edit.structured?.written, true, "edit_model wrote the board");
    const save = edit.structured?.save as { warnings: string[] } | undefined;
    assert.ok(save && save.warnings.length > 0, "the save reported the board's finding");
    const dry = await s.call("edit_model", {
      path: BOARD,
      ops: [{ op: "add", kind: "note", text: "Dry" }],
      dryRun: true,
    });
    assert.equal(dry.isError, false, "the dry run answered");
    const tidy = await s.call("layout_model", { path: BOARD, mode: "tidy" });
    assert.equal(tidy.isError, false, `layout_model answered (${String(tidy.structured?.code ?? "")})`);
  } finally {
    await s.close();
  }
  const { all, inside } = samplesIn(await serverProfile(profiles), "extractModelGraph");
  t.diagnostic(`the server's thread: ${all} samples, ${inside} of them in extractModelGraph`);
  assert.ok(all > 1_000, `the profiler sampled the server's thread (${all} samples)`);
  assert.equal(inside, 0, `extractModelGraph ran on the server's thread for ${inside} samples of 0.1 ms`);
});
