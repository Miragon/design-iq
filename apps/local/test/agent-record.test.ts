/**
 * What the agent's record holds and for how long (src/domain/agent-record.ts), and when it
 * is written again (src/application/agent-presence.ts): on a clock of the test's, without
 * a file. Every record is read back through the contract, as a modeler reads it.
 */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { PRESENCE_COLORS } from "@designiq/contracts/live";

import { agentPeers, type AgentRecord } from "../api/design-iq-agents.ts";
import { AgentPresence } from "../src/application/agent-presence.ts";
import {
  type AgentClient,
  agentUser,
  type AgentWorks,
  FILES_MAX,
  IDS_MAX,
  live,
  PROPOSAL_MS,
  proposed,
  recordNow,
  RENEW_MS,
  saved,
  seen,
  SHOW_MS,
  withdrawn,
} from "../src/domain/agent-record.ts";
import type { AgentRecords } from "../src/ports/agent-records.ts";

const ID = "agent-0123456789abcdef";
const ROOT = "/repo";
const A = { root: ROOT, path: "processes/a.bpmn" };
const B = { root: ROOT, path: "processes/b.bpmn" };
const T0 = Date.UTC(2026, 11, 25, 9);

/** what a modeler with `path` open shows of `record` at `now`: the marked ids, or nothing */
function shows(record: AgentRecord | undefined, now: number, path = A.path): string[] | undefined {
  if (record === undefined) return undefined;
  const file = `${ROOT}/${path}`;
  const realPaths = Object.fromEntries([file, ...record.files.map((f) => `${f.root}/${f.path}`)].map((p) => [p, p]));
  const files = { [`${ID}.json`]: JSON.stringify(record) };
  return agentPeers({ files, realPaths, now, document: { scheme: "file", path: file } })[0]?.canvas?.selection;
}

const at = (works: AgentWorks, now: number, path = A.path): string[] | undefined => {
  const files = recordNow(works, now)?.files;
  return shows(files && { version: 1, id: ID, user: agentUser(undefined), files }, now, path);
};

test("a read shows the agent for 60 s, without marks", () => {
  const works = seen([], A, T0);
  assert.deepEqual(at(works, T0), []);
  assert.deepEqual(at(works, T0 + SHOW_MS - 1), []);
  assert.equal(at(works, T0 + SHOW_MS), undefined);
  assert.equal(at(works, T0, B.path), undefined, "on its own file only");
});

test("a dry run shows until it is saved, replaced or withdrawn, at most an hour", () => {
  const open = proposed(seen([], A, T0), A, ["x", "y"], T0);
  assert.deepEqual(at(open, T0 + PROPOSAL_MS - 1), ["x", "y"]);
  assert.equal(at(open, T0 + PROPOSAL_MS), undefined);
  const later = T0 + 10 * SHOW_MS;
  const accepted = saved(open, A, ["x"], later);
  assert.deepEqual(at(accepted, later), ["x"]);
  assert.equal(at(accepted, later + SHOW_MS), undefined, "a saved change shows as a read does");
  assert.deepEqual(at(proposed(open, A, ["z"], later), later), ["z"]);
  const dropped = withdrawn(open, A, later)!;
  assert.deepEqual(at(dropped, later), []);
  assert.equal(at(dropped, later + SHOW_MS), undefined);
});

test("a read or a refused change keeps the marks and the open dry run", () => {
  const open = seen(proposed([], A, ["x"], T0), A, T0 + SHOW_MS);
  assert.deepEqual(at(open, T0 + 30 * SHOW_MS), ["x"]);
  const last = seen(proposed([], A, ["x"], T0), A, T0 + PROPOSAL_MS - 1);
  assert.deepEqual(at(last, T0 + PROPOSAL_MS + 1), ["x"], "the read's own 60 s");
  assert.equal(at(last, T0 + PROPOSAL_MS - 1 + SHOW_MS), undefined, "the dry run's hour starts with the dry run");
  assert.deepEqual(at(seen(saved([], A, ["x"], T0), A, T0 + 1000), T0 + 1000), ["x"]);
  assert.deepEqual(at(seen(saved([], A, ["x"], T0), A, T0 + SHOW_MS), T0 + SHOW_MS), [], "marks that ended stay ended");
});

