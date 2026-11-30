/**
 * Create-side use-cases (src/application/scaffold.ts) — folder listing/creation
 * and process creation against a tmpdir workspace, plus the blank-diagram
 * template (src/domain/bpmn-template.ts). Gates are typed AppErrors, mirroring
 * the release/sync test conventions.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { CONTENT_KEY } from "@designiq/contracts/live";
import type { TodoModelRef } from "@designiq/contracts/todo-anchor";
import { AppError } from "@designiq/http-kit";
import { type NotationDescriptor, NOTATIONS } from "@designiq/notations";
import { docCodecFor } from "@designiq/notations/codecs";
import { retargetRefs } from "@designiq/notations/retarget";
import { templateFor } from "@designiq/notations/templates";
import * as Y from "yjs";

import {
  createDecision,
  createFolder,
  createNotationModel,
  createProcess,
  deleteFolder,
  deleteModels,
  duplicateModel,
  folderUsage,
  listFolders,
  type MoveDeps,
  moveModels,
  type PreviewRooms,
  type RenameDeps,
  renameFolder,
  renameModel,
} from "../src/application/scaffold.ts";
import { escapeXml, newBpmnXml, xmlProcessId } from "../src/domain/bpmn-template.ts";
import { newDmnXml } from "../src/domain/dmn-template.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";
import { tempDir } from "./temp-dir.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};

/** a content-repo workspace: designiq.yml + one nested process */
function workspace(): string {
  const ws = tempDir("designiq-scaffold-");
  writeFileSync(join(ws, "designiq.yml"), "processes: processes\n");
  mkdirSync(join(ws, "processes", "subprocesses"), { recursive: true });
  writeFileSync(join(ws, "processes", "order.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "subprocesses", "check-credit.bpmn"), "<bpmn/>");
  return ws;
}

const rejectsWith = (code: string, status: number) => (e: unknown) => {
  assert.ok(e instanceof AppError, `expected AppError, got ${String(e)}`);
  assert.equal(e.code, code);
  assert.equal(e.status, status);
  return true;
};

// ── listFolders ─────────────────────────────────────────────────────────────

test("listFolders: every folder under the processes root, empty ones included", async () => {
  const ws = workspace();
  mkdirSync(join(ws, "processes", "orders", "archive"), { recursive: true }); // empty nested
  mkdirSync(join(ws, "processes", ".hidden")); // dot → invisible
  mkdirSync(join(ws, "processes", "node_modules")); // noise → invisible
  // what a folder holds beside its models is listed apart (review L98); hidden files are not
  writeFileSync(join(ws, "processes", "orders", "logo.png"), "png");
  writeFileSync(join(ws, "processes", "orders", ".gitkeep"), "");
  assert.deepEqual(await listFolders(ws), {
    isContentRepo: true,
    folders: ["orders", "orders/archive", "subprocesses"],
    // the folders' base: a listing shows them on the files' repo-relative paths
    modelsFolder: "processes",
    otherFiles: ["orders/logo.png"],
  });
});

test("listFolders: no designiq.yml → not a content repo; missing folder still is one", async () => {
  const empty = tempDir("designiq-scaffold-empty-");
  assert.deepEqual(await listFolders(empty), { isContentRepo: false, folders: [], otherFiles: [] });
  // a designiq.yml whose processes folder does not exist yet is still a content
  // repo — an empty tree, not a missing config (create would just mkdir it)
  writeFileSync(join(empty, "designiq.yml"), "processes: not-there\n");
  assert.deepEqual(await listFolders(empty), {
    isContentRepo: true,
    folders: [],
    otherFiles: [],
    modelsFolder: "not-there",
  });
  // models at the repository root
  writeFileSync(join(empty, "designiq.yml"), "models: .\n");
  assert.equal((await listFolders(empty)).modelsFolder, ".");
});

// ── createFolder ────────────────────────────────────────────────────────────

test("createFolder: creates (nested) and normalizes the path", async () => {
  const ws = workspace();
  assert.equal(await createFolder(REPO, ws, "orders/archive/"), "orders/archive");
  assert.ok(existsSync(join(ws, "processes", "orders", "archive")));
  // git keeps no empty folder: the new one holds an empty keeper, so a release ships it and Load latest names it (review L98)
  assert.deepEqual(readdirSync(join(ws, "processes", "orders", "archive")), [".gitkeep"]);
  assert.equal(readFileSync(join(ws, "processes", "orders", "archive", ".gitkeep"), "utf8"), "");
  assert.deepEqual(await listFolders(ws), {
    isContentRepo: true,
    folders: ["orders", "orders/archive", "subprocesses"],
    modelsFolder: "processes",
    otherFiles: [],
  });
});

test("createFolder: rejects invalid names, traversal and noise segments", async () => {
  const ws = workspace();
  for (const bad of ["", "   ", ".hidden", "a/../b", "..", "node_modules", "a b", "a//b", "ä"]) {
    await assert.rejects(() => createFolder(REPO, ws, bad), rejectsWith("scaffold/invalid-folder", 400), bad);
  }
});

test("createFolder: an existing folder (or file of that name) is a 409", async () => {
  const ws = workspace();
  await assert.rejects(() => createFolder(REPO, ws, "subprocesses"), rejectsWith("scaffold/folder-exists", 409));
  await assert.rejects(() => createFolder(REPO, ws, "order.bpmn"), rejectsWith("scaffold/folder-exists", 409));
});

test("createFolder/createProcess: a path segment that is a FILE is a 409, not a 500", async () => {
  const ws = workspace();
  await assert.rejects(() => createFolder(REPO, ws, "order.bpmn/sub"), rejectsWith("scaffold/conflict", 409));
  await assert.rejects(
    () => createProcess(REPO, ws, { name: "Nested", folder: "order.bpmn" }),
    rejectsWith("scaffold/conflict", 409),
  );
});

test("createFolder/createProcess: a symlinked folder escaping the checkout is refused", async () => {
  const ws = workspace();
  const outside = tempDir("designiq-scaffold-outside-");
  symlinkSync(outside, join(ws, "processes", "evil"));
  await assert.rejects(() => createFolder(REPO, ws, "evil/sub"), rejectsWith("scaffold/outside-processes-root", 400));
  await assert.rejects(
    () => createProcess(REPO, ws, { name: "Escape", folder: "evil" }),
    rejectsWith("scaffold/outside-processes-root", 400),
  );
  assert.ok(!existsSync(join(outside, "sub")), "nothing was written outside the workspace");
  assert.ok(!existsSync(join(outside, "escape.bpmn")), "nothing was written outside the workspace");
});

test("createFolder: a repo without designiq.yml is a 422", async () => {
  const empty = tempDir("designiq-scaffold-nocfg-");
  await assert.rejects(() => createFolder(REPO, empty, "orders"), rejectsWith("scaffold/not-a-content-repo", 422));
});

// ── createProcess ───────────────────────────────────────────────────────────

test("createProcess: writes the template and returns the wire row (dirty)", async () => {
  const ws = workspace();
  const created = await createProcess(REPO, ws, { name: "Order to Cash", folder: "orders" });
  assert.deepEqual(created, {
    repo: "acme/models",
    id: "order-to-cash",
    name: "order-to-cash",
    bpmn: "processes/orders/order-to-cash.bpmn",
    models: [{ notation: "bpmn", path: "processes/orders/order-to-cash.bpmn" }],
    folder: "orders",
    dirty: true,
    liveSessions: 0,
  });
  const xml = readFileSync(join(ws, "processes", "orders", "order-to-cash.bpmn"), "utf8");
  assert.equal(xml, newBpmnXml("order-to-cash", "Order to Cash"), "the blank template");
  assert.match(xml, /<bpmn:process id="order-to-cash" name="Order to Cash" isExecutable="false">/, "carries the title");
  assert.doesNotMatch(xml, /<bpmn:participant/, "no pool: the modeller decides on a collaboration");
  assert.match(xml, /<bpmndi:BPMNShape id="startEvent_start_di" bpmnElement="startEvent_start">/, "complete BPMNDI");
});

test("createProcess: slugs the title with the shared rule (umlauts, punctuation)", async () => {
  const ws = workspace();
  const created = await createProcess(REPO, ws, { name: "  Auftrags-Prüfung (v2)!  " });
  assert.equal(created.id, "auftrags-prufung-v2");
  assert.equal(created.folder, "");
  assert.equal(created.bpmn, "processes/auftrags-prufung-v2.bpmn");
});

test("createProcess: a name without letters/digits is a 400", async () => {
  const ws = workspace();
  await assert.rejects(() => createProcess(REPO, ws, { name: "!!!" }), rejectsWith("scaffold/invalid-name", 400));
});

test("createProcess: duplicate id in ANY folder is a 409 (ids are repo-wide)", async () => {
  const ws = workspace();
  await assert.rejects(
    () => createProcess(REPO, ws, { name: "Check Credit", folder: "orders" }),
    rejectsWith("scaffold/process-exists", 409),
  );
  assert.ok(!existsSync(join(ws, "processes", "orders")), "nothing is created on a refused duplicate");
});

test("createProcess: invalid folder and missing config gate like createFolder", async () => {
  const ws = workspace();
  await assert.rejects(
    () => createProcess(REPO, ws, { name: "Ok", folder: "../out" }),
    rejectsWith("scaffold/invalid-folder", 400),
  );
  const empty = tempDir("designiq-scaffold-nocfg2-");
  await assert.rejects(
    () => createProcess(REPO, empty, { name: "Ok" }),
    rejectsWith("scaffold/not-a-content-repo", 422),
  );
});

test("createProcess: processes root at '.' works (config 'processes: .')", async () => {
  const ws = tempDir("designiq-scaffold-root-");
  writeFileSync(join(ws, "designiq.yml"), "processes: .\n");
  const created = await createProcess(REPO, ws, { name: "Intake" });
  assert.equal(created.bpmn, "intake.bpmn");
  assert.equal(created.folder, "");
  assert.ok(existsSync(join(ws, "intake.bpmn")));
});

// ── createDecision ──────────────────────────────────────────────────────────

test("createDecision: writes the template and returns the wire row (dirty)", async () => {
  const ws = workspace();
  const created = await createDecision(REPO, ws, { name: "Credit Check", folder: "orders" });
  assert.deepEqual(created, {
    repo: "acme/models",
    id: "credit-check",
    name: "credit-check",
    path: "processes/orders/credit-check.dmn",
    folder: "orders",
    dirty: true,
    liveSessions: 0,
  });
  const xml = readFileSync(join(ws, "processes", "orders", "credit-check.dmn"), "utf8");
  assert.match(xml, /<decision id="credit-check" name="Credit Check">/);
  assert.match(xml, /<decisionTable id="DecisionTable_credit-check"/, "starts as a decision table");
  assert.match(xml, /<dmndi:DMNShape [^>]*dmnElementRef="credit-check"/, "DMNDI present (DRD renders)");
});

test("createDecision: duplicate .dmn stem in ANY folder is a 409; a same-named PROCESS is not", async () => {
  const ws = workspace();
  await createDecision(REPO, ws, { name: "Credit Check", folder: "orders" });
  await assert.rejects(
    () => createDecision(REPO, ws, { name: "Credit Check" }),
    rejectsWith("scaffold/decision-exists", 409),
  );
  // process ids and decision ids are separate namespaces (different extensions)
  const sameStem = await createDecision(REPO, ws, { name: "Order" });
  assert.equal(sameStem.path, "processes/order.dmn");
});

test("createDecision: invalid name/folder and missing config gate like createProcess", async () => {
  const ws = workspace();
  await assert.rejects(() => createDecision(REPO, ws, { name: "!!!" }), rejectsWith("scaffold/invalid-name", 400));
  await assert.rejects(
    () => createDecision(REPO, ws, { name: "Ok", folder: "../out" }),
    rejectsWith("scaffold/invalid-folder", 400),
  );
  const empty = tempDir("designiq-scaffold-nocfg3-");
  await assert.rejects(
    () => createDecision(REPO, empty, { name: "Ok" }),
    rejectsWith("scaffold/not-a-content-repo", 422),
  );
});

test("createDecision: a symlinked folder escaping the checkout is refused", async () => {
  const ws = workspace();
  const outside = tempDir("designiq-scaffold-outside2-");
  symlinkSync(outside, join(ws, "processes", "evil"));
  await assert.rejects(
    () => createDecision(REPO, ws, { name: "Escape", folder: "evil" }),
    rejectsWith("scaffold/outside-processes-root", 400),
  );
  assert.ok(!existsSync(join(outside, "escape.dmn")), "nothing was written outside the workspace");
});

// ── blank-diagram template ──────────────────────────────────────────────────

test("dmn template: XML ids stay NCNames for digit-leading stems; title is escaped", () => {
  const xml = newDmnXml("2nd-check", `Tom & Jerry's "Check"`);
  assert.match(xml, /<decision id="p-2nd-check" name="Tom &amp; Jerry's &quot;Check&quot;">/);
  assert.match(xml, /dmnElementRef="p-2nd-check"/);
});

test("template: XML ids stay NCNames for digit-leading stems; title is escaped", () => {
  assert.equal(xmlProcessId("order-to-cash"), "order-to-cash");
  assert.equal(xmlProcessId("2nd-level-support"), "p-2nd-level-support");
  assert.equal(escapeXml(`a & <b> "c"`), "a &amp; &lt;b&gt; &quot;c&quot;");
  const xml = newBpmnXml("2nd-level-support", `Tom & Jerry's "Support"`);
  assert.match(xml, /<bpmn:process id="p-2nd-level-support" name="Tom &amp; Jerry's &quot;Support&quot;"/);
  assert.match(xml, /<bpmndi:BPMNPlane id="BPMNPlane_p-2nd-level-support" bpmnElement="p-2nd-level-support">/);
});

// ── createNotationModel (#139): the registry-generic create ─────────────────

test("createNotationModel: creates a wardley map from the blank template, ModelInfo row, opens under the models root", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, {
    notation: "wardley",
    name: "Platform Landscape",
    folder: "maps",
  });
  assert.equal(created.id, "platform-landscape");
  assert.equal(created.notation, "wardley");
  assert.equal(created.path, "processes/maps/platform-landscape.owm");
  assert.equal(created.folder, "maps");
  assert.equal(created.dirty, true);
  assert.equal(readFileSync(join(ws, created.path), "utf8"), "title Platform Landscape\n");
});

