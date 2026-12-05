/**
 * The plugin's guard hook, spawned as Claude Code spawns it (docs/local-designiq-design.md#guard-hook):
 * Claude's own tools are denied on the model files of a content repository and allowed
 * everywhere else. A failure names the fixture, the tool and the call, never a reason:
 * the reasons are checked for the fixtures' canaries instead.
 */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { contentRepo, fixture, type GuardRun, hookInput, MODEL_FILES, runGuard } from "./guard-harness.ts";
import { tempDir } from "./temp-dir.ts";

const repo = contentRepo();
const root = repo.root;
const outside = fixture("designiq-guard-outside-", {
  "order.bpmn": "<bpmn:definitions/>\n",
  "notes.md": "# Notes\n",
  "sub/landscape.owm": "title Tea\n",
});

/** denied, with a reason that names designIQ and carries none of the fixture's text */
function denied(r: GuardRun, what: string, canaries: readonly string[] = repo.canaries): void {
  assert.ok(r.denied, `${what}: denied`);
  assert.ok(r.reason.includes("designIQ"), `${what}: the reason names designIQ`);
  const out = r.stdout + r.stderr;
  assert.ok(!canaries.some((c) => out.includes(c)), `${what}: no file text in the guard's output`);
}

/** no decision: exit 0 and nothing on stdout, so Claude Code's own permission flow decides */
function allowed(r: GuardRun, what: string): void {
  assert.ok(r.code === 0 && !r.denied && r.stdout.trim() === "", `${what}: no decision`);
}

const at = (path: string) => join(root, ...path.split("/"));
const call = (tool: string, input: Record<string, unknown>, cwd = root, env?: Record<string, string | undefined>) =>
  runGuard(hookInput(tool, input, cwd), { env });
const bash = (command: string, cwd = root, env?: Record<string, string | undefined>) =>
  call("Bash", { command, description: "test" }, cwd, env);

test("Read, Edit, MultiEdit, Write, NotebookEdit and a content Grep on a model file of every notation are denied", () => {
  for (const path of MODEL_FILES) {
    const file = at(path);
    denied(call("Read", { file_path: file }), `standard repo: Read ${path}`);
    denied(call("Edit", { file_path: file, old_string: "a", new_string: "b" }), `standard repo: Edit ${path}`);
    denied(call("MultiEdit", { file_path: file, edits: [] }), `standard repo: MultiEdit ${path}`);
    denied(call("Write", { file_path: file, content: "x" }), `standard repo: Write ${path}`);
    denied(call("NotebookEdit", { notebook_path: file, new_source: "x" }), `standard repo: NotebookEdit ${path}`);
    denied(call("Grep", { pattern: "a", path: file, output_mode: "content" }), `standard repo: Grep content ${path}`);
    denied(call("Grep", { pattern: "a", path: file, output_mode: "count" }), `standard repo: Grep count ${path}`);
  }
});

test("a deny reason points to the designIQ local tools for the notation it names", () => {
  const reason = (path: string) => call("Read", { file_path: at(path) }).reason;
  assert.ok(reason("processes/order.bpmn").includes("edit_model"), "standard repo: Read order.bpmn names edit_model");
  assert.ok(
    reason("processes/landscape.owm").includes("edit_text"),
    "standard repo: Read landscape.owm names edit_text",
  );
  assert.ok(reason("processes/pricing.dmn").includes("run_decision_tests"), "standard repo: Read pricing.dmn");
  assert.ok(reason("processes/teams.tt").includes("open_team_topology_modeler"), "standard repo: Read teams.tt");
  assert.ok(reason("processes/pricing.tests.yaml").includes("run_decision_tests"), "standard repo: Read tests.yaml");
  const write = call("Write", { file_path: at("processes/new.bpmn"), content: "x" });
  denied(write, "standard repo: Write a new processes/new.bpmn");
  assert.ok(write.reason.includes("create_model"), "standard repo: Write a new model names create_model");
});

