/**
 * The decision widget's Checks card (src/mcp-app/dmn-checks.ts) in Chromium: the real chrome
 * (shell.ts mountChrome on the skeleton of mcp-app-dmn.html) and the real dmn-js engine, against
 * a host whose decision tools are @designiq/decisions/sidecar on a test file held in memory, the
 * use-case both servers answer with (designIQ local's and the Live Host's save_decision_tests).
 *
 * "Update to today's result" (the user's guide, N5.6): after a change raised a key account's
 * ceiling to 60,000, the case "Key account above the ceiling goes to a human" fails (expected
 * manual-review by Rule_manual_review, today approve by Rule_key_account). Only a person updates
 * it: the first click shows in words what changes, the second writes the stored suite with that
 * case's expectation removed and `record: true`, so the server records today's result for it
 * (CLAUDE.md hard rule 5). Every other case stays as it was in the file, byte for byte, but one
 * without an expectation, which the save records too and the confirm says so. A file someone else
 * wrote meanwhile ends in the conflict path (reloaded, one more click), a decision that changed
 * since the last run in a second confirm (also when a run behind the open confirm finds it), a
 * held Enter never confirms, a host without the tool says so in its words, and a read-only card
 * offers no update. A card mounted again on the same aside (designIQ local's one widget mounts a
 * DMN modeler again after another notation) starts clean: the last card left no sections, verdict,
 * foot or handler behind.
 */
import "../../src/mcp-app/dmn-styles.css";