test("createNotationModel: team topology template is valid JSON matching the modeler's canonical shape", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "team-topology", name: "Team Landscape" });
  assert.equal(created.path, "processes/team-landscape.tt");
  const doc = JSON.parse(readFileSync(join(ws, created.path), "utf8")) as Record<string, unknown>;
  assert.deepEqual(doc, { version: 3, title: "Team Landscape", nodes: [], interactions: [], flows: [] });
});

test("createNotationModel: event storming board from the title-only .storm template", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "event-storming", name: "Order Checkout" });
  assert.equal(created.path, "processes/order-checkout.storm");
  assert.equal(created.notation, "event-storming");
  assert.equal(readFileSync(join(ws, created.path), "utf8"), "title Order Checkout\n");
});

test("createNotationModel: a board from its header-only template — the codec's canonical text, no phantom diff", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "board", name: "Workshop  Board" });
  assert.equal(created.path, "processes/workshop-board.board");
  assert.equal(created.notation, "board");
  const text = readFileSync(join(ws, created.path), "utf8");
  assert.equal(text, templateFor("board", "workshop-board", "Workshop  Board"));
  const codec = docCodecFor("board")!;
  assert.equal(codec.check?.(text), undefined, "its own reader takes it");
  assert.equal(codec.encode(codec.decode(text)), text, "canonical: the first write-through changes nothing");
  assert.deepEqual(codec.decode(text), { elements: {}, meta: { title: "Workshop Board", version: 1 } });
});

test("createNotationModel: context map from the schema-model's canonical empty document", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "context-map", name: "Conference Planner" });
  assert.equal(created.path, "processes/conference-planner.cm.json");
  assert.equal(created.notation, "context-map");
  assert.equal(created.id, "conference-planner");
  const doc = JSON.parse(readFileSync(join(ws, created.path), "utf8")) as Record<string, unknown>;
  assert.deepEqual(doc, { version: 1, title: "Conference Planner", contexts: [], relationships: [] });
});

test("createNotationModel: value chain from the schema-model's canonical empty document", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "value-chain", name: "Porter Value Chain" });
  assert.equal(created.path, "processes/porter-value-chain.vc.json");
  assert.equal(created.notation, "value-chain");
  assert.equal(created.id, "porter-value-chain");
  const doc = JSON.parse(readFileSync(join(ws, created.path), "utf8")) as Record<string, unknown>;
  assert.deepEqual(doc, { connections: [], elements: [], meta: { name: "Porter Value Chain" }, schemaVersion: 1 });
});

test("createNotationModel: stems are unique PER NOTATION — a wardley map may share a stem with a bpmn process", async () => {
  const ws = workspace(); // workspace() already has processes/order.bpmn
  const created = await createNotationModel(REPO, ws, { notation: "wardley", name: "Order" });
  assert.equal(created.path, "processes/order.owm");
  // …but a SECOND wardley 'order' in another folder is refused
  await assert.rejects(
    () => createNotationModel(REPO, ws, { notation: "wardley", name: "Order", folder: "maps" }),
    rejectsWith("scaffold/model-exists", 409),
  );
});

test("createNotationModel: an unknown notation is a 422", async () => {
  const ws = workspace();
  await assert.rejects(
    () => createNotationModel(REPO, ws, { notation: "uml", name: "Nope" }),
    rejectsWith("scaffold/unknown-notation", 422),
  );
});

test("createNotationModel: a registered notation without a template is a 422 and creates no file", async () => {
  // every shipped notation has a template, so the guard that keeps a future
  // descriptor from creating an empty file is reached through a stand-in
  const registry = NOTATIONS as NotationDescriptor[];
  const stand: NotationDescriptor = {
    ...registry.find((descriptor) => descriptor.id === "markdown")!,
    id: "gitonly",
    extensions: [".gitonly"],
  };
  registry.push(stand);
  try {
    const ws = workspace();
    await assert.rejects(
      () => createNotationModel(REPO, ws, { notation: "gitonly", name: "Nope" }),
      rejectsWith("scaffold/no-template", 422),
    );
    assert.equal(existsSync(join(ws, "processes", "nope.gitonly")), false);
  } finally {
    registry.pop();
  }
});

test("createNotationModel: markdown documents are creatable (a first-class notation)", async () => {
  const ws = workspace();
  const created = await createNotationModel(REPO, ws, { notation: "markdown", name: "Architecture Notes" });
  assert.equal(created.path, "processes/architecture-notes.md");
  assert.equal(readFileSync(join(ws, created.path), "utf8"), "# Architecture Notes\n");
});

test("createNotationModel: a Mermaid diagram is no notation of its own (it is a fence in a document)", async () => {
  const ws = workspace();
  // withdrawn in 5.5: the generic unknown-notation 422, and no file written
  await assert.rejects(
    () => createNotationModel(REPO, ws, { notation: "mermaid", name: "Order Flow" }),
    rejectsWith("scaffold/unknown-notation", 422),
  );
  assert.equal(existsSync(join(ws, "processes", "order-flow.mmd")), false);
});

// ── moveModels (#182) ───────────────────────────────────────────────────────

/** a spy MoveDeps: the rooms currently live + every lineage rename */
function moveDeps(live: string[] = []) {
  const renamed: Array<[string, string]> = [];
  return {
    renamed,
    deps: { liveDocs: () => live, renameLineage: (from: string, to: string) => renamed.push([from, to]) },
  };
}

test("moveModels: a model moves into a (new) folder with its lineage, and back to the root", async () => {
  const ws = workspace();
  const { renamed, deps } = moveDeps();
  const out = await moveModels(REPO, ws, { paths: ["processes/order.bpmn"], folder: "sales/orders" }, deps);
  assert.deepEqual(out.moved, [{ from: "processes/order.bpmn", to: "processes/sales/orders/order.bpmn" }]);
  assert.ok(!existsSync(join(ws, "processes", "order.bpmn")));
  assert.equal(readFileSync(join(ws, "processes", "sales", "orders", "order.bpmn"), "utf8"), "<bpmn/>");
  assert.deepEqual(renamed, [["acme/models/processes/order.bpmn", "acme/models/processes/sales/orders/order.bpmn"]]);
  const back = await moveModels(REPO, ws, { paths: ["processes/sales/orders/order.bpmn"], folder: "" }, deps);
  assert.deepEqual(back.moved, [{ from: "processes/sales/orders/order.bpmn", to: "processes/order.bpmn" }]);
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
});

test("moveModels: a decision takes its tests sidecar along; a model already there is skipped", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "credit.tests.yaml"), "cases: []\n");
  const { renamed, deps } = moveDeps();
  const out = await moveModels(
    REPO,
    ws,
    { paths: ["processes/credit.dmn", "processes/subprocesses/check-credit.bpmn"], folder: "subprocesses" },
    deps,
  );
  assert.deepEqual(out.moved, [
    { from: "processes/credit.dmn", to: "processes/subprocesses/credit.dmn" },
    { from: "processes/credit.tests.yaml", to: "processes/subprocesses/credit.tests.yaml" },
  ]);
  assert.equal(readFileSync(join(ws, "processes", "subprocesses", "credit.tests.yaml"), "utf8"), "cases: []\n");
  assert.equal(renamed.length, 2);
});

