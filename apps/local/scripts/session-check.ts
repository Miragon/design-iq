/**
 * The scripted session check of designIQ local (docs/local-designiq-phase-2.md, PR 12): a list
 * of tasks per notation, which together make the calls a user's session makes of it (the outline,
 * describe_operations, edit_model batches and dry runs, layout_model's modes, validate, a refusal
 * the notation must give, a read-back; for a notation of the text lane edit_text, with edit_model
 * and layout_model refused), run against the real stdio server as test/mcp-session.ts drives it
 * (node src/server.ts --kind plugin, the Claude Code kind, which serves the model-visible tools
 * only). It runs on a copy of the example content (process-documentation, in the system's temp
 * folder, removed on exit), with the kit's fixtures where the example has no model of a notation:
 * packages/notations' sample.tt, conference.cm.json, porter.vc.json, overview.board and tea.owm,
 * as the user's checks N0 to N8 prepare their folder. A board and a Markdown document are created
 * with create_model, as a user's session would.
 *
 * Every call is checked for its expected result and for what no model-visible answer may carry
 * (ADR 0010, the hard rule): each model file it copies holds a canary where no outline shows it
 * (a comment, a foreign field, a board's meta), and no answer, refusal or line on the server's
 * stderr may hold one, nor file syntax (FILE_SYNTAX: XML tags, "position", "waypoints", "bounds", a
 * coordinate pair outside the requested element's own DSL line, a board's JSON lines).
 *
 * It prints a table of the tasks, their results and times, then the machine and its load, and
 * exits 1 on a failure:
 *
 *   pnpm --filter @miragon/design-iq-local session-check
 *
 * Not a test: no test script and no CI job runs it, since its times depend on the machine. Its
 * results go into docs/local-designiq-design.md ("Session check", beside "Phases"). It prints on
 * stdout, as the build scripts do; the server it starts keeps stdout for the protocol.
 */
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, loadavg, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { canaries } from "../test/leak-models.ts";
import { exampleCopy, FILE_SYNTAX, type Recorded, Session, type ToolAnswer } from "../test/mcp-session.ts";

const FIXTURES = fileURLToPath(new URL("../../../packages/notations/test/fixtures/", import.meta.url));
/** the models folder of the example content (its designiq.yml says `models: processes`) */
const MODELS = "processes";
/** a coordinate pair: on the requested element's own DSL line, and nowhere else (FILE_SYNTAX's last entry) */
const COORDINATES = FILE_SYNTAX.find((s) => s instanceof RegExp)!;
/** a board's JSON lines, which FILE_SYNTAX's '{"kind":"node"' misses (a board writes its keys sorted) */
const BOARD_SYNTAX = ['"kind":"node"', '"kind":"edge"', '"structured-model"'];
/** --verbose: every call's tool and answer text (what the model reads) after the table, for a failure's reason */
const VERBOSE = process.argv.includes("--verbose");

// ── the folder ──────────────────────────────────────────────────────────────