test('a deny reason names the notation with "a" or "an" as it is spoken: an Event Storming model, a BPMN 2.0 model', () => {
  const article = {
    "processes/order-to-cash.storm": "an Event Storming model",
    "processes/order.bpmn": "a BPMN 2.0 model",
  };
  for (const [path, phrase] of Object.entries(article)) {
    assert.ok(call("Read", { file_path: at(path) }).reason.includes(`it is ${phrase} `), `standard repo: Read ${path}`);
    assert.ok(bash(`cat ${path}`).reason.includes(`, ${phrase} in`), `standard repo: Bash cat ${path}`);
  }
  for (const path of MODEL_FILES) {
    for (const r of [call("Read", { file_path: at(path) }), bash(`cat ${path}`)]) {
      assert.doesNotMatch(r.reason, /\ba [AEIOU]/, `standard repo: ${path}: no "a" before a vowel`);
    }
  }
});

test("Markdown: Edit is allowed, a Write over an existing document and an unranged Read over 16 KB are not", () => {
  allowed(call("Edit", { file_path: at("processes/big.md"), old_string: "a", new_string: "b" }), "Edit big.md");
  allowed(call("MultiEdit", { file_path: at("processes/notes.md"), edits: [] }), "MultiEdit notes.md");
  allowed(call("Read", { file_path: at("processes/notes.md") }), "Read notes.md (small)");
  denied(call("Read", { file_path: at("processes/big.md") }), "Read big.md without a range");
  allowed(call("Read", { file_path: at("processes/big.md"), offset: 1, limit: 40 }), "Read big.md with a range");
  allowed(call("Read", { file_path: at("processes/big.md"), limit: 40 }), "Read big.md with a limit");
  denied(call("Write", { file_path: at("processes/notes.md"), content: "# New\n" }), "Write over notes.md");
  allowed(call("Write", { file_path: at("processes/fresh.md"), content: "# Fresh\n" }), "Write a new fresh.md");
  denied(call("NotebookEdit", { notebook_path: at("processes/notes.md"), new_source: "x" }), "NotebookEdit notes.md");
  denied(call("Grep", { pattern: "a", path: at("processes/notes.md"), output_mode: "content" }), "Grep notes.md");
  denied(bash("cat processes/notes.md"), "Bash cat notes.md");
});

test("files that are no model file stay allowed, in the repository and outside any", () => {
  const files = [
    "README.md",
    "order.bpmn",
    "src/app.ts",
    "docs/guide.md",
    "designiq.yml",
    "processes/README.txt",
    "processes/orphan.tests.yaml",
    "processes/.drafts/hidden.bpmn",
    "processes/node_modules/dep/readme.md",
  ];
  for (const path of files) {
    allowed(call("Read", { file_path: at(path) }), `standard repo: Read ${path}`);
    allowed(call("Edit", { file_path: at(path), old_string: "a", new_string: "b" }), `standard repo: Edit ${path}`);
    allowed(call("Write", { file_path: at(path), content: "x" }), `standard repo: Write ${path}`);
    allowed(call("Grep", { pattern: "a", path: at(path), output_mode: "content" }), `standard repo: Grep ${path}`);
  }
  for (const path of ["order.bpmn", "notes.md", "sub/landscape.owm"]) {
    const file = join(outside.root, ...path.split("/"));
    allowed(call("Read", { file_path: file }, outside.root), `no repo: Read ${path}`);
    allowed(call("Write", { file_path: file, content: "x" }, outside.root), `no repo: Write ${path}`);
    allowed(call("Grep", { pattern: "a", path: file, output_mode: "content" }, outside.root), `no repo: Grep ${path}`);
    allowed(bash(`cat ${path}`, outside.root), `no repo: Bash cat ${path}`);
  }
});

test("a Grep in content or count mode over the models folder, the repository or a folder above is denied", () => {
  for (const mode of ["content", "count"]) {
    for (const path of [at("processes"), at("processes/sub"), root, dirname(root)]) {
      denied(call("Grep", { pattern: "a", path, output_mode: mode }), `standard repo: Grep ${mode} ${path}`);
    }
    denied(call("Grep", { pattern: "a", output_mode: mode }), `standard repo: Grep ${mode} without a path`);
  }
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "*.md" }), "glob *.md");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "*.json" }), "glob *.json");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "**/*" }), "glob **/*");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "!*.bpmn" }), "glob !*.bpmn");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "*.{ts,bpmn}" }), "glob *.{ts,bpmn}");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", type: "md" }), "type md");
  denied(call("Grep", { pattern: "a", path: root, output_mode: "content", type: "yaml" }), "type yaml");
});

