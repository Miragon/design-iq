/**
 * Windows paths, on every platform: the names a repository cannot hold once it is
 * checked out on Windows (the path gate refuses them for a create, everywhere, so a
 * repository stays portable; reading and writing existing files is unchanged), a
 * folder path pasted with quotes (Explorer's "Copy as path") or written with
 * %USERPROFILE%, a root URI with a drive letter in either case, and the desktop
 * app's fixed start folder, where rule d does not search. The win32 cases run with
 * path.win32 injected.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, posix, win32 } from "node:path";
import { test } from "node:test";

import { openContentRepo } from "../src/adapters/fs/content-repo.ts";
import { type GateIntent, gatePath } from "../src/adapters/fs/path-gate.ts";
import {
  expandHome,
  fixedStartFolder,
  type FolderProbe,
  pastedPath,
  rootPath,
  ruleLine,
  runRules,
  unquotePath,
} from "../src/domain/folder.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";

/** the refusal the gate throws (code, message, facts), or "ok" */
function gate(root: string, path: string, intent: GateIntent = "create", kind: "model" | "tests" = "model") {
  try {
    gatePath(openContentRepo(root), path, { intent, kind });
    return "ok";
  } catch (e) {
    if (e instanceof Refusal) return { code: e.code, message: e.message, facts: e.facts };
    throw e;
  }
}
const codeOf = (root: string, path: string, intent: GateIntent = "create", kind: "model" | "tests" = "model") => {
  const r = gate(root, path, intent, kind);
  return r === "ok" ? r : r.code;
};

test("a create refuses the characters Windows does not allow in a name, and control characters", () => {
  const root = makeRepo({});
  for (const ch of ["<", ">", ":", '"', "|", "?", "*"]) {
    assert.equal(codeOf(root, `processes/a${ch}b.bpmn`), "path/not-portable", `${ch} in the file name`);
    assert.equal(codeOf(root, `processes/x${ch}y/new.bpmn`), "path/not-portable", `${ch} in a folder name`);
  }
  for (const ch of ["\u0001", "\t", "\n", "\r", "\u001f"]) {
    assert.equal(codeOf(root, `processes/a${ch}b.bpmn`), "path/not-portable", JSON.stringify(ch));
  }
  assert.equal(codeOf(root, "processes/a b.bpmn"), "ok", "a space inside a name is fine");
  assert.equal(codeOf(root, "processes/Auftragsannahme (v2).bpmn"), "ok");
  assert.equal(codeOf(root, "processes/order.tests.yaml", "create", "tests"), "ok");
  assert.equal(codeOf(root, "processes/or:der.tests.yaml", "create", "tests"), "path/not-portable");
});

test("a create refuses a name ending in a dot or a space, a folder's included", () => {
  const root = makeRepo({});
  assert.equal(codeOf(root, "processes/order.bpmn "), "path/not-a-model", "a file name: no model extension then");
  assert.equal(codeOf(root, "processes/sub./new.bpmn"), "path/not-portable");
  assert.equal(codeOf(root, "processes/sub /new.bpmn"), "path/not-portable");
  assert.equal(codeOf(root, "processes/sub.d/new.bpmn"), "ok");
});

