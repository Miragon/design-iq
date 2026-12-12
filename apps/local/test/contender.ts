/**
 * A second (and third) designIQ process for the cross-process tests, forked with
 * an IPC channel. It loads what it needs, says `ready`, and then runs each task
 * the parent sends the moment it arrives, so two contenders start together:
 *   lock        hold the file lock for `holdMs` (waiting at most `waitMs`) and
 *               report whether anyone else was inside meanwhile
 *   widget-key  load the widget key of `dir` and report its digest (never the key)
 *   save        save `content` over `path` of the content repository `root`
 *   modeler-move  move the modeler `id` of the records folder `dir` to `path` (via open)
 *               and report what it shows then
 */
import { createHash } from "node:crypto";
import { closeSync, openSync, unlinkSync } from "node:fs";

import { withFileLock } from "../src/adapters/fs/lock.ts";
import { fsModelers } from "../src/adapters/fs/modelers.ts";
import { FileContentStore } from "../src/adapters/fs/store.ts";
import { loadWidgetKey } from "../src/adapters/fs/widget-key.ts";

export type Task =
  | { kind: "lock"; round: number; file: string; holdMs: number; waitMs: number }
  | { kind: "widget-key"; round: number; dir: string; version: string }
  | { kind: "save"; round: number; root: string; path: string; content: string; baseVersion: string }
  | { kind: "modeler-move"; round: number; dir: string; id: string; path: string };

export type Report =
  | { kind: "ready" }
  | { kind: "lock"; round: number; won: true; overlap: boolean }
  | { kind: "lock"; round: number; won: false; code: string; message: string }
  | { kind: "widget-key"; round: number; digest: string; source: string }
  | { kind: "save"; round: number; ok: boolean; conflict: boolean; baseVersion?: string; error?: string }
  | { kind: "modeler-move"; round: number; shows?: string };

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

function send(report: Report): void {
  process.send?.(report);
}

async function run(task: Task): Promise<Report> {
  switch (task.kind) {
    case "lock": {
      try {
        const overlap = await withFileLock(
          task.file,
          "processes/order.bpmn",
          async () => {
            // a sentinel only one holder can create: a second one inside sees it
            const inside = `${task.file}.inside`;
            let other = false;
            try {
              closeSync(openSync(inside, "wx"));
            } catch {
              other = true;
            }
            await sleep(task.holdMs);
            if (!other) unlinkSync(inside);
            return other;
          },
          { waitMs: task.waitMs },
        );
        return { kind: "lock", round: task.round, won: true, overlap };
      } catch (e) {
        const err = e as { code?: string; message?: string };
        return { kind: "lock", round: task.round, won: false, code: err.code ?? "", message: err.message ?? "" };
      }
    }
    case "widget-key": {
      const { key, source } = await loadWidgetKey(task.dir, task.version);
      return {
        kind: "widget-key",
        round: task.round,
        digest: createHash("sha256").update(key).digest("hex"),
        source,
      };
    }
    case "save": {
      const store = new FileContentStore();
      try {
        const repo = store.open(task.root);
        const out = await store.save(repo, task.path, { content: task.content, baseVersion: task.baseVersion });
        return {
          kind: "save",
          round: task.round,
          ok: out.ok,
          conflict: !out.ok && "conflict" in out,
          ...(out.ok ? { baseVersion: out.result.baseVersion } : {}),
        };
      } catch (e) {
        const err = e as { code?: string };
        return { kind: "save", round: task.round, ok: false, conflict: false, error: err.code ?? "error" };
      }
    }
    case "modeler-move": {
      const moved = fsModelers(task.dir, () => undefined).moved(task.id, { path: task.path, via: "open" });
      return { kind: "modeler-move", round: task.round, ...(moved ? { shows: moved.shows } : {}) };
    }
  }
}

process.on("message", (task: Task) => {
  void run(task).then(send);
});
process.on("disconnect", () => process.exit(0));
send({ kind: "ready" });
