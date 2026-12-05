/**
 * Symlink guard for the filesystem paths of a workspace: lexical path checks
 * are blind to symlinks — a previously created folder could be replaced by a
 * link pointing outside, and a write would then land through it.
 *
 * assertRealInsideWorkspace guards the scaffolding writes: canonicalize the
 * nearest EXISTING ancestor (that is where the write physically lands) and
 * require it to stay inside the canonical workspace (realInsideRefusal,
 * @designiq/notations/content). Was a verbatim private copy in scaffold.ts and
 * decision-tests.ts; the wire-visible error code stays per caller.
 *
 * modelFileRefusal, the guard of every read and write of a model file, lives
 * in @designiq/notations/content beside it.
 */
import { AppError } from "@designiq/http-kit";
import { realInsideRefusal } from "@designiq/notations/content";

export function assertRealInsideWorkspace(
  target: string,
  workspace: string,
  what: string,
  code: "scaffold/outside-processes-root" | "decision-tests/outside-workspace",
): void {
  const refusal = realInsideRefusal(target, workspace);
  if (refusal !== undefined) {
    throw new AppError(code, `${what} ${refusal} (symlink)`, { status: 400, expose: true });
  }
}
