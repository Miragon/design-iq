/**
 * The licence notices of the npm packages the server bundles (scripts/notices.ts, which
 * build-mcpb.ts builds with): noticePlugin puts each package's licence files into the
 * bundle as a legal comment, which esbuild writes once per file at its end and leaves the
 * code as it is; missingNotices finds a package a bundle carries without its notice and one
 * without a licence file that WITHOUT_LICENCE_FILE does not name, and says which names there
 * are stale. Built here with esbuild on a temp folder with two packages, one with a LICENSE and
 * a NOTICE, one without either; the .mcpb's own files are test/mcpb-smoke.test.ts's.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { build, type Plugin } from "esbuild";

import {
  legalComment,
  missingNotices,
  type NoticeCheck,
  noticeOf,
  noticePlugin,
  packageRootOf,
  withNotice,
} from "../scripts/notices.ts";
import { tempDir } from "./temp-dir.ts";

const LICENSE = "MIT License\r\n\r\nCopyright (c) 2026 A Licensed Author   \r\n\r\nPermission is granted.\r\n";
const NOTICE = "licensed derives from older code. See its notice below:\n\n    Copyright 2013 An Earlier Author\n";

/** a folder with an entry that imports `licensed` (two modules, a LICENSE and a NOTICE) and `@scope/bare` (no licence file) */
function project(): string {
  const dir = tempDir("designiq-notices-");
  const files: Record<string, string> = {
    "main.js": 'import { a } from "licensed";\nimport { b } from "@scope/bare";\nconsole.log(a, b);\n',
    "node_modules/licensed/package.json": JSON.stringify({ name: "licensed", version: "1.0.0", license: "MIT" }),
    "node_modules/licensed/LICENSE": LICENSE,
    "node_modules/licensed/NOTICE": NOTICE,
    "node_modules/licensed/index.js": '#!/usr/bin/env node\nexport { c as a } from "./other.js";\n',
    "node_modules/licensed/other.js": '\uFEFF"use strict";\nexport const c = 1;\n',
    "node_modules/@scope/bare/package.json": JSON.stringify({ name: "@scope/bare", version: "2.0.0", license: "MIT" }),
    "node_modules/@scope/bare/index.js": "export const b = 2;\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

interface Bundle {
  readonly text: string;
  /** missingNotices on this bundle, with `exempt` as WITHOUT_LICENCE_FILE */
  readonly check: (exempt: ReadonlyMap<string, string>) => NoticeCheck;
}

/** the entry bundled as build-mcpb.ts bundles the server: legal comments at the end of the file, a metafile */
async function bundle(dir: string, plugins: Plugin[]): Promise<Bundle> {
  const result = await build({
    absWorkingDir: dir,
    entryPoints: { main: "main.js" },
    outdir: "out",
    bundle: true,
    platform: "node",
    format: "cjs",
    legalComments: "eof",
    metafile: true,
    write: false,
    logLevel: "silent",
    plugins,
  });
  const text = result.outputFiles[0]!.text;
  return {
    text,
    check: (exempt) =>
      missingNotices(
        result.metafile,
        () => text,
        (input) => resolve(dir, input),
        exempt,
      ),
  };
}

const EXEMPT = new Map([["@scope/bare", "MIT, no licence file (the test's)"]]);

test("packageRootOf: the folder below the last node_modules, a scope's two, either separator", () => {
  assert.equal(
    packageRootOf("/r/node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/core/util.js"),
    "/r/node_modules/.pnpm/zod@4.6.7/node_modules/zod",
  );
  assert.equal(packageRootOf("/r/node_modules/@miragon/bpmn-cli/dist/index.js"), "/r/node_modules/@miragon/bpmn-cli");
  assert.equal(packageRootOf("C:\\r\\node_modules\\@scope\\pkg\\index.js"), "C:\\r\\node_modules\\@scope\\pkg");
  assert.equal(packageRootOf("/r/packages/model-engines/src/value-chain/layout.ts"), undefined);
});

test("legalComment: one /*! comment, trailing blanks trimmed, a star-slash in the text broken", () => {
  assert.equal(legalComment(["a  ", "", "b */ c"]), "/*!\n * a\n *\n * b *\\/ c\n */");
});

test("withNotice: the notice before the code, after a hashbang line, a byte order mark dropped", () => {
  assert.equal(withNotice("#!/usr/bin/env node\ncode;\n", "/*! n */"), "#!/usr/bin/env node\n/*! n */\ncode;\n");
  assert.equal(withNotice("\uFEFFcode;", "/*! n */"), "/*! n */\ncode;");
  assert.equal(withNotice("code;", "/*! n */"), "/*! n */\ncode;");
});

test("noticeOf: name, version and licence, then the LICENSE and the NOTICE; none without a licence file", () => {
  const dir = project();
  const notice = noticeOf(join(dir, "node_modules/licensed"));
  assert.ok(notice, "licensed has a notice");
  assert.deepEqual(notice.files, ["LICENSE", "NOTICE"], "the LICENSE first");
  assert.equal(
    notice.comment,
    legalComment([
      "licensed 1.0.0 (MIT)",
      "",
      "LICENSE:",
      "",
      "MIT License",
      "",
      "Copyright (c) 2026 A Licensed Author",
      "",
      "Permission is granted.",
      "",
      "NOTICE:",
      "",
      "licensed derives from older code. See its notice below:",
      "",
      "    Copyright 2013 An Earlier Author",
    ]),
  );
  assert.equal(noticeOf(join(dir, "node_modules/@scope/bare")), undefined, "no licence file, no notice");
});

test("noticePlugin: the bundle carries the notice once, and the same code as without it", async () => {
  const dir = project();
  const withPlugin = (await bundle(dir, [noticePlugin])).text;
  const without = (await bundle(dir, [])).text;
  for (const line of ["Copyright (c) 2026 A Licensed Author", "Copyright 2013 An Earlier Author"]) {
    assert.equal(withPlugin.split(line).length - 1, 1, `${line}: once, though two modules of the package carry it`);
    assert.ok(!without.includes(line), `${line}: not without the plugin`);
  }
  const code = (text: string): string => text.slice(0, text.indexOf("/*!")).trimEnd();
  assert.ok(withPlugin.indexOf("/*!") > 0, "the notice after the code");
  assert.equal(code(withPlugin), without.trimEnd(), "the code as without the plugin");
});

test("missingNotices: nothing missing with the plugin; the notice missing without it", async () => {
  const dir = project();
  assert.deepEqual((await bundle(dir, [noticePlugin])).check(EXEMPT), {
    problems: [],
    stale: [],
    carried: ["licensed 1.0.0"],
    without: ["@scope/bare 2.0.0"],
  });
  assert.deepEqual((await bundle(dir, [])).check(EXEMPT).problems, [
    "out/main.js bundles licensed 1.0.0 without its LICENSE and NOTICE (noticePlugin)",
  ]);
});

test("missingNotices: a package without a licence file needs its name in the list; a stale name there is said", async () => {
  const { check } = await bundle(project(), [noticePlugin]);
  assert.deepEqual(check(new Map()).problems, [
    "out/main.js bundles @scope/bare, whose package ships no licence file: name it in WITHOUT_LICENCE_FILE " +
      "(scripts/notices.ts) or keep it out",
  ]);
  const listed = check(new Map([...EXEMPT, ["licensed", "stale"], ["gone", "stale"]]));
  assert.deepEqual(listed.problems, [], "a stale name stops nothing");
  assert.deepEqual(listed.stale, [
    "licensed ships a licence file now: take it out of WITHOUT_LICENCE_FILE (scripts/notices.ts)",
    "no server file bundles gone: take it out of WITHOUT_LICENCE_FILE (scripts/notices.ts)",
  ]);
});
