/**
 * The save gate's content checks (src/index.ts): the size cap, a structured
 * notation's strict read and the platform validator, in that order, with the
 * codes, statuses and messages the Live Host answers verbatim (an agent reads
 * them). The host's own checks between the size cap and the strict read (content
 * repo, model file, the file on disk) are its own: apps/live-host/test/content.test.ts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { docCodecFor, docCodecForPath } from "@designiq/notations/codecs";
import { newBpmnXml, newDmnXml } from "@designiq/notations/templates";
import { checkModel } from "@miragon/design-iq-validator";

import { baseVersionOf, contentGate, modelFindings, type RefContext, sizeRefusal } from "../src/index.ts";
import { replaceFile } from "../src/replace.ts";
import { tempDir } from "./temp-dir.ts";

const board = docCodecFor("board")!;
const node = (attrs: Record<string, unknown>) => ({
  kind: "node",
  x: 0,
  y: 0,
  width: 240,
  height: 160,
  z: "a",
  ...attrs,
});
const BOARD_PATH = "processes/workshop.board";
const BOARD = board.encode({
  meta: { title: "Workshop", version: 1 },
  elements: {
    n_model: node({ type: "model", file: "processes/order.bpmn" }),
    n_note: node({ type: "text", text: "Ask finance", x: 300 }),
  },
});
/** what the board's reader refuses: line 4 repeats an id, line 5 is no JSON */
const UNREADABLE = `${BOARD}{"id":"n_note","kind":"node","text":"Ask legal","type":"text"}\nnot json\n`;

const BPMN_PATH = "processes/order.bpmn";
const BPMN = newBpmnXml("order", "Order");
const INVALID_BPMN = "<not-bpmn/>";
/** a process that calls one the repository does not have: a WARN with the repo context */
const CALLER = BPMN.replace(
  /<bpmn:process id="order"([^>]*)>/,
  '<bpmn:process id="order"$1><bpmn:callActivity id="Call_1" calledElement="no-such-process" />',
);

/** the repo context a board's moved model is told by */
const MOVED: RefContext = {
  models: [{ path: "processes/sales/order.bpmn", notation: "bpmn", id: "order" }],
  modelsFolder: "processes",
};

/** a refs thunk that counts its calls */
function counted(context: RefContext | undefined = MOVED): {
  refs: () => Promise<RefContext | undefined>;
  calls: number;
} {
  const probe = {
    calls: 0,
    refs: async () => {
      probe.calls++;
      return context;
    },
  };
  return probe;
}

// ── the size cap ─────────────────────────────────────────────────────────────

test("sizeRefusal: UTF-8 bytes against the cap; over it, 413 content/too-large with the cap in the message", () => {
  assert.equal(sizeRefusal("12345", 5), undefined, "at the cap");
  assert.equal(sizeRefusal("", 0), undefined);
  assert.deepEqual(sizeRefusal("123456", 5), {
    ok: false,
    code: "content/too-large",
    status: 413,
    message: "content exceeds the 5-byte document cap",
  });
  // bytes, not characters: "ä" is two bytes in UTF-8
  assert.equal(sizeRefusal("ää", 4), undefined);
  assert.equal(sizeRefusal("ää", 3)?.code, "content/too-large");
  assert.equal(sizeRefusal("x", 8_000_000), undefined);
  assert.equal(sizeRefusal("x".repeat(51), 50)?.message, "content exceeds the 50-byte document cap");
});

// ── the strict read ──────────────────────────────────────────────────────────

test("contentGate: a board text its reader refuses is refused in EVERY lint mode, before the validator runs", async () => {
  const reason = board.check!(UNREADABLE);
  assert.match(reason ?? "", /line 4 repeats the element id n_note/);
  for (const lint of [undefined, "block", "warn"] as const) {
    const probe = counted();
    const gate = await contentGate(UNREADABLE, { path: BOARD_PATH, lint, codec: board, refs: probe.refs });
    assert.deepEqual(
      gate,
      {
        ok: false,
        code: "content/invalid-model",
        status: 422,
        message:
          `validation failed:\n- ${reason}\nA board text its reader refuses is never saved, whatever \`lint\` says: ` +
          "the live board could not hold what the reader skips.",
      },
      `lint: ${lint}`,
    );
    assert.equal(probe.calls, 0, `no repo scan for a text refused before the validator (lint: ${lint})`);
  }
});

