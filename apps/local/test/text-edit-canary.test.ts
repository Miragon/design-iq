/**
 * The text lane never answers with file text (ADR 0010's hard rule,
 * docs/local-designiq-design.md#ci-tests): random canaries sit where nothing
 * is meant to be shown (comments, a Wardley note, a line the reader cannot
 * read, Markdown prose, a code fence, a heading the edit leaves alone), and no
 * message, id or report of any outcome may carry one, whole or in part (ten
 * letters in a row of its random part, also split by an escape), `find` and
 * `replace` included. The new text itself goes to the host's write path, never
 * to the model, so it is not checked. A failure names the fixture and the case,
 * never the canary.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { applyTextEdit, type TextEditResult } from "../src/domain/text-edit/index.ts";
import { fragmentsOf, holdsCanary } from "./fixtures.ts";

/** a fresh random word of letters, so every DSL reads it as text */
const canary = (): string => `Zq${[...randomBytes(14)].map((b) => String.fromCharCode(97 + (b % 26))).join("")}`;

/** whether `shown` holds `secret` whole or in part: ten letters in a row of its random part (after "Zq") */
const leaked = (shown: string, secret: string): boolean => holdsCanary(shown, secret, fragmentsOf(secret.slice(2)));

interface Case {
  name: string;
  find: string;
  replace: string;
  /** the outcome the case means to reach, so a fixture that stops reaching it fails too */
  expect: true | string;
}

/** what of an outcome reaches the model: everything but the new text */
function visible(result: TextEditResult): string {
  if (result.ok) return JSON.stringify(result.report);
  return JSON.stringify({ code: result.code, message: result.message, count: result.count, ids: result.ids });
}

function sweep(fixture: string, notation: string, text: string, secrets: readonly string[], cases: Case[]): void {
  for (const c of cases) {
    const result = applyTextEdit({ notation, path: `models/${fixture}`, text, find: c.find, replace: c.replace });
    const outcome = result.ok ? true : result.code;
    assert.equal(outcome, c.expect, `${fixture} / ${c.name}: unexpected outcome`);
    const shown = visible(result);
    for (const secret of secrets)
      assert.ok(!leaked(shown, secret), `${fixture} / ${c.name}: the answer carries file text, whole or in part`);
  }
}

test("Event Storming: no answer carries a comment, an unread line or the find", () => {
  const [inComment, inBlock, unread, inLine] = [canary(), canary(), canary(), canary()];
  const text = [
    "title Order to Cash",
    `// ${inComment} Order`,
    `/* ${inBlock}`,
    "   Order */",
    "event Order Placed [10, 20]",
    `command Ship Order [30, 20] // ${inLine}`,
    "Order Placed -> Ship Order",
    `Ship Order -> ${unread}`,
    "",
  ].join("\n");
  sweep(
    "o2c.storm",
    "event-storming",
    text,
    [inComment, inBlock, unread, inLine],
    [
      {
        name: "rename with the arrow",
        find: "event Order Placed [10, 20]\ncommand Ship Order [30, 20]",
        replace: "event Order Taken [10, 20]\ncommand Ship Order [30, 20]",
        expect: "text-edit/loss",
      },
      {
        name: "rename and arrow together",
        find: `event Order Placed [10, 20]\ncommand Ship Order [30, 20] // ${inLine}\nOrder Placed ->`,
        replace: `event Order Taken [10, 20]\ncommand Ship Order [30, 20] // ${inLine}\nOrder Taken ->`,
        expect: true,
      },
      {
        name: "add",
        find: "Order Placed -> Ship Order\n",
        replace: "Order Placed -> Ship Order\nevent Paid [50, 20]\n",
        expect: true,
      },
      {
        name: "parse",
        find: "command Ship Order [30, 20]",
        replace: "command Ship Order [30, 20",
        expect: "text-edit/parse",
      },
      { name: "ambiguous", find: "Order", replace: "Deal", expect: "text-edit/ambiguous" },
      { name: "ambiguous canary", find: inComment.slice(0, 2), replace: "Xy", expect: "text-edit/ambiguous" },
      { name: "no-match", find: `${inComment}x`, replace: "y", expect: "text-edit/no-match" },
      { name: "comment", find: `// ${inComment} Order`, replace: "// reviewed", expect: true },
      { name: "duplicate", find: "event Order Placed", replace: "event Ship Order", expect: "text-edit/loss" },
      { name: "invalid", find: inLine, replace: inLine, expect: "text-edit/invalid" },
    ],
  );
});

