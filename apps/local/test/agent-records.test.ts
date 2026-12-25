/**
 * The agent's record on disk (src/adapters/fs/agent-records.ts): written beside the call,
 * the newest one wins, gone with its last entry and with the process, never a leftover
 * temp file; a failure is one log line and lastWrite; what a killed process left goes
 * after ten minutes, nothing else in the folder does. Windows' held files are injected.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import promises from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { agentPeers, type AgentRecord } from "../api/design-iq-agents.ts";
import { fsAgentRecords, STALE_MS } from "../src/adapters/fs/agent-records.ts";
import { agentUser } from "../src/domain/agent-record.ts";
import type { AgentRecords } from "../src/ports/agent-records.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

const POSIX = process.platform !== "win32";

/** a folder that does not exist yet, as on a new computer */
const folder = (): string => join(tempDir("designiq-agents-"), ".designiq", "agents");

const recordOf = (records: AgentRecords, ...ids: string[]): AgentRecord => ({
  version: 1,
  id: records.id,
  user: agentUser({ name: "claude-code" }),
  files: [{ root: "/repo", path: "a.bpmn", selection: ids, expiresAt: new Date(Date.now() + 60_000).toISOString() }],
});

/** waits until `done()` holds, at most five seconds */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (done()) return;
    await sleep(10);
  }
  assert.fail(`never: ${what}`);
}

/** the marked ids a modeler with the file open reads from the folder */
function shown(dir: string): string[] | undefined {
  // a temp file may be gone between the listing and the read
  const names = readdirSync(dir).filter((name) => name.startsWith("agent-"));
  const files = Object.fromEntries(names.map((name) => [name, readFileSync(join(dir, name), "utf8")]));
  const document = { scheme: "file", path: "/repo/a.bpmn" };
  const [peer] = agentPeers({ files, realPaths: { "/repo/a.bpmn": "/repo/a.bpmn" }, now: Date.now(), document });
  return peer?.canvas?.selection;
}

test("a record is written, replaced and removed; no temp file stays; only the user may read it", async () => {
  const dir = folder();
  const records = fsAgentRecords(dir, assert.fail);
  assert.match(records.id, /^agent-[0-9a-f]{16}$/);
  assert.equal(records.lastWrite(), undefined);
  assert.ok(!existsSync(dir), "nothing is created before the first record");
  records.write(recordOf(records, "x"));
  await until(() => records.lastWrite()?.ok === true, "the first write");
  assert.deepEqual(readdirSync(dir), [`${records.id}.json`]);
  assert.deepEqual(shown(dir), ["x"]);
  if (POSIX) {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, `${records.id}.json`)).mode & 0o777, 0o600);
  }
  records.write(recordOf(records, "y"));
  await until(() => shown(dir)?.[0] === "y", "the second write");
  records.write(undefined);
  await until(() => readdirSync(dir).length === 0, "the removal");
  records.write(recordOf(records, "z"));
  await until(() => readdirSync(dir).length === 1, "a write after a removal");
  records.close();
  assert.deepEqual(readdirSync(dir), []);
});

test("many writes at once: the newest wins, and one runs at a time", async () => {
  const dir = folder();
  const records = fsAgentRecords(dir, assert.fail);
  const renames = fault(promises, "rename", () => undefined, { promises: true });
  try {
    for (let i = 0; i < 100; i++) records.write(recordOf(records, `id_${i}`));
    await until(() => existsSync(dir) && shown(dir)?.[0] === "id_99", "the newest");
    assert.ok(renames.calls() <= 2, `${renames.calls()} renames`);
  } finally {
    renames.restore();
    records.close();
  }
});

test("a reader never sees half a record while it is replaced", async () => {
  const dir = folder();
  const records = fsAgentRecords(dir, assert.fail);
  const ids = Array.from({ length: 50 }, (_, i) => `an_element_with_a_long_id_${i}`);
  const file = join(dir, `${records.id}.json`);
  records.write(recordOf(records, ...ids));
  await until(() => existsSync(file), "the first write");
  for (let i = 0; i < 200; i++) {
    records.write(recordOf(records, ...ids));
    assert.equal((JSON.parse(readFileSync(file, "utf8")) as AgentRecord).files[0]?.selection.length, 50);
    await sleep(0);
  }
  records.close();
});

test("the end removes the record at once, also while a write is under way, and nothing comes after it", async () => {
  for (const wait of [0, 1, 2, 5]) {
    const dir = folder();
    const records = fsAgentRecords(dir, assert.fail);
    records.write(recordOf(records, "x"));
    if (wait > 0) await sleep(wait);
    records.close();
    records.write(recordOf(records, "y"));
    records.close();
    await sleep(60);
    await until(() => !existsSync(dir) || readdirSync(dir).length === 0, `an empty folder, closed after ${wait} ms`);
  }
});