test("a Grep that lists names, leaves out the model extensions or searches elsewhere is allowed", () => {
  allowed(call("Grep", { pattern: "a", path: at("processes") }), "Grep without output_mode (files_with_matches)");
  allowed(call("Grep", { pattern: "a", path: root, output_mode: "files_with_matches" }), "files_with_matches");
  allowed(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "*.ts" }), "glob *.ts");
  allowed(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "*.{ts,tsx}" }), "glob *.{ts,tsx}");
  allowed(call("Grep", { pattern: "a", path: root, output_mode: "content", glob: "src/**/*.ts" }), "glob src/**/*.ts");
  allowed(call("Grep", { pattern: "a", path: root, output_mode: "content", type: "ts" }), "type ts");
  allowed(call("Grep", { pattern: "a", path: at("src"), output_mode: "content" }), "Grep src");
  allowed(call("Grep", { pattern: "a", path: at("docs"), output_mode: "count" }), "Grep docs");
});

test("Bash commands that name a model file or the models folder are denied", () => {
  const commands = [
    "head -n 1 processes/order.bpmn",
    'cat "processes/landscape.owm"',
    "cat ./processes/sub/nested.bpmn | wc -l",
    "cd processes && cat order-to-cash.storm",
    "ls processes",
    "tar czf /tmp/models.tgz processes/",
    "cat processes/*.bpmn",
    "cat **/*.bpmn",
    "cat processes/{order,landscape}.*",
    "cat < processes/order.bpmn",
    "sed -n 1,5p processes/wall.board",
    "cp processes/pricing.dmn /tmp/pricing.txt",
    "cat processes/pricing.tests.yaml",
    "FOO=1 sudo -E cat processes/teams2.ttm.json",
    "if [ -f x ]; then cat processes/domains.cm.json; fi",
    `python3 -c "print(open('processes/order.bpmn').read())"`,
    `node -e "require('fs').readFileSync('processes/chain.vc.json')"`,
    "bash -c 'head processes/teams.tt'",
    'echo "$(cat processes/landscape2.wmap)"',
    "grep -rn Order .",
    "grep -R Order",
    "rg Order",
    "rg -n Order -g '*.md'",
    "rg Order processes",
  ];
  for (const command of commands) denied(bash(command), `standard repo: Bash ${command}`);
  denied(bash(`cat ${at("processes/chain.vc.json")}`, outside.root), "standard repo: Bash cat with an absolute path");
  denied(bash("cat ../processes/order.bpmn", at("src")), "standard repo: Bash from a subfolder");
});

test("Bash commands that name no model file stay allowed", () => {
  const commands = [
    "ls",
    "ls -la src",
    "cat README.md",
    "cat src/app.ts",
    "cat order.bpmn",
    "cat processes/README.txt",
    "echo hello",
    "pnpm test",
    "rg Order src",
    "rg -l Order",
    "rg Order -g '*.ts'",
    "rg Order -t ts",
    "grep -rn Order src",
    "grep -rn --include='*.ts' Order .",
    "grep Order README.md",
    "find src -name '*.ts'",
    'node -e "console.log(1)"',
  ];
  for (const command of commands) allowed(bash(command), `standard repo: Bash ${command}`);
});

