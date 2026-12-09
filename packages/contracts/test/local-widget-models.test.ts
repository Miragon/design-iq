/**
 * designIQ local's app-only wires for the modeler's "Open…" and "New …"
 * (widget_list_models, widget_create_model; ADR 0010): the arguments the
 * widget's bridge sends and the answers the local server pins with `satisfies`,
 * so the Live Host can implement the same two tools later against the same
 * shapes. The satisfies clauses and the @ts-expect-error lines are the
 * compile-time half (pnpm typecheck covers test/): a field renamed, dropped or
 * made optional on one side breaks the build, not the widget.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  LocalAppCallArgs,
  WidgetCreateModelArgs,
  WidgetCreateModelWire,
  WidgetListModelsArgs,
  WidgetListModelsWire,
  WidgetModelWire,
} from "../src/live-host.ts";

const REPO = "models@1a2b3c4d";
const ROOT = "/work/models";

test("widget_list_models: the widget names a notation or none and may filter; the answer is paths, notations and names, never text, and how many more", () => {
  const loaded = { widgetKey: "k", repo: REPO, notation: "wardley" } satisfies WidgetListModelsArgs;
  // before a read named the root id, a read passes the open call's root, as every app-only read does
  const first = { widgetKey: "k", root: ROOT, notation: "wardley" } satisfies WidgetListModelsArgs;
  // the picker asks again with its filter text when an answer left models out
  const filtered = {
    widgetKey: "k",
    repo: REPO,
    notation: "wardley",
    query: "tea shop",
  } satisfies WidgetListModelsArgs;
  // @ts-expect-error the query is the filter's text, nothing else
  const wrongQuery: WidgetListModelsArgs = { widgetKey: "k", repo: REPO, notation: "wardley", query: ["tea"] };
  // without a notation: the models of every notation, as the tree's filter asks across them
  const every = { widgetKey: "k", repo: REPO, query: "tea" } satisfies WidgetListModelsArgs;
  // @ts-expect-error a notation is a registry id, one string
  const twoNotations: WidgetListModelsArgs = { widgetKey: "k", repo: REPO, notation: ["wardley", "bpmn"] };
  // @ts-expect-error the key is required, as on every app-only call
  const noKey: WidgetListModelsArgs = { repo: REPO, notation: "wardley" };
  const answer = {
    repo: REPO,
    root: ROOT,
    models: [
      { path: "maps/a.owm", notation: "wardley", name: "Tea shop" },
      { path: "maps/b.wmap", notation: "wardley", name: null },
    ],
    more: 0,
  } satisfies WidgetListModelsWire;
  // @ts-expect-error every answer says how many models it left out, 0 when none
  const noMore: WidgetListModelsWire = { repo: REPO, root: ROOT, models: [] };
  const capped: WidgetListModelsWire = { ...answer, more: 312 };
  const row: WidgetModelWire = answer.models[0]!;
  // @ts-expect-error a model without a title says so with null, never by leaving the field out
  const untitled: WidgetModelWire = { path: "maps/c.owm", notation: "wardley" };
  assert.deepEqual(Object.keys(row).sort(), ["name", "notation", "path"], "a row: path, notation and name");
  assert.deepEqual(
    Object.keys(answer).sort(),
    ["models", "more", "repo", "root"],
    "the answer: the rows, how many more, the root and its id",
  );
  assert.equal(capped.more, 312);
  assert.equal(noMore.models.length, 0);
  assert.equal(filtered.query, "tea shop");
  assert.equal(wrongQuery.notation, "wardley");
  assert.equal(loaded.notation, first.notation);
  assert.equal("notation" in every, false);
  assert.equal(twoNotations.repo, REPO);
  assert.equal(noKey.notation, "wardley");
  assert.equal(untitled.path, "maps/c.owm");
});

test("widget_create_model: a write names the root id; the answer is the path, its version, the notation and the root", () => {
  const args = {
    widgetKey: "k",
    repo: REPO,
    notation: "wardley",
    path: "maps/coffee.owm",
    title: "Coffee",
  } satisfies WidgetCreateModelArgs;
  const untitled: WidgetCreateModelArgs = { widgetKey: "k", repo: REPO, notation: "bpmn", path: "p/new.bpmn" };
  // @ts-expect-error a write needs the root id the widget loaded from, as save_model_content does
  const noRepo: WidgetCreateModelArgs = { widgetKey: "k", notation: "bpmn", path: "p/new.bpmn" };
  // @ts-expect-error notation is required: a create names the notation of the model it makes
  const noNotation: WidgetCreateModelArgs = { widgetKey: "k", repo: REPO, path: "p/new.bpmn" };
  // the shared fields mean what they mean on every other app-only call
  const shared: Pick<LocalAppCallArgs, "widgetKey" | "repo" | "root" | "path"> = args;
  const answer = {
    repo: REPO,
    path: "maps/coffee.owm",
    version: "sha256:0123",
    notation: "wardley",
    root: ROOT,
  } satisfies WidgetCreateModelWire;
  const { version, ...rest } = answer;
  // @ts-expect-error the new file's version is `version`, not the content wire's `baseVersion`
  const misnamed: WidgetCreateModelWire = { ...rest, baseVersion: version };
  assert.deepEqual(Object.keys(answer).sort(), ["notation", "path", "repo", "root", "version"]);
  assert.equal(untitled.title, undefined, "the title is optional: the file stem names the model then");
  assert.equal(shared.path, args.path);
  assert.equal(noRepo.notation, "bpmn");
  assert.equal(noNotation.repo, REPO);
  assert.equal(misnamed.path, "maps/coffee.owm");
});
