/**
 * The MCP-App decision widget on a table the engine does not evaluate (@designiq/decisions/feel-size: a cell of more
 * than 2,000 FEEL tokens), mounted as the widget mounts it: the assistant's scenario (`open_decision_modeler` with a
 * `scenario`, dmn-main.ts), a stored case's replay (a click on its row, dmn-checks.ts) and Try a scenario's refusal
 * while a value is typed. Each says why the decision is not evaluated, never that no rule matches, and the refusal's
 * line is written once, not on every keystroke (#576 review 2).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { after, test } from "node:test";

import { JSDOM } from "jsdom";

import { closeDom } from "./renderer-dom.ts";
import { idleActions } from "./widget-page.ts";

after(closeDom);
(HTMLCanvasElement.prototype as unknown as { getContext(): null }).getContext = () => null;
const g = globalThis as Record<string, unknown>;
g.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
g.requestAnimationFrame ??= (cb: (t: number) => void) => setTimeout(() => cb(0), 0);
g.cancelAnimationFrame ??= (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// dmn-main.ts boots the widget at import: catch its options instead
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./core/widget" && context.parentURL?.endsWith("/mcp-app/dmn-main.ts")) {
      return {
        url: "data:text/javascript,export function bootWidget(o) { globalThis.__dmnBoot = o; }",
        shortCircuit: true,
      };
    }
    return next(specifier, context);
  },
});

// the skeleton's body without its scripts, read by a parser (jsdom runs none of them)
const skeleton = new JSDOM(readFileSync(new URL("../mcp-app-dmn.html", import.meta.url), "utf8")).window.document;
for (const script of skeleton.querySelectorAll("script")) script.remove();
const body = skeleton.body.innerHTML;
const words = Array.from({ length: 2_001 }, () => "w").join(" ");
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="w" namespace="http://x">
  <decision id="d" name="D">
    <decisionTable id="t" hitPolicy="FIRST">
      <input id="Input_age" label="Age"><inputExpression id="e_age" typeRef="number"><text>age</text></inputExpression></input>
      <output id="Output_o" name="o" typeRef="string" />
      <rule id="R1"><inputEntry id="i1"><text>&gt; 18</text></inputEntry><outputEntry id="o1"><text>"adult"</text></outputEntry></rule>
      <rule id="R2"><inputEntry id="i2"><text>${words}</text></inputEntry><outputEntry id="o2"><text>"b"</text></outputEntry></rule>
    </decisionTable>
  </decision>
</definitions>`;
const REFUSED =
  "decision 'd' is not evaluated: rule 'R2', column 'Age' holds 2,001 FEEL tokens, over the bound of 2,000";

/** a host that answers `answers` by tool name, and refuses the rest */
const appOf = (answers: Record<string, unknown> = {}) => ({
  addEventListener() {},
  getHostContext: () => ({ displayMode: "inline", availableDisplayModes: ["inline"] }),
  getHostCapabilities: () => ({ openLinks: {} }),
  requestDisplayMode: async () => ({ mode: "inline" }),
  sendSizeChanged: async () => ({}),
  openLink: async () => ({ isError: false }),
  callServerTool: async ({ name }: { name: string }) =>
    name in answers
      ? { content: [{ type: "text", text: JSON.stringify(answers[name]) }] }
      : { isError: true, content: [{ type: "text", text: name === "run_decision_tests" ? REFUSED : "not here" }] },
});

/** the widget's chrome on `app`, with the toasts it shows */
async function chromeOf(app: ReturnType<typeof appOf>) {
  const { mountChrome } = await import("../src/mcp-app/shell.ts");
  const chrome = mountChrome({
    app: app as never,
    notation: "dmn",
    noun: "decision",
    readonly: false,
    local: false,
    actions: idleActions(),
  });
  const toasts: { tone?: string; title?: string; detail?: string }[] = [];
  const toast = chrome.toast.bind(chrome);
  chrome.toast = ((t: (typeof toasts)[number]) => {
    toasts.push(t);
    return toast(t as never);
  }) as typeof chrome.toast;
  return { chrome, toasts };
}

