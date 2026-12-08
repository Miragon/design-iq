/**
 * The change worker (src/worker/change-worker.ts) with two ways to die, for the
 * runner's tests (worker-runner.test.ts): a task on the path crash/exit.cm.json
 * ends the thread with exit code 7, one on crash/throw.cm.json throws out of the
 * thread's message handler with the task's text in the error's message, as a
 * parser quotes its input. The real worker answers every other task.
 */
import { parentPort } from "node:worker_threads";

/** what this fixture reads of a message: the task's path (a gated task's own, an engine task's in its context) */
interface Message {
  task?: { task?: { path?: string; text?: string; ctx?: { path?: string } } };
}

// before the real worker's handler: a crash here keeps the task from it
parentPort?.on("message", (message: Message) => {
  const task = message.task?.task;
  const path = task?.path ?? task?.ctx?.path;
  if (path === "crash/exit.cm.json") process.exit(7);
  if (path === "crash/throw.cm.json") throw new Error(`the worker broke on ${task?.text ?? ""}`);
});

await import("../../../src/worker/change-worker.ts");
