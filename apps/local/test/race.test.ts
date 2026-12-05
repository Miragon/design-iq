/**
 * The design's two-process race and stale-lock test (docs/local-designiq-design.md#ci-tests)
 * with whole servers: two designIQ local processes on one content repository, one of
 * each kind as a user runs them side by side (the .mcpb in Claude Desktop, whose
 * modeler saves through save_model_content with the widget key and the root id; the
 * plugin in Claude Code, editing through edit_text with a pinned baseVersion), save one
 * model on one base version at the same moment.
 *
 * 400 rounds: a lost update is both saves answering ok. Each round wants exactly one
 * ok and one conflict, the winner's version equal to the hash of what is on disk and
 * the winner's text there. Then rounds that start with a stale lock beside the model,
 * left by a process of this host that is gone or too old to be alive: exactly one of
 * the two servers takes it over and wins, and no lock or takeover marker stays behind.
 * The lock module's own tests (lock.test.ts, write-path.test.ts) run the same races
 * between forked processes over the store.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";

import { isLockName, lockPathFor } from "../src/adapters/fs/lock.ts";
import { makeRepo } from "./fixtures.ts";
import { type Recorded, Session } from "./mcp-session.ts";

const ROUNDS = 400;
const STALE_ROUNDS = 40;
const PATH = "processes/race.owm";

const recorded: Recorded[] = [];
let root = "";
let file = "";
let desk: Session;
let plugin: Session;
let rootId = "";

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const text = (who: string, round: number): string => `title ${who} ${round}\ncomponent Kettle [0.43, 0.35]\n`;

before(async () => {
  root = realpathSync.native(makeRepo({ [PATH]: text("start", 0) }));
  file = join(root, PATH);
  // both start at the same moment, as Claude Desktop and Claude Code may
  [desk, plugin] = await Promise.all([
    Session.open("mcpb", recorded, { kind: "mcpb", ui: true, env: { DESIGNIQ_ROOT: root } }),
    Session.open("plugin", recorded, { kind: "plugin", env: { DESIGNIQ_ROOT: root } }),
  ]);
  assert.match(desk.key ?? "", /^[0-9a-f]{64}$/, "the modeler has its key");
  const opened = await desk.call("open_wardley_modeler", { path: PATH });
  rootId = String(opened.meta?.["designiq/repo"] ?? "");
  assert.match(rootId, /@[0-9a-f]{8}$/, "the open result names the root id the modeler saves with");
});

after(async () => {
  await desk?.close().catch(() => undefined);
  await plugin?.close().catch(() => undefined);
});

interface Outcome {
  readonly ok: boolean;
  readonly conflict: boolean;
  readonly baseVersion?: string;
  readonly refused?: string;
}

/** what the modeler's save answered */
function widgetOutcome(answer: { isError: boolean; text: string }): Outcome {
  if (answer.isError) return { ok: false, conflict: false, refused: answer.text.slice(0, 80) };
  const out = JSON.parse(answer.text) as { ok: boolean; conflict?: boolean; baseVersion?: string };
  return { ok: out.ok, conflict: out.conflict === true, baseVersion: out.baseVersion };
}

/** what edit_text answered */
function editOutcome(answer: { isError: boolean; structured: Record<string, unknown> | undefined }): Outcome {
  const out = answer.structured ?? {};
  if (answer.isError) return { ok: false, conflict: false, refused: String(out.code ?? "error") };
  return {
    ok: out.ok === true,
    conflict: out.conflict === true,
    baseVersion: typeof out.baseVersion === "string" ? out.baseVersion : undefined,
  };
}

interface Tally {
  one: number;
  both: number;
  none: number;
  refused: string[];
  stale: number;
  wrongText: number;
  wins: { mcpb: number; plugin: number };
}