test("contentGate: the codec is the caller's; without one the board's text goes to the validator alone", async () => {
  // the validator's own strict read of a board is an ERROR: refused under "block", reported under "warn"
  const blocked = await contentGate(UNREADABLE, { path: BOARD_PATH, codec: undefined });
  assert.ok(!blocked.ok);
  assert.equal(blocked.code, "content/invalid-model");
  assert.match(blocked.message, /^validation failed:\n- /);
  assert.doesNotMatch(blocked.message, /whatever `lint` says/);
  const warned = await contentGate(UNREADABLE, { path: BOARD_PATH, lint: "warn", codec: undefined });
  assert.ok(warned.ok);
  assert.ok(warned.errors.length > 0);
  assert.equal(warned.canonical, UNREADABLE, "no codec, no normalization");
});

// ── the validator ────────────────────────────────────────────────────────────

test("contentGate: validator ERRORs refuse under 'block' (the default) with every message, one per line", async () => {
  const findings = checkModel(INVALID_BPMN, { path: BPMN_PATH, models: [], modelsFolder: "processes" })!;
  const errors = findings.filter((f) => f.severity === "ERROR").map((f) => f.message);
  assert.ok(errors.length > 0);
  for (const lint of [undefined, "block"] as const) {
    const gate = await contentGate(INVALID_BPMN, {
      path: BPMN_PATH,
      lint,
      codec: undefined,
      refs: async () => ({ models: [], modelsFolder: "processes" }),
    });
    assert.ok(!gate.ok, `lint: ${lint}`);
    assert.equal(gate.code, "content/invalid-model");
    assert.equal(gate.status, 422);
    assert.equal(gate.message, `validation failed:\n- ${errors.join("\n- ")}`);
    assert.deepEqual(gate.findings, findings, "the findings come back structured");
  }
});

test("contentGate: under 'warn' the ERRORs come back as errors beside the warnings, and the text passes", async () => {
  const gate = await contentGate(INVALID_BPMN, { path: BPMN_PATH, lint: "warn", codec: undefined });
  assert.ok(gate.ok);
  const findings = checkModel(INVALID_BPMN, { path: BPMN_PATH })!;
  assert.deepEqual(
    gate.errors,
    findings.filter((f) => f.severity === "ERROR").map((f) => f.message),
  );
  assert.deepEqual(
    gate.warnings,
    findings.filter((f) => f.severity === "WARN").map((f) => f.message),
  );
  assert.deepEqual(gate.findings, findings);
  assert.equal(gate.canonical, INVALID_BPMN);
});

test("contentGate: a valid model passes with its WARNs; a path that is no registered notation passes unvalidated", async () => {
  const valid = await contentGate(BPMN, { path: BPMN_PATH, codec: undefined });
  assert.deepEqual(valid, {
    ok: true,
    canonical: BPMN,
    warnings: [],
    errors: [],
    findings: checkModel(BPMN, { path: BPMN_PATH }),
  });
  const probe = counted();
  const sidecar = await contentGate("not: [valid", {
    path: "processes/notes.yaml",
    codec: undefined,
    refs: probe.refs,
  });
  assert.deepEqual(sidecar, { ok: true, canonical: "not: [valid", warnings: [], errors: [], findings: [] });
  assert.equal(probe.calls, 0);
});

test("contentGate: the repo context reaches the reference checks (a call to a process the repo lacks warns)", async () => {
  const context: RefContext = {
    models: [{ path: "processes/other.bpmn", notation: "bpmn", id: "other" }],
    modelsFolder: "processes",
  };
  const withRefs = await contentGate(CALLER, {
    path: BPMN_PATH,
    codec: undefined,
    lint: "warn",
    refs: async () => context,
  });
  const without = await contentGate(CALLER, { path: BPMN_PATH, codec: undefined, lint: "warn" });
  assert.ok(withRefs.ok && without.ok);
  const said = (messages: string[]) => messages.some((m) => /no-such-process/.test(m));
  assert.equal(said([...withRefs.warnings, ...withRefs.errors]), true, JSON.stringify(withRefs.findings));
  assert.equal(said([...without.warnings, ...without.errors]), false, "no repo view, no verdict on references");
  assert.deepEqual(withRefs.findings, checkModel(CALLER, { path: BPMN_PATH, ...context }));
});

test("contentGate: a board its reader takes passes with the moved model's WARN and its canonical text", async () => {
  // the same board with its lines in another order and its keys unsorted: the canonical text is the codec's
  const lines = BOARD.trimEnd().split("\n");
  const shuffled = `${[lines[0], ...lines.slice(1).reverse()].join("\n")}\n`;
  assert.notEqual(shuffled, BOARD);
  const gate = await contentGate(shuffled, { path: BOARD_PATH, codec: board, refs: async () => MOVED });
  assert.ok(gate.ok);
  assert.equal(gate.canonical, BOARD);
  assert.deepEqual(gate.warnings, [
    "board node n_model shows 'processes/order.bpmn', which moved to 'processes/sales/order.bpmn'",
  ]);
  assert.deepEqual(gate.errors, []);
  assert.equal(gate.findings[0]?.ruleId, "refs/stale-path");
});

