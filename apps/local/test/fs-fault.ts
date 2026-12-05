/**
 * A node:fs or node:fs/promises function that fails the way Windows makes it fail
 * (EPERM, EACCES, EBUSY while another program holds a file; EISDIR for a hard link
 * on FAT), for the code under test too: the builtin's ESM bindings are synced
 * (syncBuiltinESMExports), so a module that imported the function by name calls the
 * stand-in. The tests of the Windows behaviour inject the platform as well, so they
 * run on Linux and macOS; test/windows-fs.test.ts does the same on a real Windows
 * file system.
 */
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";

/** an error as node:fs gives one */
export function errno(code: string, syscall = "open"): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: operation refused, ${syscall}`), { code, syscall });
}

export interface Fault {
  /** how often the function was called */
  readonly calls: () => number;
  /** the arguments of each call */
  readonly args: () => unknown[][];
  restore(): void;
}

/**
 * `module[name]` fails with the errno `fail(n, args)` names for its nth call (1-based);
 * undefined runs the real function. `promises`: the function returns a promise
 * (node:fs/promises), so a failure is a rejection.
 */
export function fault<M extends object>(
  module: M,
  name: keyof M & string,
  fail: (n: number, args: unknown[]) => string | undefined,
  { promises = false }: { promises?: boolean } = {},
): Fault {
  const original = module[name] as unknown as (...args: unknown[]) => unknown;
  const seen: unknown[][] = [];
  const spy = mock.method(
    module,
    name as never,
    function (this: unknown, ...args: unknown[]) {
      seen.push(args);
      const code = fail(seen.length, args);
      if (code !== undefined) {
        const e = errno(code, name.replace(/Sync$/, ""));
        if (promises) return Promise.reject(e);
        throw e;
      }
      return original.apply(this, args);
    } as never,
  );
  syncBuiltinESMExports();
  return {
    calls: () => seen.length,
    args: () => seen,
    restore() {
      (spy as unknown as { mock: { restore(): void } }).mock.restore();
      syncBuiltinESMExports();
    },
  };
}