/** one round: the file reset, `prepare` (a stale lock), both saves on the same base at once */
async function round(i: number, tally: Tally, prepare?: () => void): Promise<void> {
  writeFileSync(file, text("round", i));
  const base = baseVersionOf(text("round", i));
  prepare?.();
  // the modeler's save is the quicker call: in every other round edit_text gets a millisecond of head
  // start, so that each side wins some rounds and both reach the lock at once in many
  const save = (): ReturnType<Session["call"]> =>
    desk.call("save_model_content", { repo: rootId, path: PATH, content: text("A", i), baseVersion: base });
  const [w, e] = await Promise.all([
    i % 2 === 0 ? save() : sleep(1).then(save),
    plugin.call("edit_text", { path: PATH, find: `title round ${i}`, replace: `title B ${i}`, baseVersion: base }),
  ]);
  const widget = widgetOutcome(w);
  const edit = editOutcome(e);
  for (const [who, out] of [
    ["mcpb", widget],
    ["plugin", edit],
  ] as const) {
    if (out.refused !== undefined) tally.refused.push(`round ${i} ${who}: ${out.refused}`);
  }
  const winners = [widget.ok, edit.ok].filter(Boolean).length;
  if (winners === 2) tally.both++;
  else if (winners === 0) tally.none++;
  else {
    tally.one++;
    const winner = widget.ok ? widget : edit;
    const loser = widget.ok ? edit : widget;
    tally.wins[widget.ok ? "mcpb" : "plugin"]++;
    const onDisk = readFileSync(file, "utf8");
    if (winner.baseVersion !== baseVersionOf(onDisk) || !loser.conflict) tally.stale++;
    if (!onDisk.startsWith(`title ${widget.ok ? "A" : "B"} ${i}\n`)) tally.wrongText++;
  }
}

const fresh = (): Tally => ({
  one: 0,
  both: 0,
  none: 0,
  refused: [],
  stale: 0,
  wrongText: 0,
  wins: { mcpb: 0, plugin: 0 },
});

/** lock files and takeover markers left in the model's folder */
const locksLeft = (): string[] => readdirSync(dirname(file)).filter(isLockName);

test(`two server processes, one of each kind, save on one base version: exactly one wins, ${ROUNDS} rounds`, async (t) => {
  const tally = fresh();
  for (let i = 0; i < ROUNDS; i++) await round(i, tally);
  t.diagnostic(`wins: mcpb ${tally.wins.mcpb}, plugin ${tally.wins.plugin}`);
  assert.equal(tally.both, 0, "both saves answered ok in a round: a lost update");
  assert.deepEqual(tally.refused, [], "a save was refused (locked or invalid) instead of conflicting");
  assert.equal(tally.none, 0, "neither save won a round");
  assert.equal(tally.one, ROUNDS, "exactly one save wins every round");
  assert.equal(tally.stale, 0, "the winner's version is the disk's and the loser got the conflict");
  assert.equal(tally.wrongText, 0, "the disk holds the winner's text");
  assert.deepEqual(locksLeft(), [], "no lock stays behind");
});

test(`a stale lock beside the model: exactly one of the two servers takes it over and wins, ${STALE_ROUNDS} rounds`, async (t) => {
  const lock = lockPathFor(file);
  // a pid that was a process of this host a moment ago
  const gone = (): number => {
    const run = spawnSync(process.execPath, ["-e", ""]);
    assert.equal(run.status, 0, "a short-lived process ran");
    return run.pid;
  };
  const tally = fresh();
  for (let i = 0; i < STALE_ROUNDS; i++) {
    await round(ROUNDS + i, tally, () => {
      const owner = { pid: gone(), start: new Date().toISOString(), host: hostname(), nonce: randomUUID() };
      if (i % 2 === 0) {
        // its process is gone
        writeFileSync(lock, `${JSON.stringify(owner)}\n`);
      } else {
        // a process of another host, past the stale age
        writeFileSync(lock, `${JSON.stringify({ ...owner, pid: process.pid, host: "elsewhere.invalid" })}\n`);
        const old = new Date(Date.now() - 60_000);
        utimesSync(lock, old, old);
      }
    });
    assert.deepEqual(locksLeft(), [], `round ${i}: no lock or takeover marker stays behind`);
  }
  t.diagnostic(`wins: mcpb ${tally.wins.mcpb}, plugin ${tally.wins.plugin}`);
  assert.equal(tally.both, 0, "both saves answered ok after a takeover: a lost update");
  assert.deepEqual(tally.refused, [], "a save was refused instead of taking the stale lock over");
  assert.equal(tally.one, STALE_ROUNDS, "exactly one save wins every round");
  assert.equal(tally.stale, 0, "the winner's version is the disk's and the loser got the conflict");
  assert.equal(tally.wrongText, 0, "the disk holds the winner's text");
});

test("neither server logged a stack through the races", () => {
  for (const s of [desk, plugin]) {
    assert.ok(!s.stderr.some((line) => /^\s+at /.test(line)), `${s.label}: no stack on stderr`);
  }
});