test("moveModels: an open model is refused (409) and NOTHING moves — nor any other file of the batch", async () => {
  const ws = workspace();
  const { renamed, deps } = moveDeps(["acme/models/processes/subprocesses/check-credit.bpmn"]);
  await assert.rejects(
    () =>
      moveModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"], folder: "archive" },
        deps,
      ),
    rejectsWith("move/live-session", 409),
  );
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")), "the first file of the batch stayed");
  assert.ok(!existsSync(join(ws, "processes", "archive")), "not even the target folder was created");
  assert.deepEqual(renamed, []);
});

test("moveModels: an occupied destination is a 409 and nothing moves (an orphaned tests sidecar in the target)", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "credit.tests.yaml"), "cases: []\n");
  mkdirSync(join(ws, "processes", "archive"));
  writeFileSync(join(ws, "processes", "archive", "credit.tests.yaml"), "orphan\n");
  await assert.rejects(
    () => moveModels(REPO, ws, { paths: ["processes/credit.dmn"], folder: "archive" }, moveDeps().deps),
    rejectsWith("move/target-exists", 409),
  );
  assert.ok(existsSync(join(ws, "processes", "credit.dmn")), "the decision stayed");
  assert.equal(readFileSync(join(ws, "processes", "archive", "credit.tests.yaml"), "utf8"), "orphan\n");
});

test("moveModels: only discovered models move — foreign files, traversal and bad folders are refused", async () => {
  const ws = workspace();
  const { deps } = moveDeps();
  for (const path of ["designiq.yml", "processes/../designiq.yml", "processes/missing.bpmn"]) {
    await assert.rejects(
      () => moveModels(REPO, ws, { paths: [path], folder: "archive" }, deps),
      rejectsWith("move/unknown-model", 404),
      path,
    );
  }
  await assert.rejects(
    () => moveModels(REPO, ws, { paths: ["processes/order.bpmn"], folder: "../outside" }, deps),
    rejectsWith("scaffold/invalid-folder", 400),
  );
  await assert.rejects(
    () => moveModels(REPO, ws, { paths: [], folder: "archive" }, deps),
    rejectsWith("move/no-paths", 400),
  );
});

test("moveModels: the moves are journaled for the release pairing (#208)", async () => {
  const ws = workspace();
  const journaled: Array<{ from: string; to: string }> = [];
  await moveModels(
    REPO,
    ws,
    { paths: ["processes/order.bpmn"], folder: "archive" },
    { ...moveDeps().deps, recordRenames: async (pairs) => void journaled.push(...pairs) },
  );
  assert.deepEqual(journaled, [{ from: "processes/order.bpmn", to: "processes/archive/order.bpmn" }]);
});

// ── renameModel (#208) ──────────────────────────────────────────────────────

const callerXml = (calls: string, decides: string) =>
  `<definitions><process id="caller"><callActivity id="Call_1" calledElement="${calls}" /><businessRuleTask id="Rule_1" decisionRef="${decides}" /></process></definitions>`;

/** a spy RenameDeps over an in-memory "live content" of the callers */
function renameDeps(opts: { live?: Record<string, string>; failEdit?: string[] } = {}) {
  const ws = { retired: [] as Array<[string, string]>, held: [] as string[][], released: 0 };
  const lineage = { saved: [] as string[], dropped: [] as string[], renamed: [] as Array<[string, string]> };
  const edits = new Map<string, string>();
  const journaled: Array<{ from: string; to: string }> = [];
  const deps = (root: string): RenameDeps => ({
    liveDocs: () => Object.keys(opts.live ?? {}),
    rooms: {
      retire: (room, notice) => {
        ws.retired.push([room, notice]);
        const content = opts.live?.[room];
        if (content === undefined) return undefined;
        const doc = new Y.Doc();
        doc.getText(CONTENT_KEY).insert(0, content);
        return Y.encodeStateAsUpdate(doc);
      },
      hold: (rooms) => {
        ws.held.push(rooms);
        return () => void ws.released++;
      },
    },
    lineage: {
      save: (room) => void lineage.saved.push(room),
      drop: (room) => void lineage.dropped.push(room),
      rename: (from, to) => void lineage.renamed.push([from, to]),
    },
    editContent: async (path, edit) => {
      if (opts.failEdit?.includes(path)) throw new Error("boom");
      edits.set(path, edit(readFileSync(join(root, path), "utf8")));
    },
    recordRenames: async (pairs) => void journaled.push(...pairs),
  });
  return { ws, lineage, edits, journaled, deps };
}

test("renameModel: a closed process gets a new stem, its lineage follows and its callers are rewritten", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "main.bpmn"), callerXml("check-credit", "none"));
  const spy = renameDeps();
  const out = await renameModel(
    REPO,
    ws,
    { path: "processes/subprocesses/check-credit.bpmn", name: "Credit Check" },
    "Petra",
    spy.deps(ws),
  );
  assert.equal(out.id, "credit-check");
  assert.equal(out.path, "processes/subprocesses/credit-check.bpmn");
  assert.deepEqual(out.renamed, [
    { from: "processes/subprocesses/check-credit.bpmn", to: "processes/subprocesses/credit-check.bpmn" },
  ]);
  assert.ok(!existsSync(join(ws, "processes", "subprocesses", "check-credit.bpmn")));
  assert.equal(readFileSync(join(ws, "processes", "subprocesses", "credit-check.bpmn"), "utf8"), "<bpmn/>");
  assert.deepEqual(spy.lineage.renamed, [
    ["acme/models/processes/subprocesses/check-credit.bpmn", "acme/models/processes/subprocesses/credit-check.bpmn"],
  ]);
  assert.deepEqual(out.updatedReferences, ["processes/main.bpmn"]);
  assert.deepEqual(out.failedReferences, []);
  assert.match(spy.edits.get("processes/main.bpmn") ?? "", /calledElement="credit-check"/);
  assert.deepEqual(spy.journaled, out.renamed);
  // the new room was held while the file moved, and released again, the old one too:
  // a load of it still on its way finds no file once it goes on
  assert.deepEqual(spy.ws.held, [
    ["acme/models/processes/subprocesses/check-credit.bpmn", "acme/models/processes/subprocesses/credit-check.bpmn"],
  ]);
  assert.equal(spy.ws.released, 1);
});

test("renameModel: an OPEN decision migrates — notice, final live state to disk + lineage, sidecar along", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn>on disk</dmn>");
  writeFileSync(join(ws, "processes", "credit.tests.yaml"), "cases: []\n");
  writeFileSync(join(ws, "processes", "main.bpmn"), callerXml("order", "credit"));
  const spy = renameDeps({ live: { "acme/models/processes/credit.dmn": "<dmn>live, not yet written</dmn>" } });
  const out = await renameModel(
    REPO,
    ws,
    { path: "processes/credit.dmn", name: "credit-limit" },
    "Petra",
    spy.deps(ws),
  );
  assert.deepEqual(out.renamed, [
    { from: "processes/credit.dmn", to: "processes/credit-limit.dmn" },
    { from: "processes/credit.tests.yaml", to: "processes/credit-limit.tests.yaml" },
  ]);
  // the retired room's peers were told where the document went
  assert.deepEqual(spy.ws.retired[0], [
    "acme/models/processes/credit.dmn",
    JSON.stringify({
      type: "bpmiq/moved", // legacy-name-ok: frozen wire type (MOVED_NOTICE), clients match it
      to: "processes/credit-limit.dmn",
      room: "acme/models/processes/credit-limit.dmn",
      by: "Petra",
    }),
  ]);
  // the LIVE state (ahead of the debounced write-through) is what lands
  assert.equal(readFileSync(join(ws, "processes", "credit-limit.dmn"), "utf8"), "<dmn>live, not yet written</dmn>");
  assert.deepEqual(spy.lineage.saved, ["acme/models/processes/credit-limit.dmn"]);
  assert.deepEqual(spy.lineage.dropped, ["acme/models/processes/credit.dmn"]);
  // the closed sidecar simply took its lineage along
  assert.deepEqual(spy.lineage.renamed, [
    ["acme/models/processes/credit.tests.yaml", "acme/models/processes/credit-limit.tests.yaml"],
  ]);
  assert.equal(readFileSync(join(ws, "processes", "credit-limit.tests.yaml"), "utf8"), "cases: []\n");
  assert.match(spy.edits.get("processes/main.bpmn") ?? "", /decisionRef="credit-limit"/);
  assert.match(spy.edits.get("processes/main.bpmn") ?? "", /calledElement="order"/, "the call link stays");
});

test("renameModel: a caller that cannot be rewritten is reported, the rename stands", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "main.bpmn"), callerXml("order", "none"));
  const spy = renameDeps({ failEdit: ["processes/main.bpmn"] });
  const out = await renameModel(REPO, ws, { path: "processes/order.bpmn", name: "o2c" }, "Petra", spy.deps(ws));
  assert.ok(existsSync(join(ws, "processes", "o2c.bpmn")));
  assert.deepEqual(out.updatedReferences, []);
  assert.deepEqual(out.failedReferences, ["processes/main.bpmn"]);
});

test("renameModel: a model calling ITSELF is rewritten at its new path", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "loop.bpmn"), callerXml("loop", "none"));
  const spy = renameDeps();
  const out = await renameModel(REPO, ws, { path: "processes/loop.bpmn", name: "retry" }, "Petra", spy.deps(ws));
  assert.deepEqual(out.updatedReferences, ["processes/retry.bpmn"]);
  assert.match(spy.edits.get("processes/retry.bpmn") ?? "", /calledElement="retry"/);
});

test("renameModel: same name, empty slug, a taken id, an occupied or still-open target are refused — nothing moves", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "credit.tests.yaml"), "cases: []\n");
  writeFileSync(join(ws, "processes", "archive.tests.yaml"), "orphan\n");
  const spy = renameDeps();
  const cases: Array<[RenameDeps, { path: string; name: string }, string, number]> = [
    [spy.deps(ws), { path: "processes/order.bpmn", name: "Order" }, "rename/unchanged", 400],
    [spy.deps(ws), { path: "processes/order.bpmn", name: "!!!" }, "scaffold/invalid-name", 400],
    // process ids are unique repo-wide — the sub-folder's check-credit counts
    [spy.deps(ws), { path: "processes/order.bpmn", name: "Check credit" }, "rename/model-exists", 409],
    [spy.deps(ws), { path: "processes/missing.bpmn", name: "x" }, "rename/unknown-model", 404],
    [spy.deps(ws), { path: "designiq.yml", name: "x" }, "rename/unknown-model", 404],
    // an orphaned sidecar squats on the new tests path
    [spy.deps(ws), { path: "processes/credit.dmn", name: "archive" }, "rename/target-exists", 409],
    [
      { ...spy.deps(ws), liveDocs: () => ["acme/models/processes/o2c.bpmn"] },
      { path: "processes/order.bpmn", name: "o2c" },
      "rename/target-exists",
      409,
    ],
  ];
  for (const [deps, body, code, status] of cases) {
    await assert.rejects(() => renameModel(REPO, ws, body, "Petra", deps), rejectsWith(code, status), body.name);
  }
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
  assert.ok(existsSync(join(ws, "processes", "credit.dmn")));
  assert.deepEqual(spy.ws.retired, []);
  // a decision MAY share a process's id (separate namespaces, like create)
  const ok = await renameModel(REPO, ws, { path: "processes/credit.dmn", name: "order" }, "Petra", spy.deps(ws));
  assert.equal(ok.path, "processes/order.dmn");
});

