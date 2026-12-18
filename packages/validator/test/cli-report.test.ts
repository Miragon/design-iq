/**
 * The CLI's report, byte for byte (ADR 0011, S0): what `designiq-validate` writes on stdout and
 * on stderr, and its exit code, for the example content repo, this package's fixture repos and
 * those under test/fixtures/report-repos, whose models together trigger every rule the validator
 * emits on a model (rule-ids.test.ts holds the goldens to the rule ids in the code and names the
 * few no golden has), in text and in JSON, with and without --decisions and --sanitize; and the
 * runs that refuse: no content repo, an unknown model, a models folder linked out of the
 * checkout, a file the CLI cannot read, a report too large for one JSON string, a decision gate
 * that throws, wrong usage. Content repositories run the published CLI in their CI
 * (`npx @miragon/design-iq-validator@5`), so none of it may change within a major unless on
 * purpose.
 *
 * One golden per run in test/fixtures/cli-report/, the root written `<root>`:
 * DESIGNIQ_CLI_REPORT=write rewrites them. A run takes the environment of the test without
 * NODE_ENV (the decision engine's UI library announces its development build on stderr), and
 * one run of each kind again in another time zone and language, which must change nothing.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { tempDir } from "./temp-dir.ts";

const HERE = import.meta.dirname;
const CLI = resolve(HERE, "../src/cli.ts");
const GOLDEN = resolve(HERE, "fixtures/cli-report");
const REPOS = resolve(HERE, "fixtures/report-repos");
const EXAMPLE = resolve(HERE, "../../../process-documentation");

/** what JSON.stringify does past the 512 MiB a string holds, for the report alone (as cli.test.ts throws it) */
const TOO_LARGE =
  "const s = JSON.stringify; JSON.stringify = function (v, ...rest) { " +
  'if (v && typeof v === "object" && "checked" in v && Array.isArray(v.findings) && ' +
  'v.findings[0]?.ruleId !== "report/too-large") ' +
  'throw new RangeError("Invalid string length"); return s.call(this, v, ...rest); };';

/** a decision gate that throws, as the analysis did on a decision without an id: a module hook answers the CLI's
 *  import of @designiq/decisions/gate with one */
const GATE_THROWS =
  'import { registerHooks } from "node:module"; ' +
  "const gate = 'export function checkDecision() { throw new TypeError(\"the decision gate threw\"); }'; " +
  "registerHooks({ resolve: (specifier, context, next) => specifier === '@designiq/decisions/gate' ? " +
  "{ url: 'data:text/javascript,' + encodeURIComponent(gate), shortCircuit: true } : next(specifier, context) });";

interface Case {
  /** the golden's file name without .txt */
  name: string;
  /** the checkout the run validates; undefined runs without --root */
  root?: () => string;
  /** the arguments after `--root <root>` */
  args: string[];
  /** a module the run imports before the CLI (node --import), said in the golden's second line */
  preload?: { source: string; says: string };
  skip?: string;
}

/** a repository made for the run in a temporary folder, once */
function made(build: (root: string) => void): () => string {
  let root: string | undefined;
  return () => {
    if (root === undefined) {
      root = tempDir("designiq-cli-report-");
      build(root);
    }
    return root;
  };
}

const fixed = (path: string) => () => path;

/** a models folder that is a link out of the checkout: no file in it is read */
const linkedFolder = made((root) => {
  const outside = tempDir("designiq-cli-report-outside-");
  writeFileSync(join(outside, "other.bpmn"), "<definitions/>");
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  symlinkSync(outside, join(root, "processes"));
});

/** a model the CLI cannot read (no permission), beside one it can */
const unreadable = made((root) => {
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  mkdirSync(join(root, "processes"));
  cpSync(join(REPOS, "every-rule/models/bpmn/draft.bpmn"), join(root, "processes/draft.bpmn"));
  writeFileSync(join(root, "processes/locked.bpmn"), "<definitions/>");
  chmodSync(join(root, "processes/locked.bpmn"), 0o000);
});