test("modelFindings: the refs thunk is called only for a notation with references (BPMN, board)", async () => {
  const cases: Array<[path: string, text: string, called: number]> = [
    [BPMN_PATH, BPMN, 1],
    [BOARD_PATH, BOARD, 1],
    ["processes/price.dmn", newDmnXml("price", "Price"), 0],
    ["processes/notes.md", "# Notes\n", 0],
    ["processes/teams.tt", '{"nodes": []}', 0],
    ["processes/notes.yaml", "a: 1\n", 0],
  ];
  for (const [path, text, called] of cases) {
    const probe = counted();
    await modelFindings(text, { path, refs: probe.refs });
    assert.equal(probe.calls, called, path);
    // ... and the gate passes it on unchanged
    const gateProbe = counted();
    await contentGate(text, { path, lint: "warn", codec: docCodecForPath(path), refs: gateProbe.refs });
    assert.equal(gateProbe.calls, called, `contentGate ${path}`);
  }
  // no thunk: no repo context, no throw
  assert.deepEqual(await modelFindings(BOARD, { path: BOARD_PATH }), checkModel(BOARD, { path: BOARD_PATH }));
  // undefined from the thunk (no content repo): the check runs without a repo view
  assert.deepEqual(
    await modelFindings(BOARD, { path: BOARD_PATH, refs: async () => undefined }),
    checkModel(BOARD, { path: BOARD_PATH }),
  );
});

// ── the version token ───────────────────────────────────────────────────────

test("baseVersionOf: sha256 of the text's UTF-8 bytes, base64url, no padding", () => {
  assert.equal(baseVersionOf(""), "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
  assert.equal(baseVersionOf("abc"), "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
  assert.equal(
    baseVersionOf("Prüfung"),
    createHash("sha256").update(Buffer.from("Prüfung", "utf8")).digest("base64url"),
  );
});

test("baseVersionOf: the token of a file read as UTF-8 is the hash of its bytes, unless the bytes are no UTF-8", () => {
  const dir = tempDir("designiq-version-");
  const bytesHash = (b: Buffer) => createHash("sha256").update(b).digest("base64url");
  // valid UTF-8, a BOM and CRLF included: the decoded text hashes like the bytes
  for (const bytes of [Buffer.from("# Notes\n", "utf8"), Buffer.from("﻿# Notes\r\nÄnderung\r\n", "utf8")]) {
    const file = join(dir, "valid.md");
    writeFileSync(file, bytes);
    assert.equal(baseVersionOf(readFileSync(file, "utf8")), bytesHash(bytes));
  }
  // Windows-1252 "é" (0xE9) is no UTF-8: the decoded text has a replacement character, the token differs
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  const file = join(dir, "latin.md");
  writeFileSync(file, latin);
  assert.notEqual(baseVersionOf(readFileSync(file, "utf8")), bytesHash(latin));
});

// ── stdout is the protocol ──────────────────────────────────────────────────

test("nothing is logged (stdout is the stdio server's protocol): the gate over every kind of text, the findings, the replace", async () => {
  const dir = tempDir("designiq-quiet-");
  const target = join(dir, "order.bpmn");
  writeFileSync(target, BPMN);
  // the test runner's own protocol shares this process's stdout, so the console is what is watched
  const written: string[] = [];
  const { log, info } = console;
  console.log = console.info = (...args: unknown[]) => void written.push(args.join(" "));
  try {
    for (const [path, text] of [
      [BPMN_PATH, BPMN],
      [BPMN_PATH, INVALID_BPMN],
      [BPMN_PATH, CALLER],
      ["processes/price.dmn", newDmnXml("price", "Price")],
      ["processes/price.dmn", "<definitions/>"],
      [BOARD_PATH, BOARD],
      [BOARD_PATH, UNREADABLE],
      ["processes/notes.md", "# Notes\n"],
      ["processes/teams.tt", "{ broken"],
      ["processes/notes.yaml", "a: 1\n"],
    ] as const) {
      for (const lint of ["block", "warn"] as const) {
        await contentGate(text, { path, lint, codec: docCodecForPath(path), refs: async () => MOVED });
      }
      await modelFindings(text, { path, refs: async () => MOVED });
      sizeRefusal(text, 1);
    }
    await replaceFile(target, CALLER);
  } finally {
    console.log = log;
    console.info = info;
  }
  assert.deepEqual(written, []);
  assert.equal(readFileSync(target, "utf8"), CALLER);
});