// ── duplicateModel (#209) ───────────────────────────────────────────────────

test("duplicateModel: the LIVE content lands next to the source under the new id, the tests sidecar too", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "subprocesses", "credit.dmn"), "<dmn>disk</dmn>");
  writeFileSync(join(ws, "processes", "subprocesses", "credit.tests.yaml"), "cases: [disk]\n");
  const live: Record<string, string> = {
    "processes/subprocesses/credit.dmn": "<dmn>live</dmn>",
    "processes/subprocesses/credit.tests.yaml": "cases: [live]\n",
  };
  const out = await duplicateModel(
    REPO,
    ws,
    { path: "processes/subprocesses/credit.dmn", name: "credit-copy" },
    { readContent: async (path) => live[path] ?? "" },
  );
  assert.deepEqual(out.created, [
    "processes/subprocesses/credit-copy.dmn",
    "processes/subprocesses/credit-copy.tests.yaml",
  ]);
  assert.deepEqual(out.model, {
    repo: "acme/models",
    id: "credit-copy",
    name: "credit-copy",
    path: "processes/subprocesses/credit-copy.dmn",
    notation: "dmn",
    folder: "subprocesses",
    dirty: true,
    liveSessions: 0,
  });
  assert.equal(readFileSync(join(ws, "processes", "subprocesses", "credit-copy.dmn"), "utf8"), "<dmn>live</dmn>");
  assert.equal(
    readFileSync(join(ws, "processes", "subprocesses", "credit-copy.tests.yaml"), "utf8"),
    "cases: [live]\n",
  );
  // the source is untouched
  assert.equal(readFileSync(join(ws, "processes", "subprocesses", "credit.dmn"), "utf8"), "<dmn>disk</dmn>");
});

test("duplicateModel: a taken id is a 409, a failed read leaves no half copy", async () => {
  const ws = workspace();
  await assert.rejects(
    () => duplicateModel(REPO, ws, { path: "processes/order.bpmn", name: "order" }, { readContent: async () => "" }),
    rejectsWith("duplicate/model-exists", 409),
  );
  await assert.rejects(() =>
    duplicateModel(
      REPO,
      ws,
      { path: "processes/order.bpmn", name: "order-copy" },
      {
        readContent: async () => {
          throw new Error("room gone");
        },
      },
    ),
  );
  assert.ok(!existsSync(join(ws, "processes", "order-copy.bpmn")));
});

// ── deleteModels (#210) ─────────────────────────────────────────────────────

test("deleteModels: models go with their tests sidecar and lineage", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "credit.tests.yaml"), "cases: []\n");
  const dropped: string[] = [];
  const out = await deleteModels(
    REPO,
    ws,
    { paths: ["processes/credit.dmn", "processes/order.bpmn", "processes/credit.dmn"] },
    { liveDocs: () => [], dropLineage: (room) => void dropped.push(room) },
  );
  assert.deepEqual(out.deleted, ["processes/credit.dmn", "processes/credit.tests.yaml", "processes/order.bpmn"]);
  for (const path of out.deleted) assert.ok(!existsSync(join(ws, path)), path);
  assert.deepEqual(
    dropped,
    out.deleted.map((p) => `acme/models/${p}`),
  );
  assert.ok(existsSync(join(ws, "processes", "subprocesses", "check-credit.bpmn")), "the rest stays");
});

test("deleteModels, moveModels, renameModel: a sidecar that is a link refuses the whole batch, nothing moves or goes (review H1)", async () => {
  const ws = workspace();
  const outside = tempDir("designiq-outside-");
  writeFileSync(join(outside, "elsewhere.yaml"), "cases: []\n");
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  symlinkSync(join(outside, "elsewhere.yaml"), join(ws, "processes", "credit.tests.yaml"));
  const deps = { liveDocs: () => [], dropLineage: () => {} };
  await assert.rejects(
    () => deleteModels(REPO, ws, { paths: ["processes/order.bpmn", "processes/credit.dmn"] }, deps),
    (e: unknown) => rejectsWith("delete/unsafe-path", 400)(e) && /credit\.tests\.yaml is a symlink/.test(String(e)),
  );
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")), "all or nothing");
  assert.ok(existsSync(join(ws, "processes", "credit.dmn")));
  await assert.rejects(
    () => moveModels(REPO, ws, { paths: ["processes/credit.dmn"], folder: "subprocesses" }, moveDeps().deps),
    rejectsWith("move/unsafe-path", 400),
  );
  await assert.rejects(
    () => renameModel(REPO, ws, { path: "processes/credit.dmn", name: "limit" }, "petra", renameDeps().deps(ws)),
    rejectsWith("rename/unsafe-path", 400),
  );
  assert.ok(existsSync(join(ws, "processes", "credit.dmn")), "nothing moved");
  assert.equal(readFileSync(join(outside, "elsewhere.yaml"), "utf8"), "cases: []\n", "the target untouched");
});

test("listFolders and every model operation: a models folder linked out of the checkout shows and touches nothing (review H1)", async () => {
  const ws = workspace();
  const other = tempDir("designiq-other-");
  mkdirSync(join(other, "private"));
  writeFileSync(join(other, "private", "salaries.md"), "another repository");
  writeFileSync(join(ws, "designiq.yml"), "processes: linked\n");
  symlinkSync(other, join(ws, "linked"));
  assert.deepEqual(await listFolders(ws), { isContentRepo: true, folders: [], otherFiles: [], modelsFolder: "linked" });
  await assert.rejects(
    () =>
      deleteModels(REPO, ws, { paths: ["linked/private/salaries.md"] }, { liveDocs: () => [], dropLineage: () => {} }),
    rejectsWith("delete/unknown-model", 404),
  );
  assert.ok(existsSync(join(other, "private", "salaries.md")));
});

test("deleteModels: one open or unknown model refuses the whole batch — nothing is deleted", async () => {
  const ws = workspace();
  const deps = { liveDocs: () => ["acme/models/processes/subprocesses/check-credit.bpmn"], dropLineage: () => {} };
  await assert.rejects(
    () => deleteModels(REPO, ws, { paths: ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"] }, deps),
    rejectsWith("delete/live-session", 409),
  );
  await assert.rejects(
    () => deleteModels(REPO, ws, { paths: ["processes/order.bpmn", "designiq.yml"] }, deps),
    rejectsWith("delete/unknown-model", 404),
  );
  await assert.rejects(() => deleteModels(REPO, ws, { paths: [" "] }, deps), rejectsWith("delete/no-paths", 400));
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
  assert.ok(existsSync(join(ws, "designiq.yml")));
});

test("renameModel: a failed file rename keeps an OPEN model's live state under its old name", async () => {
  const ws = workspace();
  const spy = renameDeps({ live: { "acme/models/processes/order.bpmn": "<bpmn>unsaved</bpmn>" } });
  // a read-only folder makes the fs rename fail AFTER the retire
  const failing: RenameDeps = { ...spy.deps(ws), liveDocs: () => [] };
  chmodSync(join(ws, "processes"), 0o555);
  try {
    await assert.rejects(() => renameModel(REPO, ws, { path: "processes/order.bpmn", name: "o2c" }, "Petra", failing));
  } finally {
    chmodSync(join(ws, "processes"), 0o755);
  }
  assert.deepEqual(spy.lineage.saved, ["acme/models/processes/order.bpmn"], "the edits stay with the old room");
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
  assert.equal(spy.ws.released, 1, "the new room is released again");
});

test("renameModel: a renamed model takes its todos along (a background job); a decision has none", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "tea.owm"), "title Tea\n");
  const moved: Array<{ from: TodoModelRef; to: { model: string; file: string } }> = [];
  const job = (from: TodoModelRef, to: string) =>
    ({
      id: `move:${from.notation}:${from.id}`,
      kind: "move",
      notation: from.notation,
      from: from.id,
      to,
      total: -1,
      done: 0,
      failed: 0,
      state: "queued",
    }) as const;
  const deps = (): RenameDeps => ({
    ...renameDeps().deps(ws),
    todos: {
      move: (from, to) => {
        moved.push({ from, to });
        return job(from, to.model);
      },
    },
  });
  const out = await renameModel(REPO, ws, { path: "processes/order.bpmn", name: "o2c" }, "Petra", deps());
  assert.deepEqual(moved, [
    { from: { notation: "bpmn", id: "order" }, to: { model: "o2c", file: "processes/o2c.bpmn" } },
  ]);
  assert.deepEqual(out.todoJob, job({ notation: "bpmn", id: "order" }, "o2c"));
  const map = await renameModel(REPO, ws, { path: "processes/tea.owm", name: "Tea house" }, "Petra", deps());
  assert.deepEqual(moved[1], {
    from: { notation: "wardley", id: "tea" },
    to: { model: "tea-house", file: "processes/tea-house.owm" },
  });
  assert.equal(map.todoJob?.notation, "wardley");
  const dmn = await renameModel(REPO, ws, { path: "processes/credit.dmn", name: "limit" }, "Petra", deps());
  assert.equal(dmn.todoJob, undefined);
  assert.equal(moved.length, 2);
});

test("deleteModels: closeTodos closes the deleted models' todos — only when asked, never a decision's", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "credit.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "handbook.md"), "# Handbook\n");
  const closed: TodoModelRef[] = [];
  const todos = {
    close: (from: TodoModelRef) => {
      closed.push(from);
      return {
        id: `close:${from.notation}:${from.id}`,
        kind: "close",
        notation: from.notation,
        from: from.id,
        total: -1,
        done: 0,
        failed: 0,
        state: "queued",
      } as const;
    },
  };
  const kept = await deleteModels(
    REPO,
    ws,
    { paths: ["processes/credit.dmn"] },
    { liveDocs: () => [], dropLineage: () => {}, todos },
  );
  assert.equal(kept.todoJobs, undefined);
  const out = await deleteModels(
    REPO,
    ws,
    {
      paths: ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn", "processes/handbook.md"],
      closeTodos: true,
    },
    { liveDocs: () => [], dropLineage: () => {}, todos },
  );
  assert.deepEqual(closed, [
    { notation: "bpmn", id: "order" },
    { notation: "bpmn", id: "check-credit" },
    { notation: "markdown", id: "handbook" },
  ]);
  assert.deepEqual(
    out.todoJobs?.map((j) => j.id),
    ["close:bpmn:order", "close:bpmn:check-credit", "close:markdown:handbook"],
  );
});

// ── boards: a board names the models it shows by PATH ───────────────────────