test("a create refuses the device names in any case and with any extension", () => {
  const root = makeRepo({});
  // Microsoft's naming rules list COM¹ to COM³ and LPT¹ to LPT³ too (Windows reads the ISO 8859-1 superscript
  // digits as digits), and Git for Windows keeps the console's CONIN$ and CONOUT$ out of a checkout as well
  const devices = ["CON", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "LPT9", "COM¹", "COM²", "COM³", "LPT¹", "LPT²"];
  for (const name of [...devices, "LPT³", "CONIN$", "CONOUT$"]) {
    assert.equal(codeOf(root, `processes/${name}.bpmn`), "path/not-portable", name);
    assert.equal(codeOf(root, `processes/${name.toLowerCase()}.bpmn`), "path/not-portable", name.toLowerCase());
    assert.equal(codeOf(root, `processes/${name}/new.bpmn`), "path/not-portable", `${name} as a folder`);
  }
  assert.equal(codeOf(root, "processes/Con.storm"), "path/not-portable");
  assert.equal(codeOf(root, "processes/nul.tests.yaml", "create", "tests"), "path/not-portable");
  assert.equal(codeOf(root, "processes/aux.draft.bpmn"), "path/not-portable", "any extension, a double one too");
  assert.equal(codeOf(root, "processes/CON .bpmn"), "path/not-portable", "a space before the extension");
  // COM0 and LPT0 are on no list of Microsoft's naming rules
  for (const name of [
    "CONSOLE",
    "COM10",
    "COM0",
    "LPT0",
    "COM⁴",
    "CONIN",
    "ICON",
    "nullable",
    "AUXILIARY",
    "prn-list",
  ]) {
    assert.equal(codeOf(root, `processes/${name}.bpmn`), "ok", `${name} is no device name`);
  }
});

test("the refusal names the rule and the segment, in the text and in its facts", () => {
  const root = makeRepo({});
  assert.deepEqual(gate(root, "processes/a|b.bpmn"), {
    code: "path/not-portable",
    message:
      'Refused: processes/a|b.bpmn cannot be created: the name "a|b.bpmn" contains "|", which Windows does not ' +
      'allow in a file or folder name (< > : " | ? * and control characters).',
    facts: { path: "processes/a|b.bpmn", segment: "a|b.bpmn", rule: "character", character: "|" },
  });
  assert.deepEqual(gate(root, "processes/a\u0007b.bpmn"), {
    code: "path/not-portable",
    message:
      'Refused: processes/a\u0007b.bpmn cannot be created: the name "a\\u0007b.bpmn" contains a control character, ' +
      'which Windows does not allow in a file or folder name (< > : " | ? * and control characters).',
    facts: {
      path: "processes/a\u0007b.bpmn",
      segment: "a\u0007b.bpmn",
      rule: "control-character",
      character: "\u0007",
    },
  });
  assert.deepEqual(gate(root, "processes/sub./new.bpmn"), {
    code: "path/not-portable",
    message:
      'Refused: processes/sub./new.bpmn cannot be created: the name "sub." ends in a dot or a space, which ' +
      "Windows drops from a file or folder name.",
    facts: { path: "processes/sub./new.bpmn", segment: "sub.", rule: "trailing-dot-or-space" },
  });
  assert.deepEqual(gate(root, "processes/lpt3.dmn"), {
    code: "path/not-portable",
    message:
      'Refused: processes/lpt3.dmn cannot be created: the name "lpt3.dmn" is the device name LPT3, which Windows ' +
      "reserves with any extension (CON, PRN, AUX, NUL, CONIN$, CONOUT$, COM1 to COM9, LPT1 to LPT9, and COM and " +
      "LPT with ¹, ² or ³).",
    facts: { path: "processes/lpt3.dmn", segment: "lpt3.dmn", rule: "device-name", device: "LPT3" },
  });
});

test("reading and writing an existing file with such a name is unchanged", { skip: skipOnWin32() }, () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  for (const name of ["a:b.bpmn", "con.bpmn", "dot./order.bpmn", "space /order.bpmn"]) {
    mkdirSync(dirname(join(root, "processes", name)), { recursive: true });
    writeFileSync(join(root, "processes", name), bpmnProcess());
    assert.equal(codeOf(root, `processes/${name}`, "read"), "ok", `read ${name}`);
    assert.equal(codeOf(root, `processes/${name}`, "write"), "ok", `write ${name}`);
  }
});

/** a reason to skip where the file system cannot hold the names, or false */
function skipOnWin32(): string | false {
  return process.platform === "win32" ? "Windows cannot hold these names on disk" : false;
}

