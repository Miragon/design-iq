/**
 * The SPA's Decision checks panel (src/components/decision-checks-panel.tsx) on a decision the engine does not
 * evaluate (@designiq/decisions/feel-size: a cell of more than 2,000 FEEL tokens), rendered with React under jsdom
 * (test/component-dom.ts): the stored test cases are said not to run, in the engine's words, instead of a verdict,
 * and Run on a scenario shows the same sentence instead of throwing out of the panel.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { DecisionChecksPanel } = await import("../src/components/decision-checks-panel.tsx");

const settle = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
globalThis.scrollTo = () => {};

const words = Array.from({ length: 2_001 }, () => "w").join(" ");
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Definitions_d" name="D" namespace="http://example.org/d">
  <decision id="d" name="D">
    <decisionTable id="DT_d" hitPolicy="FIRST">
      <input id="Input_0" label="c0">
        <inputExpression id="IE_0" typeRef="string"><text>x</text></inputExpression>
      </input>
      <output id="Output_1" name="o" typeRef="string" />
      <rule id="Rule_0">
        <inputEntry id="e1"><text>${words}</text></inputEntry>
        <outputEntry id="e2"><text>"r0"</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>`;
const TESTS = "cases:\n  - name: one\n    given: { x: a }\n  - name: two\n    given: { x: b }\n";
const REFUSED =
  "decision 'd' is not evaluated: rule 'Rule_0', column 'c0' holds 2,001 FEEL tokens, over the bound of 2,000";

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost/");
  if (url.pathname === "/api/repos/acme/models/content" && url.searchParams.get("path") === "processes/d.tests.yaml") {
    const body = { repo: "acme/models", path: "processes/d.tests.yaml", content: TESTS, xml: TESTS, baseVersion: "v1" };
    return new Response(JSON.stringify(body), { status: 200 });
  }
  return new Response(JSON.stringify({ error: `no ${url.pathname}` }), { status: 404 });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const textOf = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ");

test("a decision the engine does not evaluate: its cases are said not to run, and Run says why instead of throwing", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const panel = createElement(DecisionChecksPanel, {
    repo: "acme/models",
    xml: XML,
    docPath: "processes/d.dmn",
    onClose: () => {},
  });
  flushSync(() => root.render(createElement(QueryClientProvider, { client }, panel)));
  await settle();
  try {
    assert.match(textOf(host), /not run/, "the cases' badge");
    assert.ok(textOf(host).includes(`2 test cases not run: ${REFUSED}`), textOf(host));
    assert.doesNotMatch(textOf(host), /\d+\/\d+ pass/, "no verdict on cases that did not run");

    const run = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Run");
    assert.ok(run, "the scenario's Run");
    flushSync(() => run.click());
    await settle(20);
    const said = [...host.querySelectorAll("p")].map((p) => textOf(p));
    assert.ok(said.includes(REFUSED), `the refusal under the scenario: ${JSON.stringify(said)}`);
  } finally {
    root.unmount();
    client.clear();
    host.remove();
  }
});

test("Run's refusal is a status line, and it goes once an edit makes the decision one the engine evaluates (#576 review 2)", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const render = (xml: string): void =>
    flushSync(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(DecisionChecksPanel, {
            repo: "acme/models",
            xml,
            docPath: "processes/d.dmn",
            onClose: () => {},
          }),
        ),
      ),
    );
  render(XML);
  await settle();
  try {
    const run = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Run");
    assert.ok(run, "the scenario's Run");
    flushSync(() => run.click());
    await settle(20);
    const line = [...host.querySelectorAll("p")].find((p) => textOf(p) === REFUSED);
    assert.ok(line, "the refusal under the scenario");
    assert.equal(line.getAttribute("role"), "status");
    // the long cell made a short one: the decision is evaluated, the refusal of the last Run no longer holds
    render(XML.replace(words, '"a"'));
    await settle();
    assert.ok(!textOf(host).includes(REFUSED), `the refusal is gone: ${textOf(host)}`);
  } finally {
    root.unmount();
    client.clear();
    host.remove();
  }
});