const boardCodec = docCodecFor("board")!;
/** a board with one model node per path (n_<i>) and a note */
const boardShowing = (...files: string[]): string =>
  boardCodec.encode({
    meta: { title: "Wall", version: 1 },
    elements: {
      ...Object.fromEntries(
        files.map((file, i) => [
          `n_${i}`,
          { kind: "node", type: "model", file, x: i * 300, y: 0, width: 280, height: 200, z: "a" },
        ]),
      ),
      n_note: { kind: "node", type: "text", text: "Open questions", x: 0, y: 300, width: 200, height: 100, z: "b" },
    },
  });
const shownFiles = (text: string): string[] =>
  Object.values(boardCodec.decode(text).elements)
    .filter((e) => e.type === "model")
    .map((e) => String(e.file));

/** MoveDeps with an editContent spy that rewrites the files themselves */
function boardMoveDeps(ws: string, opts: { failEdit?: string[] } = {}) {
  const edited: string[] = [];
  const deps: MoveDeps = {
    ...moveDeps().deps,
    editContent: async (path, edit) => {
      if (opts.failEdit?.includes(path)) throw new Error("boom");
      edited.push(path);
      writeFileSync(join(ws, path), edit(readFileSync(join(ws, path), "utf8")));
    },
  };
  return { deps, edited };
}

test("renameModel: a board that shows the renamed model is rewritten — only its model node's file", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "wall.board"), boardShowing("processes/subprocesses/check-credit.bpmn"));
  const spy = renameDeps();
  const deps: RenameDeps = {
    ...spy.deps(ws),
    // the real retarget over the board's text (content.ts editContent hands it the canonical text)
    editContent: async (path, edit) => void spy.edits.set(path, edit(readFileSync(join(ws, path), "utf8"))),
  };
  const out = await renameModel(
    REPO,
    ws,
    { path: "processes/subprocesses/check-credit.bpmn", name: "Credit Check" },
    "Petra",
    deps,
  );
  assert.deepEqual(out.updatedReferences, ["processes/wall.board"]);
  const after = spy.edits.get("processes/wall.board") ?? "";
  assert.deepEqual(shownFiles(after), ["processes/subprocesses/credit-check.bpmn"]);
  assert.equal(boardCodec.decode(after).elements.n_note?.text, "Open questions", "the rest of the board stays");
  // the same retarget a closed board's text gets from retargetRefs directly
  assert.equal(
    after,
    retargetRefs("board", boardShowing("processes/subprocesses/check-credit.bpmn"), {
      notation: "bpmn",
      from: "check-credit",
      to: "credit-check",
    }),
  );
});

test("moveModels: the boards that show a moved model follow it to its new path, a stale path included", async () => {
  const ws = workspace();
  writeFileSync(
    join(ws, "processes", "wall.board"),
    boardShowing("processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"),
  );
  // names order.bpmn where it was before an earlier move: it still shows that model (by id)
  writeFileSync(join(ws, "processes", "stale.board"), boardShowing("processes/archive/order.bpmn"));
  writeFileSync(join(ws, "processes", "other.board"), boardShowing("processes/subprocesses/check-credit.bpmn"));
  const { deps, edited } = boardMoveDeps(ws);
  const out = await moveModels(REPO, ws, { paths: ["processes/order.bpmn"], folder: "sales" }, deps);
  assert.deepEqual(out.moved, [{ from: "processes/order.bpmn", to: "processes/sales/order.bpmn" }]);
  assert.deepEqual(out.updatedReferences.sort(), ["processes/stale.board", "processes/wall.board"]);
  assert.deepEqual(out.failedReferences, []);
  assert.deepEqual(
    edited.sort(),
    ["processes/stale.board", "processes/wall.board"],
    "a board that shows no moved model is left alone",
  );
  const wall = readFileSync(join(ws, "processes", "wall.board"), "utf8");
  assert.deepEqual(shownFiles(wall), ["processes/sales/order.bpmn", "processes/subprocesses/check-credit.bpmn"]);
  assert.equal(boardCodec.decode(wall).elements.n_note?.text, "Open questions");
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "stale.board"), "utf8")), [
    "processes/sales/order.bpmn",
  ]);
});

/** a workspace whose boards also name order.bpmn's stem by paths that are not that model */
function sameStemWorkspace(): string {
  const ws = workspace();
  // a duplicate stem git brought in: discovery keeps processes/order.bpmn (the first by path),
  // so the index resolves every node named order.bpmn to it
  mkdirSync(join(ws, "processes", "v2"));
  writeFileSync(join(ws, "processes", "v2", "order.bpmn"), "<bpmn/>");
  writeFileSync(
    join(ws, "processes", "wall.board"),
    boardShowing(
      "processes/order.bpmn",
      "processes/v2/order.bpmn", // another file with the same stem
      "docs/order.bpmn", // outside the models folder, no file there
      "processes/archive/order.bpmn", // stale: where order.bpmn was before an earlier move
    ),
  );
  // shows only the other file
  writeFileSync(join(ws, "processes", "v2.board"), boardShowing("processes/v2/order.bpmn"));
  return ws;
}

test("moveModels: a node showing another file with the same stem, or a path outside the models folder, keeps its path", async () => {
  const ws = sameStemWorkspace();
  const { deps, edited } = boardMoveDeps(ws);
  const out = await moveModels(REPO, ws, { paths: ["processes/order.bpmn"], folder: "sales" }, deps);
  assert.deepEqual(out.updatedReferences, ["processes/wall.board"], "the board that shows only the other file is none");
  assert.deepEqual(edited, ["processes/wall.board"]);
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "wall.board"), "utf8")), [
    "processes/sales/order.bpmn",
    "processes/v2/order.bpmn",
    "docs/order.bpmn",
    "processes/sales/order.bpmn",
  ]);
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "v2.board"), "utf8")), ["processes/v2/order.bpmn"]);
});

test("renameModel: a node showing another file with the same stem, or a path outside the models folder, keeps its path", async () => {
  const ws = sameStemWorkspace();
  const spy = renameDeps();
  const deps: RenameDeps = {
    ...spy.deps(ws),
    editContent: async (path, edit) => void spy.edits.set(path, edit(readFileSync(join(ws, path), "utf8"))),
  };
  const out = await renameModel(REPO, ws, { path: "processes/order.bpmn", name: "Billing" }, "Petra", deps);
  assert.deepEqual(
    out.updatedReferences,
    ["processes/wall.board"],
    "the board that shows only the other file is no caller",
  );
  assert.deepEqual([...spy.edits.keys()], ["processes/wall.board"]);
  assert.deepEqual(shownFiles(spy.edits.get("processes/wall.board") ?? ""), [
    "processes/billing.bpmn",
    "processes/v2/order.bpmn",
    "docs/order.bpmn",
    "processes/archive/billing.bpmn",
  ]);
});

test("moveModels: a board moved along is rewritten at its new path; one that cannot be rewritten is reported", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "wall.board"), boardShowing("processes/order.bpmn"));
  writeFileSync(join(ws, "processes", "broken.board"), boardShowing("processes/order.bpmn"));
  const { deps } = boardMoveDeps(ws, { failEdit: ["processes/broken.board"] });
  const out = await moveModels(
    REPO,
    ws,
    { paths: ["processes/order.bpmn", "processes/wall.board"], folder: "sales" },
    deps,
  );
  assert.deepEqual(out.updatedReferences, ["processes/sales/wall.board"]);
  assert.deepEqual(out.failedReferences, ["processes/broken.board"], "the move stands, the board is named");
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "sales", "wall.board"), "utf8")), [
    "processes/sales/order.bpmn",
  ]);
  assert.ok(existsSync(join(ws, "processes", "sales", "order.bpmn")));
});

/** PreviewRooms over in-memory rooms: who is in each loaded room, and its live text */
function previewSpy(rooms: Record<string, { attended: boolean; content?: string }>) {
  const retired: Array<[string, string | undefined]> = [];
  const held: string[][] = [];
  const saved: string[] = [];
  let released = 0;
  const previews: PreviewRooms = {
    attended: (room) => rooms[room]?.attended ?? false,
    retire: (room, notice) => {
      retired.push([room, notice]);
      const content = rooms[room]?.content;
      if (content === undefined) return undefined;
      const doc = new Y.Doc();
      doc.getText(CONTENT_KEY).insert(0, content);
      return Y.encodeStateAsUpdate(doc);
    },
    hold: (r) => {
      held.push(r);
      return () => void released++;
    },
    saveLineage: (room) => void saved.push(room),
    by: "Petra",
  };
  return { previews, retired, held, saved, released: () => released };
}

test("moveModels: a room only a board previews moves along — notice, live state to the new file, lineage", async () => {
  const ws = workspace();
  const room = "acme/models/processes/order.bpmn";
  const spy = previewSpy({ [room]: { attended: false, content: "<bpmn>live, not yet written</bpmn>" } });
  const { renamed, deps } = moveDeps([room]);
  const out = await moveModels(
    REPO,
    ws,
    { paths: ["processes/order.bpmn"], folder: "sales" },
    { ...deps, previews: spy.previews },
  );
  assert.deepEqual(out.moved, [{ from: "processes/order.bpmn", to: "processes/sales/order.bpmn" }]);
  // the board's session is told where the model went (it opens it there)
  assert.deepEqual(spy.retired, [
    [
      room,
      JSON.stringify({
        type: "bpmiq/moved", // legacy-name-ok: frozen wire type (MOVED_NOTICE), clients match it
        to: "processes/sales/order.bpmn",
        room: "acme/models/processes/sales/order.bpmn",
        by: "Petra",
      }),
    ],
  ]);
  // what the room held, ahead of the debounced write-through, is the moved file
  assert.equal(
    readFileSync(join(ws, "processes", "sales", "order.bpmn"), "utf8"),
    "<bpmn>live, not yet written</bpmn>",
  );
  assert.deepEqual(renamed, [[room, "acme/models/processes/sales/order.bpmn"]]);
  assert.deepEqual(spy.saved, ["acme/models/processes/sales/order.bpmn"], "the final state is the new room's lineage");
  // the new room's loads waited until the file was in place, a load of the old one too
  assert.deepEqual(spy.held, [["acme/models/processes/order.bpmn", "acme/models/processes/sales/order.bpmn"]]);
  assert.equal(spy.released(), 1);
});

test("moveModels: a room a person is in still refuses (409), previews or not — and nothing moves", async () => {
  const ws = workspace();
  const order = "acme/models/processes/order.bpmn";
  const credit = "acme/models/processes/subprocesses/check-credit.bpmn";
  const spy = previewSpy({ [order]: { attended: false, content: "<bpmn/>" }, [credit]: { attended: true } });
  const { renamed, deps } = moveDeps([order, credit]);
  await assert.rejects(
    () =>
      moveModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"], folder: "archive" },
        { ...deps, previews: spy.previews },
      ),
    rejectsWith("move/live-session", 409),
  );
  assert.deepEqual(spy.retired, [], "not even the previewed room was retired");
  assert.deepEqual(renamed, []);
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
  // without a presence read, every loaded room refuses as before
  await assert.rejects(
    () => moveModels(REPO, ws, { paths: ["processes/order.bpmn"], folder: "archive" }, deps),
    rejectsWith("move/live-session", 409),
  );
});