test("nothing to withdraw: no dry run, one on another file, one that ended or was saved", () => {
  assert.equal(withdrawn([], A, T0), undefined);
  assert.equal(withdrawn(seen([], A, T0), A, T0), undefined);
  assert.equal(withdrawn(proposed([], B, ["x"], T0), A, T0), undefined);
  assert.equal(withdrawn(proposed([], { ...A, root: "/other" }, ["x"], T0), A, T0), undefined);
  assert.equal(withdrawn(proposed([], A, ["x"], T0), A, T0 + PROPOSAL_MS), undefined);
  assert.equal(withdrawn(saved(proposed([], A, ["x"], T0), A, [], T0 + 1), A, T0 + 2), undefined);
});

test("no entry says it shows for more than 60 s ahead, and the record is due before it runs out", () => {
  const works = seen(proposed([], A, ["x"], T0), B, T0 + 1000);
  for (const now of [T0 + 1000, T0 + SHOW_MS, T0 + PROPOSAL_MS / 2, T0 + PROPOSAL_MS - 1000]) {
    const { files, again } = recordNow(works, now)!;
    const ends = files.map((f) => Date.parse(f.expiresAt));
    assert.ok(ends.every((end) => end > now && end <= now + SHOW_MS));
    assert.ok(again > now && again <= Math.min(...ends), "written again in time");
  }
  assert.equal(recordNow(works, T0 + 1000)!.again, T0 + 1000 + RENEW_MS);
  assert.equal(recordNow(works, T0 + PROPOSAL_MS), undefined);
});

test("a clock that is set back shows nothing longer than a call at the new time would", () => {
  const back = T0 - 2 * PROPOSAL_MS;
  const read = live(seen([], A, T0), back);
  assert.equal(at(read, back + SHOW_MS), undefined, "a read");
  const open = live(proposed([], A, ["x"], T0), back);
  assert.deepEqual(at(open, back + PROPOSAL_MS - 1), ["x"]);
  assert.equal(at(open, back + PROPOSAL_MS), undefined, "a dry run");
});

test("the caps: 20 files, the one that ends first goes; 50 ids, and long ones by their bytes", () => {
  let works: AgentWorks = proposed([], A, ["x"], T0);
  for (let i = 0; i < FILES_MAX + 5; i++) works = seen(works, { root: ROOT, path: `m/${i}.bpmn` }, T0 + 1 + i);
  const { files } = recordNow(works, T0 + 100)!;
  assert.equal(files.length, FILES_MAX);
  assert.ok(
    files.some((f) => f.path === A.path),
    "the open dry run outlives older reads",
  );
  assert.ok(!files.some((f) => f.path === "m/0.bpmn") && files.some((f) => f.path === `m/${FILES_MAX + 4}.bpmn`));
  const many = Array.from({ length: IDS_MAX + 10 }, (_, i) => `id_${i}`);
  assert.deepEqual(at(saved([], A, many, T0), T0), many.slice(0, IDS_MAX));
  const long = many.map((id) => `${id}_${"ü".repeat(1000)}`);
  const kept = at(saved([], A, long, T0), T0)!;
  assert.ok(kept.length > 3 && kept.length < IDS_MAX);
  assert.deepEqual(kept, long.slice(0, kept.length), "the reader drops none of what was kept");
  assert.deepEqual(recordNow(saved([], A, long, T0), T0)!.files[0]!.selection, kept);
});

