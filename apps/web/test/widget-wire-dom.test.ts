/**
 * The App handshake tail (shell.ts wireApp) in both modes: the Live Host's
 * tool input needs its repo and the widget never listens to the tool result,
 * as before; designIQ local's input is {path, root?}, and it goes to the open
 * gate (core/open-gate.ts) with what the open result names, the root id of
 * its `_meta` and the modeler id, instead of loading at once (ADR 0010,
 * design notes "Widget changes" 2 and 10).
 */
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { ModelInput, StateCard } from "../src/mcp-app/core/lifecycle.ts";
import type { Opening, OpenResult } from "../src/mcp-app/core/open-gate.ts";
import { manualTimers } from "./fakes.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";

after(closeDom);

const ROOT = "models@1a2b3c4d";
const ID = "mdl-7KQ2ZX4WPA";

interface FakeWiredApp {
  ontoolinput?: (params: { arguments?: Record<string, unknown> }) => void;
  ontoolresult?: (result: { _meta?: Record<string, unknown>; isError?: boolean; content?: unknown[] }) => void;
  connect(): Promise<void>;
}

/** wireApp's no-input timer (8 s) as a mock: a real one would keep the file's process alive 8 s after its last test */
function noInputTimerMocked(t: TestContext): void {
  t.mock.timers.enable({ apis: ["setTimeout"] });
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

async function wire(local: boolean, loaded = true) {
  const { wireApp } = await import("../src/mcp-app/shell.ts");
  const { openGate } = await import("../src/mcp-app/core/open-gate.ts");
  const app: FakeWiredApp = { connect: async () => {} };
  const status: string[] = [];
  const states: Array<StateCard | undefined> = [];
  const chrome = {
    setStatus: (text: string) => void status.push(text),
    showState: (card: StateCard | undefined) => void states.push(card),
    connected: () => {},
  } as unknown as WidgetChrome;
  const inputs: ModelInput[] = [];
  const opens: Opening[] = [];
  const lates: OpenResult[] = [];
  let settle: () => void = () => {};
  let hold = false;
  let refused = 0;
  // designIQ local's own clock (the gate's grace and the 8 s): the Live Host keeps the global one
  const timers = manualTimers();
  const gate = local
    ? openGate({
        timers,
        onOpen: (o) => {
          opens.push(o);
          return hold ? new Promise<void>((r) => (settle = r)) : undefined;
        },
        onLate: (r) => void lates.push(r),
      })
    : undefined;
  wireApp(app as never, {
    chrome,
    hasLoaded: () => loaded,
    onToolArgs: async (args) => void inputs.push(args),
    ...(local ? { local: true, gate, timers, onRefused: () => void refused++ } : {}),
  });
  return {
    app,
    status,
    states,
    inputs,
    opens,
    lates,
    timers,
    refused: () => refused,
    holdOpen: () => void (hold = true),
    settle: () => settle(),
  };
}

test("Live Host: an input without repo is the no-repo card; the tool result is not listened to", async (t) => {
  noInputTimerMocked(t);
  const w = await wire(false);
  w.app.ontoolinput?.({ arguments: { path: "processes/a.bpmn" } });
  assert.deepEqual(w.status, ["Missing tool input (repo)"]);
  assert.deepEqual(w.states, [{ kind: "no-repo" }]);
  const args = { repo: "acme/models", id: "a" };
  w.app.ontoolinput?.({ arguments: args });
  assert.equal(w.inputs[0], args);
  assert.equal(w.app.ontoolresult, undefined);
});

test("local: {path, root} goes to the gate without a repo; a missing path is the no-input card; the open result names the root id and the modeler id", async () => {
  const w = await wire(true);
  w.app.ontoolinput?.({ arguments: { path: "maps/tea.owm", root: "/work/models", repo: "spoofed" } });
  assert.deepEqual(w.inputs, [], "nothing loads before the open result");
  w.app.ontoolinput?.({ arguments: { root: "/work/models" } });
  assert.deepEqual(w.status, ["Missing tool input (path)"]);
  assert.deepEqual(w.states, [{ kind: "no-input" }]);
  const text = `Opened maps/tea.owm (Wardley Map, 12 lines).\nModeler id: ${ID}. The user can open other models in this modeler.`;
  w.app.ontoolresult?.({ _meta: { "designiq/repo": ROOT }, content: [{ type: "text", text }] });
  assert.deepEqual(w.opens, [
    { input: { path: "maps/tea.owm", root: "/work/models" }, result: { modeler: ID, repo: ROOT } },
  ]);
  assert.deepEqual(w.inputs, [], "the open is the gate's, not onToolArgs'");
  assert.equal(w.refused(), 0);
});

test("local: an input no longer loads at once; the no-input card waits while the gate holds and shows once it settles with nothing", async () => {
  const w = await wire(true, false);
  w.holdOpen();
  w.app.ontoolinput?.({ arguments: { path: "maps/tea.owm" } });
  assert.deepEqual(w.inputs, []);
  assert.deepEqual(w.opens, [], "the input waits for the result");
  w.timers.advance(5000);
  assert.deepEqual(w.opens, [{ input: { path: "maps/tea.owm" } }], "no result within 5 s: the input opens alone");
  w.timers.advance(3000);
  assert.deepEqual(w.states, [], "8 s, but the open still holds: no card");
  w.settle();
  await flush();
  assert.deepEqual(w.states, [{ kind: "no-input" }], "the open settled with nothing loaded: the card at once");
  assert.deepEqual(w.status, ["No tool input received. Ask the assistant to open the model again."]);

  // settled before 8 s with nothing: the card comes at 8 s, as before
  const early = await wire(true, false);
  early.app.ontoolresult?.({ content: [{ type: "text", text: `Modeler id: ${ID}. Note.` }] });
  assert.equal(early.opens.length, 1, "a result with an id opens at once");
  await flush();
  early.timers.advance(7999);
  assert.deepEqual(early.states, []);
  early.timers.advance(1);
  assert.deepEqual(early.states, [{ kind: "no-input" }]);
});

test("local: a refused open stops the load and shows why; a later input loads nothing", async () => {
  const w = await wire(true);
  // the input arrives first (ext-apps sends it before the result): the gate holds it
  w.app.ontoolinput?.({ arguments: { path: "processes/order-to-cash.bpmn" } });
  const reason = "Refused: processes/order-to-cash.bpmn is not a Wardley map (.owm .wmap).";
  w.app.ontoolresult?.({
    _meta: { "designiq/repo": "x@00000000" },
    isError: true,
    content: [{ type: "text", text: reason }],
  });
  assert.equal(w.refused(), 1, "the lifecycle drops the load");
  assert.deepEqual(w.states, [{ kind: "open-refused", error: reason }]);
  w.timers.advance(5000);
  w.app.ontoolinput?.({ arguments: { path: "processes/order-to-cash.bpmn" } });
  assert.deepEqual(w.opens, [], "the gate opens nothing after the refusal, not even once the grace is over");
  assert.deepEqual(w.inputs, [], "no load after the refusal");
  w.timers.advance(8000);
  assert.deepEqual(w.states, [{ kind: "open-refused", error: reason }], "no no-input card over the refusal");
});

test("no tool input within 8 s: the no-input card, with a status line that is true in each mode", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const live = await wire(false, false);
  const local = await wire(true, false);
  t.mock.timers.tick(8000);
  local.timers.advance(8000);
  assert.deepEqual(live.states, [{ kind: "no-input" }]);
  assert.deepEqual(live.status, ["No tool input received — open this connector in claude.ai or Claude Desktop."]);
  assert.deepEqual(local.states, [{ kind: "no-input" }]);
  assert.deepEqual(local.status, ["No tool input received. Ask the assistant to open the model again."]);
});
