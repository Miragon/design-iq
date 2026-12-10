/**
 * The one name the user sees (src/domain/names.ts): Miragon Design, in both kinds,
 * wherever a text names the server or the desktop extension to the user or to Claude:
 * the .mcpb manifest's text, the server instructions, the refusals that name the
 * server, the Claude Code plugin's manifest, hook and skill, and the users' page where
 * it tells them what to look for (docs/designiq-local.md). The ids stay as they were,
 * so a reinstall replaces the extension and the tools keep their names. The texts the
 * running server answers (serverInfo.title, whereami, the open hint) are pinned in
 * test/server.test.ts, the guard's reasons in test/guard.test.ts, the built manifest in
 * test/mcpb-smoke.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { MCPB_BUNDLE, writeChecksum } from "../scripts/build-files.ts";
import { KEYWORDS, LONG_DESCRIPTION } from "../scripts/manifest-text.ts";
import { overBudget } from "../src/domain/decision-behaviour.ts";
import { insteadOf } from "../src/domain/edit-lanes.ts";
import { SERVER_NAME, SERVER_TITLE } from "../src/domain/names.ts";
import { importOpenLine } from "../src/mcp/import-tools.ts";
import { INSTRUCTIONS } from "../src/mcp/instructions.ts";
import { tempDir } from "./temp-dir.ts";

const NAME = "Miragon Design";
const OLD = /designIQ local/;
const plugin = (path: string): string => readFileSync(new URL(`../plugin/${path}`, import.meta.url), "utf8");
const repo = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
/** the users' page, its whitespace collapsed, so a sentence is found across its line breaks */
const PAGE = repo("docs/designiq-local.md").replace(/\s+/g, " ");
/** the .mcpb's file, named as the extension is (release-please.yml attaches it under this name) */
const FILE = "miragon-design.mcpb";
/** its name in the releases that carried it before: 5.19.0 and 5.20.0 */
const OLD_FILE = "design-iq-local.mcpb";

test("the name the user sees is Miragon Design; the server's id stays designiq-local", () => {
  assert.equal(SERVER_TITLE, NAME);
  assert.equal(SERVER_NAME, "designiq-local", "the server key: the tools keep their names");
});

test("the extension's long description names the product Miragon Design, and the keywords find it", () => {
  for (const sentence of [
    `${NAME} lets Claude work with the models on your computer: `,
    `${NAME} uses the folder of your session, a recent designIQ folder or a folder you name.`,
    `${NAME} makes no network calls and needs no account, login or git.`,
    `On Windows ${NAME} is a preview: designIQ's CI runs the tools' tests on Windows`,
    `Ask Claude to call whereami to see what ${NAME} sees.`,
  ]) {
    assert.ok(LONG_DESCRIPTION.includes(sentence), `the long description says: ${sentence}`);
  }
  assert.doesNotMatch(LONG_DESCRIPTION, OLD, "no other name for the product");
  assert.match(LONG_DESCRIPTION, /~\/designIQ/, "the designIQ workspace keeps its name");
  for (const k of ["miragon", "designiq"]) assert.ok(KEYWORDS.includes(k), `keyword ${k}`);
});

test("the server instructions and the refusals that name the server say Miragon Design", () => {
  assert.ok(
    INSTRUCTIONS.startsWith(`${NAME} works on a designIQ content repository on this computer: `),
    "the instructions open with the name",
  );
  assert.doesNotMatch(INSTRUCTIONS, OLD);
  // a notation no edit tool changes: with today's registry none, so a registry that changes BPMN only
  assert.equal(
    insteadOf("team-topology", ["bpmn"]),
    `No tool of ${NAME} changes it: a person edits it in its modeler (open_team_topology_modeler).`,
  );
  assert.match(overBudget(3, 900_000), new RegExp(`, more than ${NAME} runs for one change \\(800,000; `));
  assert.equal(
    importOpenLine("plugin", "bpmn"),
    `open_modeler names it; its modeler shows in Claude Desktop with the ${NAME} desktop extension, not in ` +
      "Claude Code.",
  );
  assert.equal(importOpenLine("mcpb", "bpmn"), "open_modeler shows it to the user in the modeler.");
});

