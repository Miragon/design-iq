/**
 * The plugin's guard hook, spawned as Claude Code spawns it (docs/local-designiq-design.md#guard-hook):
 * Claude's own tools are denied on the model files of a content repository and allowed
 * everywhere else. A failure names the fixture, the tool and the call, never a reason:
 * the reasons are checked for the fixtures' canaries instead.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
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
  // the server by the name the user sees (src/domain/names.ts), never by an earlier one
  assert.ok(!r.reason.includes("designIQ local"), `${what}: the reason names the server Miragon Design`);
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

test("a deny reason names the server's tools by the name the user sees: Miragon Design", () => {
  const says = (r: GuardRun, phrase: string, what: string): void => {
    denied(r, what);
    assert.ok(r.reason.includes(phrase), `${what}: the reason says "${phrase}"`);
  };
  says(call("Read", { file_path: at("processes/order.bpmn") }), "Use the Miragon Design tools: ", "Read order.bpmn");
  says(call("Read", { file_path: at("processes/pricing.dmn") }), "Use the Miragon Design tools: ", "Read pricing.dmn");
  says(bash("cat processes/*"), "Use the Miragon Design tools: list_models lists the models", "Bash cat processes/*");
  says(bash("git diff"), "get_outline and validate (Miragon Design) show", "git diff");
  says(bash("tar -cf - ."), "list_models, get_outline and validate (Miragon Design) show", "tar -cf - .");
  says(bash("npx @miragon/design-iq-validator@5 --root ."), "the validate tool of Miragon Design", "validator");
  says(
    call("ReadMcpResourceTool", { server: "designiq-local", uri: "ui://designiq/modeler-1a2b3c4d.html" }),
    "call its open_* tool (Miragon Design)",
    "a widget resource",
  );
});

test("a deny reason points to the Miragon Design tools for the notation it names", () => {
  const reason = (path: string) => call("Read", { file_path: at(path) }).reason;
  assert.ok(reason("processes/order.bpmn").includes("edit_model"), "standard repo: Read order.bpmn names edit_model");
  assert.ok(
    reason("processes/landscape.owm").includes("edit_text"),
    "standard repo: Read landscape.owm names edit_text",
  );
  assert.ok(reason("processes/pricing.dmn").includes("run_decision_tests"), "standard repo: Read pricing.dmn");
  assert.ok(reason("processes/pricing.dmn").includes("edit_model"), "standard repo: Read pricing.dmn names edit_model");
  assert.ok(reason("processes/teams.tt").includes("edit_model"), "standard repo: Read teams.tt names edit_model");
  assert.ok(reason("processes/teams.ttm.json").includes("edit_model"), "standard repo: Read teams.ttm.json too");
  assert.ok(reason("processes/domains.cm.json").includes("edit_model"), "standard repo: Read domains.cm.json");
  assert.ok(reason("processes/wall.board").includes("edit_model"), "standard repo: Read wall.board names edit_model");
  assert.ok(!reason("processes/wall.board").includes("no editor"), "standard repo: Read wall.board, an editor now");
  assert.ok(
    reason("processes/chain.vc.json").includes("edit_model"),
    "standard repo: Read chain.vc.json names edit_model",
  );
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
  assert.ok(
    call("Read", { file_path: key }, home, env).reason.includes("it belongs to the Miragon Design server"),
    "home: the key's reason names the server as the user sees it",
  );
  assert.ok(
    call("Read", { file_path: desktopLog }, home, env).reason.includes("call whereami (Miragon Design)"),
    "home: a log's reason names the server as the user sees it",
  );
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
  // a home folder by its own path, as /Users/<name> is, and so its files and the session in it: the temp
  // folder may lie behind a link (macOS's /var is /private/var), which the ceiling does not follow
  const dir = realpathSync.native(home.root);
  const env = { HOME: dir };
  allowed(call("Read", { file_path: join(dir, "loose", "a.bpmn") }, dir, env), "ceiling: $HOME's designiq.yml");
  denied(call("Read", { file_path: join(dir, "proj", "deep", "b.bpmn") }, dir, env), "ceiling: proj");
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

// ── recursive readers: diff -r, archivers, copiers, compressors, git clone ──

/** where copies and archives go: a folder in no content repository */
const dest = tempDir("designiq-guard-dest-");
const empty = tempDir("designiq-guard-empty-");
/** one exclude per pattern that leaves out a model extension: *.json covers .ttm.json, .cm.json and .vc.json */
const everyExtension = (option: (glob: string) => string): string =>
  ["*.bpmn", "*.dmn", "*.owm", "*.wmap", "*.tt", "*.json", "*.storm", "*.md", "*.board", "*.yaml"]
    .map(option)
    .join(" ");

