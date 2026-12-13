/**
 * Regression: the published bin must actually validate when invoked through a
 * SYMLINK (npx / pnpm bin shims). The old entry guard compared import.meta.url
 * (realpathed by Node) against argv[1] (the symlink path) and silently exited 0
 * without checking anything — a false green on a quality gate.
 */
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { sanitizedFinding } from "../src/validate.ts";
import { tempDir } from "./temp-dir.ts";

const CLI = resolve(import.meta.dirname, "../src/cli.ts");
const FIXTURE = resolve(import.meta.dirname, "fixtures/content-repo");

test("bin run through a symlink validates for real (exit 0 AND real output)", () => {
  const dir = tempDir("designiq-validate-");
  const link = join(dir, "designiq-validate");
  symlinkSync(CLI, link);
  const r = spawnSync(process.execPath, [link, "--root", FIXTURE], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // the actual regression guard: the old bug exited 0 with EMPTY output
  assert.match(r.stdout, /\d+ process\(es\)/);
  assert.doesNotMatch(r.stdout, /0 process\(es\)/);
});

test("bin fails loudly on a non-content root", () => {
  const dir = tempDir("designiq-validate-empty-");
  const r = spawnSync(process.execPath, [CLI, "--root", dir], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no designiq\.yml \(or legacy bpmiq\.yml\) at the root/); // legacy-name-ok: pins the legacy wording
});

test("a models folder linked out of the checkout fails the gate, its files unread (review H18)", () => {
  const outside = tempDir("designiq-outside-");
  writeFileSync(join(outside, "other.bpmn"), "<definitions/>");
  const root = tempDir("designiq-linked-");
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  symlinkSync(outside, join(root, "processes"));
  const r = spawnSync(process.execPath, [CLI, "--root", root], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /\[ERROR\] processes: the models folder/);
  assert.match(r.stdout + r.stderr, /leaves the repository through a symlink/);
  assert.doesNotMatch(r.stdout + r.stderr, /other\.bpmn/, "nothing outside is read");
});

// ── what a script and a CI annotation read (review L53) ───────────────────────

const INVALID = resolve(import.meta.dirname, "fixtures/invalid-content-repo");
const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("--format json: one object with every finding and its rule id, the exit code as in text", () => {
  const r = run("--root", INVALID, "--format", "json");
  assert.equal(r.status, 1, r.stderr);
  const report = JSON.parse(r.stdout) as {
    ok: boolean;
    errors: number;
    warnings: number;
    checked: { processes: number };
    findings: { severity: string; ruleId: string; file: string; message: string }[];
  };
  assert.equal(report.ok, false);
  assert.equal(report.errors, report.findings.filter((f) => f.severity === "ERROR").length);
  assert.equal(report.checked.processes, 1);
  assert.ok(
    report.findings.some(
      (f) =>
        f.severity === "ERROR" &&
        f.ruleId === "bpmn/di" &&
        f.file === "processes/ship-order.bpmn" &&
        /Task_ship has no BPMNDI shape/.test(f.message),
    ),
    r.stdout,
  );
  const ok = run("--root", FIXTURE, "--format=json");
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal((JSON.parse(ok.stdout) as { ok: boolean }).ok, true);
});

test("--format json: a root that is no content repo still answers with one object", () => {
  const dir = tempDir("designiq-validate-json-");
  const r = run("--root", dir, "--format", "json");
  assert.equal(r.status, 1);
  const report = JSON.parse(r.stdout) as { ok: boolean; findings: { ruleId: string }[] };
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.findings.map((f) => f.ruleId),
    ["content/not-a-content-repo"],
  );
});

test("--version prints the package's version, --help the usage; neither is taken for a model id", () => {
  const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")) as {
    version: string;
  };
  const v = run("--version");
  assert.equal(v.status, 0, v.stderr);
  assert.equal(v.stdout.trim(), version);
  const h = run("--help");
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /^Usage: designiq-validate /);
  assert.match(h.stdout, /--format json/);
  assert.doesNotMatch(h.stdout + h.stderr, /unknown model/);
});

