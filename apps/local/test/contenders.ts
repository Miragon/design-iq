/**
 * Forking contenders (contender.ts) and talking to them: `start` forks n of them
 * and waits until each has said `ready`; `round` sends each its task at once and
 * collects one report per contender.
 */
import { type ChildProcess, fork } from "node:child_process";

import type { Report, Task } from "./contender.ts";

export interface Contenders {
  round(tasks: readonly Task[]): Promise<Report[]>;
  stop(): void;
}

function next(child: ChildProcess): Promise<Report> {
  return new Promise((resolve, reject) => {
    const onExit = (code: number | null): void => reject(new Error(`a contender exited (${code})`));
    child.once("exit", onExit);
    child.once("message", (report: Report) => {
      child.off("exit", onExit);
      resolve(report);
    });
  });
}

export async function startContenders(n: number): Promise<Contenders> {
  const children = Array.from({ length: n }, () =>
    fork(new URL("./contender.ts", import.meta.url), [], { stdio: ["ignore", "ignore", "inherit", "ipc"] }),
  );
  await Promise.all(children.map(next));
  return {
    async round(tasks) {
      const reports = children.map(next);
      tasks.forEach((task, i) => children[i]?.send(task));
      return Promise.all(reports);
    },
    stop() {
      for (const child of children) child.kill();
    },
  };
}