test("a here-document is data, unless a shell or an interpreter runs it", () => {
  const data = {
    "a commit message": `git commit -m "$(cat <<'EOF'\nUpdate processes/order.bpmn\n\nCo-Authored-By: someone\nEOF\n)"`,
    "a pull request body": `gh pr create --title "x" --body "$(cat <<'EOF'\nChanged processes/order.bpmn\nEOF\n)"`,
    "a file written from one": "cat > notes.txt <<-EOF\n\tsee processes/order.bpmn\n\tEOF",
  };
  for (const [name, command] of Object.entries(data)) allowed(bash(command), `standard repo: here-document, ${name}`);
  const code = {
    "python reads it": "python3 - <<'EOF'\nprint(open('processes/order.bpmn').read())\nEOF",
    "a shell runs it": "bash <<'EOF'\ncat processes/order.bpmn\nEOF",
    "it is written to a model file": "cat <<EOF > processes/order.bpmn\nx\nEOF",
    "a command follows it": "cat <<'EOF'\nbody\nEOF\ncat processes/order.bpmn",
  };
  for (const [name, command] of Object.entries(code)) denied(bash(command), `standard repo: here-document, ${name}`);
});

test("git: patch- and blob-printing subcommands are denied unless they print names or leave the models out", () => {
  const deniedCommands = [
    "git diff",
    "git diff HEAD~1",
    "git --no-pager diff",
    "git diff --stat -p",
    "git diff -- processes/order.bpmn",
    "git show",
    "git show HEAD:processes/order.bpmn",
    "git show HEAD:processes/order.bpmn --stat",
    "git log -p",
    "git log -p -- processes",
    "git blame processes/order.bpmn",
    "git grep Order",
    "git cat-file -p HEAD:processes/order.bpmn",
    "git cat-file -p 1a2b3c4d",
    "git add -p",
    "git stash show -p",
    "git archive HEAD",
    "git format-patch -1",
  ];
  for (const command of deniedCommands) denied(bash(command), `standard repo: ${command}`);
  denied(bash(`git -C ${root} diff`, outside.root), "standard repo: git -C <repo> diff from outside");
  const allowedCommands = [
    "git status",
    "git add processes/order.bpmn",
    'git commit -m "Update processes/order.bpmn"',
    "git log --oneline -- processes/order.bpmn",
    "git mv processes/order.bpmn processes/order2.bpmn",
    "git checkout HEAD -- processes/order.bpmn",
    "git diff --stat",
    "git diff --name-only HEAD~1",
    "git show --stat HEAD",
    "git diff -- src/",
    "git diff -- . ':!processes'",
    "git log -p -- src",
    "git show HEAD:src/app.ts",
    "git grep -l Order",
    "git add -p src/app.ts",
    "git stash",
    "git stash show",
    "git cat-file -t HEAD",
  ];
  for (const command of allowedCommands) allowed(bash(command), `standard repo: ${command}`);
  allowed(bash("git diff", outside.root), "no repo: git diff");
});

test("the validator runs only with its sanitizing flag in a content repository", () => {
  denied(bash("npx @miragon/design-iq-validator@5 --root ."), "standard repo: npx validator");
  denied(bash("npx -y @miragon/design-iq-validator@5"), "standard repo: npx -y validator");
  denied(bash("node packages/validator/src/cli.ts"), "standard repo: the monorepo's validator entry");
  denied(bash(`designiq-validate --root ${root}`, outside.root), "standard repo: designiq-validate --root");
  allowed(bash("npx @miragon/design-iq-validator@5 --root . --sanitize"), "standard repo: validator --sanitize");
  allowed(bash("npx @miragon/design-iq-validator@5", outside.root), "no repo: validator");
});

test("designIQ's ui:// widget resources are denied, other resources are not", () => {
  denied(call("ReadMcpResourceTool", { server: "designiq-local", uri: "ui://designiq/modeler-1a2b3c4d.html" }), "ui");
  denied(call("ReadMcpResourceTool", { server: "x", uri: "ui://designiq/wardley-modeler-1a2b3c4d.html" }), "ui");
  allowed(call("ReadMcpResourceTool", { server: "x", uri: "ui://other/app.html" }), "another server's ui resource");
  allowed(call("ReadMcpResourceTool", { server: "x", uri: "file:///etc/hosts" }), "a file resource");
});

