/**
 * A content repo scanned on Windows (review M15): a model's path stays
 * repo-relative and "/"-separated, so its id is its file stem. Built with
 * node:path's join, the path read `processes\order.bpmn` there and the id
 * `processes\order`, and every reference, filter and folder check that reads
 * "/" missed it. Run through test/win32.ts, which gives this package
 * Windows' path module over the Linux file system; on Windows itself the scan runs
 * in this process, on Windows' own path module and file system.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { cliRoot } from "../cli.ts";
import { loadContentConfig, scanModels } from "../content.ts";
import { tempDir } from "./temp-dir.ts";
import { runAsWindows } from "./win32.ts";

const PACKAGE = resolve(import.meta.dirname, "..");

function repo(models: string, files: string[]): string {
  const root = tempDir("designiq-win-repo-");
  writeFileSync(join(root, "designiq.yml"), `models: ${models}\n`);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "<definitions/>");
  }
  return root;
}

type Scan = {
  root: string;
  models: Array<{ id: string; path: string; notation: string }>;
  duplicates: Array<{ path: string; kept: string }>;
};

/** the scan the CLIs make (cliRoot, loadContentConfig, scanModels), as on Windows */
async function scanAsWindows(root: string): Promise<Scan> {
  if (process.platform === "win32") {
    // the real thing: runAsWindows's shims turn "\\" into "/" for a Linux file system, which Windows has not
    const scanned = cliRoot(["--root", root]);
    const config = loadContentConfig(scanned);
    assert.ok(config, "the content config");
    return { root: scanned, ...(await scanModels(scanned, config)) };
  }
  const script = join(tempDir("designiq-win-scan-"), "scan.mjs");
  writeFileSync(
    script,
    `import { cliRoot } from ${JSON.stringify(pathToFileURL(join(PACKAGE, "cli.ts")).href)};
import { loadContentConfig, scanModels } from ${JSON.stringify(pathToFileURL(join(PACKAGE, "content.ts")).href)};
const root = cliRoot(["--root", process.argv[2]]);
const scan = await scanModels(root, loadContentConfig(root));
console.log(JSON.stringify({ root, ...scan }));
`,
  );
  const run = runAsWindows([script, root], root);
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as Scan;
}

test("on Windows a model's path is '/'-separated and its id its file stem", async () => {
  const root = repo("processes", ["processes/order.bpmn", "processes/sub/invoice.bpmn", "processes/rules/credit.dmn"]);
  const scan = await scanAsWindows(root);
  // the shims make no drive letter; Windows itself does
  assert.match(scan.root, process.platform === "win32" ? /^[A-Za-z]:\\/ : /^\\/, "the scan ran with Windows paths");
  assert.deepEqual(
    scan.models.map((m) => [m.id, m.path, m.notation]),
    [
      ["order", "processes/order.bpmn", "bpmn"],
      ["credit", "processes/rules/credit.dmn", "dmn"],
      ["invoice", "processes/sub/invoice.bpmn", "bpmn"],
    ],
  );
});

test("on Windows a models folder at the root leaves node_modules and dot folders out", async () => {
  const root = repo(".", [
    "order.bpmn",
    "docs/guide.md",
    "node_modules/some-package/README.md",
    ".git/description.md",
    ".github/ISSUE_TEMPLATE/todo.md",
  ]);
  assert.deepEqual(
    (await scanAsWindows(root)).models.map((m) => m.path),
    ["docs/guide.md", "order.bpmn"],
  );
});

test("on Windows a second file of a stem is a duplicate named by its '/' path", async () => {
  const root = repo("processes", ["processes/a/order.bpmn", "processes/b/order.bpmn"]);
  assert.deepEqual((await scanAsWindows(root)).duplicates, [
    { path: "processes/b/order.bpmn", notation: "bpmn", id: "order", kept: "processes/a/order.bpmn" },
  ]);
});