import { analyzeDecision } from "@designiq/decisions/analyze";
import { type DecisionTestsStore, runTestsFor, saveTestsFor, storedTestsResult } from "@designiq/decisions/sidecar";
import { parseTestSuite, type TestCase } from "@designiq/decisions/tests";
import { deriveDecision } from "@designiq/notations/derive";
import { extractModelGraph } from "@designiq/notations/extract";
import { afterEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import credit from "../../../../process-documentation/processes/credit-limit-check.dmn?raw";
import creditTests from "../../../../process-documentation/processes/credit-limit-check.tests.yaml?raw";
import skeleton from "../../mcp-app-dmn.html?raw";
import type { ToastSpec } from "../../src/mcp-app/core/lifecycle.ts";
import { mountChecks } from "../../src/mcp-app/dmn-checks.ts";
import { mountDmnEngine } from "../../src/mcp-app/engines/dmn.ts";
import { mountChrome } from "../../src/mcp-app/shell.ts";

const CASE_MS = 60_000;
const REPO = "content@0000";
const DMN = "processes/credit-limit-check.dmn";
const TESTS = "processes/credit-limit-check.tests.yaml";
const RAISED_CASE = "Key account above the ceiling goes to a human";
/** the change of the guide: a key account's ceiling at 60,000 turns the fifth case red */
const RAISED = credit.replace("&lt;= 50000", "&lt;= 60000");
/** the same change, and a key account's own rule now sends it to a human too */
const KEY_TO_REVIEW = RAISED.replace(
  '<outputEntry id="LiteralExpression_key"><text>"approve"</text>',
  '<outputEntry id="LiteralExpression_key"><text>"manual-review"</text>',
);
const UPDATE = "Update to today's result";
const CONFIRM = "Update test case";
/** the example's cases and one more without an expectation, at the end */
const PENDING_CASE = "A tiny order from a standard customer";
const WITH_PENDING = `${creditTests.trimEnd()}

  - name: ${PENDING_CASE}
    given: { customerSegment: standard, orderValue: 200, overdueInvoices: 0 }
`;
const NO_UPDATE = `“${RAISED_CASE}” needs no update now: today's result meets its expectation.`;
const CHANGED = "Today's result changed meanwhile. Check it and confirm again.";

interface Call {
  name: string;
  arguments: Record<string, unknown>;
}

/** the conflict a store answers on a stale version, in the wire shape both servers use */
interface Conflict {
  path: string;
  currentContent: string;
  baseVersion: string;
  error: string;
}

/** a host whose decision tools run the sidecar use-case on a test file in memory; `analyze`: it answers
 *  analyze_decision too, with the library's analysis of the decision (the Findings section shows) */
function fakeHost(opts: { decision?: string; missing?: string[]; tests?: string; analyze?: boolean } = {}) {
  const state = { raw: opts.tests ?? creditTests, version: 1, decision: opts.decision ?? RAISED };
  /** runs when a save_decision_tests call arrives, before the server answers it */
  let onSave: (() => void) | undefined;
  const calls: Call[] = [];
  const contexts: string[] = [];
  const token = () => `v${state.version}`;
  const store: DecisionTestsStore<Conflict> = {
    read: async (path) => (path === TESTS ? { raw: state.raw, baseVersion: token() } : undefined),
    create: () => Promise.reject(new Error("the test file exists")),
    async replace(path, text, baseVersion) {
      if (baseVersion !== token()) {
        return { ok: false, conflict: { path, currentContent: state.raw, baseVersion: token(), error: "stale" } };
      }
      state.raw = text;
      state.version++;
      return { ok: true, baseVersion: token() };
    },
  };
  const view = () => {
    const graph = extractModelGraph(DMN, state.decision);
    if (!graph || graph.notation !== "dmn") throw new Error("the decision does not read");
    return deriveDecision(graph);
  };
  async function answer(call: Call): Promise<unknown> {
    const a = call.arguments;
    switch (call.name) {
      case "get_decision_tests":
        return storedTestsResult(store, DMN);
      case "analyze_decision":
        if (!opts.analyze) throw new Error(`Tool ${call.name} not found`);
        return { path: DMN, ...analyzeDecision(view()) };
      case "run_decision_tests":
        return runTestsFor(store, DMN, view());
      case "save_decision_tests": {
        onSave?.();
        const out = await saveTestsFor(
          store,
          DMN,
          view(),
          { cases: a.cases as TestCase[] },
          {
            ...(typeof a.baseVersion === "string" ? { baseVersion: a.baseVersion } : {}),
            ...(typeof a.record === "boolean" ? { record: a.record } : {}),
          },
        );
        if ("conflict" in out) {
          const c = out.conflict;
          return { ok: false, conflict: true, path: c.path, baseVersion: c.baseVersion, message: c.error };
        }
        return { ok: true, ...out };
      }
      default:
        throw new Error(`Tool ${call.name} not found`);
    }
  }
  const text = (value: string) => ({ content: [{ type: "text", text: value }] });
  const app = {
    addEventListener() {},
    getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
    getHostCapabilities: () => ({}),
    requestDisplayMode: async () => ({ mode: "inline" }),
    sendSizeChanged: async () => ({}),
    openLink: async () => ({ isError: false }),
    async updateModelContext(params: { content: Array<{ type: string; text: string }> }) {
      contexts.push(...params.content.map((c) => c.text));
      return {};
    },
    async callServerTool(call: Call) {
      calls.push(call);
      if (opts.missing?.includes(call.name)) return { isError: true, ...text(`Tool ${call.name} not found`) };
      try {
        return text(JSON.stringify(await answer(call)));
      } catch (e) {
        return { isError: true, ...text((e as Error).message) };
      }
    },
  };
  return {
    app,
    calls,
    contexts,
    raw: () => state.raw,
    /** someone else writes the test file */
    write(raw: string) {
      state.raw = raw;
      state.version++;
    },
    /** someone else saves the decision */
    decide(xml: string) {
      state.decision = xml;
    },
    /** something that happens after the card's last run, before the server answers its save */
    beforeSave(run: () => void) {
      onSave = run;
    },
    saves: () => calls.filter((c) => c.name === "save_decision_tests"),
  };
}

const mounted: Array<{ destroy(): void }> = [];
afterEach(() => {
  for (const m of mounted.splice(0)) m.destroy();
});

/** the decision widget's page: the skeleton of mcp-app-dmn.html and the real chrome on `server`'s App */
function mountPage(server: ReturnType<typeof fakeHost>, readonly: boolean) {
  // DOMParser runs no script; the skeleton's own (the widget's boot) are dropped before mounting
  const page = new DOMParser().parseFromString(skeleton, "text/html");
  for (const script of page.querySelectorAll("script")) script.remove();
  const root = document.createElement("div");
  // the widget's frame: #app takes its whole height (chrome.css)
  root.style.cssText = "position: fixed; inset: 0";
  root.append(...page.body.childNodes);
  document.body.append(root);
  const chrome = mountChrome({
    app: server.app as never,
    notation: "dmn",
    noun: "decision",
    readonly,
    actions: {
      save() {},
      reload() {},
      flushNow: async () => {},
      openInDesignIQ() {},
      deepLink: () => false,
      retry() {},
      askAssistant() {},
      state: () => ({ dirty: false, live: false, saving: false, paused: false, inactive: false, editable: !readonly }),
      displayName: () => undefined,
      modelerMenu: () => undefined,
    },
  });
  return { root, chrome };
}

async function mountCard(opts: { readonly?: boolean; missing?: string[]; tests?: string } = {}) {
  const readonly = opts.readonly ?? false;
  const server = fakeHost(opts);
  const { root, chrome } = mountPage(server, readonly);
  const engine = mountDmnEngine(document.getElementById("canvas")!, readonly, { insets: () => chrome.fitInsets() });
  // the document is named and its import landed, as the lifecycle says it: no starting card over the card
  chrome.setDocument({ repo: REPO, path: DMN });
  await engine.importText(RAISED);
  chrome.setSync({ kind: "saved" });
  const toasts: ToastSpec[] = [];
  const announced: string[] = [];
  const checks = mountChecks({
    app: server.app as never,
    engine,
    readonly,
    chrome: {
      ...chrome,
      toast: (t: ToastSpec) => {
        toasts.push(t);
        chrome.toast(t);
      },
      announce: (message: string, assertive?: boolean) => {
        announced.push(message);
        chrome.announce(message, assertive);
      },
    },
  });
  mounted.push({
    destroy() {
      checks.destroy();
      engine.destroy();
      root.remove();
    },
  });
  checks.read({ repo: REPO, path: DMN });
  const toggle = document.getElementById("checks-toggle") as HTMLButtonElement;
  await expect.poll(() => toggle.hidden, { timeout: CASE_MS }).toBe(false);
  toggle.click();
  const cases = () => document.getElementById("checks-cases")!;
  const buttons = () => [...cases().querySelectorAll<HTMLButtonElement>("button")];
  return {
    server,
    toasts,
    announced,
    /** the person's own save of the decision landed (the card runs again, at most every 5 s) */
    saved: () => checks.saved({ repo: REPO, path: DMN }),
    /** the TR toggle's verdict, and the Test cases section's chip */
    verdict: () => document.getElementById("checks-verdict")?.textContent ?? "",
    chip: () => cases().querySelector(".sect-row .sum")?.textContent ?? "",
    offers: () => buttons().filter((b) => b.textContent?.trim() === UPDATE),
    button: (label: string) => buttons().find((b) => b.textContent?.trim() === label),
    confirm: () => cases().querySelector<HTMLElement>('.case-update[role="group"]'),
    focused: () => document.activeElement as HTMLElement | null,
  };
}

/** a test file in its blocks: the head (its comments, `decision:`, `cases:`), then one per case */
const blocks = (yaml: string): string[] => yaml.split(/\n(?= {2}- name: )/);

test(
  "a failing case: the first click shows the expectation and today's result, the second records that case alone",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    expect(w.offers(), "one offer, under the one failing case").toHaveLength(1);
    expect(w.offers()[0]!.closest(".case-update")?.previousElementSibling?.textContent).toContain(RAISED_CASE);
    // a screen reader that lists the buttons tells the offers of several failing cases apart
    expect(w.offers()[0]!.getAttribute("aria-label")).toBe(`${UPDATE}: ${RAISED_CASE}`);

    // the first click writes nothing: it says what changes, and the confirm takes the focus
    w.offers()[0]!.click();
    const box = w.confirm();
    expect(box?.textContent).toContain('Expected "manual-review" from Rule_manual_review (rule 5).');
    expect(box?.textContent).toContain('Today: "approve" from Rule_key_account (rule 3).');
    const confirm = w.button(CONFIRM)!;
    expect(w.focused()).toBe(confirm);
    const described = document.getElementById(confirm.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent, "a screen reader hears the lines with the button").toContain("Today:");
    expect(w.server.saves()).toHaveLength(0);

    // Cancel and Escape close it, nothing written, the focus back on the offer
    w.button("Cancel")!.click();
    expect(w.confirm()).toBeNull();
    expect(w.focused()?.textContent?.trim()).toBe(UPDATE);
    w.focused()!.click();
    w.focused()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(w.confirm()).toBeNull();
    expect(w.focused()?.textContent?.trim()).toBe(UPDATE);
    expect(w.server.saves()).toHaveLength(0);

    const before = w.server.raw();
    w.offers()[0]!.click();
    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.toasts.map((t) => t.title), { timeout: CASE_MS })
      .toContain(`Updated “${RAISED_CASE}” in credit-limit-check.tests.yaml`);

    // the call: the stored suite with that case's expectation removed, record: true, the file's version
    const stored = parseTestSuite(before).cases;
    const at = stored.findIndex((c) => c.name === RAISED_CASE);
    expect(w.server.saves()).toHaveLength(1);
    expect(w.server.saves()[0]!.arguments).toEqual({
      repo: REPO,
      path: DMN,
      cases: stored.map((c, i) => (i === at ? { name: c.name, given: c.given } : c)),
      baseVersion: "v1",
      record: true,
    });
    // the file: that case's expectation is today's result, every other byte as it was
    const after = w.server.raw();
    expect(blocks(after)).toHaveLength(blocks(before).length);
    for (const [i, block] of blocks(before).entries()) {
      if (i !== at + 1) expect(blocks(after)[i], `block ${i}`).toBe(block);
    }
    expect(parseTestSuite(after).cases[at]).toEqual({
      ...stored[at],
      expect: { value: "approve", rules: ["Rule_key_account"] },
    });
    // the model hears one line: the case and its new value, never the YAML
    expect(w.server.contexts).toEqual([
      `User set the test case \`${RAISED_CASE}\` in \`${TESTS}\` to today's result: \`"approve"\`.`,
    ]);
    // the suite runs again: every case passes, nothing left to update, the focus on the case
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("7/7");
    expect(w.offers()).toHaveLength(0);
    expect(w.focused()?.closest(".case")?.textContent).toContain(RAISED_CASE);
  },
);