test("an unknown option or format is wrong usage (exit 2), not a model id", () => {
  const r = run("--root", FIXTURE, "--strict");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown option '--strict'/);
  const f = run("--root", FIXTURE, "--format", "xml");
  assert.equal(f.status, 2);
  assert.match(f.stderr, /--format takes text or json, got 'xml'/);
});

// ── --sanitize: what an AI assistant's tools may print (apps/local's guard allows the flag) ──

/** a content repo whose broken files make parsers quote them: the canary is in their text */
function quotingRepo(canary: string): string {
  const root = tempDir("designiq-validate-sanitize-");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  writeFileSync(join(root, "processes/domains.cm.json"), `{"contexts": [${canary}\n`);
  writeFileSync(join(root, "processes/teams.tt"), `{\n  "teams": ["${canary}",\n`);
  return root;
}

test("--sanitize prints severity, file, line and rule id, never a message; the summary and exit code stay", () => {
  // short: Node quotes about ten characters around the token it cannot read
  const canary = `Dq${randomBytes(3).toString("hex")}`;
  const root = quotingRepo(canary);
  const plain = run("--root", root);
  const sanitized = run("--root", root, "--sanitize");
  assert.ok((plain.stdout + plain.stderr).includes(canary), "without the flag a parser quotes the file");
  assert.ok(!(sanitized.stdout + sanitized.stderr).includes(canary), "with it, nothing of the file is printed");
  assert.equal(sanitized.status, plain.status);
  const lines = sanitized.stdout.trim().split("\n");
  const summary = (out: string) => out.trim().split("\n").at(-1);
  assert.equal(summary(sanitized.stdout), summary(plain.stdout), "the summary is unchanged");
  const findings = lines.filter((l) => l.startsWith("["));
  assert.equal(findings.length, plain.stdout.split("\n").filter((l) => l.startsWith("[")).length);
  for (const line of findings) {
    assert.match(line, /^\[(ERROR|WARN)\] processes\/\S+( line \d+)?: [a-z0-9-]+\/[a-z0-9-]+$/, line);
  }

  const invalid = run("--root", INVALID, "--sanitize");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^\[ERROR\] processes\/ship-order\.bpmn: bpmn\/di$/m);
  assert.doesNotMatch(invalid.stdout, /Task_ship/, "not even an element id of the message");
  const ok = run("--root", FIXTURE, "--sanitize");
  assert.equal(ok.status, 0, ok.stderr);
});

test("--sanitize with --format json: findings without a message key", () => {
  const canary = `Dq${randomBytes(3).toString("hex")}`;
  const r = run("--root", quotingRepo(canary), "--format", "json", "--sanitize");
  assert.ok(!r.stdout.includes(canary));
  const report = JSON.parse(r.stdout) as { ok: boolean; errors: number; findings: Record<string, unknown>[] };
  assert.ok(report.findings.length > 0);
  for (const f of report.findings) {
    assert.deepEqual(
      Object.keys(f).filter((k) => !["severity", "ruleId", "file", "line"].includes(k)),
      [],
    );
  }
  assert.equal(report.errors, report.findings.filter((f) => f.severity === "ERROR").length);
});

test("sanitizedFinding keeps a line number its message names and nothing else of it", () => {
  const f = (message: string, ruleId = "wardley/parse") =>
    sanitizedFinding({ severity: "WARN", ruleId, file: "processes/map.owm", message });
  assert.deepEqual(f("line 2: names an element that is not on the map"), {
    severity: "WARN",
    ruleId: "wardley/parse",
    file: "processes/map.owm",
    line: 2,
  });
  assert.equal(f("XML comments (lines 3, 7): x").line, 3);
  assert.equal(f("Unexpected token, Line: 9").line, 9);
  assert.equal(f("no number here").line, undefined);
  assert.equal(f("x", "not a rule id: quoted text").ruleId, "unknown/rule");
});

// ── what reaches a pipe (issue #576, 6) ───────────────────────────────────────

