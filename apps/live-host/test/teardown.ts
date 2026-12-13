/**
 * The one after hook that closes what a test opens around the processes it spawns (a Live
 * Host, the stub provider), in the order that leaves nothing running: the live sessions and
 * sockets first (a session left open reconnects on a timer and holds the test file's
 * process), then every child process, killed and its exit awaited, the directories last.
 *
 * node:test runs a test's after hooks in the order they were added and skips the rest once
 * one throws. A removal in a hook of its own, added before the kill, could meet a host that
 * still writes into its data directory (a host told to stop goes on after its sockets ended:
 * live.db and the instance lock close last, and instance.json is written there), throw
 * ENOTEMPTY and skip the kill and the sessions' destroy: the host went on running after the
 * test file's process, and a session kept that process until the exit guard ended the run
 * (test/restart-rejoin.test.ts, #558). Here a step that throws stops no other step, and the
 * hook throws the first such error once every step ran, so the test still fails with it.
 */
import type { ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";

/** a live session or group, a socket: what the hook destroys first */
interface Destroyable {
  destroy(): unknown;
}

export interface Teardown {
  /** destroyed first; returns it */
  session<T extends Destroyable>(session: T): T;
  /** killed (SIGKILL) once the sessions are destroyed, its exit awaited; returns it */
  child<T extends ChildProcess>(child: T): T;
  /** `step` once every child has exited, in the order added with the directories */
  last(step: () => void): void;
  /** removed once every child has exited, in the order added; returns the path */
  dir(path: string): string;
}

/** the teardown of a test: one after hook, added now */
export function teardown(t: { after(fn: () => unknown): void }): Teardown {
  const sessions: Destroyable[] = [];
  const children: ChildProcess[] = [];
  const steps: Array<() => void> = [];
  t.after(async () => {
    const errors: unknown[] = [];
    const attempt = (step: () => unknown): void => {
      try {
        step();
      } catch (e) {
        errors.push(e);
      }
    };
    for (const session of sessions) attempt(() => session.destroy());
    for (const child of children) attempt(() => child.kill("SIGKILL"));
    await Promise.all(children.map(exitOf));
    for (const step of steps) attempt(step);
    if (errors.length > 0) throw errors[0];
  });
  return {
    session: (session) => {
      sessions.push(session);
      return session;
    },
    child: (child) => {
      children.push(child);
      return child;
    },
    last: (step) => void steps.push(step),
    dir: (path) => {
      steps.push(() => rmSync(path, { recursive: true, force: true }));
      return path;
    },
  };
}

/** the child's exit code once it has exited (null: a signal ended it), also when it already has
 *  or never started */
export function exitOf(child: ChildProcess): Promise<number | null> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode);
  }
  return new Promise((resolve) => child.once("exit", resolve));
}