test(
  "a case without an expectation: the confirm says the save records it too, and only it and the clicked case change",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard({ tests: WITH_PENDING });
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    expect(w.offers(), "a pending case offers nothing: every save records it anyway").toHaveLength(1);
    w.offers()[0]!.click();
    expect(w.confirm()?.textContent).toContain(
      "The save also records today's result for 1 case without an expectation.",
    );

    const before = w.server.raw();
    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.toasts.map((t) => t.title), { timeout: CASE_MS })
      .toContain(`Updated “${RAISED_CASE}” in credit-limit-check.tests.yaml`);
    const stored = parseTestSuite(before).cases;
    const at = stored.findIndex((c) => c.name === RAISED_CASE);
    const pending = stored.findIndex((c) => c.name === PENDING_CASE);
    const after = w.server.raw();
    expect(blocks(after)).toHaveLength(blocks(before).length);
    for (const [i, block] of blocks(before).entries()) {
      if (i !== at + 1 && i !== pending + 1) expect(blocks(after)[i], `block ${i}`).toBe(block);
    }
    expect(parseTestSuite(after).cases).toEqual(
      stored.map((c, i) =>
        i === at
          ? { ...c, expect: { value: "approve", rules: ["Rule_key_account"] } }
          : i === pending
            ? { ...c, expect: { value: "approve", rules: ["Rule_small_order"] } }
            : c,
      ),
    );
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("8/8");
  },
);