test("the client's name and colour: known ones by their product, others as they call themselves, cleaned", () => {
  const name = (client?: AgentClient): string => agentUser(client).name;
  assert.equal(name({ name: "claude-code", title: "Claude Code (plugin)" }), "AI · Claude Code");
  assert.equal(name({ name: "codex-mcp-client" }), "AI · Codex");
  assert.equal(name({ name: "claude-ai" }), "AI · Claude");
  assert.equal(name({ name: "local-agent-mode-designiq-desktop" }), "AI · Claude");
  assert.equal(name({ name: "zed", title: "Zed" }), "AI · Zed");
  assert.equal(name({ name: "zed", title: "" }), "AI · zed");
  assert.equal(name({ name: "" }), "AI · Agent");
  assert.equal(name(undefined), "AI · Agent");
  assert.equal(name({ name: 'a"b\\c\nd' }), "AI · abcd");
  assert.equal(name({ name: `${"x".repeat(18)}😀` }), `AI · ${"x".repeat(18)}`, "no half character");
  for (const client of ["claude-code", "claude-ai", "zed", "__proto__"]) {
    const user = agentUser({ name: client });
    assert.equal(PRESENCE_COLORS[user.colorSlot!], user.color);
    assert.deepEqual(agentUser({ name: client }), user, "the same in every session");
  }
  assert.deepEqual(agentUser({ name: "local-agent-mode-x" }), agentUser({ name: "claude-ai" }));
});

// ── AgentPresence: when the record is written ──

const presenceRecords: AgentRecords = {
  dir: "/records",
  id: ID,
  write: () => undefined,
  close: () => undefined,
  lastWrite: () => undefined,
};

function presence(): { agent: AgentPresence; last: () => AgentRecord | undefined; writes: () => number } {
  const written: (AgentRecord | undefined)[] = [];
  const records: AgentRecords = { ...presenceRecords, write: (record) => void written.push(record) };
  const agent = new AgentPresence({ records, client: () => ({ name: "claude-code" }) });
  return { agent, last: () => written.at(-1), writes: () => written.length };
}

/** `run` on timers and a clock of the test's, from T0 */
function onClock(run: (tick: (ms: number) => void) => void): void {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
  try {
    run((ms) => mock.timers.tick(ms));
  } finally {
    mock.timers.reset();
  }
}

test("an open dry run is written again until its hour is over, then the record goes", () => {
  onClock((tick) => {
    const { agent, last, writes } = presence();
    agent.in(ROOT).proposed(A.path, ["x"]);
    for (let ms = 0; ms < PROPOSAL_MS; ms += 10_000) {
      assert.deepEqual(shows(last(), Date.now()), ["x"], `after ${ms} ms`);
      tick(10_000);
    }
    assert.equal(last(), undefined);
    const before = writes();
    assert.ok(before <= PROPOSAL_MS / RENEW_MS + 2, `${before} writes`);
    tick(PROPOSAL_MS);
    assert.equal(writes(), before, "nothing is written once nothing shows");
  });
});

test("the clock set back while the record shows: it still ends", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let ahead = PROPOSAL_MS * 2;
    let ms = 0;
    const written: (AgentRecord | undefined)[] = [];
    const agent = new AgentPresence({
      records: { ...presenceRecords, write: (record) => void written.push(record) },
      client: () => undefined,
      now: () => T0 + ms + ahead,
    });
    agent.in(ROOT).seen(A.path);
    ahead = 0;
    for (; ms < 4 * SHOW_MS; ms += 1000) mock.timers.tick(1000);
    assert.equal(written.at(-1), undefined, `${written.length} writes`);
    assert.ok(written.length <= 5);
  } finally {
    mock.timers.reset();
  }
});

test("each file ends on its own time, and a withdrawal says whether there was a dry run", () => {
  onClock((tick) => {
    const { agent, last } = presence();
    const repo = agent.in(ROOT);
    repo.seen(A.path);
    tick(20_000);
    repo.proposed(B.path, ["b"]);
    assert.equal(last()?.id, ID);
    assert.equal(last()?.user.name, "AI · Claude Code");
    assert.deepEqual(
      last()
        ?.files.map((f) => f.path)
        .sort(),
      [A.path, B.path],
    );
    tick(SHOW_MS - 20_000);
    assert.deepEqual(
      last()?.files.map((f) => f.path),
      [B.path],
      "the read has run out",
    );
    assert.equal(agent.in("/other").withdraw(B.path), false, "another repository's");
    assert.equal(repo.withdraw(B.path), true);
    assert.equal(repo.withdraw(B.path), false, "once");
    assert.deepEqual(shows(last(), Date.now(), B.path), []);
    tick(SHOW_MS);
    assert.equal(last(), undefined);
  });
});