/** a content repo of one decision table whose 3,000 later rules the first one shadows: a report of about 0.5 MB */
function shadowedRepo(): string {
  const root = tempDir("designiq-validate-pipe-");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  const rules = Array.from(
    { length: 3_001 },
    (_, i) =>
      `<rule id="Rule_${i}_${"x".repeat(30)}"><inputEntry id="in${i}"><text>${i === 0 ? "-" : String(i)}</text></inputEntry>` +
      `<outputEntry id="out${i}"><text>${i}</text></outputEntry></rule>`,
  ).join("\n");
  writeFileSync(
    join(root, "processes", "shadowed.dmn"),
    `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="S" namespace="http://designiq.dev/dmn/s">
  <decision id="shadowed" name="Shadowed">
    <decisionTable id="DT" hitPolicy="FIRST">
      <input id="Input_1" label="x"><inputExpression id="IE_1" typeRef="number"><text>x</text></inputExpression></input>
      <output id="Output_1" name="r" typeRef="number" />
${rules}
    </decisionTable>
  </decision>
</definitions>
`,
  );
  return root;
}

/**
 * The CLI's output as a slow reader gets it: the first chunk, then nothing for half a second, then the rest. On a
 * pipe stdout writes asynchronously, and a process.exit right after the last line dropped what still waited to be
 * written: `| wc -c` counted 65,627 of 600,069,062 bytes, and no summary line.
 */
async function slowlyRead(args: string[]) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close") as Promise<[number | null]>;
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stderr.on("data", (d: Buffer) => err.push(d));
  child.stdout.once("data", () => {
    child.stdout.pause();
    setTimeout(() => child.stdout.resume(), 500);
  });
  child.stdout.on("data", (d: Buffer) => out.push(d));
  const [code] = await closed;
  return { code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") };
}

test("a report through a pipe arrives whole, in text and in JSON, the exit code as before", async () => {
  const root = shadowedRepo();
  const text = await slowlyRead([CLI, "--root", root, "--decisions"]);
  assert.equal(text.code, 0, text.stderr);
  const lines = text.stdout.split("\n").filter((l) => l.startsWith("[WARN]"));
  assert.ok(text.stdout.length > 300_000, `${text.stdout.length} characters`);
  assert.equal(lines.filter((l) => l.includes("is unreachable")).length, 3_000, `${lines.length} lines`);
  assert.match(text.stdout, /\n0 error\(s\), \d+ warning\(s\) .* OK \(0 process\(es\), 1 decision\(s\) checked/);

  const json = await slowlyRead([CLI, "--root", root, "--decisions", "--format", "json"]);
  assert.equal(json.code, 0, json.stderr);
  const report = JSON.parse(json.stdout) as { ok: boolean; findings: { ruleId: string }[] };
  assert.equal(report.ok, true);
  assert.equal(report.findings.filter((f) => f.ruleId === "decision/rule-shadowed").length, 3_000);
});

test("--format json on a report too large for one string: said in words, one object, exit 1, no stack", () => {
  // what JSON.stringify does past the 512 MiB a string holds (600 findings that each quoted an id of 1,000,000
  // letters, before the analysis wrote it once): thrown here for the report alone, as it threw at that size
  const tooLarge =
    "const s = JSON.stringify; JSON.stringify = function (v, ...rest) { " +
    'if (v && typeof v === "object" && "checked" in v && Array.isArray(v.findings) && ' +
    'v.findings[0]?.ruleId !== "report/too-large") ' +
    'throw new RangeError("Invalid string length"); return s.call(this, v, ...rest); };';
  const r = spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(tooLarge)}`, CLI, "--root", INVALID, "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 1, r.stderr);
  assert.doesNotMatch(r.stderr, /RangeError|at runCli/, "no stack");
  assert.match(r.stderr, /the report is too large for one JSON string/);
  const report = JSON.parse(r.stdout) as {
    ok: boolean;
    errors: number;
    checked: { processes: number };
    findings: { severity: string; ruleId: string; message: string }[];
  };
  assert.equal(report.ok, false);
  assert.ok(report.checked.processes > 0, "what was checked stays");
  assert.deepEqual(
    report.findings.map((f) => [f.severity, f.ruleId]),
    [["ERROR", "report/too-large"]],
  );
  assert.match(report.findings[0]!.message, /too large for one JSON string.*--format text/);
  // a run of one model: one model at a time is no way out
  assert.match(report.findings[0]!.message, /--format text, which writes it line by line$/);
  assert.doesNotMatch(r.stderr, /one model at a time/);

  const several = spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(tooLarge)}`, CLI, "--root", FIXTURE, "--format", "json"],
    { encoding: "utf8" },
  );
  assert.equal(several.status, 1, several.stderr);
  const checked = (JSON.parse(several.stdout) as { checked: Record<string, number> }).checked;
  assert.ok(Object.values(checked).reduce((a, b) => a + b, 0) > 1, JSON.stringify(checked));
  assert.match(several.stdout, /--format text, which writes it line by line, or validate one model at a time/);
});