test("moveModels, deleteModels: the refusal names who has the file open, so the person can ask them (review of wave A)", async () => {
  const credit = "acme/models/processes/subprocesses/check-credit.bpmn";
  const file = "processes/subprocesses/check-credit.bpmn";
  const spy = previewSpy({ [credit]: { attended: true } });
  const named = { ...spy.previews, people: (room: string) => (room === credit ? ["Ana Example (@ana)"] : []) };
  const refusedNaming = (code: string, people: string[], message: string) => (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, code);
    assert.equal(e.message, message);
    assert.deepEqual(e.details, { files: [file], people });
    return true;
  };
  const byAna = `'${file}' is open in a live editing session by Ana Example (@ana): ask them to close it, then try again`;
  await assert.rejects(
    () =>
      moveModels(
        REPO,
        workspace(),
        { paths: [file], folder: "archive" },
        { ...moveDeps([credit]).deps, previews: named },
      ),
    refusedNaming("move/live-session", ["Ana Example (@ana)"], byAna),
  );
  await assert.rejects(
    () =>
      deleteModels(
        REPO,
        workspace(),
        { paths: [file] },
        { liveDocs: () => [credit], dropLineage: () => undefined, previews: named },
      ),
    refusedNaming("delete/live-session", ["Ana Example (@ana)"], byAna),
  );
  // nobody to name (no presence read): the refusal says what to wait for
  await assert.rejects(
    () => moveModels(REPO, workspace(), { paths: [file], folder: "archive" }, moveDeps([credit]).deps),
    refusedNaming("move/live-session", [], `'${file}' is open in a live editing session: try again once it is closed`),
  );
  // a person who opened it after the check is named the same way
  let checks = 0;
  await assert.rejects(
    () =>
      deleteModels(
        REPO,
        workspace(),
        { paths: [file] },
        { liveDocs: () => (++checks === 1 ? [] : [credit]), dropLineage: () => undefined, previews: named },
      ),
    refusedNaming("delete/live-session", ["Ana Example (@ana)"], byAna),
  );
});

test("moveModels, deleteModels: a room loaded since the check is retired before its file moves or goes", async () => {
  // a REST or MCP save opened it after the check: its store wrote the old file back
  for (const op of ["move", "delete"] as const) {
    const ws = workspace();
    const order = "acme/models/processes/order.bpmn";
    const spy = previewSpy({ [order]: { attended: false, content: "<bpmn>saved meanwhile</bpmn>" } });
    let checks = 0;
    // not loaded when the operation looks, loaded when the file is about to go
    const liveDocs = () => (++checks === 1 ? [] : [order]);
    const dropped: string[] = [];
    if (op === "move") {
      await moveModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn"], folder: "sales" },
        { liveDocs, renameLineage: () => undefined, previews: spy.previews },
      );
      assert.equal(
        readFileSync(join(ws, "processes", "sales", "order.bpmn"), "utf8"),
        "<bpmn>saved meanwhile</bpmn>",
        "what it held moved with the file",
      );
    } else {
      await deleteModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn"] },
        { liveDocs, dropLineage: (room) => void dropped.push(room), previews: spy.previews },
      );
      assert.deepEqual(spy.held, [[order]], "a load of it on its way waited until its file went");
      assert.equal(spy.released(), 1);
    }
    assert.equal(spy.retired.length, 1, `${op}: retired`);
    assert.equal(spy.retired[0]?.[0], order);
    assert.ok(!existsSync(join(ws, "processes", "order.bpmn")));
  }
  // one a person opened since refuses, as at the check
  const ws = workspace();
  const order = "acme/models/processes/order.bpmn";
  const spy = previewSpy({ [order]: { attended: true } });
  let checks = 0;
  await assert.rejects(
    () =>
      deleteModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn"] },
        { liveDocs: () => (++checks === 1 ? [] : [order]), dropLineage: () => undefined, previews: spy.previews },
      ),
    rejectsWith("delete/live-session", 409),
  );
  assert.deepEqual(spy.retired, []);
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
});

test("moveModels, deleteModels: a person who opened a model of the batch after the check refuses it before any file moves or goes", async () => {
  // all or nothing (#210): the refusal of the second model came after the first had moved or
  // gone, without the journal and the boards' rewrite, and a retry skipped the moved file
  for (const op of ["move", "delete"] as const) {
    const ws = workspace();
    const credit = "acme/models/processes/subprocesses/check-credit.bpmn";
    const spy = previewSpy({ [credit]: { attended: true } });
    let checks = 0;
    // nothing loaded when the operation looks; a person opens the second model meanwhile
    const liveDocs = () => (++checks === 1 ? [] : [credit]);
    const paths = ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"];
    const lineage: string[] = [];
    const journaled: unknown[] = [];
    const done =
      op === "move"
        ? moveModels(
            REPO,
            ws,
            { paths, folder: "archive" },
            {
              liveDocs,
              renameLineage: (from) => void lineage.push(from),
              recordRenames: async (pairs) => void journaled.push(...pairs),
              previews: spy.previews,
            },
          )
        : deleteModels(
            REPO,
            ws,
            { paths },
            { liveDocs, dropLineage: (room) => void lineage.push(room), previews: spy.previews },
          );
    await assert.rejects(done, rejectsWith(`${op}/live-session`, 409));
    assert.ok(existsSync(join(ws, "processes", "order.bpmn")), `${op}: the first model is still in place`);
    assert.ok(existsSync(join(ws, "processes", "subprocesses", "check-credit.bpmn")));
    assert.deepEqual(lineage, [], `${op}: no lineage moved or dropped`);
    assert.deepEqual(journaled, []);
    assert.deepEqual(spy.retired, []);
    assert.equal(spy.released(), 1, `${op}: the held loads go on`);
  }
});

test("deleteModels: a room only a board previews is retired with its file; one a person is in refuses", async () => {
  const ws = workspace();
  const order = "acme/models/processes/order.bpmn";
  const credit = "acme/models/processes/subprocesses/check-credit.bpmn";
  const spy = previewSpy({ [order]: { attended: false, content: "<bpmn/>" }, [credit]: { attended: true } });
  const dropped: string[] = [];
  const deps = { liveDocs: () => [order, credit], dropLineage: (room: string) => void dropped.push(room) };
  await assert.rejects(
    () =>
      deleteModels(
        REPO,
        ws,
        { paths: ["processes/order.bpmn", "processes/subprocesses/check-credit.bpmn"] },
        { ...deps, previews: spy.previews },
      ),
    rejectsWith("delete/live-session", 409),
  );
  assert.deepEqual(spy.retired, []);
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")));
  const out = await deleteModels(REPO, ws, { paths: ["processes/order.bpmn"] }, { ...deps, previews: spy.previews });
  assert.deepEqual(out.deleted, ["processes/order.bpmn"]);
  // retired without a notice (there is nowhere to send the board), so it never writes the file back
  assert.deepEqual(spy.retired, [[order, undefined]]);
  assert.ok(!existsSync(join(ws, "processes", "order.bpmn")));
  assert.deepEqual(dropped, [order]);
});

// ── the repository's chain (review L12) ────────────────────────────────────

/** a chain like WorkspaceManager.withRepo's: each op after the one before */
function chain() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(op: () => Promise<T>): Promise<T> => {
    const next = tail.catch(() => undefined).then(op);
    tail = next;
    return next;
  };
}

test("renameModel: two renames onto one name at once: one wins, the other is a 409, no model is written over", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "conc-one.bpmn"), '<process id="conc-one"/>');
  writeFileSync(join(ws, "processes", "conc-two.bpmn"), '<process id="conc-two"/>');
  const serial = chain();
  const spy = renameDeps();
  const outcomes = await Promise.allSettled([
    renameModel(REPO, ws, { path: "processes/conc-one.bpmn", name: "conc same" }, "Petra", {
      ...spy.deps(ws),
      serial,
    }),
    renameModel(REPO, ws, { path: "processes/conc-two.bpmn", name: "conc same" }, "Max", {
      ...spy.deps(ws),
      serial,
    }),
  ]);
  assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1, "one rename went through");
  const refused = outcomes.find((o) => o.status === "rejected") as PromiseRejectedResult;
  assert.ok(refused.reason instanceof AppError && refused.reason.status === 409, String(refused.reason));
  const left = ["conc-one", "conc-two"].filter((stem) => existsSync(join(ws, "processes", `${stem}.bpmn`)));
  assert.equal(left.length, 1, "the other model is still where it was");
  assert.match(readFileSync(join(ws, "processes", "conc-same.bpmn"), "utf8"), /conc-(one|two)/);
});

test("renameModel: without a chain, a target that appears meanwhile is never written over (no-replace rename)", async () => {
  const ws = workspace();
  const spy = renameDeps();
  const deps: RenameDeps = {
    ...spy.deps(ws),
    // a colleague's file lands under the new name right while the rename runs
    rooms: {
      ...spy.deps(ws).rooms,
      hold: (rooms) => {
        writeFileSync(join(ws, "processes", "subprocesses", "credit-check.bpmn"), "<colleague/>");
        return spy.deps(ws).rooms.hold(rooms);
      },
    },
  };
  await assert.rejects(
    renameModel(REPO, ws, { path: "processes/subprocesses/check-credit.bpmn", name: "Credit Check" }, "Petra", deps),
    rejectsWith("rename/raced", 409),
  );
  assert.equal(readFileSync(join(ws, "processes", "subprocesses", "credit-check.bpmn"), "utf8"), "<colleague/>");
  assert.ok(existsSync(join(ws, "processes", "subprocesses", "check-credit.bpmn")), "the model stays put");
});

test("moveModels + deleteModels at once: a moved file is never reported deleted", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "pq-one.bpmn"), "<one/>");
  writeFileSync(join(ws, "processes", "pq-two.bpmn"), "<two/>");
  const serial = chain();
  const [moved, deleted] = await Promise.allSettled([
    moveModels(
      REPO,
      ws,
      { paths: ["processes/pq-one.bpmn", "processes/pq-two.bpmn"], folder: "pqf" },
      {
        ...moveDeps().deps,
        serial,
      },
    ),
    deleteModels(REPO, ws, { paths: ["processes/pq-two.bpmn"] }, { liveDocs: () => [], dropLineage: () => {}, serial }),
  ]);
  assert.equal(moved.status, "fulfilled");
  assert.equal(deleted.status, "rejected", "the delete ran after the move: pq-two is no model there any more");
  assert.ok(existsSync(join(ws, "processes", "pqf", "pq-two.bpmn")), "and the moved file is still there");
});