test("the assistant's scenario on a table the engine does not evaluate: the toast says why, not that no rule matches", async () => {
  document.body.innerHTML = body;
  await import("../src/mcp-app/dmn-main.ts");
  const boot = g.__dmnBoot as {
    engine: (
      canvas: HTMLElement,
      readonly: boolean,
      options: object,
    ) => {
      importText(xml: string): Promise<unknown>;
      destroy(): void;
    };
    extras: (deps: object) => { onDocument(doc: object, input: object): void; destroy(): void };
  };
  assert.ok(boot, "dmn-main.ts booted through the hook");
  const app = appOf();
  const { chrome, toasts } = await chromeOf(app);
  const engine = boot.engine(document.getElementById("canvas")!, false, {});
  const extras = boot.extras({ app, engine, readonly: false, chrome });
  try {
    await engine.importText(XML);
    extras.onDocument({ repo: "acme/models", path: "processes/d.dmn" }, { scenario: { age: 30 } });
    await wait(400);
    const said = toasts.filter((t) => t.title?.startsWith("Scenario from the assistant"));
    assert.equal(said.length, 1, JSON.stringify(toasts));
    assert.doesNotMatch(said[0]!.title!, /match/);
    assert.equal(said[0]!.detail, REFUSED);
    assert.equal(said[0]!.tone, "warning");
  } finally {
    extras.destroy();
    engine.destroy();
  }
});

/** the widget's engine and Checks card on the table, a stored case of it read */
async function mountWidgetChecks() {
  document.body.innerHTML = body;
  const { mountDmnEngine } = await import("../src/mcp-app/engines/dmn.ts");
  const { mountChecks } = await import("../src/mcp-app/dmn-checks.ts");
  const app = appOf({
    get_decision_tests: {
      suite: { cases: [{ name: "an adult", given: { age: 30 }, expect: { o: "adult" } }] },
      baseVersion: "v1",
    },
  });
  const { chrome, toasts } = await chromeOf(app);
  const engine = mountDmnEngine(document.getElementById("canvas")!, false, {
    insets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  });
  const checks = mountChecks({ app: app as never, engine, readonly: false, chrome });
  await engine.importText(XML);
  checks.read({ repo: "acme/models", path: "processes/d.dmn" } as never);
  await wait(200);
  return {
    engine,
    toasts,
    destroy: () => {
      checks.destroy();
      engine.destroy();
    },
  };
}

test("a stored case's replay on a table the engine does not evaluate: a toast says why", async () => {
  const widget = await mountWidgetChecks();
  try {
    const row = document.getElementById("checks-cases")!.querySelector<HTMLElement>(".case");
    assert.ok(row, "the case's row");
    row.click();
    await wait(300);
    const replayed = widget.toasts.find((t) => t.title?.includes("an adult"));
    assert.ok(replayed, `the replay says why: ${JSON.stringify(widget.toasts)}`);
    assert.equal(replayed.detail, REFUSED);
    assert.equal(widget.engine.scenario().result(), undefined, "nothing evaluated");
  } finally {
    widget.destroy();
  }
});

test("Try a scenario on a table the engine does not evaluate: the refusal's line is written once, not for each value typed", async () => {
  const widget = await mountWidgetChecks();
  try {
    await widget.engine.openDecisionTable("d");
    await wait(100);
    const section = document.getElementById("checks-scenario")!;
    const toggle = section.querySelector<HTMLButtonElement>(".sect-row")!;
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    await wait(10);
    const error = section.querySelector<HTMLElement>(".scn-error")!;
    assert.equal(error.textContent, REFUSED);
    const input = section.querySelector<HTMLInputElement>("input.input")!;
    const writes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => writes.push(...records));
    observer.observe(error, { childList: true, characterData: true, subtree: true });
    for (const ch of ["4", "2"]) {
      input.value += ch;
      input.dispatchEvent(new (input.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event("input"));
      await wait(5);
    }
    writes.push(...observer.takeRecords());
    observer.disconnect();
    assert.equal(writes.length, 0, "the refusal's line is not written again for a value typed");
    assert.equal(error.textContent, REFUSED);
  } finally {
    widget.destroy();
  }
});
