/**
 * The use-cases (src/application/): create_model for all nine notations, the
 * widget's load, save and version calls in the Live Host's wire shapes, the text
 * lane's save, list_models, the op lane's content I/O and the decision tests over
 * the file store.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { NOTATIONS } from "@designiq/notations";

import type { RepoContext } from "../src/application/context.ts";
import { getDecisionTests, runDecisionTests, saveDecisionTests } from "../src/application/decisions.ts";
import { modelEditIo } from "../src/application/model-io.ts";
import {
  createModel,
  listModels,
  listWidgetModels,
  modelVersion,
  readModel,
  saveModel,
  saveModelText,
} from "../src/application/models.ts";
import { validateModels } from "../src/application/validate.ts";
import { Refusal } from "../src/domain/refusal.ts";
import type { ContentStore } from "../src/ports/content-store.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";

/** one new model path per notation, by its first extension */
const NEW_PATHS: Record<string, string> = {
  bpmn: "processes/new-order.bpmn",
  dmn: "processes/discount.dmn",
  wardley: "processes/tea-shop.owm",
  "team-topology": "processes/teams.tt",
  "event-storming": "processes/order-flow.storm",
  "context-map": "processes/domains.cm.json",
  "value-chain": "processes/chain.vc.json",
  markdown: "processes/notes.md",
  board: "processes/wall.board",
};

test("create_model makes a model of every one of the nine notations, and each validates without an error", async () => {
  assert.deepEqual(Object.keys(NEW_PATHS).sort(), NOTATIONS.map((n) => n.id).sort(), "one path per notation");
  const ctx = contextFor(makeRepo());
  for (const [notation, path] of Object.entries(NEW_PATHS)) {
    const created = await createModel(ctx, { path, title: "Created model" });
    assert.equal(created.notation, notation);
    assert.equal(created.path, path);
    assert.equal(created.repo, ctx.id);
    assert.equal(created.errors, 0, `${path}: errors`);
    assert.equal(created.warnings, 0, `${path}: warnings`);
    assert.deepEqual(created.diagnostics, [], `${path}: diagnostics`);
    assert.equal(created.baseVersion, baseVersionOf(readFileSync(join(ctx.repo.root, path), "utf8")));
    const validated = await validateModels(ctx, { path });
    assert.equal(validated.errors, 0, `${path}: validate errors`);
    // a blank decision table: the decision gate notes it has no rules and no tests yet
    if (notation !== "dmn") assert.equal(validated.warnings, 0, `${path}: validate warnings`);
  }
  const all = await validateModels(ctx);
  assert.equal(all.checked, 9);
  assert.equal(all.errors, 0, "validate of the whole repository");
  const listed = await listModels(ctx);
  assert.equal(listed.models.length, 9);
  for (const m of listed.models) assert.equal(m.errors, 0, `${m.path}: list_models errors`);
});

test("create_model titles a model by its stem when no title is given, and refuses what it cannot make", async () => {
  const ctx = contextFor(makeRepo({ "processes/order.bpmn": bpmnProcess() }));
  await createModel(ctx, { path: "processes/2nd-level-support.bpmn" });
  const listed = await listModels(ctx, { notation: "bpmn" });
  const created = listed.models.find((m) => m.path === "processes/2nd-level-support.bpmn");
  assert.equal(created?.name, "2nd-level-support");
  await assert.rejects(
    createModel(ctx, { path: "processes/order.bpmn" }),
    (e) => e instanceof Refusal && e.code === "path/exists",
  );
  await assert.rejects(
    createModel(ctx, { path: "processes/readme.txt" }),
    (e) => e instanceof Refusal && e.code === "path/not-a-model",
  );
  await assert.rejects(
    createModel(ctx, { path: "elsewhere/x.bpmn" }),
    (e) => e instanceof Refusal && e.code === "path/outside-models",
  );
});