test("moveModels: a move cut off part way journals what moved, then says so", async () => {
  const ws = workspace();
  writeFileSync(join(ws, "processes", "m-one.bpmn"), "<one/>");
  writeFileSync(join(ws, "processes", "m-two.bpmn"), "<two/>");
  const journaled: Array<{ from: string; to: string }> = [];
  const deps: MoveDeps = {
    liveDocs: () => [],
    renameLineage: (from) => {
      // the second file goes away under the move (out of band)
      if (from.endsWith("m-one.bpmn")) rmSync(join(ws, "processes", "m-two.bpmn"));
    },
    recordRenames: async (pairs) => void journaled.push(...pairs),
  };
  await assert.rejects(
    moveModels(REPO, ws, { paths: ["processes/m-one.bpmn", "processes/m-two.bpmn"], folder: "dest" }, deps),
    rejectsWith("move/raced", 409),
  );
  assert.deepEqual(journaled, [{ from: "processes/m-one.bpmn", to: "processes/dest/m-one.bpmn" }]);
});

test("deleteModels: closeTodos closes the todos of a model main never had at once, though closeTodosOnMerge is there (review L15)", async () => {
  const ws = workspace();
  const closedNow: TodoModelRef[] = [];
  const out = await deleteModels(
    REPO,
    ws,
    { paths: ["processes/order.bpmn"], closeTodos: true },
    {
      liveDocs: () => [],
      dropLineage: () => {},
      todos: {
        close: (from) => {
          closedNow.push(from);
          return {
            id: "x",
            kind: "close",
            notation: from.notation,
            from: from.id,
            total: -1,
            done: 0,
            failed: 0,
            state: "queued",
          };
        },
      },
      // the workspace's answer for a model created live and never released
      closeTodosOnMerge: async (closes) => closes,
    },
  );
  assert.deepEqual(closedNow, [{ notation: "bpmn", id: "order" }]);
  assert.equal(out.todoJobs?.length, 1);
});

test("deleteModels: closeTodos with closeTodosOnMerge records them for the merge, closes nothing now (review L15)", async () => {
  const ws = workspace();
  const closedNow: TodoModelRef[] = [];
  const recorded: Array<{ path: string } & TodoModelRef> = [];
  const out = await deleteModels(
    REPO,
    ws,
    { paths: ["processes/order.bpmn"], closeTodos: true },
    {
      liveDocs: () => [],
      dropLineage: () => {},
      todos: {
        close: (from) => {
          closedNow.push(from);
          return {
            id: "x",
            kind: "close",
            notation: from.notation,
            from: from.id,
            total: -1,
            done: 0,
            failed: 0,
            state: "queued",
          };
        },
      },
      closeTodosOnMerge: async (closes) => {
        recorded.push(...closes);
        return [];
      },
    },
  );
  assert.deepEqual(out, { deleted: ["processes/order.bpmn"] });
  assert.deepEqual(closedNow, []);
  assert.deepEqual(recorded, [{ path: "processes/order.bpmn", notation: "bpmn", id: "order" }]);
});

// ── folders: rename and delete with everything in them (review L98) ─────────

/** a workspace whose folder sales/ holds a process, a decision with its tests, a board, a subfolder and a keeper */
function salesWorkspace(): string {
  const ws = workspace();
  mkdirSync(join(ws, "processes", "sales", "emea"), { recursive: true });
  writeFileSync(join(ws, "processes", "sales", ".gitkeep"), "");
  writeFileSync(join(ws, "processes", "sales", "quote.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "sales", "emea", "discount.dmn"), "<dmn/>");
  writeFileSync(join(ws, "processes", "sales", "emea", "discount.tests.yaml"), "cases: []\n");
  // a board inside the folder and one outside it, both showing the quote
  writeFileSync(join(ws, "processes", "sales", "pipeline.board"), boardShowing("processes/sales/quote.bpmn"));
  writeFileSync(
    join(ws, "processes", "wall.board"),
    boardShowing("processes/sales/quote.bpmn", "processes/order.bpmn"),
  );
  return ws;
}

const SALES_FILES = [
  "processes/sales/.gitkeep",
  "processes/sales/emea/discount.dmn",
  "processes/sales/emea/discount.tests.yaml",
  "processes/sales/pipeline.board",
  "processes/sales/quote.bpmn",
];

test("renameFolder: the folder moves whole, each file's lineage follows, the renames are journaled and the boards follow", async () => {
  const ws = salesWorkspace();
  const { deps, edited } = boardMoveDeps(ws);
  const renamed: Array<[string, string]> = [];
  const journaled: Array<{ from: string; to: string }> = [];
  const out = await renameFolder(
    REPO,
    ws,
    { path: "sales", name: "sales-2026" },
    {
      ...deps,
      renameLineage: (from, to) => void renamed.push([from, to]),
      recordRenames: async (pairs) => void journaled.push(...pairs),
    },
  );
  assert.equal(out.path, "sales-2026");
  const moved = SALES_FILES.map((from) => ({ from, to: from.replace("processes/sales/", "processes/sales-2026/") }));
  assert.deepEqual(out.moved, moved);
  assert.deepEqual(journaled, moved, "the release ships them as renames");
  assert.deepEqual(
    renamed,
    moved.map(({ from, to }) => [`acme/models/${from}`, `acme/models/${to}`]),
  );
  assert.ok(!existsSync(join(ws, "processes", "sales")));
  assert.equal(readFileSync(join(ws, "processes", "sales-2026", "emea", "discount.dmn"), "utf8"), "<dmn/>");
  assert.ok(existsSync(join(ws, "processes", "sales-2026", ".gitkeep")));
  // a model keeps its id: the board outside follows the new path, and so does the one that moved along, at its new path
  assert.deepEqual(out.updatedReferences.sort(), ["processes/sales-2026/pipeline.board", "processes/wall.board"]);
  assert.deepEqual(edited.sort(), ["processes/sales-2026/pipeline.board", "processes/wall.board"]);
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "wall.board"), "utf8")), [
    "processes/sales-2026/quote.bpmn",
    "processes/order.bpmn",
  ]);
  assert.deepEqual(shownFiles(readFileSync(join(ws, "processes", "sales-2026", "pipeline.board"), "utf8")), [
    "processes/sales-2026/quote.bpmn",
  ]);
  assert.deepEqual((await listFolders(ws)).folders, ["sales-2026", "sales-2026/emea", "subprocesses"]);
});

test("renameFolder: a file a person has open refuses the rename (409) and nothing moves; a board's preview moves along", async () => {
  const ws = salesWorkspace();
  const quote = "acme/models/processes/sales/quote.bpmn";
  const discount = "acme/models/processes/sales/emea/discount.dmn";
  const spy = previewSpy({
    [quote]: { attended: false, content: "<bpmn>live</bpmn>" },
    [discount]: { attended: true },
  });
  const { renamed, deps } = moveDeps([quote, discount]);
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "sales", name: "deals" }, { ...deps, previews: spy.previews }),
    rejectsWith("folder/live-session", 409),
  );
  assert.deepEqual(spy.retired, [], "not even the previewed room was retired");
  assert.deepEqual(renamed, []);
  assert.ok(existsSync(join(ws, "processes", "sales", "quote.bpmn")), "nothing moved");
  // without a presence read every loaded room refuses
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "sales", name: "deals" }, moveDeps([quote]).deps),
    rejectsWith("folder/live-session", 409),
  );
  // the refusal names the file and who has it open: the person can ask them
  const named = { ...spy.previews, people: (room: string) => (room === discount ? ["Ana Example (@ana)"] : []) };
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "sales", name: "deals" }, { ...deps, previews: named }),
    (e: unknown) => {
      assert.ok(e instanceof AppError);
      assert.equal(e.code, "folder/live-session");
      assert.equal(
        e.message,
        "A file in 'sales' is open in a live editing session: 'processes/sales/emea/discount.dmn' (open by Ana " +
          "Example (@ana)). A folder changes only while nobody has a file in it open: ask Ana Example (@ana) to close " +
          "it, then try again.",
      );
      assert.deepEqual(e.details, { files: ["processes/sales/emea/discount.dmn"], people: ["Ana Example (@ana)"] });
      return true;
    },
  );
  // the board's preview alone: it moves along, told the new path, its live state the moved file
  const alone = previewSpy({ [quote]: { attended: false, content: "<bpmn>live</bpmn>" } });
  await renameFolder(
    REPO,
    ws,
    { path: "sales", name: "deals" },
    { ...moveDeps([quote]).deps, previews: alone.previews },
  );
  assert.equal(alone.retired.length, 1);
  assert.match(alone.retired[0]?.[1] ?? "", /processes\/deals\/quote\.bpmn/);
  assert.equal(readFileSync(join(ws, "processes", "deals", "quote.bpmn"), "utf8"), "<bpmn>live</bpmn>");
  assert.deepEqual(alone.saved, ["acme/models/processes/deals/quote.bpmn"]);
  // every new room's loads waited until the files were in place, a load of an old one too
  assert.deepEqual(alone.held, [
    SALES_FILES.flatMap((file) => [
      `acme/models/${file}`,
      `acme/models/${file.replace("processes/sales/", "processes/deals/")}`,
    ]),
  ]);
  assert.equal(alone.released(), 1);
});

test("renameFolder: the same name changes nothing; a bad name, a taken one, the models folder and an unknown or linked folder are refused", async () => {
  const ws = salesWorkspace();
  const { deps } = moveDeps();
  assert.deepEqual(await renameFolder(REPO, ws, { path: "sales", name: "sales" }, deps), {
    path: "sales",
    moved: [],
    updatedReferences: [],
    failedReferences: [],
  });
  for (const name of ["a/b", ".hidden", "node_modules", "a b", ""]) {
    await assert.rejects(() => renameFolder(REPO, ws, { path: "sales", name }, deps), /folder|name/, name);
  }
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "sales", name: "subprocesses" }, deps),
    rejectsWith("folder/exists", 409),
  );
  await assert.rejects(() => renameFolder(REPO, ws, { path: "", name: "x" }, deps), rejectsWith("folder/invalid", 400));
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "nope", name: "x" }, deps),
    rejectsWith("folder/unknown", 404),
  );
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "order.bpmn", name: "x" }, deps),
    rejectsWith("folder/unknown", 404),
  );
  const outside = tempDir("designiq-scaffold-outside-");
  symlinkSync(outside, join(ws, "processes", "evil"));
  await assert.rejects(
    () => renameFolder(REPO, ws, { path: "evil", name: "x" }, deps),
    rejectsWith("scaffold/outside-processes-root", 400),
  );
  assert.ok(existsSync(join(ws, "processes", "sales", "quote.bpmn")), "nothing moved");
});

/** a board's image nodes, by the file each shows */
const shownImages = (text: string): string[] =>
  Object.values(boardCodec.decode(text).elements)
    .filter((e) => e.type === "image")
    .map((e) => String(e.file));

