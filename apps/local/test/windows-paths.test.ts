/**
 * Windows paths, on every platform: the names a repository cannot hold once it is
 * checked out on Windows (the path gate refuses them for a create, everywhere, so a
 * repository stays portable; reading and writing existing files is unchanged).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { openContentRepo } from "../src/adapters/fs/content-repo.ts";
import { type GateIntent, gatePath } from "../src/adapters/fs/path-gate.ts";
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
  for (const name of ["CON", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "LPT9"]) {
    assert.equal(codeOf(root, `processes/${name}.bpmn`), "path/not-portable", name);
    assert.equal(codeOf(root, `processes/${name.toLowerCase()}.bpmn`), "path/not-portable", name.toLowerCase());
    assert.equal(codeOf(root, `processes/${name}/new.bpmn`), "path/not-portable", `${name} as a folder`);
  }
  assert.equal(codeOf(root, "processes/Con.storm"), "path/not-portable");
  assert.equal(codeOf(root, "processes/nul.tests.yaml", "create", "tests"), "path/not-portable");
  assert.equal(codeOf(root, "processes/aux.draft.bpmn"), "path/not-portable", "any extension, a double one too");
  assert.equal(codeOf(root, "processes/CON .bpmn"), "path/not-portable", "a space before the extension");
  for (const name of ["CONSOLE", "COM10", "COM0", "LPT0", "ICON", "nullable", "AUXILIARY", "prn-list"]) {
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
      "reserves with any extension (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9).",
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