test("create_model never makes a second model of a notation with a file name another one has, in any folder", async () => {
  const ctx = contextFor(
    makeRepo({
      "processes/tea.owm": "title Tea shop\n",
      "processes/a/cup.owm": "title Cup\n",
      "processes/b/cup.wmap": "title Shadowed cup\n",
    }),
  );
  const cases: Array<[string, string]> = [
    ["processes/maps/tea.owm", "processes/tea.owm"],
    ["processes/tea.wmap", "processes/tea.owm"],
    // a stem two files have already: the one list_models keeps is named
    ["processes/c/cup.owm", "processes/a/cup.owm"],
  ];
  for (const [path, other] of cases) {
    await assert.rejects(
      createModel(ctx, { path }),
      (e) =>
        e instanceof Refusal &&
        e.code === "path/same-name" &&
        e.message.includes(other) &&
        JSON.stringify(e.facts) === JSON.stringify({ path, other }),
      path,
    );
    assert.throws(() => readFileSync(join(ctx.repo.root, path)), /ENOENT/, `${path}: nothing written`);
  }
  // the path gate speaks first: a path outside the models folder is refused as that
  await assert.rejects(
    createModel(ctx, { path: "elsewhere/tea.owm" }),
    (e) => e instanceof Refusal && e.code === "path/outside-models",
  );
  // another notation's stem is its own namespace (order.bpmn beside order.dmn)
  assert.equal((await createModel(ctx, { path: "processes/tea.storm" })).path, "processes/tea.storm");
  assert.deepEqual(
    (await listModels(ctx, { notation: "wardley" })).models.map((m) => m.path),
    ["processes/a/cup.owm", "processes/tea.owm"],
    "the maps the user had stay listed",
  );
});

test("get_model_content, save_model_content and model_version answer in the Live Host's shapes (the read without its xml alias)", async () => {
  const ctx = contextFor(makeRepo({ "processes/order.bpmn": bpmnProcess() }));
  const path = "processes/order.bpmn";
  const loaded = await readModel(ctx, path);
  assert.deepEqual(loaded, {
    repo: ctx.id,
    path,
    content: bpmnProcess(),
    baseVersion: baseVersionOf(bpmnProcess()),
  });
  // in parts of at most so many bytes on the wire: the part from where the last one ended, and where the next starts
  const text = bpmnProcess();
  const first = await readModel(ctx, path, { maxBytes: 200 });
  assert.ok(
    first.next !== undefined && first.next > 0 && first.next < text.length,
    "a part, and where the next starts",
  );
  const parts = [first.content];
  for (let from: number | undefined = first.next; from !== undefined;) {
    const part = await readModel(ctx, path, { from, maxBytes: 200 });
    assert.equal(part.baseVersion, first.baseVersion);
    parts.push(part.content);
    from = part.next;
  }
  assert.ok(parts.length > 2, "several parts");
  assert.equal(parts.join(""), text, "the parts are the text");
  assert.deepEqual(await readModel(ctx, path, { from: text.length + 5, maxBytes: 200 }), {
    repo: ctx.id,
    path,
    content: "",
    baseVersion: first.baseVersion,
  });
  assert.deepEqual(await modelVersion(ctx, path), { repo: ctx.id, path, baseVersion: loaded.baseVersion });

  const next = bpmnProcess("order", "Order handling");
  const saved = await saveModel(ctx, { path, content: next, baseVersion: loaded.baseVersion });
  assert.deepEqual(saved, { ok: true, path, baseVersion: baseVersionOf(next), warnings: [] });

  const stale = await saveModel(ctx, { path, content: bpmnProcess("order", "Mine"), baseVersion: loaded.baseVersion });
  assert.deepEqual(stale, {
    ok: false,
    conflict: true,
    path,
    currentContent: next,
    baseVersion: baseVersionOf(next),
    message: "the document changed since your last read; re-derive your edit against currentContent and retry",
  });

  // the widget saves with lint "warn": errors are reported, the file is written
  const undrawn = bpmnProcess("order", "Order", '\n    <bpmn:task id="Task_2" name="Ship order" />');
  const warned = await saveModel(ctx, { path, content: undrawn, baseVersion: baseVersionOf(next) });
  assert.ok(warned.ok && (warned.errors ?? []).length > 0);

  rmSync(join(ctx.repo.root, path));
  assert.deepEqual(await modelVersion(ctx, path), { repo: ctx.id, path, baseVersion: null });
});