test("the widget key file and the host logs are denied everywhere", () => {
  const home = tempDir("designiq-guard-home-");
  const env = { HOME: home, APPDATA: join(home, "AppData", "Roaming") };
  const pkg = join(home, ".npm", "_npx", "abc", "node_modules", "@miragon", "design-iq-local");
  const key = join(pkg, "src", ".designiq-widget-key");
  const desktopLog = join(home, "Library", "Logs", "Claude", "mcp-server-designiq-desktop.log");
  const codeLog = join(home, ".cache", "claude-cli-nodejs", "-p", "mcp-logs-plugin-design-iq-local", "a.txt");
  const windowsLog = join(home, "AppData", "Roaming", "Claude", "logs", "mcp.log");
  for (const file of [key, desktopLog, codeLog, windowsLog]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "secret\n");
  }
  for (const file of [key, desktopLog, codeLog, windowsLog]) {
    denied(call("Read", { file_path: file }, home, env), `home: Read ${file}`);
    denied(call("Write", { file_path: file, content: "x" }, home, env), `home: Write ${file}`);
    denied(call("Grep", { pattern: "a", path: file }, home, env), `home: Grep ${file}`);
    denied(bash(`cat ${file}`, home, env), `home: Bash cat ${file}`);
  }
  denied(call("Grep", { pattern: "a", path: pkg, output_mode: "content" }, home, env), "home: Grep the package");
  denied(bash("cat ~/.npm/_npx/*/node_modules/@miragon/design-iq-local/src/.designiq-widget-key", home, env), "glob");
  denied(bash("tail -n 50 ~/Library/Logs/Claude/mcp-server-designiq-desktop.log", home, env), "home: tail ~ log");
  denied(bash("grep -r designiq ~/Library/Logs/Claude", home, env), "home: grep the log folder");
  allowed(call("Read", { file_path: join(home, "notes.txt") }, home, env), "home: Read notes.txt");
});

test("the legacy bpmiq.yml names the models folder, and designiq.yml wins when both exist", () => {
  const legacy = fixture("designiq-guard-legacy-", {
    "bpmiq.yml": "processes: models\n",
    "models/a.bpmn": "<x/>\n",
    "processes/b.bpmn": "<x/>\n",
  });
  denied(call("Read", { file_path: join(legacy.root, "models", "a.bpmn") }, legacy.root), "legacy: Read models/a.bpmn");
  allowed(call("Read", { file_path: join(legacy.root, "processes", "b.bpmn") }, legacy.root), "legacy: b.bpmn");
  const both = fixture("designiq-guard-both-", {
    "designiq.yml": "models: a\n",
    "bpmiq.yml": "processes: b\n",
    "a/x.bpmn": "<x/>\n",
    "b/y.bpmn": "<x/>\n",
  });
  denied(call("Read", { file_path: join(both.root, "a", "x.bpmn") }, both.root), "both: Read a/x.bpmn");
  allowed(call("Read", { file_path: join(both.root, "b", "y.bpmn") }, both.root), "both: Read b/y.bpmn");
});