/**
 * The CLI's run when its reader stops after the first chunk and closes the pipe, as `| head -1` and `| grep -q` do:
 * the write that follows fails (EPIPE), which ends the report, not the process with a stack trace.
 */
async function readFirstChunk(args: string[]) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close") as Promise<[number | null]>;
  const err: Buffer[] = [];
  child.stderr.on("data", (d: Buffer) => err.push(d));
  child.stdout.once("data", () => child.stdout.destroy());
  const [code] = await closed;
  return { code, stderr: Buffer.concat(err).toString("utf8") };
}

test("a reader that closes the pipe early ends the report quietly, the exit code the report's own", async () => {
  const root = shadowedRepo();
  for (const args of [[], ["--format", "json"]]) {
    for (let run = 0; run < 3; run++) {
      const r = await readFirstChunk([CLI, "--root", root, "--decisions", ...args]);
      assert.doesNotMatch(r.stderr, /EPIPE|Unhandled 'error'|\n\s+at /, `${args.join(" ")}: ${r.stderr}`);
      assert.equal(r.code, 0, `${args.join(" ")}: ${r.stderr}`);
    }
  }
});

// ── many findings (issue #576, 6) ─────────────────────────────────────────────

/** a content repo of one decision table whose `rules` rules hold no entry: two findings each, again in the gate */
function emptyRulesRepo(rules: number): string {
  const root = tempDir("designiq-validate-many-");
  mkdirSync(join(root, "processes"));
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  writeFileSync(
    join(root, "processes", "many.dmn"),
    `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="M" namespace="http://designiq.dev/dmn/m">
  <decision id="many" name="Many">
    <decisionTable id="DT" hitPolicy="FIRST">
      <input id="Input_1" label="x"><inputExpression id="IE_1" typeRef="number"><text>x</text></inputExpression></input>
      <output id="Output_1" name="r" typeRef="number" />
${Array.from({ length: rules }, (_, i) => `<rule id="r${i}"/>`).join("\n")}
    </decisionTable>
  </decision>
</definitions>
`,
  );
  return root;
}

test("a file of 140,000 findings is reported whole: no stack overflow on the way", () => {
  // the model checks and the decision gate each find 140,000 (an input and an output entry missing in each of
  // 70,000 rules): pushed as the arguments of one call, they overflowed the stack (RangeError, no report, exit 1),
  // in text and in JSON alike (the findings are collected before either is written)
  const root = emptyRulesRepo(70_000);
  const text = spawnSync(process.execPath, [CLI, "--root", root, "--decisions"], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  assert.doesNotMatch(text.stderr, /RangeError|\n\s+at /, text.stderr.slice(0, 2_000));
  assert.equal(text.status, 1, "errors found");
  const lines = text.stdout.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("[ERROR] processes/many.dmn: rule r")).length, 140_000);
  assert.ok(
    lines.filter((l) => l.startsWith("[ERROR] processes/many.dmn: (many/r")).length >= 140_000,
    "the gate's findings",
  );
  assert.match(text.stdout, /\n\d+ error\(s\), \d+ warning\(s\) .* FAIL \(0 process\(es\), 1 decision\(s\) checked/);
});
