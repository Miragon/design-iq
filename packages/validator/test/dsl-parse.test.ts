/**
 * The parse warnings of the text DSLs (wardley/parse, event-storming/parse): what the
 * canvas's own reader (parseDSLWithDiagnostics) could not read as written becomes a
 * WARN with the rule, the line and a fixed sentence, never the reader's words, which
 * quote the source. designIQ local's text lane compares dslDiagnostics before and
 * after an edit (ADR 0010, docs/local-designiq-design.md#text-lane). Canaries are
 * random per run and never printed: a failure names the fixture only.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { checkModel, checkModelBaseline, dslDiagnostics, type Finding } from "../src/validate.ts";
import { tempDir } from "./temp-dir.ts";

const VALIDATE = resolve(import.meta.dirname, "..", "src", "cli.ts");

/** a fresh random word: letters only, so every DSL reads it as a name */
const canary = (): string => `Zq${[...randomBytes(12)].map((b) => String.fromCharCode(97 + (b % 26))).join("")}`;

/** fails naming the fixture, never printing the canary */
function assertNoCanary(findings: readonly Finding[], secret: string, fixture: string): void {
  for (const f of findings) assert.ok(!f.message.includes(secret), `${fixture}: a message quotes the source`);
}

const lines = (findings: readonly Finding[]): string[] => findings.map((f) => `${f.ruleId} ${f.message}`);

test("wardley/parse: an unreadable line, a link to nothing, a renamed duplicate, each a fixed sentence", () => {
  const secret = canary();
  const raw = [
    "title Tea Shop", // 1
    `!!${secret} not a statement`, // 2
    "component Tea [0.5, 0.5]", // 3
    "component Tea [0.4, 0.4]", // 4: renamed to "Tea 2"
    `Tea -> ${secret}`, // 5: a link to nothing
    `evolve ${secret} 0.8`, // 6: evolves nothing
    `component Cup [0.3, 0.3] ${secret}`, // 7: read, with a part ignored
  ].join("\n");
  const findings = checkModel(raw, { path: "models/shop.owm" }) ?? [];
  assertNoCanary(findings, secret, "wardley mixed");
  assert.deepEqual(
    findings.map((f) => [f.severity, f.file]),
    findings.map(() => ["WARN", "models/shop.owm"]),
  );
  assert.deepEqual(lines(findings), [
    "wardley/parse line 2: not read as a Wardley Map statement: the modeler does not draw it",
    "wardley/parse line 4: repeats a name used earlier on the map: the reader renamed this element, and links bind to the first one",
    "wardley/parse line 5: names an element that is not on the map: the modeler does not draw it",
    "wardley/parse line 6: names an element that is not on the map: the modeler does not draw it",
    "wardley/parse line 7: part of this line is not read as written",
  ]);
  assert.deepEqual(
    dslDiagnostics(raw, { notation: "wardley" })
      .map((d) => [d.line, d.kind])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    [
      [2, "unreadable"],
      [4, "duplicate"],
      [5, "reference"],
      [6, "reference"],
      [7, "other"],
    ],
  );
});

test("event-storming/parse: an unreadable sticky, an arrow and a pin to nothing", () => {
  const secret = canary();
  const raw = [
    "title Order to Cash", // 1
    "event Order Placed [10, 20]", // 2
    `event ${secret} [abc`, // 3: malformed coordinates
    `Order Placed -> ${secret}`, // 4: points to nothing
    `actor Clerk [0, 0] (on ${secret})`, // 5: pinned to nothing
    `${secret} -> Order Placed`, // 6: starts at nothing
    `// ${secret} in a comment`, // 7
  ].join("\n");
  const findings = checkModelBaseline(raw, { file: "models/o2c.storm", notation: "event-storming" });
  assertNoCanary(findings, secret, "storm mixed");
  assert.deepEqual(lines(findings), [
    "event-storming/parse line 3: not read as an Event Storming statement: the modeler does not draw it",
    "event-storming/parse line 4: names an element that is not on the board: the modeler does not draw it",
    "event-storming/parse line 5: names an element that is not on the board: the modeler does not draw it",
    "event-storming/parse line 6: names an element that is not on the board: the modeler does not draw it",
  ]);
});

test("a clean map or board has no parse warning; other notations have no DSL reader", () => {
  assert.deepEqual(dslDiagnostics("component Tea [0.5, 0.5]\n", { notation: "wardley" }), []);
  assert.deepEqual(dslDiagnostics("event A [0, 0]\nevent B [1, 1]\nA -> B\n", { notation: "event-storming" }), []);
  assert.deepEqual(dslDiagnostics("anything", { notation: "markdown" }), []);
  assert.deepEqual(dslDiagnostics("anything", { notation: "constructor" }), []);
});

test("one WARN per line and kind, at most 25 of them, then one that counts the rest", () => {
  const secret = canary();
  const raw = Array.from({ length: 40 }, (_, i) => `!!${secret}${i} [0.1, 0.1]`).join("\n");
  const findings = checkModelBaseline(raw, { file: "m.owm", notation: "wardley" });
  assertNoCanary(findings, secret, "wardley many");
  assert.equal(findings.length, 26);
  assert.match(findings[0]!.message, /^line 1: /);
  assert.match(findings[24]!.message, /^line 25: /);
  assert.equal(findings[25]!.message, "15 more line(s) the Wardley Map reader did not read as written");
  assert.ok(findings.every((f) => f.severity === "WARN" && f.ruleId === "wardley/parse"));
});

test("the CLI warns on a map its reader cannot fully read, and the run passes", () => {
  const secret = canary();
  const dir = tempDir("validator-dsl-parse-");
  writeFileSync(join(dir, "designiq.yml"), "models: models\n");
  mkdirSync(join(dir, "models"));
  writeFileSync(join(dir, "models", "tea.owm"), `component Tea [0.5, 0.5]\nTea -> ${secret}\n`);
  writeFileSync(join(dir, "models", "o2c.storm"), `event Placed [0, 0]\n${secret} -> Placed\n`);
  const r = spawnSync(process.execPath, [VALIDATE, "--root", dir], { encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, "the run fails on a parse warning");
  assert.ok(!out.includes(secret), "the CLI output quotes the source");
  assert.match(out, /\[WARN\] models\/tea\.owm: line 2: names an element that is not on the map/);
  assert.match(out, /\[WARN\] models\/o2c\.storm: line 2: names an element that is not on the board/);
  assert.match(out, /0 error\(s\), 2 warning\(s\)/);
});