test("save_model_content: a refused save carries the validator's text for the widget only", async () => {
  const ctx = contextFor(makeRepo({ "processes/order.bpmn": bpmnProcess() }));
  const path = "processes/order.bpmn";
  const base = (await readModel(ctx, path)).baseVersion;
  await assert.rejects(
    saveModel(ctx, { path, content: "<bpmn:definitions>", baseVersion: base, lint: "block" }),
    (e) =>
      e instanceof Refusal &&
      e.code === "content/invalid-model" &&
      e.message.startsWith(`Refused: ${path} would not pass the save gate:\n- bpmn/xml`) &&
      typeof e.widgetMessage === "string" &&
      e.widgetMessage.startsWith("validation failed:") &&
      // its facts: the path and the sanitized findings the message lists
      e.facts?.path === path &&
      Array.isArray(e.facts.diagnostics) &&
      e.facts.diagnostics.length > 0 &&
      (e.facts.diagnostics as string[]).every((d) => e.message.includes(`\n- ${d}`)),
  );
});

test("the text lane's save: sanitized findings, and a conflict without the file's text", async () => {
  const ctx = contextFor(makeRepo({ "processes/order.bpmn": bpmnProcess() }));
  const path = "processes/order.bpmn";
  const base = (await readModel(ctx, path)).baseVersion;
  const next = bpmnProcess("order", "Order handling");
  const saved = await saveModelText(ctx, { path, content: next, baseVersion: base });
  assert.deepEqual(saved, { ok: true, path, baseVersion: baseVersionOf(next), warnings: [] });
  const stale = await saveModelText(ctx, { path, content: bpmnProcess(), baseVersion: base });
  assert.deepEqual(stale, {
    ok: false,
    conflict: true,
    path,
    baseVersion: baseVersionOf(next),
    message: `${path} changed on disk since your baseVersion; read its outline again and repeat the edit.`,
  });
  // lint "block" by default: a text with validator errors is refused
  const undrawn = bpmnProcess("order", "Order", '\n    <bpmn:task id="Task_2" name="Ship order" />');
  await assert.rejects(
    saveModelText(ctx, { path, content: undrawn, baseVersion: baseVersionOf(next) }),
    (e) => e instanceof Refusal && e.code === "content/invalid-model" && /\(Task_2\)/.test(e.message),
  );
  assert.equal(readFileSync(join(ctx.repo.root, path), "utf8"), next);
});

test("list_models: names, summaries and finding counts, filtered by notation", async () => {
  const ctx = contextFor(
    makeRepo({
      "processes/order.bpmn": bpmnProcess(),
      "processes/notes.md": "# Release notes\n\n## One\n\n## Two\n",
      "processes/teams.tt": "{ not json",
    }),
  );
  const listed = await listModels(ctx);
  assert.equal(listed.repo, ctx.id);
  assert.equal(listed.root, ctx.repo.root);
  const byPath = new Map(listed.models.map((m) => [m.path, m]));
  assert.equal(byPath.get("processes/order.bpmn")?.name, "Order");
  assert.equal(byPath.get("processes/order.bpmn")?.errors, 0);
  assert.deepEqual(byPath.get("processes/notes.md"), {
    path: "processes/notes.md",
    notation: "markdown",
    name: "Release notes",
    summary: "Document with 3 sections",
    errors: 0,
    warnings: 0,
  });
  assert.equal(byPath.get("processes/teams.tt")?.errors, 1);
  assert.equal(byPath.get("processes/teams.tt")?.name, null);
  const bpmn = await listModels(ctx, { notation: "bpmn" });
  assert.deepEqual(
    bpmn.models.map((m) => m.path),
    ["processes/order.bpmn"],
  );
});

test("widget_list_models' use-case: one notation of the models folder, one per stem, by path, names and no text", async () => {
  const ctx = contextFor(
    makeRepo({
      "processes/order.bpmn": bpmnProcess("order", "Order"),
      "processes/b/order.bpmn": bpmnProcess("order_b", "Shadowed order"),
      "processes/a-intake.bpmn": bpmnProcess("intake", "Intake"),
      "processes/broken.bpmn": "<not a process",
      "processes/notes.md": "# Notes\n",
      "elsewhere.bpmn": bpmnProcess("elsewhere", "Elsewhere"),
    }),
  );
  const listed = await listWidgetModels(ctx, "bpmn");
  assert.deepEqual(listed, {
    repo: ctx.id,
    root: ctx.repo.root,
    models: [
      { path: "processes/a-intake.bpmn", notation: "bpmn", name: "Intake" },
      // first by path among the two "order" stems, so processes/order.bpmn is left out, as list_models does
      { path: "processes/b/order.bpmn", notation: "bpmn", name: "Shadowed order" },
      { path: "processes/broken.bpmn", notation: "bpmn", name: null },
    ],
    more: 0,
  });
  assert.deepEqual(
    (await listModels(ctx, { notation: "bpmn" })).models.map((m) => m.path),
    listed.models.map((m) => m.path),
    "the same rows as list_models",
  );
  assert.deepEqual((await listWidgetModels(ctx, "dmn")).models, [], "a notation without models: none");
});

