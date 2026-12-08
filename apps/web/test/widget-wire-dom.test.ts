/**
 * The App handshake tail (shell.ts wireApp) in both modes: the Live Host's
 * tool input needs its repo and the widget never listens to the tool result,
 * as before; designIQ local's input is {path, root?} and the open result's
 * `_meta` may bind the root id (ADR 0010, design notes "Widget changes" 2).
 */
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { ModelInput, StateCard } from "../src/mcp-app/core/lifecycle.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";

after(closeDom);

const ROOT = "models@1a2b3c4d";

interface FakeWiredApp {
  ontoolinput?: (params: { arguments?: Record<string, unknown> }) => void;
  ontoolresult?: (result: { _meta?: Record<string, unknown>; isError?: boolean; content?: unknown[] }) => void;
  connect(): Promise<void>;
}

/** wireApp's no-input timer (8 s) as a mock: a real one would keep the file's process alive 8 s after its last test */
function noInputTimerMocked(t: TestContext): void {
  t.mock.timers.enable({ apis: ["setTimeout"] });
}

async function wire(local: boolean, loaded = true) {
  const { wireApp } = await import("../src/mcp-app/shell.ts");
  const app: FakeWiredApp = { connect: async () => {} };
  const status: string[] = [];
  const states: Array<StateCard | undefined> = [];
  const chrome = {
    setStatus: (text: string) => void status.push(text),
    showState: (card: StateCard | undefined) => void states.push(card),
    connected: () => {},
  } as unknown as WidgetChrome;
  const inputs: ModelInput[] = [];
  const opened: string[] = [];
  let refused = 0;
  wireApp(app as never, {
    chrome,
    hasLoaded: () => loaded,
    onToolArgs: async (args) => void inputs.push(args),
    ...(local
      ? {
          local: true,
          onOpened: async (repo: string) => void opened.push(repo),
          onRefused: () => void refused++,
        }
      : {}),
  });
  return { app, status, states, inputs, opened, refused: () => refused };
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

test("local: {path, root} opens without a repo; a missing path is the no-input card; the open result binds the root id", async (t) => {
  noInputTimerMocked(t);
  const w = await wire(true);
  w.app.ontoolinput?.({ arguments: { path: "maps/tea.owm", root: "/work/models", repo: "spoofed" } });
  assert.deepEqual(w.inputs, [{ path: "maps/tea.owm", root: "/work/models" }]);
  w.app.ontoolinput?.({ arguments: { root: "/work/models" } });
  assert.deepEqual(w.status, ["Missing tool input (path)"]);
  assert.deepEqual(w.states, [{ kind: "no-input" }]);
  w.app.ontoolresult?.({ _meta: { "designiq/repo": ROOT } });
  w.app.ontoolresult?.({ _meta: {} });
  assert.deepEqual(w.opened, [ROOT]);
  assert.equal(w.refused(), 0);
});

test("local: a refused open stops the load and shows why; a later input loads nothing", async (t) => {
  noInputTimerMocked(t);
  const w = await wire(true);
  // the input arrives first (ext-apps sends it before the result): its load is under way
  w.app.ontoolinput?.({ arguments: { path: "processes/order-to-cash.bpmn" } });
  const reason = "Refused: processes/order-to-cash.bpmn is not a Wardley map (.owm .wmap).";
  w.app.ontoolresult?.({
    _meta: { "designiq/repo": "x@00000000" },
    isError: true,
    content: [{ type: "text", text: reason }],
  });
  assert.equal(w.refused(), 1, "the lifecycle drops the load");
  assert.deepEqual(w.opened, [], "a refused result binds no root");
  assert.deepEqual(w.states, [{ kind: "open-refused", error: reason }]);
  w.app.ontoolinput?.({ arguments: { path: "processes/order-to-cash.bpmn" } });
  assert.equal(w.inputs.length, 1, "no load after the refusal");
});

test("no tool input within 8 s: the no-input card, with a status line that is true in each mode", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const live = await wire(false, false);
  const local = await wire(true, false);
  t.mock.timers.tick(8000);
  assert.deepEqual(live.states, [{ kind: "no-input" }]);
  assert.deepEqual(live.status, ["No tool input received — open this connector in claude.ai or Claude Desktop."]);
  assert.deepEqual(local.states, [{ kind: "no-input" }]);
  assert.deepEqual(local.status, ["No tool input received. Ask the assistant to open the model again."]);
});