/** programs that read every file below `src`, each as a command */
const readers = (src: string): string[] => [
  `diff -ruN ${empty} ${src}`,
  `diff -r ${src} ${outside.root}`,
  `diff --recursive ${outside.root} ${src}`,
  `diff -R ${src} ${outside.root}`,
  `colordiff -r ${src} ${empty}`,
  `tar cf - ${src} | tar xOf -`,
  `tar -czf ${dest}/repo.tgz ${src} && tar xOzf ${dest}/repo.tgz`,
  `tar --create --file=- ${src}`,
  `bsdtar -cf - ${src}`,
  `gtar -c -f - ${src}`,
  `zip -qr - ${src} | unzip -p /dev/stdin`,
  `zip -r ${dest}/x.zip ${src}`,
  `7z a -so x.7z ${src}`,
  `7za a ${dest}/x.7z ${src}`,
  `pax -w ${src}`,
  `pax -rw ${src} ${dest}`,
  `find ${src} | cpio -o`,
  `find ${src} -type f | cpio -ov -H newc > ${dest}/x.cpio`,
  `find ${src} -print0 | cpio -0pdm ${dest}`,
  `find ${src} | tar cf - -T -`,
  `find ${src} | zip ${dest}/x.zip -@`,
  `rsync -a ${src} ${dest}/x && cat ${dest}/x/processes/order.bpmn`,
  `rsync -av ${src}/ ${dest}/x`,
  `cp -r ${src} ${dest}/copy && grep -rc a ${dest}/copy/processes`,
  `cp -R ${src} ${dest}/copy`,
  `cp -a ${src} ${dest}/copy`,
  `cp --recursive ${src} ${dest}/copy`,
  `cp -rt ${dest} ${src}`,
  `scp -r ${src} host:/srv/x`,
  `ditto ${src} ${dest}/copy`,
  `ditto -c -k --keepParent ${src} ${dest}/x.zip`,
  `gzip -rc ${src} | gunzip`,
  `gzip -r -k ${src}`,
  `pigz -rc ${src}`,
  `zstd -r -c ${src}`,
  `xz -r -c ${src}`,
  `bzip2 -r -c ${src}`,
];