test("a pasted folder path loses the quotes around it (Explorer's Copy as path)", () => {
  assert.equal(unquotePath('"C:\\Users\\me\\designIQ"'), "C:\\Users\\me\\designIQ");
  assert.equal(unquotePath("  'C:\\Users\\me\\My Models'  "), "C:\\Users\\me\\My Models");
  assert.equal(unquotePath(' "/Users/me/designIQ" '), "/Users/me/designIQ");
  assert.equal(unquotePath('C:\\a "b"'), 'C:\\a "b"', "only a pair around the whole path");
  assert.equal(unquotePath('"C:\\a'), '"C:\\a', "an unpaired quote stays");
  assert.equal(unquotePath("\"C:\\a'"), "\"C:\\a'", "two different quotes are no pair");
  assert.equal(unquotePath('"'), '"');
  assert.equal(unquotePath('""'), "");
  assert.equal(unquotePath("/srv/models"), "/srv/models");
});

test("%USERPROFILE% stands for the home folder in any case, as ~ does; a backslash separates on Windows only", () => {
  const home = "C:\\Users\\me";
  assert.equal(expandHome("%USERPROFILE%\\designIQ", home, win32), "C:\\Users\\me\\designIQ");
  assert.equal(expandHome("%userprofile%\\designIQ", home, win32), "C:\\Users\\me\\designIQ");
  assert.equal(expandHome("%UserProfile%/designIQ", home, win32), "C:\\Users\\me/designIQ");
  assert.equal(expandHome("%USERPROFILE%", home, win32), home);
  assert.equal(expandHome("~\\designIQ", home, win32), "C:\\Users\\me\\designIQ");
  assert.equal(expandHome("%USERPROFILE%x\\a", home, win32), "%USERPROFILE%x\\a", "only the whole variable");
  assert.equal(expandHome("%USERPROFILES%\\a", home, win32), "%USERPROFILES%\\a");
  assert.equal(expandHome("C:\\x\\%USERPROFILE%", home, win32), "C:\\x\\%USERPROFILE%", "only at the start");
  assert.equal(expandHome("%USERPROFILE%/designIQ", "/home/me", posix), "/home/me/designIQ");
  assert.equal(expandHome("%USERPROFILE%\\designIQ", "/home/me", posix), "%USERPROFILE%\\designIQ");
  assert.equal(expandHome("~\\designIQ", "/home/me", posix), "~\\designIQ", "no separator on POSIX");
  assert.equal(pastedPath(' "%USERPROFILE%\\designIQ" ', home, win32), "C:\\Users\\me\\designIQ");
  assert.equal(pastedPath('"~/designIQ"', "/home/me", posix), "/home/me/designIQ");
});

test("a root URI with a drive letter becomes its Windows path once: no C:\\C:\\ (claude-code#103692)", () => {
  const windows = { windows: true };
  assert.deepEqual(rootPath("file:///C:/Users/me/designIQ", windows), { path: "C:\\Users\\me\\designIQ" });
  assert.deepEqual(rootPath("file:///c%3A/Users/me/My%20Models", windows), { path: "c:\\Users\\me\\My Models" });
  assert.deepEqual(rootPath("file:///C:/Users/me/designIQ/", windows), { path: "C:\\Users\\me\\designIQ\\" });
  assert.deepEqual(rootPath("file://server/share/models", windows), { path: "\\\\server\\share\\models" });
  assert.deepEqual(rootPath("file:///home/me", windows), { note: "unreadable file URI" }, "no drive: no Windows path");
  assert.deepEqual(rootPath("vscode-remote://x/C:/y", windows), { note: "not a file: URI" });
  for (const uri of ["file:///C:/Users/me/designIQ", "file:///c:/Users/me", "file:///D:/m"]) {
    const { path } = rootPath(uri, windows);
    assert.ok(path !== undefined && !/^[a-z]:\\[a-z]:/i.test(path), `${uri}: one drive letter`);
    assert.equal(win32.isAbsolute(path), true, uri);
  }
  // the drive letter's case does not split a folder: path.win32 compares without regard to it
  assert.equal(win32.relative("c:\\Users\\me", "C:\\USERS\\ME\\designIQ"), "designIQ");
  // without the option the platform's own reading, as before
  assert.deepEqual(
    rootPath("file:///srv/models"),
    process.platform === "win32" ? rootPath("file:///srv/models", windows) : { path: "/srv/models" },
  );
});

