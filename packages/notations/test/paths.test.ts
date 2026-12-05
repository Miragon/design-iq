/**
 * The lexical rules of a model file's path (paths.ts): which repo-relative
 * paths may name a model (modelPathRefusal, the segment and extension rules of
 * the Live Host's splitRoom) and where an absolute path lies against the models
 * folder (outsideModelsFolder). Both are pure: no file is read.
 */
import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import { test } from "node:test";

import { EDITABLE_EXTENSIONS } from "../index.ts";
import { modelPathRefusal, outsideModelsFolder } from "../paths.ts";

test("modelPathRefusal: a model or doc with an editable extension passes, in any folder", () => {
  for (const path of [
    "processes/order.bpmn",
    "processes/sub/rabatt.dmn",
    "order.bpmn",
    "processes/notes.md",
    "processes/workshop.board",
    "processes/rabatt.tests.yaml",
    "designiq.yml",
  ]) {
    assert.equal(modelPathRefusal(path), undefined, path);
  }
});

test("modelPathRefusal: a dotfile, .git, node_modules, an empty, '.' or '..' segment is not shareable", () => {
  for (const path of [
    ".order.bpmn",
    "processes/.order.bpmn",
    ".git/config.bpmn",
    "processes/.git/x.bpmn",
    "node_modules/x/order.bpmn",
    "processes/node_modules/order.bpmn",
    "processes//order.bpmn",
    "/processes/order.bpmn",
    "processes/order.bpmn/",
    "processes/./order.bpmn",
    "processes/../order.bpmn",
    "",
  ]) {
    assert.equal(modelPathRefusal(path), "not-shareable", path);
  }
});

test("modelPathRefusal: a path ending in no editable extension is not editable; shareability is checked first", () => {
  for (const path of ["processes/order.txt", "processes/order", "processes/order.bpmn.bak", "processes/image.png"]) {
    assert.equal(modelPathRefusal(path), "not-editable", path);
  }
  assert.equal(modelPathRefusal(".hidden.txt"), "not-shareable", "a dotfile with no editable extension");
});

test("modelPathRefusal: the extension list is the caller's, EDITABLE_EXTENSIONS by default", () => {
  assert.equal(modelPathRefusal("processes/order.bpmn", [".dmn"]), "not-editable");
  assert.equal(modelPathRefusal("processes/rabatt.dmn", [".dmn"]), undefined);
  assert.equal(modelPathRefusal("designiq.yml", [".bpmn"]), "not-editable");
  for (const ext of EDITABLE_EXTENSIONS) assert.equal(modelPathRefusal(`processes/x${ext}`), undefined, ext);
});

test("outsideModelsFolder: inside the models folder, outside it, outside the workspace", () => {
  const ws = "/srv/ws/acme-models";
  assert.equal(outsideModelsFolder(ws, "processes", `${ws}/processes/order.bpmn`), undefined);
  assert.equal(outsideModelsFolder(ws, "processes", `${ws}/processes/sub/order.bpmn`), undefined);
  assert.equal(outsideModelsFolder(ws, "processes", `${ws}/docs/readme.md`), "models");
  assert.equal(outsideModelsFolder(ws, "processes", "/etc/passwd"), "models");
  // a sibling folder whose name starts with the models folder's is outside it
  assert.equal(outsideModelsFolder(ws, "processes", `${ws}/processes2/order.bpmn`), "models");
  // trailing slashes and doubled ones in the configured folder compare the same
  assert.equal(outsideModelsFolder(ws, "processes/", `${ws}/processes/order.bpmn`), undefined);
  assert.equal(outsideModelsFolder(ws, "a//b", `${ws}/a/b/order.bpmn`), undefined);
});

