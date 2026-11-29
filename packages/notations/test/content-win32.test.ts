/**
 * A content repo scanned on Windows (review M15): a model's path stays
 * repo-relative and "/"-separated, so its id is its file stem. Built with
 * node:path's join, the path read `processes\order.bpmn` there and the id
 * `processes\order`, and every reference, filter and folder check that reads
 * "/" missed it. Run through test/win32.ts, which gives this package
 * Windows' path module over the Linux file system.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { runAsWindows } from "./win32.ts";

const PACKAGE = resolve(import.meta.dirname, "..");

function repo(models: string, files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "designiq-win-repo-"));
  writeFileSync(join(root, "designiq.yml"), `models: ${models}\n`);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "<definitions/>");
  }
  return root;
}

/** the scan the CLIs make (cliRoot, loadContentConfig, scanModels), as on Windows */
function scanAsWindows(root: string): {
  root: string;
  models: Array<{ id: string; path: string; notation: string }>;
  duplicates: Array<{ path: string; kept: string }>;
} {
  const script = join(mkdtempSync(join(tmpdir(), "designiq-win-scan-")), "scan.mjs");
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
  return JSON.parse(run.stdout) as ReturnType<typeof scanAsWindows>;
}

test("on Windows a model's path is '/'-separated and its id its file stem", () => {
  const root = repo("processes", ["processes/order.bpmn", "processes/sub/invoice.bpmn", "processes/rules/credit.dmn"]);
  const scan = scanAsWindows(root);
  assert.match(scan.root, /^\\/, "the scan ran with Windows paths");
  assert.deepEqual(
    scan.models.map((m) => [m.id, m.path, m.notation]),
    [
      ["order", "processes/order.bpmn", "bpmn"],
      ["credit", "processes/rules/credit.dmn", "dmn"],
      ["invoice", "processes/sub/invoice.bpmn", "bpmn"],
    ],
  );
});

test("on Windows a models folder at the root leaves node_modules and dot folders out", () => {
  const root = repo(".", [
    "order.bpmn",
    "docs/guide.md",
    "node_modules/some-package/README.md",
    ".git/description.md",
    ".github/ISSUE_TEMPLATE/todo.md",
  ]);
  assert.deepEqual(
    scanAsWindows(root).models.map((m) => m.path),
    ["docs/guide.md", "order.bpmn"],
  );
});

test("on Windows a second file of a stem is a duplicate named by its '/' path", () => {
  const root = repo("processes", ["processes/a/order.bpmn", "processes/b/order.bpmn"]);
  assert.deepEqual(scanAsWindows(root).duplicates, [
    { path: "processes/b/order.bpmn", notation: "bpmn", id: "order", kept: "processes/a/order.bpmn" },
  ]);
});