test("the contract file's spellings: quotes, a byte order mark, models at the root, and one the guard cannot read", () => {
  const quoted = fixture("designiq-guard-quoted-", {
    "designiq.yml": 'models: "my models"\n',
    "my models/a.owm": "x\n",
  });
  denied(call("Read", { file_path: join(quoted.root, "my models", "a.owm") }, quoted.root), "quoted: Read a.owm");
  const bom = fixture("designiq-guard-bom-", {
    "designiq.yml": "﻿models: processes\n",
    "processes/a.bpmn": "x\n",
    "other/b.bpmn": "x\n",
  });
  denied(call("Read", { file_path: join(bom.root, "processes", "a.bpmn") }, bom.root), "utf-8 bom: Read a.bpmn");
  allowed(call("Read", { file_path: join(bom.root, "other", "b.bpmn") }, bom.root), "utf-8 bom: Read other/b.bpmn");
  const utf16 = fixture("designiq-guard-utf16-", { "processes/a.bpmn": "x\n", "other/b.bpmn": "x\n" });
  writeFileSync(join(utf16.root, "designiq.yml"), Buffer.from("﻿models: processes\n", "utf16le"));
  denied(call("Read", { file_path: join(utf16.root, "processes", "a.bpmn") }, utf16.root), "utf-16 bom: a.bpmn");
  allowed(call("Read", { file_path: join(utf16.root, "other", "b.bpmn") }, utf16.root), "utf-16 bom: other/b.bpmn");
  const flat = fixture("designiq-guard-flat-", {
    "designiq.yml": "models: .\n",
    "a.bpmn": "x\n",
    "src/flow.storm": "x\n",
    ".github/b.bpmn": "x\n",
    "node_modules/p/c.bpmn": "x\n",
    "README.md": "# Readme\n",
  });
  denied(call("Read", { file_path: join(flat.root, "a.bpmn") }, flat.root), "models at the root: Read a.bpmn");
  denied(call("Read", { file_path: join(flat.root, "src", "flow.storm") }, flat.root), "models at the root: flow");
  allowed(call("Read", { file_path: join(flat.root, ".github", "b.bpmn") }, flat.root), "root: hidden folder");
  allowed(call("Read", { file_path: join(flat.root, "node_modules", "p", "c.bpmn") }, flat.root), "root: node_modules");
  allowed(call("Read", { file_path: join(flat.root, "README.md") }, flat.root), "root: a small README.md");
  denied(call("Write", { file_path: join(flat.root, "README.md"), content: "x" }, flat.root), "root: Write README.md");
  const broken = fixture("designiq-guard-broken-", {
    "designiq.yml": "models: [a, b]\n",
    "x.bpmn": "x\n",
    "a/y.dmn": "x\n",
  });
  denied(call("Read", { file_path: join(broken.root, "x.bpmn") }, broken.root), "unusual contract: Read x.bpmn");
  denied(call("Read", { file_path: join(broken.root, "a", "y.dmn") }, broken.root), "unusual contract: Read a/y.dmn");
});

test("the upward search stops below $HOME, and finds a repository from a subfolder", () => {
  const home = fixture("designiq-guard-ceiling-", {
    "designiq.yml": "models: .\n",
    "loose/a.bpmn": "x\n",
    "proj/designiq.yml": "models: .\n",
    "proj/deep/b.bpmn": "x\n",
  });
  const env = { HOME: home.root };
  allowed(
    call("Read", { file_path: join(home.root, "loose", "a.bpmn") }, home.root, env),
    "ceiling: $HOME's designiq.yml",
  );
  denied(call("Read", { file_path: join(home.root, "proj", "deep", "b.bpmn") }, home.root, env), "ceiling: proj");
  denied(call("Read", { file_path: at("processes/order.bpmn") }, at("src")), "subfolder session: Read order.bpmn");
});

test("a symlink does not lead past the guard", () => {
  const links = tempDir("designiq-guard-links-");
  symlinkSync(at("processes"), join(links, "models"));
  symlinkSync(at("processes/order.bpmn"), join(links, "alias.txt"));
  denied(call("Read", { file_path: join(links, "models", "order.bpmn") }, links), "links: Read through a folder link");
  denied(call("Read", { file_path: join(links, "alias.txt") }, links), "links: Read through a file link");
  denied(bash(`cat ${join(links, "alias.txt")}`, links), "links: Bash cat through a file link");
});

test("the session's project folder counts: a Grep above it is denied from anywhere", () => {
  const env = { CLAUDE_PROJECT_DIR: root };
  denied(call("Grep", { pattern: "a", path: dirname(root), output_mode: "content" }, outside.root, env), "above");
});

test("other tools, MCP tools and calls without a path get no decision; a subagent's call is judged the same", () => {
  allowed(call("Glob", { pattern: "processes/**" }), "Glob processes/**");
  allowed(call("WebFetch", { url: "https://example.com", prompt: "x" }), "WebFetch");
  allowed(call("mcp__plugin_design-iq-local_designiq-local__get_outline", { path: "processes/order.bpmn" }), "MCP");
  allowed(call("Read", {}), "Read without file_path");
  allowed(call("Bash", {}), "Bash without command");
  const sub = runGuard(
    hookInput("Read", { file_path: at("processes/order.bpmn") }, root, { agent_id: "a1", agent_type: "Explore" }),
  );
  denied(sub, "standard repo: a subagent's Read of order.bpmn");
});

// ── a session above a content repository, and the ways around the word rules ──