/** a board that shows `model` and the image `image` (an image node names a repository file by path, as a model node does) */
const boardWithImage = (model: string, image: string): string =>
  boardCodec.encode({
    meta: { title: "Wall", version: 1 },
    elements: {
      n_model: { kind: "node", type: "model", file: model, x: 0, y: 0, width: 280, height: 200, z: "a" },
      n_logo: { kind: "node", type: "image", file: image, x: 300, y: 0, width: 120, height: 80, z: "b" },
    },
  });

test("renameFolder: the boards that show an image in the folder follow its new path, the board moved along with it too (review L98)", async () => {
  const ws = workspace();
  mkdirSync(join(ws, "processes", "sales"), { recursive: true });
  writeFileSync(join(ws, "processes", "sales", "quote.bpmn"), "<bpmn/>");
  writeFileSync(join(ws, "processes", "sales", "logo.png"), "png");
  // a board in the folder and one outside it, each showing the quote and the logo
  writeFileSync(
    join(ws, "processes", "sales", "sales.board"),
    boardWithImage("processes/sales/quote.bpmn", "processes/sales/logo.png"),
  );
  writeFileSync(
    join(ws, "processes", "overview.board"),
    boardWithImage("processes/sales/quote.bpmn", "processes/sales/logo.png"),
  );
  // an image on another board, outside the folder: it stays as it is
  writeFileSync(join(ws, "processes", "elsewhere.board"), boardWithImage("processes/order.bpmn", "assets/logo.png"));

  assert.deepEqual(await folderUsage(REPO, ws, "sales"), {
    path: "sales",
    files: ["processes/sales/logo.png", "processes/sales/quote.bpmn", "processes/sales/sales.board"],
    imageBoards: ["processes/overview.board"],
  });
  assert.deepEqual((await listFolders(ws)).otherFiles, ["sales/logo.png"], "the listing counts what is no model");
  // who has a file in it open: the dialog names whom to ask (acceptance)
  const usage = await folderUsage(REPO, ws, "sales", (room) =>
    room === "acme/models/processes/sales/quote.bpmn" ? ["Ana Example (@ana)"] : undefined,
  );
  assert.deepEqual(usage.openBy, [{ path: "processes/sales/quote.bpmn", people: ["Ana Example (@ana)"] }]);

  const { deps, edited } = boardMoveDeps(ws);
  const out = await renameFolder(REPO, ws, { path: "sales", name: "clients" }, deps);
  assert.deepEqual(out.updatedReferences.sort(), ["processes/clients/sales.board", "processes/overview.board"]);
  assert.deepEqual(edited.sort(), ["processes/clients/sales.board", "processes/overview.board"]);
  for (const board of [join(ws, "processes", "overview.board"), join(ws, "processes", "clients", "sales.board")]) {
    const text = readFileSync(board, "utf8");
    assert.deepEqual(shownFiles(text), ["processes/clients/quote.bpmn"]);
    assert.deepEqual(shownImages(text), ["processes/clients/logo.png"], "the image node follows too");
  }
  assert.deepEqual(shownImages(readFileSync(join(ws, "processes", "elsewhere.board"), "utf8")), ["assets/logo.png"]);
  await assert.rejects(() => folderUsage(REPO, ws, "sales"), rejectsWith("folder/unknown", 404));
});

test("deleteFolder: everything in it goes, each file's lineage with it, and its models' todos close only when asked", async () => {
  const ws = salesWorkspace();
  const dropped: string[] = [];
  const closed: TodoModelRef[] = [];
  const todos = {
    close: (from: TodoModelRef) => {
      closed.push(from);
      return {
        id: `close:${from.notation}:${from.id}`,
        kind: "close",
        notation: from.notation,
        from: from.id,
        total: -1,
        done: 0,
        failed: 0,
        state: "queued",
      } as const;
    },
  };
  const out = await deleteFolder(
    REPO,
    ws,
    { path: "sales", closeTodos: true },
    { liveDocs: () => [], dropLineage: (room) => void dropped.push(room), todos },
  );
  assert.equal(out.path, "sales");
  assert.deepEqual(out.deleted, SALES_FILES);
  assert.deepEqual(
    dropped,
    SALES_FILES.map((file) => `acme/models/${file}`),
  );
  assert.ok(!existsSync(join(ws, "processes", "sales")));
  assert.ok(existsSync(join(ws, "processes", "order.bpmn")), "the rest stays");
  // the process has todos, a decision and a board have none
  assert.deepEqual(closed, [{ notation: "bpmn", id: "quote" }]);
  assert.deepEqual(
    out.todoJobs?.map((j) => j.id),
    ["close:bpmn:quote"],
  );
  assert.deepEqual((await listFolders(ws)).folders, ["subprocesses"]);
});

test("deleteFolder: a file a person has open refuses the delete (409) and nothing goes; a board's preview is retired with it", async () => {
  const ws = salesWorkspace();
  const quote = "acme/models/processes/sales/quote.bpmn";
  const discount = "acme/models/processes/sales/emea/discount.dmn";
  const spy = previewSpy({ [quote]: { attended: false, content: "<bpmn/>" }, [discount]: { attended: true } });
  const dropped: string[] = [];
  const deps = { liveDocs: () => [quote, discount], dropLineage: (room: string) => void dropped.push(room) };
  await assert.rejects(
    () => deleteFolder(REPO, ws, { path: "sales" }, { ...deps, previews: spy.previews }),
    rejectsWith("folder/live-session", 409),
  );
  await assert.rejects(() => deleteFolder(REPO, ws, { path: "sales" }, deps), rejectsWith("folder/live-session", 409));
  assert.deepEqual(spy.retired, []);
  assert.deepEqual(dropped, []);
  assert.ok(existsSync(join(ws, "processes", "sales", "quote.bpmn")), "nothing went");

  const alone = previewSpy({ [quote]: { attended: false, content: "<bpmn/>" } });
  await deleteFolder(
    REPO,
    ws,
    { path: "sales" },
    { liveDocs: () => [quote], dropLineage: () => {}, previews: alone.previews },
  );
  // retired without a notice: there is nowhere to send the board, and it never writes the file back
  assert.deepEqual(alone.retired, [[quote, undefined]]);
  assert.ok(!existsSync(join(ws, "processes", "sales")));
});

test("deleteFolder: the models folder itself, an unknown folder and a linked one are refused", async () => {
  const ws = salesWorkspace();
  const deps = { liveDocs: () => [], dropLineage: () => {} };
  await assert.rejects(() => deleteFolder(REPO, ws, { path: "/" }, deps), rejectsWith("folder/invalid", 400));
  await assert.rejects(() => deleteFolder(REPO, ws, { path: "nope" }, deps), rejectsWith("folder/unknown", 404));
  await assert.rejects(
    () => deleteFolder(REPO, ws, { path: "../x" }, deps),
    rejectsWith("scaffold/invalid-folder", 400),
  );
  const outside = tempDir("designiq-scaffold-outside-");
  writeFileSync(join(outside, "keep.bpmn"), "<bpmn/>");
  symlinkSync(outside, join(ws, "processes", "evil"));
  await assert.rejects(
    () => deleteFolder(REPO, ws, { path: "evil" }, deps),
    rejectsWith("scaffold/outside-processes-root", 400),
  );
  assert.ok(existsSync(join(outside, "keep.bpmn")), "nothing outside the workspace was touched");
});

test("renameFolder, deleteFolder: they check and change in the repository's chain, as a move and a delete do (review L12)", async () => {
  for (const op of ["rename", "delete"] as const) {
    const ws = salesWorkspace();
    let free!: () => void;
    const busy = new Promise<void>((resolve) => (free = resolve));
    let asked = 0;
    // the chain is busy (a catch-up, another operation): the folder op waits behind it
    const serial = <T>(run: () => Promise<T>): Promise<T> => {
      asked++;
      return busy.then(run);
    };
    const done: Promise<unknown> =
      op === "rename"
        ? renameFolder(REPO, ws, { path: "sales", name: "deals" }, { ...moveDeps().deps, serial })
        : deleteFolder(REPO, ws, { path: "sales" }, { liveDocs: () => [], dropLineage: () => {}, serial });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(asked, 1, `${op}: in the chain`);
    assert.ok(existsSync(join(ws, "processes", "sales", "quote.bpmn")), `${op}: nothing changes before its turn`);
    free();
    await done;
    assert.equal(existsSync(join(ws, "processes", "sales")), false, `${op}: done in its turn`);
  }
});

test("renameFolder, deleteFolder: a board's preview is retired once its store on its way wrote its file, a room loaded since the check too", async () => {
  for (const op of ["rename", "delete"] as const) {
    const ws = salesWorkspace();
    const quote = "acme/models/processes/sales/quote.bpmn";
    const spy = previewSpy({ [quote]: { attended: false, content: "<bpmn>stored at the retire</bpmn>" } });
    // not loaded when the operation looks, loaded when the folder is about to go
    let checks = 0;
    const liveDocs = () => (++checks === 1 ? [] : [quote]);
    // the retire hands its state back once a store still on its way wrote its file
    const previews: PreviewRooms = {
      ...spy.previews,
      retire: async (room, notice) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return spy.previews.retire(room, notice);
      },
    };
    if (op === "rename") {
      await renameFolder(REPO, ws, { path: "sales", name: "deals" }, { ...moveDeps().deps, liveDocs, previews });
      assert.equal(
        readFileSync(join(ws, "processes", "deals", "quote.bpmn"), "utf8"),
        "<bpmn>stored at the retire</bpmn>",
        "what it held moved with the folder",
      );
    } else {
      await deleteFolder(REPO, ws, { path: "sales" }, { liveDocs, dropLineage: () => {}, previews });
      assert.equal(existsSync(join(ws, "processes", "sales")), false);
    }
    assert.deepEqual(
      spy.retired.map(([room]) => room),
      [quote],
      `${op}: retired`,
    );
    assert.equal(spy.released(), 1, `${op}: the loads it held go on`);
  }
});

test("deleteFolder: closeTodos with closeTodosOnMerge records its models for the merge and closes nothing now (review L15)", async () => {
  const ws = salesWorkspace();
  const closedNow: TodoModelRef[] = [];
  const recorded: Array<{ path: string } & TodoModelRef> = [];
  const out = await deleteFolder(
    REPO,
    ws,
    { path: "sales", closeTodos: true },
    {
      liveDocs: () => [],
      dropLineage: () => {},
      todos: {
        close: (from) => {
          closedNow.push(from);
          return {
            id: `close:${from.notation}:${from.id}`,
            kind: "close",
            notation: from.notation,
            from: from.id,
            total: -1,
            done: 0,
            failed: 0,
            state: "queued",
          };
        },
      },
      closeTodosOnMerge: async (closes) => {
        recorded.push(...closes);
        return [];
      },
    },
  );
  // a model with todos alone: never a decision's tests, the keeper, or a decision or a board (no todos)
  assert.deepEqual(recorded, [{ path: "processes/sales/quote.bpmn", notation: "bpmn", id: "quote" }]);
  assert.deepEqual(closedNow, []);
  assert.equal(out.todoJobs, undefined);
});