test("a recursive reader is denied over the repository's root, the models folder and a folder above them", () => {
  for (const command of readers(".")) {
    denied(bash(command), `standard repo root: ${command}`);
    denied(bash(command, at("processes")), `models folder: ${command}`);
    denied(monoBash(command), `monorepo root: ${command}`, mono.canaries);
  }
  for (const command of readers("docs")) denied(monoBash(command), `monorepo root: ${command}`, mono.canaries);
  for (const command of readers(basename(root))) {
    denied(bash(command, dirname(root)), `the repository's parent: ${command}`);
  }
  for (const command of [
    "tar cf - *",
    `cp -r * ${dest}/x`,
    `zip -r ${dest}/x.zip p*`,
    `rsync -a ./* ${dest}/x`,
    'tar cf - "$PWD"',
    "sudo tar cf - .",
    "find . -name '*.ts' | xargs tar cf - .",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  denied(monoBash("tar cf - */"), "monorepo root: tar cf - */", mono.canaries);
  denied(bash(`tar -C ${root} -cf - .`, outside.root), "no repo: tar -C <repo> -cf - .");
});

test("a recursive reader's deny reason names its exclude option, or says that a copy is read past the guard", () => {
  const reason = (command: string) => bash(command).reason;
  assert.match(reason(`diff -r . ${empty}`), /-x processes.*diff -rq/, "diff -r: -x processes and diff -rq");
  assert.match(reason("tar cf - ."), /--exclude=processes/, "tar: --exclude=processes");
  assert.match(reason(`rsync -a . ${dest}/x`), /--exclude=processes/, "rsync: --exclude=processes");
  assert.match(reason("zip -qr - ."), /-x 'processes\/\*'/, "zip: -x 'processes/*'");
  assert.match(reason("7z a x.7z ."), /-xr!processes/, "7z: -xr!processes");
  assert.match(reason("find . | cpio -o"), /-path \.\/processes -prune -o -print/, "cpio: the find's prune");
  assert.match(reason(`cp -r . ${dest}/copy`), /read past the guard/, "cp -r: a copy is read past the guard");
  assert.match(reason(`git clone . ${dest}/clone`), /git clone/, "git clone names itself");
});

test("a recursive reader whose own exclude options leave the models folder out is allowed", () => {
  for (const command of [
    `diff -r -x processes . ${outside.root}`,
    `diff -ruN --exclude=processes . ${empty}`,
    `diff -r --exclude processes ${empty} .`,
    `diff -r ${everyExtension((g) => `-x '${g}'`)} . ${empty}`,
    `diff -rq . ${outside.root}`,
    `diff --brief -r . ${outside.root}`,
    "tar --exclude=processes -cf - .",
    "tar cf - --exclude processes .",
    "tar -cf - --exclude=./processes .",
    `tar -czf ${dest}/x.tgz --exclude='*/processes' .`,
    `tar cf - ${everyExtension((g) => `--exclude='${g}'`)} .`,
    "zip -qr - . -x 'processes/*'",
    `zip -r ${dest}/x.zip . -x '*processes*'`,
    "7z a x.7z . -xr!processes",
    `rsync -a --exclude=processes . ${dest}/x`,
    `rsync -a --exclude processes/ ./ ${dest}/x`,
    `rsync -a --exclude=/processes ./ ${dest}/x`,
    `rsync -a -f '- processes/' . ${dest}/x`,
    "find . -path ./processes -prune -o -print | cpio -o",
    "find . -name processes -prune -o -type f -print | cpio -o",
    "find . -not -path './processes/*' | cpio -o",
    "find . -path ./processes -prune -o -type f -exec cat {} +",
  ]) {
    allowed(bash(command), `standard repo root, models folder left out: ${command}`);
  }
  for (const command of [
    "tar cf - --exclude=processes .",
    `rsync -a --exclude=processes docs ${dest}/x`,
    `diff -r -x processes . ${empty}`,
    "zip -r - . -x 'docs/content/processes/*'",
    "find docs -path docs/content/processes -prune -o -print | cpio -o",
  ]) {
    allowed(monoBash(command), `monorepo root, models folder left out: ${command}`);
  }
});

test("a file an rsync filter rule merges is read: a model file there is denied", () => {
  for (const command of [
    `rsync -a -f '. processes/order.bpmn' src/ ${dest}/x`,
    `rsync -a --filter='merge processes/order.bpmn' src/ ${dest}/x`,
    `rsync -a -f ': processes/pricing.dmn' src/ ${dest}/x`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  allowed(bash(`rsync -a -f '. ${dest}/rules' src/ ${dest}/x`), "standard repo root: rsync merging a rule file");
});

test("an exclude that the program would not apply to the models folder does not count", () => {
  for (const command of [
    "tar --exclude=processes/ -cf - .",
    "zip -qr - . -x processes",
    "zip -qr - . -x 'proc/*'",
    `diff -r -x '*.bpmn' . ${outside.root}`,
    `rsync -a --include='processes/***' --exclude=processes . ${dest}/x`,
    `rsync -a --exclude-from=${dest}/list . ${dest}/x`,
    `rsync -a -f '+ processes/***' -f '- processes' . ${dest}/x`,
    "find . -print -o -path ./processes -prune | cpio -o",
    "find . -path ./proc -prune -o -print | cpio -o",
    "find . ! -name processes | cpio -o",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  const parent = dirname(root);
  const name = basename(root);
  for (const command of [`tar cf - --exclude=./processes ${name}`, `rsync -a --exclude=/processes ${name} ${dest}/x`]) {
    denied(bash(command, parent), `the repository's parent: ${command}`);
  }
});

test("a recursive reader of a folder that holds no content repository, a file or a remote source is allowed", () => {
  for (const command of [
    `cp -r src ${dest}/src`,
    "tar cf - src",
    "tar cf - src/*",
    `cp -r s* ${dest}/x`,
    `zip -r ${dest}/x.zip src docs`,
    `diff -r src ${outside.root}`,
    `rsync -a src/ ${dest}/src`,
    "gzip -rc src",
    "find src | cpio -o",
    "find . -name '*.ts' | cpio -o",
    `diff README.md ${outside.root}/notes.md`,
    `diff . ${outside.root}`,
    `diff -r README.md ${outside.root}/notes.md`,
    `tar xzf ${dest}/x.tgz`,
    `tar tf ${dest}/x.tar`,
    "gzip -dr src",
    `cp README.md ${dest}/README.md`,
    `rsync -a host:/srv/x ${dest}/x`,
    `scp -r host:/srv/x ${dest}/x`,
    "rsync -a .",
    `git clone https://github.com/Miragon/process-documentation-starter.git ${dest}/starter`,
    `git clone --depth 1 git@github.com:Miragon/process-documentation-starter.git ${dest}/s2`,
    "git clone -q ssh://git@example.com/x.git",
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    "tar cf - .",
    `cp -r . ${dest}/y`,
    `rsync -a . ${dest}/y`,
    `diff -r . ${empty}`,
    "find . | cpio -o",
    "zip -r - .",
    `git clone . ${dest}/y`,
    "gzip -rc .",
    "7z a x.7z .",
  ]) {
    allowed(bash(command, outside.root), `no repo: ${command}`);
  }
});

test("git clone of a local content repository and git bundle create in one are denied; git archive keeps its rule", () => {
  for (const command of [
    `git clone -q . ${dest}/clone && wc -c ${dest}/clone/processes/order.bpmn`,
    `git clone --local --no-hardlinks . ${dest}/clone`,
    `git clone file://${root} ${dest}/clone`,
    `git clone ${root}/.git ${dest}/clone`,
    `git clone --bare . ${dest}/bare.git`,
    `git clone -b main -- . ${dest}/clone`,
    `git bundle create ${dest}/repo.bundle --all`,
    "git archive HEAD",
    `git archive --format=tar -o ${dest}/x.tar HEAD`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  denied(bash(`git clone .. ${dest}/clone`, at("processes")), "models folder: git clone ..");
  denied(bash(`git clone . ${dest}/clone`, at("processes")), "models folder: git clone .");
  denied(bash(`git -C ${root} clone . ${dest}/clone`, outside.root), "no repo: git -C <repo> clone .");
  denied(bash(`git clone ${basename(root)} ${dest}/clone`, dirname(root)), "the repository's parent: git clone");
  for (const command of [`git clone . ${dest}/m`, `git bundle create ${dest}/m.bundle --all`]) {
    denied(monoBash(command), `monorepo root: ${command}`, mono.canaries);
  }
  for (const command of ["git archive HEAD src", "git archive HEAD -- . ':!processes'", "git bundle verify x.bundle"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  allowed(bash(`git bundle create ${dest}/x.bundle --all`, outside.root), "no repo: git bundle create");
});

test("tar's --exclude, --no-recursion and matching options are positional: they count only for the names after them", () => {
  for (const command of [
    `tar -cf ${dest}/o.tar . --exclude=processes`,
    `tar -czf ${dest}/o.tgz . --exclude processes`,
    `tar -cf ${dest}/o.tar . --no-recursion`,
    `tar -cf ${dest}/o.tar --no-recursion --recursion .`,
    `tar --anchored --exclude=processes -cf ${dest}/o.tar .`,
    `tar --no-wildcards --exclude='proc*' -cf ${dest}/o.tar .`,
    `tar --no-wildcards-match-slash --exclude='.*s' -cf ${dest}/o.tar .`,
    `find . -type f | tar --no-recursion -cf ${dest}/o.tar -T -`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `tar --anchored --exclude=./processes -cf ${dest}/o.tar .`,
    `tar --no-wildcards --exclude=processes -cf ${dest}/o.tar .`,
    `tar --exclude='.*s' -cf ${dest}/o.tar .`,
    `tar -cf ${dest}/o.tar --no-recursion .`,
    `tar -cf ${dest}/o.tar --exclude=processes . --exclude=src`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  assert.match(
    bash(`tar -cf ${dest}/o.tar . --exclude=processes`).reason,
    /--exclude=processes in front of \./,
    "the reason says that tar's --exclude goes in front of the folder it reads",
  );
});

test("a name tar's --add-file hands it is read like any other", () => {
  for (const command of [`tar -cf ${dest}/o.tar --add-file=.`, `tar -cf ${dest}/o.tar --add-file .`]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  allowed(bash(`tar -cf ${dest}/o.tar --add-file=src`), "standard repo root: tar --add-file=src");
  allowed(bash(`tar -cf ${dest}/o.tar --exclude=processes --add-file=.`), "standard repo root: excluded first");
});

test("a long option spelled as an unambiguous prefix counts as the option, as getopt_long and argp read it", () => {
  for (const command of [
    `tar --cre -zf ${dest}/o.tgz .`,
    `tar --app -f ${dest}/o.tar .`,
    `bsdtar --crea -f ${dest}/o.tar .`,
    `cp --rec . ${dest}/o`,
    `cp --ar . ${dest}/o`,
    `diff --recur -N ${empty} .`,
    "gzip --rec -c .",
    `zip --recurse-path ${dest}/o.zip .`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  denied(bash(`tar --crea --file=${dest}/o.tar ${basename(root)}`, dirname(root)), "the parent: tar --crea");
  denied(bash(`tar -czf ${dest}/o.tgz --dir=${root} .`, outside.root), "no repo: tar --dir=<repo> .");
  for (const command of [
    `tar --exclude=processes --cre -f ${dest}/o.tar .`,
    `diff --recur --bri . ${empty}`,
    "gzip --rec --dec src",
    `zip --recurse-path ${dest}/o.zip . --excl 'processes/*'`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("$PWD, ${PWD}, ~+ and ~- are the folders bash makes of them, wherever a path is read", () => {
  for (const command of [
    `git clone "$PWD" ${dest}/o`,
    `git clone file://$PWD ${dest}/o`,
    `git clone "\${PWD}/.git" ${dest}/o`,
    `git clone ~+ ${dest}/o`,
    `tar -C "$PWD" -czf ${dest}/o.tgz .`,
    `tar --directory="\${PWD}" -czf ${dest}/o.tgz .`,
    `tar czf ${dest}/o.tgz ~+`,
    `cp -r ~+/processes ${dest}/o`,
    `cd ${empty} && tar czf ${dest}/o.tgz ~-`,
    `cd ${empty} && cp -r $OLDPWD ${dest}/o`,
    "cat ~+/processes/order.bpmn",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [`tar -C "$PWD/src" -czf ${dest}/o.tgz .`, `cp -r ~+/src ${dest}/o`, "cat ~+/README.md"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("$'...' and $\"...\" are read as bash reads them, escapes included", () => {
  for (const command of [
    `tar czf ${dest}/o.tgz $'.'`,
    `tar czf ${dest}/o.tgz $'processes'`,
    `cp -r $"processes" ${dest}/o`,
    `git clone $'.' ${dest}/o`,
    "cat $'processes/order.bpmn'",
    "cat $'processes\\x2forder.bpmn'",
    "cat $'processes\\057order.bpmn'",
    "cat $'proc\\'esses'/../processes/order.bpmn",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of ["echo $'hello\\nworld'", "printf $'%s\\n' hello", "cat $'README.md'"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("the folder the shell is in: a subshell's cd ends with it, a cd that fails moves nowhere, cd - and popd go back", () => {
  const missing = join(dest, "not-there");
  for (const command of [
    `(cd ${empty}); tar czf ${dest}/o.tgz .`,
    `cd ${missing}; tar czf ${dest}/o.tgz .`,
    `cd ${missing} || tar czf ${dest}/o.tgz .`,
    `cd ${empty} && cd - && tar czf ${dest}/o.tgz .`,
    `cd ${empty}; cd -; cp -r . ${dest}/o`,
    `pushd ${empty} && popd && tar czf ${dest}/o.tgz .`,
    `echo "$(cd ${empty})"; tar czf ${dest}/o.tgz .`,
    `(cd ${empty}); cat processes/order.bpmn`,
    `cd ${missing}; cat processes/order.bpmn`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `cd ${empty} && tar czf ${dest}/o.tgz .`,
    `(cd src && tar czf ${dest}/o.tgz .)`,
    `mkdir -p ${missing} && cd ${missing} && tar czf ${dest}/o.tgz .`,
    `cd ${empty}; (cd ${root}); tar czf ${dest}/o.tgz .`,
    `pushd ${empty} && tar czf ${dest}/o.tgz .`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a wrapper's options and the words it takes before the program do not hide the program; env -C and -S are followed", () => {
  for (const command of [
    `sudo -u root tar czf ${dest}/o.tgz .`,
    `sudo --user=root -g wheel tar czf ${dest}/o.tgz .`,
    `env -u FOO tar czf ${dest}/o.tgz .`,
    `timeout -s KILL 60 tar czf ${dest}/o.tgz .`,
    `timeout --kill-after 5 60 cp -r . ${dest}/o`,
    `exec -a x tar czf ${dest}/o.tgz .`,
    `env -S 'tar czf ${dest}/o.tgz .'`,
    `env --split-string='cp -r . ${dest}/o'`,
    `setsid tar czf ${dest}/o.tgz .`,
    `ionice -c3 tar czf ${dest}/o.tgz .`,
    `ionice -c 2 -n 7 tar czf ${dest}/o.tgz .`,
    `busybox tar czf ${dest}/o.tgz .`,
    `nice -n 5 tar czf ${dest}/o.tgz .`,
    `stdbuf -o L tar czf ${dest}/o.tgz .`,
    `chrt -o 0 tar czf ${dest}/o.tgz .`,
    `taskset -c 0 tar czf ${dest}/o.tgz .`,
    `time -p tar czf ${dest}/o.tgz .`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `env -C ${root} tar czf ${dest}/o.tgz .`,
    `env --chdir=${root} cp -r . ${dest}/o`,
    `sudo -D ${root} tar czf ${dest}/o.tgz .`,
    `env -C ${root} cat processes/order.bpmn`,
  ]) {
    denied(bash(command, outside.root), `no repo: ${command}`);
  }
  for (const command of [
    `sudo -u root tar czf ${dest}/o.tgz src`,
    "timeout 60 ls",
    `env -C src tar czf ${dest}/o.tgz .`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a shell's code is found as the shell finds it: -c in a cluster, after other options or --, and a sourced stdin", () => {
  for (const command of [
    `bash -lc 'tar czf ${dest}/o.tgz .'`,
    `bash -ec 'cp -r . ${dest}/o'`,
    `sh -xc 'tar czf ${dest}/o.tgz .'`,
    `sh -c -- 'tar czf ${dest}/o.tgz .'`,
    `bash -o pipefail -c 'tar czf ${dest}/o.tgz .'`,
    `bash --norc --noprofile -c 'tar czf ${dest}/o.tgz .'`,
    `bash -c -e 'tar czf ${dest}/o.tgz .'`,
    `. /dev/stdin <<< 'tar czf ${dest}/o.tgz .'`,
    `source /dev/stdin <<< 'tar czf ${dest}/o.tgz .'`,
    `echo 'tar czf ${dest}/o.tgz .' | source /dev/fd/0`,
    `echo 'tar czf ${dest}/o.tgz .' | bash -s`,
    "bash -lc 'cat processes/*.bpmn'",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of ["bash -lc 'ls src'", "sh -c -- 'echo hi'", "bash -o pipefail -c 'git status'"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("names an archiver reads from /dev/fd/0, /proc/self/fd/0 or a process substitution are judged by the find that prints them", () => {
  for (const command of [
    `find . -type f | tar -cf ${dest}/o.tar -T /dev/fd/0`,
    `find . -type f | tar -cf ${dest}/o.tar --files-from=/proc/self/fd/0`,
    `tar -cf ${dest}/o.tar -T <(find . -type f)`,
    `find . -type f | rsync -a --files-from=/dev/fd/0 . ${dest}/o`,
    `rsync -a --files-from=<(find . -type f) . ${dest}/o`,
    `cpio -o < <(find . -type f) > ${dest}/o.cpio`,
    `bash <(echo 'tar czf ${dest}/o.tgz .')`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `tar -cf ${dest}/o.tar -T <(find src -type f)`,
    "diff <(sort README.md) <(sort src/app.ts)",
    `find . -path ./processes -prune -o -type f -print | tar -cf ${dest}/o.tar -T /dev/fd/0`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a recursive reader that a find hands a folder reads it whole: the find must not print one that holds the models", () => {
  const prefix = basename(root).slice(0, 8);
  for (const command of [
    `find . -path ./processes -prune -o -print | tar -czf ${dest}/o.tgz -T -`,
    `find . -path ./processes -prune -o -print | rsync -ar --files-from=- . ${dest}/o`,
    `find . -path ./processes -prune -o -print | pax -w -f ${dest}/o.pax`,
    `find . -path ./processes -prune -o -print | xargs cp -r -t ${dest}/o`,
    `find . -maxdepth 0 -type d | tar -czf ${dest}/o.tgz -T -`,
    `find . -maxdepth 0 -type d | xargs tar -czf ${dest}/o.tgz`,
    `find . -maxdepth 0 -type d | xargs cp -r -t ${dest}/o`,
    `find . -maxdepth 0 -type d -exec tar -czf ${dest}/o.tgz {} +`,
    `find . -maxdepth 0 -type d -exec cp -r {} ${dest}/o \\;`,
    `find . -type d -name sub | tar -czf ${dest}/o.tgz -T -`,
    `find src -exec tar -czf ${dest}/o.tgz . \\;`,
    `find . -depth -path ./processes -prune -o -type f -print | cpio -o`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  denied(
    bash(`find . -maxdepth 1 -type d -name '${prefix}*' -exec cp -r {} ${dest}/o \\;`, dirname(root)),
    "the repository's parent: find -name <repo>* -exec cp -r",
  );
  for (const command of [
    `find . -path ./processes -prune -o -type f -print | tar -czf ${dest}/o.tgz -T -`,
    `find . -path ./processes -prune -o -type f -print | xargs cp -t ${dest}/o`,
    `find . -maxdepth 1 -type f | cpio -o > ${dest}/o.cpio`,
    "find . -maxdepth 1 -type f -exec cat {} +",
    `find . -name '*.ts' | tar -czf ${dest}/o.tgz -T -`,
    `find . -name '*.ts' | xargs tar -czf ${dest}/o.tgz`,
    `find src -maxdepth 0 -type d -exec cp -r {} ${dest}/o \\;`,
    `find . -mindepth 1 -maxdepth 1 -type d -name src -exec cp -r {} ${dest}/o \\;`,
    `find . -path ./processes -prune -o -print | cpio -o > ${dest}/o.cpio`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  assert.match(
    bash(`find . -path ./processes -prune -o -print | tar -czf ${dest}/o.tgz -T -`).reason,
    /-type f -print/,
    "the reason asks for a find that prints files only",
  );
});

test("names a reader or xargs gets from echo, printf, a here-string or a here-document are read like its operands", () => {
  for (const command of [
    `tar -czf ${dest}/o.tgz -T - <<< .`,
    `echo . | tar -czf ${dest}/o.tgz -T -`,
    `echo . | xargs tar czf ${dest}/o.tgz`,
    `echo . | xargs -I {} tar czf ${dest}/o.tgz {}`,
    `echo . | xargs -I@ cp -r @ ${dest}/o`,
    `rsync -ar --files-from=- . ${dest}/o <<< .`,
    `zip -r@ ${dest}/o.zip <<< .`,
    `printf '%s\\n' . | xargs cp -r -t ${dest}/o`,
    `printf '.\\n' | tar -czf ${dest}/o.tgz -T -`,
    `xargs tar czf ${dest}/o.tgz <<< .`,
    `tar -czf ${dest}/o.tgz -T - <<EOF\n.\nEOF`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `echo src | xargs tar czf ${dest}/o.tgz`,
    `tar -czf ${dest}/o.tgz -T - <<< src`,
    `echo README.md | cpio -o > ${dest}/o.cpio`,
    `echo . | cpio -o > ${dest}/o.cpio`,
    "echo README.md | xargs wc -l",
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("git -c alias.X=... runs what the alias names, and --git-dir or GIT_DIR names the repository git reads", () => {
  for (const command of [
    `git -c alias.c=clone c . ${dest}/o`,
    `git -c alias.b=bundle b create ${dest}/o.bundle --all`,
    `git -c alias.x='!tar czf ${dest}/o.tgz .' x`,
    "git -c alias.s=show s HEAD",
    "git -c alias.d='diff --no-color' d",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `git --git-dir=${root}/.git bundle create ${dest}/o.bundle --all`,
    `GIT_DIR=${root}/.git git bundle create ${dest}/o.bundle --all`,
    `env GIT_DIR=${root}/.git git bundle create ${dest}/o.bundle --all`,
    `git --git-dir ${root}/.git show HEAD`,
    `git --git-dir=${root}/.git archive HEAD`,
    `GIT_DIR=${root}/.git git show HEAD`,
    `git --git-dir=${root}/.git show HEAD -- processes`,
    `git --git-dir=${root}/.git --work-tree=${root} diff`,
  ]) {
    denied(bash(command, outside.root), `no repo: ${command}`);
  }
  for (const command of [
    "git -c alias.st=status st",
    "git -c core.pager=cat log --oneline",
    "git -c alias.s=show s --stat",
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  allowed(bash(`git --git-dir=${root}/.git show HEAD -- src`, outside.root), "no repo: git --git-dir show of src");
  allowed(
    bash(`git --git-dir=${outside.root}/.git show HEAD`, outside.root),
    "no repo: git --git-dir of no content repo",
  );
});

test("git diff --no-index compares two folders recursively, as diff -r does", () => {
  for (const command of [
    `git diff --no-index ${empty} ${root}`,
    `git diff ${empty} ${root}`,
    `git diff --no-index --color=never -- ${empty} ${root}`,
    `git -C ${empty} diff --no-index . ${root}/processes`,
  ]) {
    denied(bash(command, outside.root), `no repo: ${command}`);
  }
  denied(bash(`git diff --no-index ${empty} ${basename(root)}`, dirname(root)), "the parent: git diff --no-index");
  denied(bash(`git diff --no-index ${empty} .`), "standard repo root: git diff --no-index . ");
  for (const command of [
    `git diff --no-index --stat ${empty} ${root}`,
    `git diff --no-index --name-only ${empty} ${root}`,
    `git diff --no-index ${empty} ${root}/src`,
  ]) {
    allowed(bash(command, outside.root), `no repo: ${command}`);
  }
});

test("git fetch, pull or push between a content repository and a local folder is a clone: denied", () => {
  const y = join(dest, "y");
  for (const command of [
    `git init -q ${y} && git -C ${y} fetch -q ${root}`,
    `git -C ${y} pull ${root} main`,
    `git -C ${y} fetch file://${root}`,
    `git -C ${y} fetch --depth 1 ${root}/.git`,
  ]) {
    denied(bash(command, outside.root), `no repo: ${command}`);
  }
  for (const command of [
    `git init -q --bare ${dest}/b.git && git push ${dest}/b.git HEAD:main`,
    `git push --force ${dest}/b.git`,
    `git remote add backup ${dest}/b.git && git push backup HEAD:main`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  denied(monoBash(`git push ${dest}/m.git HEAD:main`), "monorepo root: git push to a local folder", mono.canaries);
  for (const command of ["git push origin main", "git fetch", "git pull --rebase", "git fetch origin", "git push"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  allowed(
    bash(`git -C ${y} fetch https://github.com/Miragon/process-documentation-starter.git`, outside.root),
    "remote",
  );
});

test("a copy or an archive of the .git folder of a content repository is denied: its objects hold every committed model", () => {
  const withGit = fixture("designiq-guard-gitdir-", {
    "designiq.yml": "models: processes\n",
    "processes/order.bpmn": "<bpmn:definitions><!-- {canary} --></bpmn:definitions>\n",
    "src/app.ts": "export const app = 1;\n",
    ".git/HEAD": "ref: refs/heads/main\n",
    ".git/objects/ab/cdef0123": "x\n",
    "vendor/lib/.git/HEAD": "ref: refs/heads/main\n",
  });
  const plain = fixture("designiq-guard-plain-git-", { ".git/HEAD": "ref: refs/heads/main\n", "a.txt": "a\n" });
  for (const command of [
    `cp -r .git ${dest}/g`,
    `tar czf ${dest}/g.tgz .git`,
    `rsync -a .git/ ${dest}/g`,
    `cp -r .g* ${dest}/g`,
    `zip -r ${dest}/g.zip .git/objects`,
    `cp -r ./.git/ ${dest}/g`,
  ]) {
    denied(bash(command, withGit.root), `content repo with .git: ${command}`, withGit.canaries);
  }
  denied(
    bash(`rsync -a ${basename(withGit.root)}/.git ${dest}/g`, dirname(withGit.root)),
    "the parent: rsync of <repo>/.git",
    withGit.canaries,
  );
  denied(monoBash(`cp -r .git ${dest}/g`), "monorepo root: cp -r .git", mono.canaries);
  for (const command of [
    `cp -r vendor/lib/.git ${dest}/v`,
    `cp -r src ${dest}/s`,
    "find .git -name index.lock -exec rm {} +",
  ]) {
    allowed(bash(command, withGit.root), `content repo with .git: ${command}`);
  }
  allowed(bash(`cp -r .git ${dest}/p`, plain.root), "no content repository: cp -r .git");
});

test("zip -R and 7z -r match a pattern at every depth below the folder, and 7z -i adds what it names", () => {
  for (const command of [
    `zip -R ${dest}/o.zip '*.b*'`,
    `zip --recurse-patterns ${dest}/o.zip '*'`,
    `zip -R ${dest}/o.zip 'processes/*'`,
    `7z a -r ${dest}/o.7z '*.bpmn'`,
    `7z a -r0 ${dest}/o.7z '*.b*'`,
    `7z a ${dest}/o.7z -r order.bpmn`,
    `7z a ${dest}/o.7z '-ir!*.bpmn'`,
    `7z a ${dest}/o.7z '-i!processes'`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [`zip -R ${dest}/o.zip '*.bpmn'`, `7z a -r ${dest}/o.7z '*.bpmn'`]) {
    denied(bash(command, dirname(root)), `the repository's parent: ${command}`);
  }
  denied(bash(`7z a ${dest}/o.7z '-ir!${root}/*'`, outside.root), "no repo: 7z -ir!<repo>/*");
  for (const command of [
    `zip -R ${dest}/o.zip '*.ts'`,
    `7z a -r ${dest}/o.7z '*.ts'`,
    `7z a ${dest}/o.7z '-ir!src/*.ts'`,
    `7z a -r0 ${dest}/o.7z README.md`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("zip's -ws keeps the * of an -x pattern within one folder level, and -nw compares the pattern as a name", () => {
  for (const command of [
    `zip -r -ws ${dest}/o.zip . -x 'processes/*'`,
    `zip -r --wild-stop-dirs ${dest}/o.zip . ${everyExtension((g) => `-x '${g}'`)}`,
    `zip -r --wild-stop ${dest}/o.zip . -x '*processes*'`,
    `zip -r -nw ${dest}/o.zip . -x 'processes/*'`,
    `zip -r --no-wild ${dest}/o.zip . -x '*processes*'`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [`zip -r -ws ${dest}/o.zip . -x 'processes/**'`, `zip -r ${dest}/o.zip . -x 'processes/*'`]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("rsync applies its filter rules in order, the first that matches deciding, and copies nothing on a dry run", () => {
  for (const command of [
    // "!" and clear empty the list; an include that can name a model file lets it through
    `rsync -a --exclude=processes --exclude='!' . ${dest}/x`,
    `rsync -a -f '- processes' -f clear . ${dest}/x`,
    `rsync -a -f '- processes' -f '!' . ${dest}/x`,
    `rsync -a --include='*/' --include='order.bpmn' --exclude='*' . ${dest}/x`,
    `rsync -a --include='*/' --include='*.b*' --exclude='*' . ${dest}/x`,
    `rsync -a -f '+ **/order.bpmn' -f '+ */' -f '- *' . ${dest}/x`,
    // a rule that ends in "/" matches folders only, a modifier changes what a rule does
    `rsync -a ${everyExtension((g) => `--exclude='${g}/'`)} . ${dest}/x`,
    `rsync -a -f '-! processes' . ${dest}/x`,
    // the recursion -a brings, turned off and on again
    `rsync -r . ${dest}/x`,
    `rsync --archive . ${dest}/x`,
    `rsync --no-r -a . ${dest}/x`,
    `rsync -d processes/ ${dest}/x`,
    `rsync -a --dry-run --write-batch=${dest}/b . ${dest}/x`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  // -R keeps the source's path as spelled: an anchored exclude names the models folder by all of it
  denied(
    bash(`rsync -aR --exclude=/${basename(root)}/processes ${root} ${dest}/x`, outside.root),
    "no repo: rsync -R of the repository by its absolute path, the exclude anchored at its name",
  );
  for (const command of [
    `rsync -aR --exclude=${root}/processes ${root} ${dest}/x`,
    `rsync -aR --exclude=/${basename(root)}/processes ${dirname(root)}/./${basename(root)} ${dest}/x`,
  ]) {
    allowed(bash(command, outside.root), `no repo: ${command}`);
  }
  for (const command of [
    `rsync -a --include='*/' --include='*.ts' --exclude='*' . ${dest}/x`,
    `rsync -a --include='- processes' . ${dest}/x`,
    `rsync -a -f 'P processes' -f '- processes' . ${dest}/x`,
    `rsync -a --exclude=src --exclude='!' --exclude=processes . ${dest}/x`,
    `rsync -an . ${dest}/x`,
    `rsync -a --dry-run --stats . ${dest}/x`,
    `rsync . ${dest}/x`,
    `rsync -lpt . ${dest}/x`,
    `rsync -a --no-r . ${dest}/x`,
    `rsync -a --no-recursive . ${dest}/x`,
    `rsync -d . ${dest}/x`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a glob above the models folder that cannot reach as deep as its files is allowed, whatever its end", () => {
  for (const command of [`tar czf ${dest}/x.tgz *.md`, "cat *.md | wc -l", "wc -l *.bpmn", "head -n 3 [A-Z]*.md"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
  for (const command of ["cat */*.md", "cat p*/order.bpmn", "cat **/*.bpmn", "head -n 3 ./*/*.b*"]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
});

test("the options a reader takes from its environment (TAR_OPTIONS, ZIPOPT, GZIP, PIGZ) count as its own", () => {
  for (const command of [
    `ZIPOPT=-r zip ${dest}/o.zip .`,
    `env ZIP=-r zip ${dest}/o.zip .`,
    `export ZIPOPT=-r; zip ${dest}/o.zip .`,
    `export ZIPOPT=-r && bash -c 'zip ${dest}/o.zip .'`,
    "GZIP=-r gzip -c . > /dev/null",
    "PIGZ=-r pigz -c . > /dev/null",
    `TAR_OPTIONS=--no-wildcards tar cf - ${everyExtension((g) => `--exclude='${g}'`)} .`,
    "TAR_OPTIONS='-C processes' tar cf - order.bpmn",
    `declare -x ZIPOPT=-r; zip ${dest}/o.zip .`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `zip ${dest}/o.zip .`,
    `(export ZIPOPT=-r); zip ${dest}/o.zip .`,
    `export ZIPOPT=-r; unset ZIPOPT; zip ${dest}/o.zip .`,
    `ZIPOPT=-r true; zip ${dest}/o.zip .`,
    "gzip -c . > /dev/null",
    "TAR_OPTIONS=--exclude=processes tar cf - .",
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a shell function or an alias the command defines runs what it names with the words it is called with", () => {
  for (const command of [
    't() { tar cf - "$@"; }; t .',
    'function t { tar cf - "$1"; }; t .',
    `function c() {\n  cp -r "$@"\n}\nc . ${dest}/x`,
    `z() ( zip -r ${dest}/o.zip "\${1}" ); z .`,
    't() { u "$@"; }; u() { tar cf - "$@"; }; t .',
    "alias t='tar cf -'\nt .",
    `alias z='zip -r'; z ${dest}/o.zip .`,
  ]) {
    denied(bash(command), `standard repo root: ${JSON.stringify(command)}`);
  }
  for (const command of [
    't() { tar cf - "$@"; }; t src',
    "alias t='tar cf -'; t src",
    't() { echo "$1"; }; t .',
    "alias t='tar cf -'; unalias t; t .",
  ]) {
    allowed(bash(command), `standard repo root: ${JSON.stringify(command)}`);
  }
});

test("a reader that follows symbolic links reads what a link below its folder leads to", () => {
  const base = tempDir("designiq-guard-follow-");
  for (const dir of ["lnk/dir", "lnf", "up", "plain"]) mkdirSync(join(base, dir), { recursive: true });
  writeFileSync(join(base, "plain", "a.txt"), "a\n");
  symlinkSync(at("processes"), join(base, "lnk", "dir", "p"));
  symlinkSync(at("processes/order.bpmn"), join(base, "lnf", "o.txt"));
  symlinkSync(root, join(base, "up", "r"));
  for (const command of [
    `zip -r ${dest}/o.zip lnk`,
    `zip -r ${dest}/o.zip lnf`,
    `zip -r ${dest}/o.zip up`,
    `7z a ${dest}/o.7z lnk`,
    `diff -r lnk ${empty}`,
    "tar chf - lnk",
    "tar --dereference -cf - lnf",
    `cp -rL lnk ${dest}/x`,
    `rsync -aL lnf ${dest}/x`,
    `rsync -a --copy-unsafe-links lnk ${dest}/x`,
    `rsync -ak lnk ${dest}/x`,
    "pax -w -L lnk",
    "find -L lnk -type f -exec cat {} +",
    "find -L . -type f | cpio -o",
    "find lnf | cpio -oL",
  ]) {
    denied(bash(command, base), `links: ${command}`);
  }
  for (const command of [
    "tar cf - lnk",
    `cp -r lnk ${dest}/x`,
    `rsync -a lnk ${dest}/x`,
    `zip -ry ${dest}/o.zip lnk`,
    `7z a -snl ${dest}/o.7z lnk`,
    `diff -r --no-dereference lnk ${empty}`,
    "find lnk -type f -exec cat {} +",
    "find lnf | cpio -o",
    `zip -r ${dest}/o.zip plain`,
    "find -L plain -type f -exec cat {} +",
  ]) {
    allowed(bash(command, base), `links: ${command}`);
  }
});

test("ln -s reads a relative target from the link's folder", () => {
  for (const command of [
    "ln -s ../processes src/p",
    "ln -sf ../processes/order.bpmn src/o",
    "ln -st src ../processes",
    "ln -s ../README.md ../processes src",
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of ["ln -s ../README.md src/r", "ln -sr README.md src/r", "ln -s ../src/app.ts src/a"]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});

test("a shell a find or xargs runs hands the names to the reader in its code", () => {
  for (const command of [
    `find . -maxdepth 0 -type d -exec sh -c 'tar czf ${dest}/o.tgz "$1"' sh {} \\;`,
    `find . -maxdepth 0 -type d -exec bash -c 'cp -r "$@" ${dest}/x' bash {} +`,
    `find . -maxdepth 0 -type d | xargs sh -c 'tar czf ${dest}/o.tgz "$@"' sh`,
  ]) {
    denied(bash(command), `standard repo root: ${command}`);
  }
  for (const command of [
    `find . -maxdepth 0 -type d -exec sh -c 'echo "$1"' sh {} \\;`,
    `find src -type d -exec sh -c 'tar czf ${dest}/o.tgz "$1"' sh {} \\;`,
    `find src -type d | xargs sh -c 'tar czf ${dest}/o.tgz "$@"' sh`,
  ]) {
    allowed(bash(command), `standard repo root: ${command}`);
  }
});
