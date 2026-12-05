/**
 * The decision-test sidecar on the Live Host: the store the use-case of
 * @designiq/decisions/sidecar reads and writes through, and the entries the
 * /mcp decision tools call.
 *
 *   processes/rabatt.dmn
 *   processes/rabatt.tests.yaml   ← `<stem>.tests.yaml`, next to the model
 *
 * Reads and writes go through the SAME live-document path as the models
 * (content.ts): the sidecar is a `.yaml`, which the notation registry already
 * lists as an editable document — so it syncs, diffs, and ships in the release
 * PR alongside the `.dmn` it belongs to. Nothing here knows about git.
 *
 * The one thing that cannot go through putContent is the FIRST write: a live
 * document must exist on disk before it can be opened. A missing sidecar is
 * therefore created scaffold-style (a guarded direct write into the workspace
 * tree), after which every further save is a normal compare-and-set.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { baseVersionOf } from "@designiq/content-core";
import type { ContentConflictWire } from "@designiq/contracts/live-host";
import * as sidecar from "@designiq/decisions/sidecar";
import type { TestSuite } from "@designiq/decisions/tests";
import { AppError } from "@designiq/http-kit";
import type { DerivedDecision } from "@designiq/notations/derive";

import type { ConnectedRepo } from "../repos/registry.ts";
import { type ContentDeps, getContent, putContent } from "./content.ts";
import { assertRealInsideWorkspace } from "./workspace-paths.ts";

export type DecisionTestsDeps = ContentDeps;

/** the sidecar store of one repository's workspace: the live document, and a
 *  guarded direct write for the first save */
export function liveTestsStore(
  opts: DecisionTestsDeps,
  repo: ConnectedRepo,
): sidecar.DecisionTestsStore<ContentConflictWire> {
  return {
    async read(path) {
      const workspace = await opts.workspaces.ensure(repo);
      // existence first: getContent would 404, and "no tests yet" is a normal state
      if (!existsSync(join(workspace, path))) return undefined;
      const content = await getContent(opts, repo, path);
      return { raw: content.content, baseVersion: content.baseVersion };
    },

    async create(path, text) {
      const workspace = await opts.workspaces.ensure(repo);
      const file = resolve(workspace, path);
      // first write: create it in the workspace tree (a live doc must exist on
      // disk before it can be opened), through the shared scaffolding symlink guard
      assertRealInsideWorkspace(file, workspace, path, "decision-tests/outside-workspace");
      await mkdir(dirname(file), { recursive: true });
      // never through a link at the path, a dangling one included (existsSync said
      // no file): "wx" creates the file itself or fails
      try {
        await writeFile(file, text, { encoding: "utf8", flag: "wx" });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        throw new AppError(
          "decision-tests/not-a-file",
          `${path} exists but is no regular file (a symlink?): the tests are not written through it`,
          { status: 409, expose: true },
        );
      }
      // the token the caller needs for its NEXT save — the file is not open as a
      // live document yet, so it is simply the hash of what we just wrote
      return { baseVersion: baseVersionOf(text) };
    },

    async replace(path, text, baseVersion) {
      const out = await putContent(opts, repo, path, { content: text, baseVersion });
      if (!out.ok) return { ok: false, conflict: out.conflict };
      return { ok: true, baseVersion: out.result.baseVersion };
    },
  };
}

/** run_decision_tests: the stored suite of the decision at `dmnPath`, or the
 *  `suite` passed inline (see runTestsFor of @designiq/decisions/sidecar) */
export function runTestsFor(
  opts: DecisionTestsDeps,
  repo: ConnectedRepo,
  dmnPath: string,
  view: DerivedDecision,
  suite?: TestSuite,
): Promise<sidecar.RunTestsResult> {
  return sidecar.runTestsFor(liveTestsStore(opts, repo), dmnPath, view, suite);
}

/** save_decision_tests (see saveTestsFor of @designiq/decisions/sidecar): its
 *  refusal is an AppError of the same code and message, status 400 */
export async function saveTestsFor(
  opts: DecisionTestsDeps,
  repo: ConnectedRepo,
  dmnPath: string,
  view: DerivedDecision,
  suite: TestSuite,
  opt: { baseVersion?: string; record?: boolean } = {},
): Promise<sidecar.SaveTestsResult | { conflict: ContentConflictWire }> {
  try {
    return await sidecar.saveTestsFor(liveTestsStore(opts, repo), dmnPath, view, suite, opt);
  } catch (e) {
    if (!(e instanceof sidecar.DecisionTestsError)) throw e;
    throw new AppError(e.code, e.message, { status: 400, expose: true });
  }
}