test("a folder that cannot be written: one log line, lastWrite says why, and it works again once it can", async () => {
  const parent = tempDir("designiq-agents-");
  const blocked = join(parent, "file");
  writeFileSync(blocked, "a file where the folder should be");
  const lines: string[] = [];
  const records = fsAgentRecords(join(blocked, "agents"), (line) => lines.push(line));
  records.write(recordOf(records, "x"));
  await until(() => records.lastWrite() !== undefined, "the failure");
  const last = records.lastWrite();
  assert.ok(last !== undefined && !last.ok && /^(?:ENOTDIR|EEXIST|ENOENT)$/.test(last.code), JSON.stringify(last));
  records.write(recordOf(records, "y"));
  await sleep(50);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0]!, /not written \((?:ENOTDIR|EEXIST|ENOENT)\)/);
  rmSync(blocked);
  records.write(recordOf(records, "z"));
  await until(() => records.lastWrite()?.ok === true, "the write that works");
  assert.deepEqual(shown(records.dir), ["z"]);
  records.close();
});

test("a folder someone removed meanwhile comes back with the next write", async () => {
  const dir = folder();
  const records = fsAgentRecords(dir, assert.fail);
  records.write(recordOf(records, "x"));
  await until(() => records.lastWrite()?.ok === true, "the first write");
  rmSync(dir, { recursive: true });
  records.write(recordOf(records, "y"));
  await until(() => existsSync(dir) && shown(dir)?.[0] === "y", "the second write");
  records.close();
});

test("the first write removes what killed processes left, and nothing else", async () => {
  const dir = folder();
  mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - STALE_MS - 60_000);
  const recent = new Date(Date.now() - STALE_MS + 60_000);
  const put = (name: string, time: Date): string => {
    writeFileSync(join(dir, name), "{}");
    utimesSync(join(dir, name), time, time);
    return name;
  };
  const uuid = "01234567-89ab-cdef-0123-456789abcdef";
  put("agent-0000000000000001.json", old);
  put(`.agent-0000000000000001.json.${uuid}.tmp`, old);
  const kept = [
    put("agent-0000000000000002.json", recent),
    put(`.agent-0000000000000002.json.${uuid}.tmp`, recent),
    put("notes.txt", old),
    put("agent-0000000000000003.json.bak", old),
    put("some-other-program-1.json", old),
  ];
  mkdirSync(join(dir, "agent-0000000000000004.json"));
  utimesSync(join(dir, "agent-0000000000000004.json"), old, old);
  const records = fsAgentRecords(dir, assert.fail);
  records.write(recordOf(records, "x"));
  await until(() => records.lastWrite()?.ok === true, "the write");
  assert.deepEqual(
    readdirSync(dir).sort(),
    [...kept, "agent-0000000000000004.json", `${records.id}.json`].sort(),
    "a folder with such a name stays too",
  );
  records.close();
});

test("Windows: a rename a reader blocks is tried again without a log line; elsewhere it fails at once", async () => {
  for (const platform of ["win32", "linux"]) {
    const dir = folder();
    const lines: string[] = [];
    const records = fsAgentRecords(dir, (line) => lines.push(line), { platform });
    const renames = fault(promises, "rename", (n) => (n <= 2 ? "EPERM" : undefined), { promises: true });
    try {
      records.write(recordOf(records, "x"));
      await until(() => records.lastWrite() !== undefined, "the write");
      if (platform === "win32") {
        assert.deepEqual([records.lastWrite(), lines, renames.calls()], [{ ok: true }, [], 3]);
        assert.deepEqual(shown(dir), ["x"]);
      } else {
        assert.deepEqual([records.lastWrite(), lines.length, renames.calls()], [{ ok: false, code: "EPERM" }, 1, 1]);
        assert.deepEqual(readdirSync(dir), [], "no temp file stays");
      }
    } finally {
      renames.restore();
      records.close();
    }
  }
});

test("Windows: the end during the pauses leaves no file", async () => {
  const dir = folder();
  const records = fsAgentRecords(dir, () => undefined, { platform: "win32" });
  const renames = fault(promises, "rename", () => "EBUSY", { promises: true });
  try {
    records.write(recordOf(records, "x"));
    await until(() => renames.calls() > 0, "a rename");
    records.close();
    assert.deepEqual(readdirSync(dir), []);
    const calls = renames.calls();
    await sleep(150);
    assert.ok(renames.calls() <= calls + 1, "it stops trying");
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    renames.restore();
  }
});

test("a folder that may be read only: said, not thrown", { skip: !POSIX || process.getuid?.() === 0 }, async () => {
  const dir = folder();
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o500);
  try {
    const lines: string[] = [];
    const records = fsAgentRecords(dir, (line) => lines.push(line));
    records.write(recordOf(records, "x"));
    await until(() => records.lastWrite() !== undefined, "the failure");
    assert.deepEqual([records.lastWrite(), lines.length], [{ ok: false, code: "EACCES" }, 1]);
    records.close();
  } finally {
    chmodSync(dir, 0o700);
  }
});