test(
  "the model hears the value the save recorded: the decision changed between the card's last run and the save",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.click();
    expect(w.confirm()?.textContent).toContain('Today: "approve" from Rule_key_account (rule 3).');
    // someone's save of the decision lands after the run on the second click, before the server records
    w.server.beforeSave(() => w.server.decide(KEY_TO_REVIEW));
    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.toasts.map((t) => t.title), { timeout: CASE_MS })
      .toContain(`Updated “${RAISED_CASE}” in credit-limit-check.tests.yaml`);
    const after = parseTestSuite(w.server.raw()).cases.find((c) => c.name === RAISED_CASE);
    expect(after?.expect).toEqual({ value: "manual-review", rules: ["Rule_key_account"] });
    expect(w.server.contexts, "the save's answer, not the confirm, says what was written").toEqual([
      `User set the test case \`${RAISED_CASE}\` in \`${TESTS}\` to today's result: \`"manual-review"\`.`,
    ]);
  },
);

test(
  "someone else wrote the test file: the save conflicts, the card reloads it and keeps the confirm for one more click",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.click();
    const theirs = w.server.raw().replace("cases:\n", "cases:\n  # reviewed by Petra\n");
    w.server.write(theirs);

    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.confirm()?.textContent ?? "", { timeout: CASE_MS })
      .toContain("The test file changed meanwhile");
    expect(w.server.saves().map((s) => s.arguments.baseVersion)).toEqual(["v1"]);
    expect(w.server.raw(), "nothing of the stale save landed").toBe(theirs);
    expect(w.toasts).toHaveLength(0);
    expect(w.announced.at(-1)).toMatch(/^The test file changed meanwhile/);
    expect(w.confirm()?.textContent).toContain('Today: "approve" from Rule_key_account (rule 3).');

    // one more click: written on their version, their line kept
    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.toasts.map((t) => t.title), { timeout: CASE_MS })
      .toContain(`Updated “${RAISED_CASE}” in credit-limit-check.tests.yaml`);
    expect(w.server.saves().map((s) => s.arguments.baseVersion)).toEqual(["v1", "v2"]);
    expect(w.server.raw()).toContain("  # reviewed by Petra\n");
    const after = parseTestSuite(w.server.raw()).cases.find((c) => c.name === RAISED_CASE);
    expect(after?.expect).toEqual({ value: "approve", rules: ["Rule_key_account"] });
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("7/7");
  },
);