/** the copy of the example content, with the kit's fixtures, every model file with a canary */
function prepare(): { content: string; canaries: string[] } {
  const content = exampleCopy("session-check");
  const at = (file: string): string => join(content, MODELS, file);
  for (const file of ["sample.tt", "conference.cm.json", "porter.vc.json", "overview.board", "tea.owm"])
    cpSync(join(FIXTURES, file), at(file));
  const k = canaries(10);
  const plant = (file: string, edit: (text: string) => string): void => {
    const before = readFileSync(at(file), "utf8");
    const after = edit(before);
    assert.notEqual(after, before, `the canary of ${file} is planted`);
    writeFileSync(at(file), after);
  };
  // a comment, where no outline shows one
  plant("order-to-cash.bpmn", (t) => t.replace("?>\n", () => `?>\n<!-- ${k[0]} -->\n`));
  plant("subprocesses/invoice-handling.bpmn", (t) => t.replace("?>\n", () => `?>\n<!-- ${k[1]} -->\n`));
  plant("credit-limit-check.dmn", (t) => t.replace("?>\n", () => `?>\n<!-- ${k[2]} -->\n`));
  plant("credit-limit-check.tests.yaml", (t) => `${t}# ${k[3]}\n`);
  plant("order-to-cash.storm", (t) => `${t}// ${k[4]}\n`);
  plant("tea.owm", (t) => `// ${k[5]}\n${t}`);
  // a foreign field the JSON notations keep and no outline shows
  for (const [file, canary] of [
    ["sample.tt", k[6]],
    ["conference.cm.json", k[7]],
    ["porter.vc.json", k[8]],
  ] as const)
    plant(file, (t) => t.replace(/^\{/, () => `{\n  "x-session-check": "${canary}",`));
  // a board's meta key, in the order its canonical header sorts them
  plant("overview.board", (t) => {
    const [header, ...rest] = t.split("\n");
    const { meta } = JSON.parse(header!) as { meta: Record<string, unknown> };
    const sorted = Object.fromEntries(Object.entries({ ...meta, owner: k[9] }).sort(([a], [b]) => a.localeCompare(b)));
    return [JSON.stringify({ format: "structured-model", meta: sorted, version: 1 }), ...rest].join("\n");
  });
  return { content, canaries: k };
}

// ── the session ─────────────────────────────────────────────────────────────

interface Task {
  readonly notation: string;
  readonly name: string;
  readonly run: (s: Run) => Promise<void>;
}

interface Outcome {
  readonly task: Task;
  readonly calls: number;
  readonly ms: number;
  readonly slowest: { readonly tool: string; readonly ms: number };
  readonly failure?: string;
  /** --verbose: its answers */
  readonly log: readonly string[];
}

/** a failure: what was expected of which call, never an answer's text */
class Failed extends Error {}

/**
 * What `shown` (an answer, or a line on the server's stderr) carries that no model-visible result
 * may: a planted canary or file syntax, in words that quote neither; undefined when it is clean.
 * `ownLine`: a coordinate pair is allowed (the requested element's own DSL line).
 */
function leakIn(shown: string, planted: readonly string[], { ownLine = false } = {}): string | undefined {
  if (planted.some((canary) => shown.includes(canary))) return "a model file's canary";
  for (const needle of [...FILE_SYNTAX.filter((s) => !(ownLine && s === COORDINATES)), ...BOARD_SYNTAX]) {
    if (typeof needle === "string" ? shown.includes(needle) : needle.test(shown))
      return `file syntax (${String(needle)})`;
  }
  return undefined;
}

/** one task's calls through the session, each checked for its result and for what no answer may carry */
class Run {
  calls = 0;
  ms = 0;
  slowest = { tool: "", ms: 0 };
  /** --verbose: the answers, as the model reads them */
  readonly log: string[] = [];

  private readonly session: Session;
  private readonly content: string;
  private readonly planted: readonly string[];

  constructor(session: Session, content: string, planted: readonly string[]) {
    this.session = session;
    this.content = content;
    this.planted = planted;
  }

  /**
   * One call with the folder as `root`. `expect` throws when the answer is not the expected one.
   * `ownLine`: the answer may show the requested element's own DSL line (get_outline with view
   * element on a Wardley Map or an Event Storming board), coordinates included.
   */
  async call(
    tool: string,
    args: Record<string, unknown>,
    expect: (a: ToolAnswer) => void,
    { ownLine = false }: { ownLine?: boolean } = {},
  ): Promise<ToolAnswer> {
    this.calls++;
    const started = performance.now();
    const answer = await this.session.call(tool, { root: this.content, ...args });
    const ms = performance.now() - started;
    this.ms += ms;
    if (ms > this.slowest.ms) this.slowest = { tool, ms };
    const where = `call ${this.calls} (${tool})`;
    if (VERBOSE) this.log.push(`--- ${where}, ${Math.round(ms)} ms\n${answer.text}`);
    for (const shown of [answer.raw, answer.text]) {
      const leak = leakIn(shown, this.planted, { ownLine });
      if (leak !== undefined) throw new Failed(`${where}: the answer carries ${leak}`);
    }
    try {
      expect(answer);
    } catch (e) {
      const why = e instanceof assert.AssertionError ? e.message.split("\n")[0] : String(e);
      throw new Failed(`${where}: ${why}`);
    }
    return answer;
  }
}

/** the structured answer's field */
const field = (a: ToolAnswer, key: string): unknown => a.structured?.[key];

const ok = (a: ToolAnswer): void => assert.ok(!a.isError, `answered, not refused (${String(field(a, "code"))})`);
/** a change that was saved */
const saved = (a: ToolAnswer): void => {
  ok(a);
  assert.equal(field(a, "written"), true, "saved");
};
/** a layout that answered: saved, or nothing to change */
const laidOut = (a: ToolAnswer): void => {
  ok(a);
  assert.ok(field(a, "written") === true || field(a, "unchanged") === true, "laid out or unchanged");
};
/** a refusal with `code` */
const refused =
  (code: string) =>
  (a: ToolAnswer): void => {
    assert.ok(a.isError, `refused as ${code}`);
    assert.equal(field(a, "code"), code, `refused as ${code}`);
  };
const says =
  (...parts: (string | RegExp)[]) =>
  (a: ToolAnswer): void => {
    for (const part of parts)
      assert.ok(
        typeof part === "string" ? a.text.includes(part) : part.test(a.text),
        `the answer says ${String(part)}`,
      );
  };
const both =
  (...checks: ((a: ToolAnswer) => void)[]) =>
  (a: ToolAnswer): void => {
    for (const check of checks) check(a);
  };
/** validate: this many errors and warnings */
const validated =
  (errors: number, warnings?: number) =>
  (a: ToolAnswer): void => {
    ok(a);
    assert.equal(field(a, "errors"), errors, `${errors} errors, not ${String(field(a, "errors"))}`);
    if (warnings !== undefined)
      assert.equal(field(a, "warnings"), warnings, `${warnings} warnings, not ${String(field(a, "warnings"))}`);
  };
/** describe_operations: whether the notation has an engine, and its layout modes */
const operations =
  (engine: boolean, modes: readonly string[]) =>
  (a: ToolAnswer): void => {
    ok(a);
    assert.equal(field(a, "engine"), engine, engine ? "an engine" : "no engine");
    assert.deepEqual(field(a, "layoutModes"), modes, `the layout modes ${modes.join(", ") || "none"}`);
  };
/** the line of a get_outline answer that starts with `prefix` after the "Ln: " the DSL lines carry */
function dslLine(a: ToolAnswer, prefix: string): string {
  const line = a.text
    .split("\n")
    .map((l) => /^\s+L\d+: (.*)$/.exec(l)?.[1])
    .find((l) => l?.startsWith(prefix));
  assert.ok(line !== undefined, `the outline shows the DSL line ${prefix}`);
  return line;
}

const path = (file: string): string => `${MODELS}/${file}`;

// ── the tasks ───────────────────────────────────────────────────────────────

const BPMN = path("order-to-cash.bpmn");
const DMN = path("credit-limit-check.dmn");
const CM = path("conference.cm.json");
const BOARD = path("ueberblick.board");
const OVERVIEW = path("overview.board");
const TT = path("sample.tt");
const VC = path("porter.vc.json");
const OWM = path("tea.owm");
const STORM = path("order-to-cash.storm");
const MD = path("notes.md");

const CHECK_STOCK = [{ op: "add", kind: "userTask", name: "Check stock", after: "Task_validate_order", as: "$check" }];
const RAISE = [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= 60000" } } }];
const RED_CASE = "Key account above the ceiling goes to a human";
const SMALL_ORDER = "Small orders of punctual payers pass.";
/** an op batch for a notation without an engine, refused before it is read */
const TITLE = [{ op: "title", name: "x" }];

/** a text-lane notation: describe_operations names edit_text, and edit_model and layout_model refuse its model */
async function noEngine(s: Run, notation: string, model: string): Promise<void> {
  await s.call("describe_operations", { notation }, both(operations(false, []), says("edit_text")));
  await s.call("edit_model", { path: model, ops: TITLE }, both(refused("edit-model/no-engine"), says("edit_text")));
  await s.call(
    "layout_model",
    { path: model, mode: "tidy" },
    both(refused("edit-model/no-engine"), says("layout_model", "edit_text")),
  );
}

const TASKS: readonly Task[] = [
  // BPMN: the example's process
  {
    notation: "BPMN",
    name: "outline and operations",
    run: async (s) => {
      await s.call("get_outline", { path: BPMN }, says("Task_validate_order", "Lane_billing"));
      await s.call(
        "describe_operations",
        { notation: "bpmn" },
        both(operations(true, ["tidy", "redraw"]), says("add")),
      );
    },
  },
  {
    notation: "BPMN",
    name: "a task added after a dry run",
    run: async (s) => {
      const dry = await s.call("edit_model", { path: BPMN, ops: CHECK_STOCK, dryRun: true }, ok);
      assert.equal(field(dry, "written"), false, "a dry run saves nothing");
      await s.call("edit_model", { path: BPMN, ops: CHECK_STOCK }, both(saved, says("userTask_checkStock")));
    },
  },
  {
    notation: "BPMN",
    name: "layout: tidy, redraw",
    run: async (s) => {
      await s.call("layout_model", { path: BPMN, mode: "tidy" }, laidOut);
      await s.call("layout_model", { path: BPMN, mode: "redraw" }, laidOut);
    },
  },
  {
    notation: "BPMN",
    name: "refused: an unknown id, the mode repair",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: BPMN, ops: [{ op: "remove", ids: ["Task_nowhere"] }] },
        refused("bpmn-edit/not-found"),
      );
      await s.call("layout_model", { path: BPMN, mode: "repair" }, refused("layout-model/mode"));
    },
  },
  {
    notation: "BPMN",
    name: "validate and read back",
    run: async (s) => {
      await s.call("validate", { path: BPMN }, validated(0));
      await s.call(
        "get_outline",
        { path: BPMN, view: { kind: "element", id: "userTask_checkStock" } },
        says("Check stock"),
      );
    },
  },

  // DMN, the requirements diagram first: the table task below leaves a stored case red
  {
    notation: "DMN",
    name: "operations",
    run: async (s) => {
      await s.call("get_outline", { path: DMN }, says("Rule_key_account", "InputData_segment"));
      await s.call(
        "describe_operations",
        { notation: "dmn" },
        both(operations(true, ["tidy", "redraw", "repair"]), says("accept")),
      );
    },
  },
  {
    notation: "DMN DRD",
    name: "an input data added and connected (N6)",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: DMN,
          ops: [
            { op: "add", kind: "inputData", name: "Country", as: "$country" },
            { op: "connect", source: "$country", target: "credit-limit-check" },
          ],
        },
        both(
          saved,
          says("InputData_country", /drew InputData_country below credit-limit-check/, "every verdict stays"),
        ),
      );
      await s.call(
        "get_outline",
        { path: DMN },
        says(/InputData_country "Country"[^\n]*required by credit-limit-check/),
      );
    },
  },
  {
    notation: "DMN DRD",
    name: "layout: tidy, redraw, repair",
    run: async (s) => {
      for (const mode of ["tidy", "redraw", "repair"]) await s.call("layout_model", { path: DMN, mode }, laidOut);
    },
  },
  {
    notation: "DMN DRD",
    name: "refused: removing an input data a column reads",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: DMN, ops: [{ op: "remove", ids: ["InputData_segment"] }] },
        refused("dmn-edit/still-read"),
      );
    },
  },
  {
    notation: "DMN DRD",
    name: "disconnected and removed, validate",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: DMN, ops: [{ op: "disconnect", source: "InputData_country", target: "credit-limit-check" }] },
        saved,
      );
      await s.call("edit_model", { path: DMN, ops: [{ op: "remove", ids: ["InputData_country"] }] }, saved);
      await s.call("validate", { path: DMN }, validated(0));
    },
  },
  {
    notation: "DMN table",
    name: "a rule's annotation, the cases stay green, read back",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: DMN,
          ops: [{ op: "set", id: "Rule_small_order", set: { annotation: SMALL_ORDER } }],
        },
        both(saved, says("every verdict stays")),
      );
      await s.call(
        "get_outline",
        { path: DMN },
        says(/Rule_small_order [^\n]*· Small orders of punctual payers pass\./),
      );
    },
  },
  {
    notation: "DMN table",
    name: "refused: a cell that does not parse",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: DMN, ops: [{ op: "set", id: "Rule_key_account", set: { when: { Input_order_value: "<= ((" } } }] },
        refused("dmn-edit/feel-syntax"),
      );
    },
  },
  {
    notation: "DMN table",
    name: "a red case: dry run, accept, run the tests (N5)",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: DMN, ops: RAISE, dryRun: true },
        both(refused("dmn-edit/tests-would-fail"), says(RED_CASE)),
      );
      await s.call("edit_model", { path: DMN, ops: [...RAISE, { op: "accept", failing: [RED_CASE] }] }, saved);
      await s.call("run_decision_tests", { path: DMN }, (a) => {
        ok(a);
        assert.equal(field(a, "passed"), 6, "6 passed");
        assert.equal(field(a, "failed"), 1, "1 failed");
      });
      await s.call("validate", { path: DMN }, both(validated(1), says("decision/test-failed")));
    },
  },

  // Context Map: N1 on conference.cm.json
  {
    notation: "Context Map",
    name: "outline and operations",
    run: async (s) => {
      await s.call("get_outline", { path: CM }, says("ctx_submission", "rel_cfp_submission"));
      await s.call("describe_operations", { notation: "context-map" }, operations(true, ["tidy", "redraw"]));
    },
  },
  {
    notation: "Context Map",
    name: "a context, customer-supplier with an ACL (N1)",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: CM,
          ops: [
            { op: "add", kind: "generic", name: "Payments", as: "$pay" },
            {
              op: "connect",
              pattern: "customer-supplier",
              upstream: "ctx_submission",
              downstream: "$pay",
              set: { downstreamRoles: ["ACL"] },
            },
          ],
        },
        both(saved, says("protect-or-cooperate", "placed ctx_payments right of ctx_submission")),
      );
    },
  },
  {
    notation: "Context Map",
    name: "refused: a second relationship on a pair",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: CM,
          ops: [{ op: "connect", pattern: "upstream-downstream", upstream: "ctx_cfp", downstream: "ctx_submission" }],
        },
        both(refused("context-map-edit/rule"), says("one-relationship-per-pair")),
      );
    },
  },
  {
    notation: "Context Map",
    name: "layout: tidy, redraw; repair refused",
    run: async (s) => {
      await s.call("layout_model", { path: CM, mode: "tidy" }, laidOut);
      await s.call("layout_model", { path: CM, mode: "redraw" }, laidOut);
      await s.call("layout_model", { path: CM, mode: "repair" }, refused("layout-model/mode"));
    },
  },
  {
    notation: "Context Map",
    name: "validate and read back",
    run: async (s) => {
      await s.call("validate", { path: CM }, validated(0));
      await s.call("get_outline", { path: CM, view: { kind: "element", id: "ctx_payments" } }, says("Payments"));
    },
  },

  // Board: N2, a new board, then the kit's overview.board
  {
    notation: "Board",
    name: "created, a group with two models, an arrow, a note (N2)",
    run: async (s) => {
      await s.call("create_model", { path: BOARD, title: "Überblick" }, ok);
      await s.call(
        "edit_model",
        {
          path: BOARD,
          ops: [
            { op: "add", kind: "group", name: "Auftrag", as: "$order" },
            { op: "add", kind: "model", file: BPMN, in: "$order", as: "$process" },
            { op: "add", kind: "model", file: DMN, in: "$order", as: "$decision" },
            { op: "connect", source: "$process", target: "$decision", label: "entscheidet" },
            {
              op: "add",
              kind: "note",
              text: "Frag die Finanzabteilung nach dem Limit",
              below: "$order",
              set: { color: "amber" },
            },
          ],
        },
        both(saved, says("n_group_auftrag", "e_order_to_cash_bpmn_credit_limit_check_dmn")),
      );
      await s.call("validate", { path: BOARD }, validated(0, 0));
    },
  },
  {
    notation: "Board",
    name: "refused: the board on itself",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: BOARD, ops: [{ op: "add", kind: "model", file: BOARD }] },
        refused("board-edit/nested-board"),
      );
    },
  },
  {
    notation: "Board",
    name: "layout: tidy, repair; redraw refused",
    run: async (s) => {
      await s.call("layout_model", { path: BOARD, mode: "tidy" }, laidOut);
      await s.call("layout_model", { path: BOARD, mode: "repair" }, laidOut);
      await s.call("layout_model", { path: BOARD, mode: "redraw" }, refused("layout-model/mode"));
    },
  },
  {
    notation: "Board",
    name: "overview.board: a note's colour, read back",
    run: async (s) => {
      await s.call("describe_operations", { notation: "board" }, operations(true, ["tidy", "repair"]));
      await s.call(
        "edit_model",
        { path: OVERVIEW, ops: [{ op: "set", id: "n_note_ask_finance_about_the", set: { color: "green" } }] },
        saved,
      );
      await s.call(
        "get_outline",
        { path: OVERVIEW, view: { kind: "element", id: "n_note_ask_finance_about_the" } },
        says("Ask finance"),
      );
      await s.call("validate", { path: OVERVIEW }, validated(0));
    },
  },

  // Team Topology: N4 on sample.tt
  {
    notation: "Team Topology",
    name: "outline and operations",
    run: async (s) => {
      await s.call("get_outline", { path: TT }, says("team_platform", "int_platform_checkout"));
      await s.call(
        "describe_operations",
        { notation: "team-topology" },
        operations(true, ["tidy", "redraw", "repair"]),
      );
    },
  },
  {
    notation: "Team Topology",
    name: "a team that uses the platform (N4)",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: TT,
          ops: [
            { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments" },
            { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "$payments" },
          ],
        },
        both(saved, says("right of team_fraud", "widened team_platform to reach team_payments")),
      );
    },
  },
  {
    notation: "Team Topology",
    name: "refused: teams that do not face each other",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: TT,
          ops: [{ op: "connect", mode: "facilitating", between: ["team_test_automation", "team_checkout"] }],
        },
        refused("team-topology-edit/not-facing"),
      );
    },
  },
  {
    notation: "Team Topology",
    name: "layout: repair, tidy, redraw",
    run: async (s) => {
      for (const mode of ["repair", "tidy", "redraw"]) await s.call("layout_model", { path: TT, mode }, laidOut);
    },
  },
  {
    notation: "Team Topology",
    name: "validate and read back",
    run: async (s) => {
      await s.call("validate", { path: TT }, validated(0));
      await s.call(
        "get_outline",
        { path: TT, view: { kind: "element", id: "int_platform_payments" } },
        says("team_payments"),
      );
    },
  },

  // Value Chain: N3 on porter.vc.json
  {
    notation: "Value Chain",
    name: "outline and operations",
    run: async (s) => {
      await s.call("get_outline", { path: VC }, says("step-service", "org-development"));
      await s.call("describe_operations", { notation: "value-chain" }, operations(true, ["tidy", "redraw", "repair"]));
    },
  },
  {
    notation: "Value Chain",
    name: "a step after Service with its org unit (N3)",
    run: async (s) => {
      await s.call(
        "edit_model",
        {
          path: VC,
          ops: [
            { op: "add", kind: "step", name: "Returns", after: "step-service", as: "$returns" },
            { op: "add", kind: "orgUnit", name: "Kundendienst", for: "$returns" },
          ],
        },
        both(saved, says("placed step-returns after step-service", "placed org-kundendienst below step-returns")),
      );
      await s.call("layout_model", { path: VC, mode: "repair" }, (a) => {
        ok(a);
        assert.equal(field(a, "unchanged"), true, "repair changes nothing beyond the edit");
      });
    },
  },
  {
    notation: "Value Chain",
    name: "refused: a hierarchy in a circle",
    run: async (s) => {
      await s.call(
        "edit_model",
        { path: VC, ops: [{ op: "connect", source: "step-assembly", target: "step-operations", type: "hierarchy" }] },
        refused("value-chain-edit/cycle"),
      );
    },
  },
  {
    notation: "Value Chain",
    name: "layout: tidy, redraw",
    run: async (s) => {
      await s.call("layout_model", { path: VC, mode: "tidy" }, laidOut);
      await s.call("layout_model", { path: VC, mode: "redraw" }, laidOut);
    },
  },
  {
    notation: "Value Chain",
    name: "validate and read back",
    run: async (s) => {
      await s.call("validate", { path: VC }, validated(0));
      await s.call("get_outline", { path: VC, view: { kind: "element", id: "step-returns" } }, says("Returns"));
    },
  },

  // Wardley: the text lane on tea.owm
  {
    notation: "Wardley",
    name: "no engine: describe_operations; edit_model, layout_model refused",
    run: async (s) => noEngine(s, "wardley", OWM),
  },
  {
    notation: "Wardley",
    name: "an element's line from the outline, replaced",
    run: async (s) => {
      const element = await s.call("get_outline", { path: OWM, view: { kind: "element", id: "cmp_kettle" } }, ok, {
        ownLine: true,
      });
      const find = dslLine(element, "component Kettle [");
      await s.call("edit_text", { path: OWM, find, replace: find.replace(/\[[^\]]+\]/, "[0.43, 0.40]") }, ok);
      await s.call("get_outline", { path: OWM, view: { kind: "element", id: "cmp_kettle" } }, says("evo 0.40"), {
        ownLine: true,
      });
    },
  },
  {
    notation: "Wardley",
    name: "refused: a find that is not there; validate",
    run: async (s) => {
      await s.call(
        "edit_text",
        { path: OWM, find: "no such text in the map", replace: "x" },
        refused("text-edit/no-match"),
      );
      await s.call("validate", { path: OWM }, validated(0));
    },
  },

  // Event Storming: the text lane on the example's board
  {
    notation: "Event Storming",
    name: "no engine: describe_operations; edit_model, layout_model refused",
    run: async (s) => noEngine(s, "event-storming", STORM),
  },
  {
    notation: "Event Storming",
    name: "an element's line from the outline, replaced, read back",
    run: async (s) => {
      const view = { kind: "element", id: "read_order_status" };
      const element = await s.call("get_outline", { path: STORM, view }, ok, { ownLine: true });
      const find = dslLine(element, "readmodel Order Status [");
      const replace = find.replace(/\[[^\]]+\]/, "[620, 140]");
      assert.notEqual(replace, find, "the line has a place to change");
      await s.call("edit_text", { path: STORM, find, replace }, ok);
      await s.call(
        "get_outline",
        { path: STORM, view },
        (a) => assert.equal(dslLine(a, "readmodel Order Status ["), replace, "the line reads as replaced"),
        { ownLine: true },
      );
    },
  },
  {
    notation: "Event Storming",
    name: "refused: a find that occurs more than once; validate",
    run: async (s) => {
      await s.call("edit_text", { path: STORM, find: "Order", replace: "Purchase" }, refused("text-edit/ambiguous"));
      await s.call("validate", { path: STORM }, validated(0));
    },
  },

  // Markdown: a document created, then the text lane
  {
    notation: "Markdown",
    name: "created, a paragraph added, its section read back",
    run: async (s) => {
      await s.call("create_model", { path: MD, title: "Notes" }, ok);
      await s.call("get_outline", { path: MD }, says("s1 # Notes"));
      await s.call(
        "edit_text",
        { path: MD, find: "# Notes", replace: "# Notes\n\nThe order-to-cash process asks credit-limit-check." },
        ok,
      );
      await s.call("get_outline", { path: MD, view: { kind: "section", id: "s1" } }, says("asks credit-limit-check"));
    },
  },
  {
    notation: "Markdown",
    name: "no engine: describe_operations; edit_model, layout_model refused; validate",
    run: async (s) => {
      await noEngine(s, "markdown", MD);
      await s.call("validate", { path: MD }, validated(0));
    },
  },

  // the whole folder at the end: the case the DMN task accepted is red; the warnings are N1's ACL and the
  // comment each process carries its canary in, which the visual editor drops with its next save
  {
    notation: "Folder",
    name: "validate: the accepted case red, the known warnings",
    run: async (s) => {
      await s.call("list_models", {}, says(BOARD, MD));
      await s.call(
        "validate",
        {},
        both(validated(1, 3), says("decision/test-failed", "context-map/semantics", "bpmn/comment")),
      );
    },
  },
];