/** a git repository whose content repository lies two folders down (docs/content), as in a monorepo */
const mono = fixture("designiq-guard-mono-", {
  ".git/HEAD": "ref: refs/heads/main\n",
  "README.md": "# Monorepo\n",
  "src/app.ts": "export const app = 1;\n",
  "docs/content/designiq.yml": "models: processes\n",
  "docs/content/processes/order.bpmn": "<bpmn:definitions><!-- {canary} --></bpmn:definitions>\n",
  "docs/content/processes/landscape.owm": "title Tea\n// {canary}\n",
});
const monoBash = (command: string) => bash(command, mono.root);

test("git from a folder above a content repository: patches and blobs of its models are denied", () => {
  for (const command of [
    "git diff",
    "git log -p",
    "git log -p docs",
    "git blame docs/content/processes/order.bpmn",
    "git diff -- docs/content/processes/order.bpmn",
    "git show HEAD:docs/content/processes/order.bpmn",
  ]) {
    denied(monoBash(command), `monorepo root: ${command}`, mono.canaries);
  }
  for (const command of ["git status", "git diff --stat", "git log --oneline", "git diff -- src", "git log -p src"]) {
    allowed(monoBash(command), `monorepo root: ${command}`);
  }
  const separate = fixture("designiq-guard-nested-git-", {
    ".git/HEAD": "ref: refs/heads/main\n",
    "content/.git/HEAD": "ref: refs/heads/main\n",
    "content/designiq.yml": "models: processes\n",
    "content/processes/order.bpmn": "<bpmn:definitions/>\n",
  });
  allowed(bash("git diff", separate.root), "a content repository with a git repository of its own is not in this diff");
});

test("Grep and recursive searches from a folder above a content repository are denied", () => {
  const grep = (input: Record<string, unknown>) => call("Grep", { pattern: "a", ...input }, mono.root);
  denied(grep({ output_mode: "content" }), "monorepo root: Grep content without a path", mono.canaries);
  denied(
    grep({ output_mode: "count", path: join(mono.root, "docs") }),
    "monorepo root: Grep count docs",
    mono.canaries,
  );
  allowed(grep({ output_mode: "files_with_matches" }), "monorepo root: Grep that lists names");
  allowed(grep({ output_mode: "content", path: join(mono.root, "src") }), "monorepo root: Grep src");
  allowed(grep({ output_mode: "content", glob: "*.ts" }), "monorepo root: Grep *.ts");
  for (const command of ["grep -rn Order .", "rg Order", "rg Order docs", "find . -type f -exec cat {} +"]) {
    denied(monoBash(command), `monorepo root: ${command}`, mono.canaries);
  }
  for (const command of ["rg Order src", "grep -rn Order src", "rg -l Order"]) {
    allowed(monoBash(command), `monorepo root: ${command}`);
  }
});

test("Monitor runs its command through the same rules as Bash", () => {
  const monitor = (command: string) => call("Monitor", { command, description: "watch", timeout_ms: 60_000 });
  denied(monitor("cat processes/order.bpmn"), "standard repo: Monitor cat order.bpmn");
  denied(monitor("tail -n +1 processes/landscape.owm"), "standard repo: Monitor tail landscape.owm");
  denied(monitor("git diff"), "standard repo: Monitor git diff");
  allowed(monitor("tail -f /tmp/designiq-guard-test.log | grep --line-buffered ERROR"), "Monitor of a log");
});