test("widget_list_models' use-case without a notation: every notation of the models folder, one per notation and stem, by path", async () => {
  const ctx = contextFor(
    makeRepo({
      "processes/order.bpmn": bpmnProcess("order", "Order"),
      "processes/b/order.bpmn": bpmnProcess("order_b", "Shadowed order"),
      "processes/order.storm": "event Order Placed [620, 300]\n",
      "processes/notes.md": "# Release notes\n",
      "processes/tea.owm": "title Tea shop\ncomponent Cup [0.5, 0.5]\n",
      "processes/.hidden/secret.owm": "title Hidden map\n",
      "elsewhere.bpmn": bpmnProcess("elsewhere", "Elsewhere"),
    }),
  );
  const listed = await listWidgetModels(ctx, undefined);
  assert.deepEqual(listed, {
    repo: ctx.id,
    root: ctx.repo.root,
    models: [
      // the duplicates rule is per notation: the Event Storming board shares the process's stem and stays
      { path: "processes/b/order.bpmn", notation: "bpmn", name: "Shadowed order" },
      { path: "processes/notes.md", notation: "markdown", name: "Release notes" },
      { path: "processes/order.storm", notation: "event-storming", name: null },
      { path: "processes/tea.owm", notation: "wardley", name: "Tea shop" },
    ],
    more: 0,
  });
  // the filter across notations: every word in the path or the name, whatever the notation
  assert.deepEqual(
    (await listWidgetModels(ctx, undefined, { query: "order" })).models.map((m) => m.path),
    ["processes/b/order.bpmn", "processes/order.storm"],
  );
  assert.deepEqual(
    (await listWidgetModels(ctx, undefined, { query: "RELEASE" })).models.map((m) => m.path),
    ["processes/notes.md"],
    "by a Markdown document's title",
  );
});

test("a model file that cannot be read (denied, busy) is listed without a name; it never fails the listing", async () => {
  const base = contextFor(
    makeRepo({
      "processes/a.owm": "title Tea shop\ncomponent Cup [0.5, 0.5]\n",
      "processes/b.owm": "title Held map\n",
    }),
  );
  // what readFileSync throws for a file of another user (mode 000), or one another program holds on Windows
  for (const code of ["EACCES", "EBUSY", "EPERM"]) {
    const denied = Object.assign(new Error(`${code}: open ${join(base.repo.root, "processes/b.owm")}`), {
      code,
      syscall: "open",
      path: join(base.repo.root, "processes/b.owm"),
    });
    const store = {
      list: (repo: RepoContext["repo"]) => base.store.list(repo),
      read: async (repo: RepoContext["repo"], path: string) => {
        if (path === "processes/b.owm") throw denied;
        return base.store.read(repo, path);
      },
    } as unknown as ContentStore;
    const ctx: RepoContext = { ...base, store };
    assert.deepEqual(
      (await listWidgetModels(ctx, "wardley")).models,
      [
        { path: "processes/a.owm", notation: "wardley", name: "Tea shop" },
        { path: "processes/b.owm", notation: "wardley", name: null },
      ],
      `${code}: widget_list_models lists both`,
    );
    const listed = await listModels(ctx);
    assert.deepEqual(
      listed.models.map((m) => [m.path, m.name, m.summary]),
      [
        ["processes/a.owm", "Tea shop", listed.models[0]!.summary],
        ["processes/b.owm", null, `not readable: ${code}`],
      ],
      `${code}: list_models lists both and says why one has no summary`,
    );
  }
});