// ── the run ─────────────────────────────────────────────────────────────────

const pad = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - text.length));
const seconds = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

function table(outcomes: readonly Outcome[]): string {
  const rows = [
    ["#", "Notation", "Task", "Calls", "Result", "Time", "Slowest call"],
    ...outcomes.map((o, i) => [
      String(i + 1),
      o.task.notation,
      o.task.name,
      String(o.calls),
      o.failure === undefined ? "pass" : "FAIL",
      seconds(o.ms),
      o.slowest.tool === "" ? "" : `${o.slowest.tool} ${seconds(o.slowest.ms)}`,
    ]),
  ];
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)));
  const line = (r: readonly string[]): string => `| ${r.map((cell, c) => pad(cell, widths[c]!)).join(" | ")} |`;
  return [line(rows[0]!), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
}

function machine(load: readonly number[]): string {
  const cpu = cpus();
  const gb = (totalmem() / 2 ** 30).toFixed(0);
  const avg = (l: readonly number[]): string => l.map((x) => x.toFixed(2)).join(" ");
  return (
    `${platform()} ${release()} ${arch()}, ${cpu.length} cores (${cpu[0]?.model.trim() ?? "unknown"}), ${gb} GB, ` +
    `Node ${process.version}; load average before ${avg(load)}, after ${avg(loadavg())}`
  );
}