test(
  "the decision changed after the last run: the confirm shows today's new result and asks again before it writes",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.click();
    // someone saves the decision: a key account now goes to a human by its own rule
    w.server.decide(KEY_TO_REVIEW);
    w.button(CONFIRM)!.click();
    await expect
      .poll(() => w.confirm()?.textContent ?? "", { timeout: CASE_MS })
      .toContain('Today: "manual-review" from Rule_key_account (rule 3).');
    expect(w.confirm()?.textContent).toContain(CHANGED);
    expect(
      w.announced.filter((a) => a.startsWith(CHANGED)),
      "said once",
    ).toHaveLength(1);
    expect(w.server.saves(), "nothing written on what the person did not see").toHaveLength(0);

    w.button(CONFIRM)!.click();
    await expect.poll(() => w.server.saves().length, { timeout: CASE_MS }).toBe(1);
    await expect.poll(() => w.toasts.length, { timeout: CASE_MS }).toBe(1);
    const after = parseTestSuite(w.server.raw()).cases.find((c) => c.name === RAISED_CASE);
    expect(after?.expect).toEqual({ value: "manual-review", rules: ["Rule_key_account"] });
  },
);

test(
  "a run behind an open confirm: new lines are said and asked for again, a case that passes now closes it, said",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.click();
    const confirm = w.button(CONFIRM)!;
    expect(w.focused()).toBe(confirm);

    // the person's own table edit saved the decision: the card runs the suite again behind the confirm
    w.server.decide(KEY_TO_REVIEW);
    w.saved();
    await expect
      .poll(() => w.confirm()?.textContent ?? "", { timeout: CASE_MS })
      .toContain('Today: "manual-review" from Rule_key_account (rule 3).');
    expect(w.confirm()?.textContent, "the change is said beside the new lines").toContain(CHANGED);
    expect(w.announced.find((a) => a.startsWith(CHANGED))).toContain('Today: "manual-review"');
    expect(w.focused()?.textContent?.trim()).toBe(CONFIRM);
    expect(w.server.saves()).toHaveLength(0);

    // the next run finds the case passes: the confirm goes, said, and the focus moves to its row
    w.server.decide(credit);
    w.saved();
    await expect.poll(w.confirm, { timeout: CASE_MS }).toBeNull();
    expect(w.announced).toContain(NO_UPDATE);
    expect(w.focused()?.closest(".case")?.textContent).toContain(RAISED_CASE);
    expect(w.server.saves()).toHaveLength(0);
  },
);

