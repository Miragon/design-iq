/**
 * The widget bundles this app builds against the widget list the MCP servers
 * serve them from (@designiq/mcp-kit/widgets): the Live Host's seven
 * (WIDGET_FILES) and designIQ local's one (LOCAL_WIDGET). A server finds a bundle by its
 * file name in dist/, and a bundle it does not find is no tool, not an error:
 * a renamed bundle or a renderer missing from either list would drop a tool
 * with a green build. scripts/build-widgets.ts runs the builds when imported,
 * so its list of builds is read from its source; the configs themselves come
 * from vite.widget.config.ts, whose rename plugin runs against a scratch dir.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";

import { LOCAL_WIDGET, MIRAGON_WIDGET_NOTATIONS, WIDGET_FILES } from "@designiq/mcp-kit/widgets";
import type { Plugin, UserConfig } from "vite";

import { MIRAGON_RENDERERS } from "../src/notations/miragon/index.ts";
import type { MiragonRendererSpec } from "../src/notations/miragon/spec.ts";

/** the build factories, loaded by URL: like every *.config.ts the file stays
 *  outside the type-checked program (tsconfig include, eslint ignores) */
const { localWidgetConfig, miragonWidgetConfig, widgetConfig } = (await import(
  new URL("../vite.widget.config.ts", import.meta.url).href
)) as {
  widgetConfig: (htmlFile: string) => UserConfig;
  miragonWidgetConfig: (spec: MiragonRendererSpec) => UserConfig;
  localWidgetConfig: () => UserConfig;
};

test("the Miragon renderers are the Miragon widgets, in the same order", () => {
  assert.deepEqual(
    MIRAGON_RENDERERS.map((spec) => spec.id),
    [...MIRAGON_WIDGET_NOTATIONS],
  );
});

/** the builds scripts/build-widgets.ts runs, in its order, from its source */
function widgetBuilds(): UserConfig[] {
  const source = readFileSync(new URL("../scripts/build-widgets.ts", import.meta.url), "utf8");
  const list = /const configs = \[([^\]]*)\];/.exec(source)?.[1];
  assert.ok(list, "scripts/build-widgets.ts lists its builds in `const configs = [...]`");
  return list
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      const bespoke = /^widgetConfig\("([^"]+)"\)$/.exec(entry)?.[1];
      if (bespoke) return [widgetConfig(bespoke)];
      if (entry === "...MIRAGON_RENDERERS.map(miragonWidgetConfig)") return MIRAGON_RENDERERS.map(miragonWidgetConfig);
      if (entry === "localWidgetConfig()") return [localWidgetConfig()];
      assert.fail(`scripts/build-widgets.ts builds something this test does not know: ${entry}`);
    });
}

/** a config's plugin options, nested arrays flattened */
const pluginsOf = (option: unknown): unknown[] => (Array.isArray(option) ? option.flatMap(pluginsOf) : [option]);

/** the HTML file a build leaves in dist/: its input's name, or the name the
 *  rename plugin (emitHtmlAs) gives it, run for real on a scratch dir */
function emittedFile(config: UserConfig): string {
  const input = config.build?.rollupOptions?.input;
  assert.equal(typeof input, "string");
  const template = basename(input as string);
  const rename = pluginsOf(config.plugins).find(
    (p): p is Plugin => typeof p === "object" && p !== null && "name" in p && p.name === "designiq:widget-html-name",
  );
  if (!rename) return template;
  const dir = mkdtempSync(join(tmpdir(), "designiq-widget-files-"));
  try {
    writeFileSync(join(dir, template), "");
    const hook = rename.writeBundle;
    const run = typeof hook === "function" ? hook : hook?.handler;
    assert.ok(run, "the rename plugin renames in writeBundle");
    run.call({} as never, { dir } as never, {} as never);
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    return files[0]!;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the bundles the build emits are the Live Host's WIDGET_FILES, in the same order, then designIQ local's one widget", () => {
  assert.deepEqual(widgetBuilds().map(emittedFile), [...WIDGET_FILES, LOCAL_WIDGET.file]);
});