test("the op lane's content I/O: read, a compare-and-set write, a dry run, the model ids", async () => {
  const ctx = contextFor(makeRepo({ "processes/order.bpmn": bpmnProcess(), "processes/rules.dmn": "<x/>" }));
  const io = modelEditIo(ctx);
  const path = "processes/order.bpmn";
  const read = await io.read(path);
  assert.equal(read.content, bpmnProcess());
  const next = bpmnProcess("order", "Order handling");
  const written = await io.write(path, { content: next, baseVersion: read.baseVersion });
  assert.ok(written.ok);
  assert.equal(written.result.baseVersion, baseVersionOf(next));
  assert.equal(written.previous, bpmnProcess());
  assert.equal(written.next, next);
  const stale = await io.write(path, { content: bpmnProcess(), baseVersion: read.baseVersion });
  assert.ok(!stale.ok && stale.conflict.code === "content/conflict");
  assert.equal((await io.check(path, { content: next })).ok, true);
  const ids = await io.modelIds();
  assert.deepEqual([...(ids?.get("bpmn") ?? [])], ["order"]);
  assert.deepEqual([...(ids?.get("dmn") ?? [])], ["rules"]);
});

test("decision tests: get, save (created, then with the token), run, conflict and refusals", async () => {
  const ctx = contextFor(makeRepo());
  await createModel(ctx, { path: "processes/discount.dmn", title: "Discount" });
  const dmn = "processes/discount.dmn";
  assert.deepEqual(await getDecisionTests(ctx, dmn), {
    exists: false,
    path: "processes/discount.tests.yaml",
    decisionPath: dmn,
  });
  const suite = { cases: [{ name: "any order", given: {} }] };
  const created = await saveDecisionTests(ctx, dmn, suite);
  assert.ok("created" in created && created.created);
  const stored = await getDecisionTests(ctx, dmn);
  assert.ok(stored.exists);
  assert.equal(stored.baseVersion, created.baseVersion);
  assert.equal(stored.suite.cases.length, 1);

  await assert.rejects(
    saveDecisionTests(ctx, dmn, suite),
    (e) => e instanceof Refusal && e.code === "decision-tests/base-version-required",
  );
  const two = { cases: [...suite.cases, { name: "another order", given: {} }] };
  const replaced = await saveDecisionTests(ctx, dmn, two, { baseVersion: created.baseVersion });
  assert.ok("created" in replaced && !replaced.created);
  const conflict = await saveDecisionTests(ctx, dmn, suite, { baseVersion: created.baseVersion });
  assert.ok("conflict" in conflict && conflict.conflict.code === "content/conflict");

  const run = await runDecisionTests(ctx, dmn);
  assert.equal(run.decisionPath, dmn);
  assert.equal(run.testsPath, "processes/discount.tests.yaml");
  assert.equal(run.cases.length, 2);
  assert.ok(!JSON.stringify(run).includes("cases:"), "run_decision_tests carries no YAML");
  const inline = await runDecisionTests(ctx, dmn, { cases: [{ name: "inline", given: {} }] });
  assert.equal(inline.testsPath, null);

  await assert.rejects(
    runDecisionTests(ctx, "processes/missing.dmn"),
    (e) => e instanceof Refusal && e.code === "path/not-found",
  );
  writeFileSync(join(ctx.repo.root, "processes/order.bpmn"), bpmnProcess());
  await assert.rejects(
    getDecisionTests(ctx, "processes/order.bpmn"),
    (e) => e instanceof Refusal && e.code === "decision/not-dmn",
  );
});

test("validate of a decision with 280,000 findings answers with its counts: no stack overflow on the way", async () => {
  // 70,000 rules without an entry: the model checks and the decision gate find an input and an output entry missing
  // in each. The gate's findings, pushed as the arguments of one call, overflowed the stack: "validate failed
  // (internal error)"
  const rules = Array.from({ length: 70_000 }, (_, i) => `<rule id="r${i}"/>`).join("\n");
  const dmn = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="Defs" name="M" namespace="http://designiq.dev/dmn/m">
  <decision id="many" name="Many">
    <decisionTable id="DT" hitPolicy="FIRST">
      <input id="Input_1" label="x"><inputExpression id="IE_1" typeRef="number"><text>x</text></inputExpression></input>
      <output id="Output_1" name="r" typeRef="number" />
${rules}
    </decisionTable>
  </decision>
</definitions>
`;
  const ctx = contextFor(makeRepo({ "processes/many.dmn": dmn }));
  const validated = await validateModels(ctx, { path: "processes/many.dmn" });
  assert.ok(validated.errors >= 280_000, `${validated.errors} errors`);
  assert.ok(validated.diagnostics.length > 0);
  assert.equal(validated.more, validated.errors + validated.warnings - validated.diagnostics.length);
});
