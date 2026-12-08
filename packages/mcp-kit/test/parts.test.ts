/**
 * readInParts: the client side of a text answered in parts (designIQ local's
 * get_model_content near the size cap). A server that answers the whole text
 * (the Live Host) is read with one call and its answer kept as it came; a text
 * in parts is joined, and a part of another version starts the read over.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { PART_READ_RESTARTS, readInParts, type TextPart } from "../index.ts";

interface Answer extends TextPart {
  repo: string;
  path: string;
}

/** a server that answers `text` in parts of `size` code units; `version()` is the version it reads each time */
function server(text: () => string, size: number, version: () => string = () => "v1") {
  const asked: (number | undefined)[] = [];
  const read = async (from: number | undefined, first: Answer | undefined): Promise<Answer> => {
    asked.push(from);
    if (from !== undefined) assert.equal(first?.repo, "root@1", "a later part knows the first part's answer");
    const all = text();
    const start = from ?? 0;
    const end = Math.min(all.length, start + size);
    return {
      repo: "root@1",
      path: "processes/a.board",
      content: all.slice(start, end),
      baseVersion: version(),
      ...(end < all.length ? { next: end } : {}),
    };
  };
  return { read, asked };
}

test("a whole text: one call, the answer as it came", async () => {
  const whole = { repo: "acme/models", path: "a.bpmn", content: "<x/>", xml: "<x/>", baseVersion: "b1" };
  let calls = 0;
  const read = await readInParts(async () => {
    calls++;
    return whole;
  });
  assert.equal(read, whole, "the same object: the Live Host's answer passes untouched");
  assert.equal(calls, 1);
});

test("a text in parts: each part asked where the last one ended, joined, without `next`", async () => {
  const text = "0123456789".repeat(7);
  const s = server(() => text, 16);
  const read = await readInParts(s.read);
  assert.equal(read.content, text);
  assert.deepEqual(s.asked, [undefined, 16, 32, 48, 64]);
  assert.deepEqual(
    { ...read, content: undefined },
    { repo: "root@1", path: "processes/a.board", content: undefined, baseVersion: "v1" },
  );
  assert.equal("next" in read, false);
});

test("a part of another version starts the read over; one that keeps changing is given up in words", async () => {
  let n = 0;
  let changes = 1;
  // the version moves on once, while the second part is read
  const s = server(
    () => "abcdefghij",
    4,
    () => {
      n++;
      if (n === 2 && changes > 0) {
        changes--;
        return "v2";
      }
      return n > 2 ? "v2" : "v1";
    },
  );
  const read = await readInParts(s.read);
  assert.equal(read.content, "abcdefghij");
  assert.equal(read.baseVersion, "v2");
  assert.deepEqual(s.asked, [undefined, 4, undefined, 4, 8], "the read started over once");

  let version = 0;
  const moving = server(
    () => "abcdefghij",
    4,
    () => `v${++version}`,
  );
  await assert.rejects(readInParts(moving.read), /kept changing while it loaded/);
  assert.equal(moving.asked.filter((from) => from === undefined).length, 1 + PART_READ_RESTARTS);
});

test("a part that does not move on is refused, never asked again and again", async () => {
  for (const next of [0, 3, -1, Number.NaN, 2.5]) {
    let calls = 0;
    const read = async (from: number | undefined): Promise<Answer> => {
      calls++;
      return {
        repo: "root@1",
        path: "a.board",
        content: "abc",
        baseVersion: "v1",
        next: from === undefined ? 3 : next,
      };
    };
    await assert.rejects(readInParts(read), /does not move on/, `next ${next}`);
    assert.ok(calls <= 2, `next ${next}: asked ${calls} times`);
  }
});