test("Wardley Map: no answer carries a comment, a note, an unread line or the find", () => {
  const [inComment, inNote, unread, inLink] = [canary(), canary(), canary(), canary()];
  const text = [
    "title Tea Shop",
    `// ${inComment} Tea`,
    "anchor Business [0.95, 0.63]",
    "component Cup of Tea [0.79, 0.61]",
    "component Tea [0.63, 0.81]",
    `note ${inNote} Tea [0.2, 0.2]`,
    `!!${unread} Tea`,
    "Business -> Cup of Tea",
    "Cup of Tea -> Tea",
    `Tea -> ${inLink}`,
    "",
  ].join("\n");
  sweep(
    "tea.owm",
    "wardley",
    text,
    [inComment, inNote, unread, inLink],
    [
      { name: "rename dangling", find: "component Tea [", replace: "component Leaves [", expect: "text-edit/loss" },
      {
        name: "rename the whole line alone",
        find: "component Tea [0.63, 0.81]",
        replace: "component Leaves [0.63, 0.81]",
        expect: "text-edit/loss",
      },
      {
        name: "rename with every arrow",
        find: `component Tea [0.63, 0.81]\nnote ${inNote} Tea [0.2, 0.2]\n!!${unread} Tea\nBusiness -> Cup of Tea\nCup of Tea -> Tea\nTea -> ${inLink}`,
        replace: `component Leaves [0.63, 0.81]\nnote ${inNote} Tea [0.2, 0.2]\n!!${unread} Tea\nBusiness -> Cup of Tea\nCup of Tea -> Leaves\nLeaves -> ${inLink}`,
        expect: true,
      },
      { name: "move", find: "[0.63, 0.81]", replace: "[0.6, 0.7]", expect: true },
      {
        name: "add",
        find: "Cup of Tea -> Tea\n",
        replace: "Cup of Tea -> Tea\ncomponent Water [0.3, 0.9]\n",
        expect: true,
      },
      {
        name: "parse",
        find: "Cup of Tea -> Tea\n",
        replace: "Cup of Tea -> Tea\nTea -> Kettle\n",
        expect: "text-edit/parse",
      },
      { name: "duplicate", find: "component Tea [", replace: "component Cup of Tea [", expect: "text-edit/loss" },
      { name: "ambiguous", find: "Tea", replace: "Chai", expect: "text-edit/ambiguous" },
      { name: "note", find: `note ${inNote} Tea`, replace: "note Brewed fresh", expect: true },
      { name: "no-match", find: `${inNote}x`, replace: "y", expect: "text-edit/no-match" },
    ],
  );
});

test("Markdown: no answer carries prose, code or a heading the edit leaves alone", () => {
  const [inProse, inCode, inHeading, inUse] = [canary(), canary(), canary(), canary()];
  const text = [
    "# Guide",
    "",
    `Intro ${inProse} text.`,
    "",
    `## Setup ${inHeading}`,
    "",
    "Install it.",
    "",
    "```sh",
    `pnpm i ${inCode}`,
    "```",
    "",
    "## Use",
    "",
    `Run it ${inUse}.`,
    `Again ${inUse}.`,
    "",
  ].join("\n");
  sweep(
    "guide.md",
    "markdown",
    text,
    [inProse, inCode, inHeading, inUse],
    [
      { name: "prose", find: `Intro ${inProse} text.`, replace: "Intro.", expect: true },
      { name: "code", find: `pnpm i ${inCode}`, replace: "pnpm install", expect: true },
      { name: "spans", find: `Intro ${inProse} text.\n\n## Setup`, replace: "x", expect: "text-edit/spans-sections" },
      {
        name: "heading-tree",
        find: "Install it.",
        replace: "Install it.\n\n# Appendix",
        expect: "text-edit/heading-tree",
      },
      { name: "fence", find: `pnpm i ${inCode}\n\`\`\``, replace: "pnpm i", expect: "text-edit/fence" },
      { name: "ambiguous", find: inUse, replace: "now", expect: "text-edit/ambiguous" },
      { name: "no-match", find: `${inUse}!`, replace: "y", expect: "text-edit/no-match" },
    ],
  );
});

test("loading and running the text lane writes nothing to stdout, the MCP protocol's stream", () => {
  const entry = pathToFileURL(resolve(import.meta.dirname, "../src/domain/text-edit/index.ts")).href;
  const script = [
    `const { applyTextEdit } = await import(${JSON.stringify(entry)});`,
    'applyTextEdit({ notation: "wardley", path: "m.owm", text: "component A [0.5, 0.5]\\nA -> B\\n", find: "A [", replace: "C [" });',
    'applyTextEdit({ notation: "event-storming", path: "b.storm", text: "event A [0, 0]\\n", find: "A", replace: "B" });',
    'applyTextEdit({ notation: "markdown", path: "d.md", text: "# A\\n\\ntext\\n", find: "text", replace: "more" });',
  ].join("\n");
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
});