test(
  "the run on the second click finds the case passes now: nothing is written, and the toggle's verdict follows the run",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.click();
    // someone saves the decision back at the 50,000 ceiling: the case passes again
    w.server.decide(credit);
    w.button(CONFIRM)!.click();
    await expect.poll(() => w.announced, { timeout: CASE_MS }).toContain(NO_UPDATE);
    expect(w.confirm()).toBeNull();
    expect(w.server.saves()).toHaveLength(0);
    expect(w.chip()).toBe("7/7 pass");
    expect(w.verdict(), "the verdict lives on the toggle: it says what the section says").toBe("7/7");
    expect(w.focused()?.closest(".case")?.textContent).toContain(RAISED_CASE);
  },
);

test(
  "a held Enter on the offer opens the confirm and never confirms it: the second step is a press of its own",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    w.offers()[0]!.focus();
    // one key held: the first keydown opens the confirm and moves the focus onto it, the repeats land there
    await userEvent.keyboard("{Enter>3}");
    await new Promise((r) => setTimeout(r, 300));
    expect(w.server.saves()).toHaveLength(0);
    expect(w.toasts).toHaveLength(0);
    expect(
      w.server.calls.filter((c) => c.name === "run_decision_tests"),
      "no second click began",
    ).toHaveLength(1);
    expect(w.confirm()).not.toBeNull();
    expect(w.focused()).toBe(w.button(CONFIRM));

    // a press of its own confirms
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => w.toasts.map((t) => t.title), { timeout: CASE_MS })
      .toContain(`Updated “${RAISED_CASE}” in credit-limit-check.tests.yaml`);
    expect(w.server.saves()).toHaveLength(1);
  },
);

test(
  "a run keeps the focus on a control outside the test cases, whatever its data-focus key",
  { timeout: CASE_MS },
  async () => {
    const w = await mountCard();
    await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
    // another card's control with a key that ends in a digit, as the todos card writes them
    const elsewhere = document.createElement("button");
    elsewhere.dataset.focus = "todo-1:chip:3";
    elsewhere.textContent = "Elsewhere";
    document.getElementById("checks")!.append(elsewhere);
    elsewhere.focus();
    // Run, clicked without taking the focus: the card draws its cases twice
    document.getElementById("test-run")!.click();
    await expect.poll(() => w.server.calls.filter((c) => c.name === "run_decision_tests").length).toBe(2);
    await expect.poll(() => document.getElementById("test-run")!.textContent).toBe("Run");
    expect(w.focused()).toBe(elsewhere);
  },
);

test("read-only: a failing case offers no update", { timeout: CASE_MS }, async () => {
  const w = await mountCard({ readonly: true });
  await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
  expect(document.getElementById("checks-cases")?.textContent).toContain(RAISED_CASE);
  expect(w.offers()).toHaveLength(0);
});

test("a host that cannot save test cases: the confirm says so and writes nothing", { timeout: CASE_MS }, async () => {
  const w = await mountCard({ missing: ["save_decision_tests"] });
  await expect.poll(w.verdict, { timeout: CASE_MS }).toBe("1 failing");
  w.offers()[0]!.click();
  w.button(CONFIRM)!.click();
  await expect
    .poll(() => w.confirm()?.textContent ?? "", { timeout: CASE_MS })
    .toContain("This connection cannot save test cases.");
  expect(w.server.raw()).toBe(creditTests);
  expect(w.toasts).toHaveLength(0);
});