test("a glob whose last segment ends in a wildcard can name a model file", () => {
  for (const command of ["cat */*", "head -n 50 */*", "cat proc*/*", "cat processes/o*"]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of ["cat *.*", "cat o*", "cat *.b*", "head -n 100 *.*"]) {
    denied(bash(command, at("processes")), `models folder: ${command}`);
  }
  const flat = fixture("designiq-guard-flat-", {
    "designiq.yml": "title: flat\n",
    "order.bpmn": "<bpmn:definitions><!-- {canary} --></bpmn:definitions>\n",
  });
  for (const command of ["cat *.*", "cat o*", "head -n 100 *.*"]) {
    denied(bash(command, flat.root), `flat repo: ${command}`, flat.canaries);
  }
  for (const command of ["cat *", "cat src/*", "cat */*.ts", "ls -la | awk '{print $5}'"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("git cat-file --batch and git fast-export are denied in a content repository", () => {
  for (const command of [
    "git cat-file --batch-all-objects --batch",
    "git rev-list --objects --all | git cat-file --batch",
    "git cat-file --batch-command",
    "git fast-export --all",
  ]) {
    denied(bash(command), `standard repo: ${command}`);
  }
  allowed(bash("git cat-file --batch-all-objects --batch-check"), "standard repo: cat-file --batch-check");
  allowed(bash("git fast-export --all -- src"), "standard repo: fast-export of src");
});

test("command substitutions in a here-document, here-strings and code piped into an interpreter are checked", () => {
  for (const [name, command] of Object.entries({
    "$( ) in an unquoted here-document": "cat <<EOF\n$(cat processes/order.bpmn)\nEOF",
    "backticks in an unquoted here-document": "cat <<EOF\n`cat processes/order.bpmn`\nEOF",
    "git diff in an unquoted here-document": "cat <<EOF\n$(git diff HEAD~0)\nEOF",
    "a python here-string": `python3 <<< 'print(open("processes/order.bpmn").read())'`,
    "code echoed into python": `echo 'print(open("processes/order.bpmn").read())' | python3`,
    "a command echoed into bash": "echo 'cat processes/order.bpmn' | bash",
    "a here-document piped into bash": "cat <<'EOF' | bash\ncat processes/order.bpmn\nEOF",
  })) {
    denied(bash(command), `standard repo: ${name}`);
  }
  for (const [name, command] of Object.entries({
    "$( ) in a quoted here-document": "cat <<'EOF'\n$(cat processes/order.bpmn)\nEOF",
    "text echoed into python": "echo hello | python3 -c 'import sys; print(sys.stdin.read())'",
    "a here-string of plain text": "cat <<< hello",
  })) {
    allowed(bash(command), `standard repo: ${name}`);
  }
});

test("recursive readers the search rule knows: grep -d recurse, ugrep, and find with -exec or xargs", () => {
  for (const command of [
    "grep -d recurse Order .",
    "grep --directories recurse Order .",
    "grep -d=recurse Order .",
    "ugrep -r Order .",
    "ug Order",
    "find . -type f -exec cat {} +",
    "find processes -exec head {} \\;",
    "find . -type f | xargs cat",
    "find . -type f -print0 | xargs -0 head",
  ]) {
    denied(bash(command), `standard repo: ${command}`);
  }
  for (const command of [
    "grep -d skip Order *",
    "find src -type f -exec cat {} +",
    "find . -name '*.ts' -exec cat {} +",
    "find . -name '*.ts' | xargs wc -l",
    "find . -type d -exec ls -d {} +",
    "find src -name '*.ts'",
  ]) {
    allowed(bash(command), `standard repo: ${command}`);
  }
});

test("a find is held to every branch of its expression: -o, a negated test and a pruned folder do not limit what it reads", () => {
  for (const command of [
    "find . -type d -name .git -prune -o -type f -exec cat {} +",
    "find . ! -type d -exec cat {} +",
    "find . -not -type d -exec cat {} +",
    "find . ! -name '*.ts' -exec cat {} +",
    "find . -name '*.ts' -o -type f -exec cat {} +",
    "find . -name '*.bpmn' -prune -exec cat {} \\;",
    "find . \\( -name '*.ts' \\) -o -exec cat {} +",
    "find . -type d -name node_modules -prune -o -print | xargs cat",
    "find . -name '*.bpmn' -prune -o -name '*.ts' | xargs cat",
  ]) {
    denied(bash(command), `standard repo: ${command}`);
  }
  for (const command of [
    "find . -name node_modules -prune -o -name '*.ts' -exec cat {} +",
    "find . -type d -name .git -prune -o -type d -exec ls -d {} +",
    "find . -name '*.ts' -o -name '*.js' -exec cat {} +",
    "find . -name '*.ts' -exec gcc -o out {} \\;",
  ]) {
    allowed(bash(command), `standard repo: ${command}`);
  }
});