test("the Claude Code plugin shows Miragon Design: its displayName and description, its hook, its skill", () => {
  const manifest = JSON.parse(plugin(".claude-plugin/plugin.json")) as {
    name: string;
    displayName: string;
    description: string;
  };
  assert.equal(manifest.displayName, SERVER_TITLE, "the plugin's displayName is the server's title");
  assert.ok(
    manifest.description.startsWith(`${NAME} on the content repository you have open: `),
    "the plugin's description names the product as the .mcpb's does",
  );
  assert.equal(manifest.name, "design-iq-local", "the plugin's id stays");
  const hooks = JSON.parse(plugin("hooks/hooks.json")) as { description: string };
  assert.match(hooks.description, new RegExp(`^${NAME}'s guard: `), "hooks.json's description");
  const skill = plugin("skills/designiq-local/SKILL.md");
  assert.match(skill, /^name: designiq-local$/m, "the skill's id stays");
  assert.match(skill, new RegExp(`^description: .* through the ${NAME} MCP tools `, "m"), "its description");
  assert.match(skill, new RegExp(`^# ${NAME}$`, "m"), "its heading");
  assert.ok(skill.includes(`This plugin starts ${NAME}, an MCP server (\`designiq-local\`)`), "its first line");
  assert.ok(skill.includes(`Claude Desktop with the ${NAME} desktop\nextension`), "where the modelers show");
  assert.doesNotMatch(skill, OLD, "no other name for the server");
});

test("the users' page names the extension as Claude Desktop shows it, where a user looks for it", () => {
  for (const sentence of [
    `In Claude Desktop the extension is called **${NAME}**`,
    `The extension shows up as **${NAME}** in Settings > Extensions.`,
    `In **Settings > Extensions**, open ${NAME} and uninstall it.`,
    `Ask Claude: "Call whereami of ${NAME}."`,
    `Check that ${NAME} is on in Settings > Extensions.`,
    `its first line starts with \`${NAME}\` and the version`,
  ]) {
    assert.ok(PAGE.includes(sentence), `docs/designiq-local.md says: ${sentence}`);
  }
});

test("the .mcpb is miragon-design.mcpb: the file the build writes, its .sha256's line, the one the pages name", () => {
  assert.equal(basename(MCPB_BUNDLE), FILE, "the build's output");
  const file = join(tempDir("designiq-names-"), basename(MCPB_BUNDLE));
  const sha = writeChecksum(file, new Uint8Array([1, 2, 3]));
  assert.equal(readFileSync(`${file}.sha256`, "utf8"), `${sha}  ${FILE}\n`, "shasum -c finds the file by this name");
  for (const link of [`releases/latest/download/${FILE}`, `releases/latest/download/${FILE}.sha256`]) {
    assert.ok(PAGE.includes(link), `docs/designiq-local.md links ${link}`);
  }
  // the releases up to 5.20.0 carry it under its old name, which their .sha256 names: the page says how to check one
  assert.ok(PAGE.includes(`shasum -a 256 -c ${OLD_FILE}.sha256`), "the users' page checks an old download by its name");
  for (const page of ["docs/designiq-local.md", "docs/mcp-integration.md", "apps/local/README.md"]) {
    const text = repo(page);
    const names = [...new Set(text.match(/[\w-]+\.mcpb\b/g))].filter((name) => name !== OLD_FILE);
    assert.deepEqual(names, [FILE], `${page}: no other .mcpb file`);
    for (const paragraph of text.split(/\n\s*\n/).filter((p) => p.includes(OLD_FILE))) {
      assert.ok(paragraph.includes("5.20.0"), `${page}: the old name only for the releases up to 5.20.0: ${paragraph}`);
    }
  }
});