test(
  "a card mounted again on the same aside starts clean: no sections, verdict, foot or handler of the last one",
  { timeout: CASE_MS },
  async () => {
    const server = fakeHost({ analyze: true });
    const { root, chrome } = mountPage(server, true);
    mounted.push({ destroy: () => root.remove() });
    const panel = document.getElementById("checks")!;
    const toggle = document.getElementById("checks-toggle") as HTMLButtonElement;
    const verdict = document.getElementById("checks-verdict")!;
    const sections = ["findings", "scenario", "cases"].map((id) => document.getElementById(`checks-${id}`)!);
    // the keydown listeners on the aside, as the panel shell adds and removes them
    const keydowns = new Set<unknown>();
    const add = panel.addEventListener.bind(panel);
    const remove = panel.removeEventListener.bind(panel);
    panel.addEventListener = ((type: string, fn: EventListener, o?: AddEventListenerOptions) => {
      if (type === "keydown") keydowns.add(fn);
      add(type, fn, o);
    }) as typeof panel.addEventListener;
    panel.removeEventListener = ((type: string, fn: EventListener, o?: EventListenerOptions) => {
      if (type === "keydown") keydowns.delete(fn);
      remove(type, fn, o);
    }) as typeof panel.removeEventListener;
    /** a read-only DMN modeler and its card on the page, the decision read and imported */
    const mountOnce = async () => {
      const engine = mountDmnEngine(document.getElementById("canvas")!, true, { insets: () => chrome.fitInsets() });
      chrome.setDocument({ repo: REPO, path: DMN });
      await engine.importText(RAISED);
      const checks = mountChecks({ app: server.app as never, engine, readonly: true, chrome });
      return { engine, checks };
    };

    const first = await mountOnce();
    first.checks.read({ repo: REPO, path: DMN });
    await expect.poll(() => toggle.hidden, { timeout: CASE_MS }).toBe(false);
    toggle.click();
    await expect.poll(() => verdict.textContent, { timeout: CASE_MS }).toBe("1 failing");
    await expect.poll(() => sections[0]!.hidden, { timeout: CASE_MS }).toBe(false);
    expect(sections[0]!.textContent, "fixture: the findings are shown").toContain("Findings");
    expect(panel.querySelectorAll(".panel-foot"), "fixture: the read-only foot").toHaveLength(1);
    first.checks.destroy();
    first.engine.destroy();

    // the aside as the skeleton has it: nothing of the last card's on it
    for (const s of sections) {
      expect(s.hidden, `${s.id}: hidden`).toBe(true);
      expect(s.childElementCount, `${s.id}: empty`).toBe(0);
    }
    expect(verdict.hidden, "no verdict").toBe(true);
    expect(verdict.textContent).toBe("");
    expect(toggle.hidden, "no toggle").toBe(true);
    expect(toggle.getAttribute("aria-label"), "no verdict in the toggle's name").toBeNull();
    expect(panel.hidden, "the card closed").toBe(true);
    expect(panel.querySelectorAll(".panel-foot"), "no foot").toHaveLength(0);
    expect(keydowns.size, "no keydown handler").toBe(0);
    expect(document.getElementById("test-run")!.onclick, "Run does nothing").toBeNull();
    expect(document.getElementById("test-hide")!.onclick, "the close does nothing").toBeNull();

    const second = await mountOnce();
    expect(verdict.hidden, "the new card has no verdict before it read").toBe(true);
    expect(panel.querySelectorAll(".panel-foot"), "one read-only foot").toHaveLength(1);
    expect(keydowns.size, "one keydown handler").toBe(1);
    second.checks.read({ repo: REPO, path: DMN });
    await expect.poll(() => toggle.hidden, { timeout: CASE_MS }).toBe(false);
    toggle.click();
    await expect.poll(() => verdict.textContent, { timeout: CASE_MS }).toBe("1 failing");
    expect(sections[2]!.hidden, "the test cases show again").toBe(false);
    expect(sections[2]!.textContent).toContain(RAISED_CASE);
    document.getElementById("test-hide")!.click();
    expect(panel.hidden, "the new card's close closes it").toBe(true);
    second.checks.destroy();
    second.engine.destroy();
  },
);
