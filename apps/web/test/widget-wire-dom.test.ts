/**
 * The App handshake tail (shell.ts wireApp) in both modes: the Live Host's
 * tool input needs its repo and the widget never listens to the tool result,
 * as before; designIQ local's input is {path, root?} and the open result's
 * `_meta` may bind the root id (ADR 0010, design notes "Widget changes" 2).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import type { WidgetChrome } from "../src/mcp-app/chrome/contracts.ts";
import type { ModelInput, StateCard } from "../src/mcp-app/core/lifecycle.ts";
// the "@/" alias the chrome's modules import through
import { closeDom } from "./renderer-dom.ts";

after(closeDom);

const ROOT = "models@1a2b3c4d";

interface FakeWiredApp {
  ontoolinput?: (params: { arguments?: Record<string, unknown> }) => void;
  ontoolresult?: (result: { _meta?: Record<string, unknown>; isError?: boolean }) => void;
  connect(): Promise<void>;
}

async function wire(local: boolean) {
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
  wireApp(app as never, {
    chrome,
    hasLoaded: () => true,
    onToolArgs: async (args) => void inputs.push(args),
    ...(local ? { local: true, onOpened: async (repo: string) => void opened.push(repo) } : {}),
  });
  return { app, status, states, inputs, opened };
}

test("Live Host: an input without repo is the no-repo card; the tool result is not listened to", async () => {
  const w = await wire(false);
  w.app.ontoolinput?.({ arguments: { path: "processes/a.bpmn" } });
  assert.deepEqual(w.status, ["Missing tool input (repo)"]);
  assert.deepEqual(w.states, [{ kind: "no-repo" }]);
  const args = { repo: "acme/models", id: "a" };
  w.app.ontoolinput?.({ arguments: args });
  assert.equal(w.inputs[0], args);
  assert.equal(w.app.ontoolresult, undefined);
});

test("local: {path, root} opens without a repo; a missing path is the no-input card; the open result binds the root id", async () => {
  const w = await wire(true);
  w.app.ontoolinput?.({ arguments: { path: "maps/tea.owm", root: "/work/models", repo: "spoofed" } });
  assert.deepEqual(w.inputs, [{ path: "maps/tea.owm", root: "/work/models" }]);
  w.app.ontoolinput?.({ arguments: { root: "/work/models" } });
  assert.deepEqual(w.status, ["Missing tool input (path)"]);
  assert.deepEqual(w.states, [{ kind: "no-input" }]);
  w.app.ontoolresult?.({ _meta: { "designiq/repo": ROOT } });
  w.app.ontoolresult?.({ _meta: {} });
  w.app.ontoolresult?.({ _meta: { "designiq/repo": "x@00000000" }, isError: true });
  assert.deepEqual(w.opened, [ROOT]);
});