test("outsideModelsFolder: models at the root ('.') hold every file of the workspace, nothing outside it", () => {
  const ws = "/srv/ws/acme-flat";
  assert.equal(outsideModelsFolder(ws, ".", `${ws}/order.bpmn`), undefined);
  assert.equal(outsideModelsFolder(ws, ".", `${ws}/processes/order.bpmn`), undefined);
  // the models folder is the workspace itself: only a path inside it is a file of it
  assert.equal(outsideModelsFolder(ws, ".", ws), "workspace");
  assert.equal(outsideModelsFolder(ws, ".", "/srv/ws/acme-flat2/order.bpmn"), "models");
  // a models folder configured outside the workspace keeps everything out of the workspace
  assert.equal(outsideModelsFolder(ws, "..", "/srv/ws/other/order.bpmn"), "workspace");
});

// ── Windows (designIQ local's path gate on win32, docs/local-designiq-design.md#windows) ──

test("outsideModelsFolder with path.win32: a Windows path inside the models folder is inside it", () => {
  // compared with "/" this was "models" for every path, so the gate on Windows refused every model
  assert.equal(outsideModelsFolder("C:\\r", "processes", "C:\\r\\processes\\a.bpmn", win32), undefined);
  assert.equal(outsideModelsFolder("C:\\r", "processes", "C:\\r\\processes\\sub\\a.bpmn", win32), undefined);
  assert.equal(outsideModelsFolder("C:\\r", ".", "C:\\r\\a.bpmn", win32), undefined);
  // the drive letter and the names compare without case, as NTFS does; "/" is a separator there too
  assert.equal(outsideModelsFolder("C:\\r", "processes", "c:\\R\\Processes\\a.bpmn", win32), undefined);
  assert.equal(outsideModelsFolder("C:\\r", "processes", "C:/r/processes/a.bpmn", win32), undefined);
  assert.equal(outsideModelsFolder("C:\\r", "processes/sub", "C:\\r\\processes\\sub\\a.bpmn", win32), undefined);
  // outside: another folder, a sibling whose name starts with the models folder's, another drive
  assert.equal(outsideModelsFolder("C:\\r", "processes", "C:\\r\\docs\\a.md", win32), "models");
  assert.equal(outsideModelsFolder("C:\\r", "processes", "C:\\r\\processes2\\a.bpmn", win32), "models");
  assert.equal(outsideModelsFolder("C:\\r", "processes", "D:\\r\\processes\\a.bpmn", win32), "models");
  assert.equal(outsideModelsFolder("C:\\r", ".", "C:\\r", win32), "workspace");
  assert.equal(outsideModelsFolder("C:\\r", "..", "C:\\other\\a.bpmn", win32), "workspace");
});

/** outsideModelsFolder as it compared before it took a path flavour: the Live Host's answers, for the table below */
function compared(workspace: string, modelsFolder: string, disk: string): "models" | "workspace" | undefined {
  const procRoot = posix.resolve(workspace, modelsFolder);
  if (disk !== procRoot && !disk.startsWith(procRoot + "/")) return "models";
  if (!disk.startsWith(workspace + "/")) return "workspace";
  return undefined;
}

test("outsideModelsFolder without a flavour answers the Live Host's paths as it always did", () => {
  // the Live Host's callers pass a workspace and a resolve()d disk path (domain/rooms.ts toDiskPath,
  // application/restore-unreleased.ts): on those the relative() comparison and the "/" one agree
  const ws = "/srv/ws/acme";
  const disks = [
    `${ws}/processes/order.bpmn`,
    `${ws}/processes/sub/order.bpmn`,
    `${ws}/processes`,
    `${ws}/processes2/order.bpmn`,
    `${ws}/docs/readme.md`,
    `${ws}/order.bpmn`,
    ws,
    "/srv/ws/acme2/order.bpmn",
    "/srv/ws/other/order.bpmn",
    "/etc/passwd",
    "/",
  ];
  for (const models of ["processes", "processes/", "processes/sub", "a//b", ".", ".."])
    for (const disk of disks)
      assert.equal(outsideModelsFolder(ws, models, disk), compared(ws, models, disk), `${models} ${disk}`);
});