test("the desktop app's fixed start folder: a filesystem root, under %SystemRoot%, or under the app's folder", () => {
  const app = "C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\app-1.2.3";
  const env = { systemRoot: "C:\\Windows", execPath: `${app}\\claude.exe` };
  assert.equal(fixedStartFolder("C:\\", env, win32), true);
  assert.equal(fixedStartFolder("d:\\", env, win32), true);
  assert.equal(fixedStartFolder("C:\\Windows\\System32", env, win32), true);
  assert.equal(fixedStartFolder("c:\\windows\\system32", env, win32), true, "drive letter and name case");
  assert.equal(fixedStartFolder(app, env, win32), true);
  assert.equal(fixedStartFolder(`${app}\\resources`, env, win32), true);
  assert.equal(fixedStartFolder("C:\\Users\\me\\designIQ", env, win32), false);
  assert.equal(
    fixedStartFolder("C:\\Users\\me\\AppData\\Local\\AnthropicClaude", env, win32),
    false,
    "by the executable alone (no LOCALAPPDATA, no home folder), the folder above it is not",
  );
  assert.equal(fixedStartFolder("C:\\WindowsApps", env, win32), false, "a sibling that shares the prefix");
  assert.equal(fixedStartFolder("C:\\Users\\me\\designIQ", {}, win32), false, "without the variables");
  assert.equal(fixedStartFolder("/", {}, posix), true);
  assert.equal(fixedStartFolder("/Users/me/projects", { execPath: "/usr/local/bin/node" }, posix), false);
  assert.equal(fixedStartFolder("/usr/local/bin", { execPath: "/usr/local/bin/node" }, posix), true);
  assert.equal(fixedStartFolder("/usr/local/binaries", { execPath: "/usr/local/bin/node" }, posix), false);
});

test("Claude's program folder is the fixed start folder by its place, also when the extension runs on the system Node", () => {
  // "Use built-in Node.js for MCP" off (Settings > Extensions > Advanced settings): Desktop runs the extension on
  // the system node.exe, so process.execPath names no folder of Claude's while the working directory is its folder
  const home = "C:\\Users\\me";
  const local = `${home}\\AppData\\Local`;
  const app = `${local}\\AnthropicClaude\\app-1.2.3`;
  const systemNode = {
    home,
    systemRoot: "C:\\Windows",
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    localAppData: local,
  };
  assert.equal(fixedStartFolder(app, systemNode, win32), true, "Claude's program folder, by its place");
  assert.equal(fixedStartFolder(`${app}\\resources`, systemNode, win32), true, "a folder below it");
  assert.equal(fixedStartFolder(`${local}\\AnthropicClaude`, systemNode, win32), true, "the install folder itself");
  assert.equal(
    fixedStartFolder("c:\\users\\me\\appdata\\local\\anthropicclaude\\APP-1.2.3", systemNode, win32),
    true,
    "without regard to letter case",
  );
  assert.equal(fixedStartFolder(`${local}\\AnthropicClaudeBeta`, systemNode, win32), false, "a sibling's prefix");
  assert.equal(fixedStartFolder(`${local}\\Programs\\shop`, systemNode, win32), false, "another folder there");
  assert.equal(fixedStartFolder(local, systemNode, win32), false, "LOCALAPPDATA itself");
  assert.equal(fixedStartFolder(`${home}\\projects`, systemNode, win32), false);
  const unset = { home, execPath: systemNode.execPath };
  assert.equal(fixedStartFolder(app, unset, win32), true, "LOCALAPPDATA unset: <home>\\AppData\\Local");
  assert.equal(fixedStartFolder(app, { ...unset, localAppData: " " }, win32), true, "blank: as unset");
  assert.equal(fixedStartFolder(app, { ...unset, localAppData: "AppData" }, win32), true, "relative: as unset");
  assert.equal(
    fixedStartFolder("D:\\Apps\\AnthropicClaude\\app-1.2.3", { ...unset, localAppData: "D:\\Apps" }, win32),
    true,
    "where LOCALAPPDATA points",
  );

  // and rule d makes no stat call there or above, so a designiq.yml in AppData\Local is never looked for
  const { probe, asked } = everywhereProbe();
  const env = { ...systemNode, cwd: app };
  const d = runRules(env, undefined, probe, { fixedStart: fixedStartFolder(app, env, win32) }).find(
    (r) => r.id === "d",
  );
  assert.equal(d?.note, "skipped: the desktop app's fixed start folder");
  assert.deepEqual(asked, []);
});