/** a decision whose test file is a link: the gate reads no file through one */
const linkedTests = made((root) => {
  writeFileSync(join(root, "designiq.yml"), "models: processes\n");
  mkdirSync(join(root, "processes"));
  cpSync(join(REPOS, "every-rule/models/dmn/bad-tests.dmn"), join(root, "processes/linked.dmn"));
  cpSync(join(REPOS, "every-rule/models/dmn/gate.tests.yaml"), join(root, "elsewhere.tests.yaml"));
  symlinkSync("../elsewhere.tests.yaml", join(root, "processes/linked.tests.yaml"));
});

/** the eight runs of a repository: text and JSON, with and without --decisions and --sanitize */
function everyFormat(name: string, root: () => string): Case[] {
  const cases: Case[] = [];
  for (const decisions of [false, true]) {
    for (const json of [false, true]) {
      for (const sanitize of [false, true]) {
        cases.push({
          name: [name, decisions && "decisions", json && "json", sanitize && "sanitize"].filter(Boolean).join("."),
          root,
          args: [
            ...(decisions ? ["--decisions"] : []),
            ...(json ? ["--format", "json"] : []),
            ...(sanitize ? ["--sanitize"] : []),
          ],
        });
      }
    }
  }
  return cases;
}

const ROOT_SKIP = process.getuid?.() === 0 ? "root reads a file whatever its mode" : undefined;
const tooLarge = { source: TOO_LARGE, says: "(JSON.stringify throws RangeError on the report, as past 512 MiB)" };
const gateThrows = { source: GATE_THROWS, says: "(the decision gate throws TypeError on every decision)" };

const CASES: Case[] = [
  ...everyFormat("example", fixed(EXAMPLE)),
  ...everyFormat("content-repo", fixed(resolve(HERE, "fixtures/content-repo"))),
  ...everyFormat("invalid-content-repo", fixed(resolve(HERE, "fixtures/invalid-content-repo"))),
  ...everyFormat("every-rule", fixed(join(REPOS, "every-rule"))),
  // one model: its own findings, a duplicate of its id included; an id no model has
  { name: "every-rule.twin", root: fixed(join(REPOS, "every-rule")), args: ["twin"] },
  {
    name: "every-rule.gate.decisions.json",
    root: fixed(join(REPOS, "every-rule")),
    args: ["--decisions", "--format", "json", "gate"],
  },
  { name: "every-rule.nope", root: fixed(join(REPOS, "every-rule")), args: ["nope"] },
  { name: "every-rule.nope.json", root: fixed(join(REPOS, "every-rule")), args: ["--format", "json", "nope"] },
  // the contract files
  { name: "legacy-name", root: fixed(join(REPOS, "legacy-name")), args: [] },
  { name: "legacy-name.json", root: fixed(join(REPOS, "legacy-name")), args: ["--format", "json"] },
  { name: "config-conflict", root: fixed(join(REPOS, "config-conflict")), args: [] },
  { name: "config-conflict.json", root: fixed(join(REPOS, "config-conflict")), args: ["--format", "json"] },
  { name: "no-contract", root: fixed(join(REPOS, "no-contract")), args: [] },
  { name: "no-contract.json", root: fixed(join(REPOS, "no-contract")), args: ["--format", "json"] },
  {
    name: "no-contract.json.sanitize",
    root: fixed(join(REPOS, "no-contract")),
    args: ["--format", "json", "--sanitize"],
  },
  // what the CLI reads from the disk
  { name: "linked-folder", root: linkedFolder, args: [] },
  { name: "linked-folder.json", root: linkedFolder, args: ["--format", "json"] },
  { name: "unreadable", root: unreadable, args: [], skip: ROOT_SKIP },
  { name: "unreadable.json", root: unreadable, args: ["--format", "json"], skip: ROOT_SKIP },
  { name: "linked-tests.decisions", root: linkedTests, args: ["--decisions"] },
  { name: "linked-tests.decisions.json", root: linkedTests, args: ["--decisions", "--format", "json"] },
  // a JSON report too large for one string
  {
    name: "too-large.json",
    root: fixed(resolve(HERE, "fixtures/invalid-content-repo")),
    args: ["--format", "json"],
    preload: tooLarge,
  },
  {
    name: "too-large.json.sanitize",
    root: fixed(resolve(HERE, "fixtures/content-repo")),
    args: ["--format", "json", "--sanitize"],
    preload: tooLarge,
  },
  // a decision gate that throws: that decision's ERROR, and the run goes on
  {
    name: "gate-throws.decisions",
    root: fixed(resolve(HERE, "fixtures/content-repo")),
    args: ["--decisions"],
    preload: gateThrows,
  },
  {
    name: "gate-throws.decisions.json",
    root: fixed(resolve(HERE, "fixtures/content-repo")),
    args: ["--decisions", "--format", "json"],
    preload: gateThrows,
  },
  // usage
  { name: "usage.help", args: ["--help"] },
  { name: "usage.unknown-option", root: fixed(EXAMPLE), args: ["--strict"] },
  { name: "usage.format-xml", root: fixed(EXAMPLE), args: ["--format", "xml"] },
  { name: "usage.format-missing", root: fixed(EXAMPLE), args: ["--format"] },
  { name: "usage.root-missing", args: ["--root"] },
];

