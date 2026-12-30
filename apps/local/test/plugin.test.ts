/**
 * The Claude Code plugin design-iq-local (apps/local/plugin, docs/local-designiq-design.md#distribution):
 * its manifest follows the package's version, its .mcp.json starts this package's major
 * in the plugin kind, its hook runs the guard on the tools the design lists, and its one
 * skill names the prerequisite, the tools and the rule.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";

const PLUGIN = fileURLToPath(new URL("../plugin/", import.meta.url));
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(PLUGIN, path), "utf8"));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
  private?: boolean;
};
const manifest = readJson(".claude-plugin/plugin.json") as {
  name: string;
  version: string;
  description: string;
  license: string;
  author: { name: string };
};
const mcp = readJson(".mcp.json") as { mcpServers: Record<string, { command: string; args: string[] }> };
const hooks = readJson("hooks/hooks.json") as {
  hooks: Record<string, { matcher: string; hooks: { type: string; command: string; timeout?: number }[] }[]>;
};

test("plugin.json: design-iq-local by Miragon, MIT, at the version of @miragon/design-iq-local", () => {
  assert.equal(manifest.name, "design-iq-local");
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.license, "MIT");
  assert.equal(manifest.author.name, "Miragon");
  assert.ok(manifest.description.length > 0);
});

test("the package and the plugin are at the release's version: release-please raises both with designIQ's", () => {
  const root = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  const released = (JSON.parse(root(".release-please-manifest.json")) as Record<string, string>)["."];
  assert.equal(pkg.version, released);
  assert.equal(manifest.version, released);
  assert.equal(pkg.private, true, "private until publish-npm.yml names it");
  const config = JSON.parse(root("release-please-config.json")) as {
    packages: Record<string, { "extra-files": { type: string; path: string; jsonpath?: string }[] }>;
  };
  for (const path of ["apps/local/package.json", "apps/local/plugin/.claude-plugin/plugin.json"]) {
    assert.ok(
      config.packages["."]?.["extra-files"].some(
        (f) => f.type === "json" && f.path === path && f.jsonpath === "$.version",
      ),
      `release-please-config.json lists ${path}`,
    );
  }
});

test("the skill and the README name this package's major on lines release-please raises", () => {
  const major = pkg.version.split(".")[0];
  const files = {
    "apps/local/plugin/skills/designiq-local/SKILL.md": join(PLUGIN, "skills/designiq-local/SKILL.md"),
    "apps/local/README.md": fileURLToPath(new URL("../README.md", import.meta.url)),
  };
  const config = readFileSync(new URL("../../../release-please-config.json", import.meta.url), "utf8");
  for (const [repoPath, file] of Object.entries(files)) {
    assert.ok(config.includes(`"path": "${repoPath}"`), `release-please-config.json lists ${repoPath}`);
    const pins = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.includes(`${pkg.name}@`) || /`@\d+`/.test(line));
    assert.ok(pins.length > 0, repoPath);
    for (const line of pins) {
      assert.match(line, /<!-- x-release-please-major -->$/, `${repoPath}: ${line}`);
      for (const m of line.matchAll(/@(\d+)\b/g)) assert.equal(m[1], major, `${repoPath}: ${line}`);
    }
  }
});

test(".mcp.json starts the server designiq-local with npx, this package's major, in the plugin kind", () => {
  assert.deepEqual(Object.keys(mcp.mcpServers), ["designiq-local"]);
  const server = mcp.mcpServers["designiq-local"]!;
  const major = pkg.version.split(".")[0];
  assert.equal(server.command, "npx");
  assert.deepEqual(server.args, ["-y", `${pkg.name}@${major}`, "--kind", "plugin"]);
});

test("the longest tool name stays within Claude Code's 128 characters", () => {
  const longest = Math.max(...MCP_APP_WIDGETS.map((w) => w.tool.length), "init_content_repo".length);
  const prefix = `mcp__plugin_${manifest.name}_${Object.keys(mcp.mcpServers)[0]}__`;
  assert.ok(prefix.length + longest <= 128, `${prefix.length + longest} characters`);
});

test("hooks.json runs the guard before Read, Edit, Write, NotebookEdit, Grep, Bash, Monitor and ReadMcpResourceTool", () => {
  assert.deepEqual(Object.keys(hooks.hooks), ["PreToolUse"]);
  const entries = hooks.hooks.PreToolUse!;
  assert.equal(entries.length, 1);
  const entry = entries[0]!;
  // letters and "|" only: Claude Code compares such a matcher as exact names, not as a regular expression
  assert.match(entry.matcher, /^[A-Za-z|]+$/);
  const tools = entry.matcher.split("|");
  const guarded = [
    "Read",
    "Edit",
    "MultiEdit",
    "Write",
    "NotebookEdit",
    "Grep",
    "Bash",
    "Monitor",
    "ReadMcpResourceTool",
  ];
  for (const tool of guarded) {
    assert.ok(tools.includes(tool), `the matcher names ${tool}`);
  }
  assert.ok(!tools.includes("Glob"), "Glob lists names and stays unguarded");
  assert.equal(entry.hooks.length, 1);
  const hook = entry.hooks[0]!;
  assert.equal(hook.type, "command");
  assert.equal(hook.command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"');
  assert.ok(existsSync(join(PLUGIN, "hooks", "guard.mjs")));
  assert.ok(hook.timeout !== undefined && hook.timeout <= 30, "a timeout well below Claude Code's default of 600 s");
});

test("no top-level bin/ (Chat and Cowork refuse a plugin with one), and only the parts the design names", () => {
  assert.deepEqual(readdirSync(PLUGIN).sort(), [".claude-plugin", ".mcp.json", "hooks", "skills"]);
  assert.deepEqual(readdirSync(join(PLUGIN, "hooks")).sort(), ["guard.mjs", "hooks.json"]);
});

test("one skill, named by its folder, with the prerequisite, the tools and the rule", () => {
  const skills = readdirSync(join(PLUGIN, "skills"));
  assert.equal(skills.length, 1);
  const name = skills[0]!;
  const text = readFileSync(join(PLUGIN, "skills", name, "SKILL.md"), "utf8");
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  assert.match(front, new RegExp(`^name: ${name}$`, "m"));
  assert.match(front, /^description: \S.{40,}$/m);
  assert.match(text, /Node 20/);
  assert.match(text, /npx/);
  const prefix = `mcp__plugin_${manifest.name}_${Object.keys(mcp.mcpServers)[0]}__`;
  assert.ok(text.includes(prefix), `the skill spells the tools' full names (${prefix})`);
  const tools = [
    "list_models",
    "get_outline",
    "validate",
    "create_model",
    "import_model",
    "edit_text",
    "edit_model",
    "layout_model",
    "withdraw_dry_run",
    "describe_operations",
    "simulate_decision",
    "analyze_decision",
    "run_decision_tests",
    "use_folder",
    "whereami",
    "init_content_repo",
    ...MCP_APP_WIDGETS.map((w) => w.tool),
  ];
  for (const tool of tools) assert.ok(text.includes(`\`${tool}`), `the skill names ${tool}`);
  assert.match(text, /[Nn]ever read, grep, cat, head, diff or print/);
  assert.match(text, /--sanitize/);
});

/** the text below `heading`, up to the next heading */
function section(text: string, heading: string, file: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `${file}: has "${heading}"`);
  const rest = text.slice(start + heading.length + 2);
  const end = rest.search(/^#{1,3} /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** the gaps the skill lists for Claude and the design's list it repeats */
function gapLists(): Record<"skill" | "design", string> {
  const skill = readFileSync(join(PLUGIN, "skills/designiq-local/SKILL.md"), "utf8");
  const design = readFileSync(new URL("../../../docs/local-designiq-design.md", import.meta.url), "utf8");
  return {
    skill: section(skill, "## What the guard does not cover", "SKILL.md"),
    design: section(design, "### What nothing covers", "local-designiq-design.md"),
  };
}

test("the gaps the skill and the design list name Claude Code's own Edit check, which answers before the guard runs", () => {
  for (const [name, list] of Object.entries(gapLists())) {
    // the skill spells it without backticks: there a backticked snake_case word names a tool (server.test.ts)
    assert.match(list, /\bold_string\b/, `${name}: names the Edit whose old_string is missing or not unique`);
    assert.match(list, /before the (guard|hook)/, `${name}: says that Claude Code answers before the guard runs`);
  }
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes("local-designiq-design.md#what-nothing-covers"), "the README points to the list");
});

test("the gaps the skill and the design list name what the guard's recursive reader rule cannot see", () => {
  for (const [name, list] of Object.entries(gapLists())) {
    // a path the command makes and reads at once does not exist when the hook looks
    for (const made of ["remote URL", "ln -s", "mv", "git worktree add", "git checkout-index --prefix"]) {
      assert.ok(list.includes(made), `${name}: names ${made}`);
    }
    assert.match(list, /git ls-files \| cpio -o/, `${name}: names read from a program other than find`);
    assert.match(list, /jar.*rclone/s, `${name}: programs the guard does not know`);
    assert.match(list, /bare repository/, `${name}: a clone of a bare repository`);
    assert.match(list, /three folder levels/, `${name}: the bounded look below a folder`);
  }
});

test("the gaps the skill and the design list name the searches that print names only, an oracle like the Edit check", () => {
  for (const [name, list] of Object.entries(gapLists())) {
    for (const search of ["files_with_matches", "rg -l", "grep -rl", "git grep -l"]) {
      assert.ok(list.includes(search), `${name}: names ${search}`);
    }
    assert.match(
      list,
      /names only[^]*get_outline`?\s+with\s+view\s+`find`/,
      `${name}: points to get_outline's find view`,
    );
  }
});