async function main(): Promise<void> {
  const loadBefore = loadavg();
  const { content, canaries: planted } = prepare();
  const recorded: Recorded[] = [];
  const session = await Session.open("session-check", recorded, { kind: "plugin", roots: [content] });
  const outcomes: Outcome[] = [];
  const started = performance.now();
  try {
    for (const task of TASKS) {
      const run = new Run(session, content, planted);
      let failure: string | undefined;
      try {
        await task.run(run);
      } catch (e) {
        failure = e instanceof Failed ? e.message : `the task broke: ${e instanceof Error ? e.name : "error"}`;
      }
      outcomes.push({
        task,
        calls: run.calls,
        ms: run.ms,
        slowest: run.slowest,
        log: run.log,
        ...(failure ? { failure } : {}),
      });
    }
  } finally {
    await session.close();
  }
  const total = performance.now() - started;
  // every line on the server's stderr, checked as an answer is (no element's own line there)
  const stderrLeaks = session.stderr.flatMap((line, i) => {
    const leak = leakIn(line, planted);
    return leak === undefined ? [] : [`line ${i + 1} carries ${leak}`];
  });

  if (VERBOSE)
    for (const [i, o] of outcomes.entries())
      console.log(`=== ${i + 1} ${o.task.notation}, ${o.task.name}\n${o.log.join("\n")}\n`);
  console.log(table(outcomes));
  console.log();
  const failed = outcomes.filter((o) => o.failure !== undefined);
  const calls = outcomes.reduce((n, o) => n + o.calls, 0);
  console.log(
    `${outcomes.length} tasks, ${outcomes.length - failed.length} passed, ${failed.length} failed; ` +
      `${calls} calls in ${seconds(total)}; ${recorded.length} answers checked for a canary of the ` +
      `${planted.length} model files and for file syntax; the server's stderr (${session.stderr.length} lines), ` +
      `checked for both, ${stderrLeaks.length > 0 ? `FAILS: ${stderrLeaks.length === 1 ? "1 line carries" : `${stderrLeaks.length} lines carry`} one` : "carries neither"}.`,
  );
  console.log(`Machine: ${machine(loadBefore)}.`);
  for (const o of failed) console.log(`FAIL ${o.task.notation}, ${o.task.name}: ${o.failure}`);
  for (const leak of stderrLeaks) console.log(`FAIL the server's stderr: ${leak}`);
  if (failed.length > 0 || stderrLeaks.length > 0) process.exitCode = 1;
}

await main();