/** a disk on which every folder exists and holds a designiq.yml, and which notes every path it is asked about */
function everywhereProbe(): { probe: FolderProbe; asked: string[] } {
  const asked: string[] = [];
  const note = <T>(path: string, value: T): T => {
    asked.push(path);
    return value;
  };
  return {
    asked,
    probe: {
      configFileAt: (dir) => note(dir, "designiq.yml"),
      isDirectory: (path) => note(path, true),
      isFile: (path) => note(path, false),
      canonical: (path) => note(path, path),
    },
  };
}

test("rule d does not search upward from the desktop app's fixed start folder: no stat call there or above", () => {
  const home = "C:\\Users\\me";
  const resources = `${home}\\AppData\\Local\\AnthropicClaude\\app-1\\resources`;
  const env = { home, cwd: resources, execPath: `${resources}\\claude.exe`, systemRoot: "C:\\Windows" };
  const fixedStart = fixedStartFolder(resources, env, win32);
  assert.equal(fixedStart, true, "the executable's folder is the fixed start folder");
  const { probe, asked } = everywhereProbe();
  const d = runRules(env, undefined, probe, { fixedStart }).find((r) => r.id === "d");
  assert.deepEqual(d, {
    id: "d",
    input: `working directory=${resources}`,
    roots: [],
    note: "skipped: the desktop app's fixed start folder",
  });
  assert.deepEqual(asked, [], "a designiq.yml in AppData\\Local is never looked for");
  assert.equal(
    ruleLine(d!),
    `d working directory: working directory=${resources} -> skipped: the desktop app's fixed start folder`,
  );
  for (const cwd of ["C:\\Windows\\System32", "C:\\"]) {
    assert.equal(fixedStartFolder(cwd, env, win32), true, cwd);
    const skipped = runRules({ ...env, cwd }, undefined, probe, { fixedStart: true }).find((r) => r.id === "d");
    assert.equal(skipped?.note, "skipped: the desktop app's fixed start folder", cwd);
  }
  assert.equal(fixedStartFolder("/", {}, posix), true, "macOS starts an extension in /");
  const posixRoot = runRules({ home: "/Users/me", cwd: "/" }, undefined, probe, { fixedStart: true });
  assert.equal(posixRoot.find((r) => r.id === "d")?.note, "skipped: the desktop app's fixed start folder");
  assert.deepEqual(asked, [], "nor in / or C:\\Windows\\System32");
  // any other start folder: rule d asks the disk, from the start folder up
  const searched = runRules({ ...env, cwd: `${home}\\projects` }, undefined, probe, { fixedStart: false });
  assert.equal(searched.find((r) => r.id === "d")?.roots.length, 1, "found");
  assert.ok(asked.length > 0, "the disk was asked");
});