/** the environment of a run: the test's, without NODE_ENV, and with `extra` */
function environment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const { NODE_ENV: _, ...env } = process.env;
  return { ...env, ...extra };
}

/** the root's spellings in what a run writes: as it is, and inside a JSON string */
function withoutRoot(text: string, root: string | undefined): string {
  if (root === undefined) return text;
  return text.replaceAll(JSON.stringify(root).slice(1, -1), "<root>").replaceAll(root, "<root>");
}

/** one run of the CLI, written as its golden is */
async function report(c: Case, env: NodeJS.ProcessEnv = environment()): Promise<string> {
  const root = c.root?.();
  const args = [...(root === undefined ? [] : ["--root", root]), ...c.args];
  const node = c.preload ? ["--import", `data:text/javascript,${encodeURIComponent(c.preload.source)}`] : [];
  const child = spawn(process.execPath, [...node, CLI, ...args], { cwd: HERE, env, stdio: ["ignore", "pipe", "pipe"] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout.on("data", (d: Buffer) => out.push(d));
  child.stderr.on("data", (d: Buffer) => err.push(d));
  const code = await new Promise<number | null>((done, failed) => {
    child.once("error", failed);
    child.once("close", done);
  });
  const shown = (bytes: Buffer[]) => withoutRoot(Buffer.concat(bytes).toString("utf8"), root);
  return (
    `designiq-validate ${args.map((a) => (a === root ? "<root>" : a)).join(" ")}\n` +
    (c.preload ? `${c.preload.says}\n` : "") +
    `exit code ${code}\n` +
    `--- stdout\n${shown(out)}` +
    `--- stderr\n${shown(err)}`
  );
}

const WRITE = process.env.DESIGNIQ_CLI_REPORT === "write";

test(
  "each run's report is its golden (DESIGNIQ_CLI_REPORT=write rewrites them)",
  { concurrency: availableParallelism() },
  async (t) => {
    if (WRITE) mkdirSync(GOLDEN, { recursive: true });
    await Promise.all(
      CASES.map((c) =>
        t.test(c.name, { skip: c.skip }, async () => {
          const file = join(GOLDEN, `${c.name}.txt`);
          const actual = await report(c);
          if (WRITE) writeFileSync(file, actual);
          assert.equal(actual, readFileSync(file, "utf8"), `${c.name}.txt is current (DESIGNIQ_CLI_REPORT=write)`);
        }),
      ),
    );
  },
);

test("one golden per run, no other", () => {
  const goldens = readdirSync(GOLDEN).filter((name) => name.endsWith(".txt"));
  if (WRITE) {
    for (const name of goldens) if (!CASES.some((c) => `${c.name}.txt` === name)) rmSync(join(GOLDEN, name));
  }
  assert.deepEqual(readdirSync(GOLDEN).sort(), CASES.map((c) => `${c.name}.txt`).sort());
});

test("another time zone and language change no report", { concurrency: availableParallelism() }, async (t) => {
  const elsewhere = environment({ TZ: "Pacific/Kiritimati", LANG: "de_DE.UTF-8", LC_ALL: "de_DE.UTF-8" });
  const names = new Set([
    "example.decisions.json",
    "every-rule.decisions",
    "every-rule.decisions.json.sanitize",
    "no-contract",
  ]);
  await Promise.all(
    CASES.filter((c) => names.has(c.name)).map((c) =>
      t.test(c.name, async () => {
        assert.equal(await report(c, elsewhere), readFileSync(join(GOLDEN, `${c.name}.txt`), "utf8"));
      }),
    ),
  );
});
