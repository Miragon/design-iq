/**
 * One Mermaid source (workerData) drawn through the app's renderer
 * (lib/mermaid-render.ts) under jsdom (./mermaid-dom.ts), in a thread of its
 * own: a layout that never ends holds the thread it runs on, timers
 * included, so the test that gives a drawing a deadline
 * (mermaid-engine-hostile.test.ts) keeps it on its own thread and ends this
 * one. Says `ready` once mermaid has loaded, then whether the source drew.
 */
import { parentPort, workerData } from "node:worker_threads";

import { loadMermaidUnderJsdom } from "./mermaid-dom.ts";

export type DrawWorkerMessage = { ready: true } | { drawn: true } | { error: string };

const post = (message: DrawWorkerMessage): void => parentPort!.postMessage(message);

const { window } = await loadMermaidUnderJsdom();
const { renderMermaid } = await import("../src/lib/mermaid-render.ts");
post({ ready: true });
const result = await renderMermaid(String(workerData), "layout");
post("svg" in result ? { drawn: true } : { error: result.error.message });
window.close();
