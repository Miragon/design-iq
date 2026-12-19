/**
 * What pnpm arch cannot see of the sets that go to Miragon/modeler-suite and
 * import nothing of designIQ (ADR 0011, S1): the from-sets of the rules in
 * .dependency-cruiser.mjs whose names end in -import(s)-nothing-of-designiq,
 * today suite-set-imports-nothing-of-designiq and
 * engine-level-tests-import-nothing-of-designiq, and each such fence that joins
 * them. The cruise leaves JSON out (its options' exclude, \.(css|svg|json)$), so
 * a JSON import in a fenced file passes every rule unseen, and a fenced file
 * that reads another package's file by a relative path takes designIQ along
 * without any import at all. So no fenced file imports JSON in a form the
 * TypeScript AST shows (an import or a re-export, import = require, import(),
 * an import type, require, require.resolve, createRequire, import.meta.resolve,
 * an import attribute of type json) or a specifier computed at run time; and no
 * relative path literal of a fenced file, nor a run of them that join or resolve
 * takes or a chain of new URL resolves, leads out of its package: the
 * engine-level tests read their inputs from their own package, by a declared
 * list (test/engine-<notation>-inputs.ts, test/kit-inputs.ts). The path check
 * is a heuristic: a path built at run time slips past it. This file is
 * designIQ's own, not an engine-level test.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

/** the repository's root */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

type Paths = string | string[] | undefined;
type Config = {
  forbidden: { name: string; from: { path?: Paths; pathNot?: Paths } }[];
  options: { exclude: { path: Paths } };
};
const { default: config } = (await import(pathToFileURL(join(REPO, ".dependency-cruiser.mjs")).href)) as {
  default: Config;
};

const regexesOf = (paths: Paths): RegExp[] =>
  (paths === undefined ? [] : Array.isArray(paths) ? paths : [paths]).map((p) => new RegExp(p));

/** the fences of the sets that import nothing of designIQ: today's two and each reading's fence that joins them */
const FENCE_NAME = /-imports?-nothing-of-designiq$/;
const FENCES = config.forbidden
  .filter((rule) => FENCE_NAME.test(rule.name))
  .map((rule) => ({ name: rule.name, path: regexesOf(rule.from.path), pathNot: regexesOf(rule.from.pathNot) }));

/** what the cruise leaves out (built output, and the JSON this test is about) */
const EXCLUDE = regexesOf(config.options.exclude.path);
const CODE = /\.[cm]?[jt]sx?$/;

/** the code files of apps/ and packages/ the cruise reads, repo-relative, with forward slashes (local-windows too) */
function codeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && !EXCLUDE.some((x) => x.test(`${path}/`))) walk(path);
      } else if (CODE.test(e.name) && !EXCLUDE.some((x) => x.test(path))) out.push(path);
    }
  };
  walk("apps");
  walk("packages");
  return out.sort();
}

const FILES = codeFiles();
/** the files of a fence's set */
const setOf = (fence: (typeof FENCES)[number]): string[] =>
  FILES.filter((f) => fence.path.some((p) => p.test(f)) && !fence.pathNot.some((p) => p.test(f)));
/** every fenced file, once */
const FENCED = [...new Set(FENCES.flatMap(setOf))].sort();

const read = (path: string): string => readFileSync(join(REPO, path), "utf8");
const sourceOf = (path: string, text: string): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
const lineOf = (source: ts.SourceFile, node: ts.Node): number =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/** a literal's text, undefined for anything computed at run time */
const literalOf = (node: ts.Node | undefined): string | undefined =>
  node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;

/** the name a call is made by: `join` of join(...) and of path.join(...) */
const calleeName = (callee: ts.Expression): string | undefined =>
  ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;

const isImportMeta = (node: ts.Expression): boolean =>
  ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === "meta";

/** a specifier of JSON: .json at its end, before a query or a fragment */
const JSON_SPECIFIER = /\.json([?#].*)?$/i;

/** whether a node holds a `type: "json"` (an import attribute, or import()'s options) */
function namesJson(node: ts.Node): boolean {
  if (
    (ts.isPropertyAssignment(node) || ts.isImportAttribute(node)) &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
    node.name.text === "type" &&
    literalOf(ts.isPropertyAssignment(node) ? node.initializer : node.value) === "json"
  )
    return true;
  return ts.forEachChild(node, namesJson) ?? false;
}

/** where `text` (the file at `path`) imports JSON, or a specifier computed at run time: `<path>:<line>: <what>` */
function jsonImportsOf(path: string, text: string): string[] {
  const source = sourceOf(path, text);
  const hits: string[] = [];
  const hit = (node: ts.Node, what: string): void => {
    hits.push(`${path}:${lineOf(source, node)}: ${what}`);
  };
  const specifier = (node: ts.Node, form: string, spec: ts.Node | undefined): void => {
    const s = literalOf(spec);
    if (s === undefined) hit(node, `${form} of a specifier computed at run time`);
    else if (JSON_SPECIFIER.test(s)) hit(node, `${form} of JSON, ${s}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const form = ts.isImportDeclaration(node) ? "an import" : "a re-export";
      if (node.moduleSpecifier !== undefined) specifier(node, form, node.moduleSpecifier);
      if (node.attributes !== undefined && namesJson(node.attributes)) hit(node, `${form} with type json`);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier(node, "an import = require", node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node)) {
      const argument = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
      specifier(node, "an import type", argument);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = calleeName(callee);
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        specifier(node, "an import()", node.arguments[0]);
        if (node.arguments[1] !== undefined && namesJson(node.arguments[1])) hit(node, "an import() with type json");
      } else if (ts.isIdentifier(callee) && name === "require") {
        specifier(node, "a require", node.arguments[0]);
      } else if (ts.isPropertyAccessExpression(callee) && name === "resolve" && isImportMeta(callee.expression)) {
        specifier(node, "an import.meta.resolve", node.arguments[0]);
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        name === "resolve" &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "require"
      ) {
        specifier(node, "a require.resolve", node.arguments[0]);
      } else if (name === "createRequire") {
        hit(node, "a createRequire, whose require loads JSON");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

/** the package a repo-relative path lies in: the closest folder above it with a package.json */
function packageOf(path: string): string {
  let dir = posix.dirname(path);
  while (dir !== "." && !existsSync(join(REPO, dir, "package.json"))) dir = posix.dirname(dir);
  return dir;
}

const RELATIVE = (s: string): boolean => s === ".." || s.startsWith("./") || s.startsWith("../");

/** `new URL(...)` */
const isNewUrl = (node: ts.Node | undefined): node is ts.NewExpression =>
  node !== undefined && ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL";

/**
 * where `text` (the file at `path`) names a path out of its package: a string or template literal that starts with
 * ./ or ../ (or is ..), resolved against the file's folder, and a run of literal arguments of join or resolve
 * folded into one path first, so join(import.meta.dirname, "..", "..") leads where "../.." does, as does a chain of
 * new URL whose literals resolve one against the next, new URL("../", new URL("../", import.meta.url))
 */
function pathsOutOfPackage(path: string, text: string): string[] {
  const source = sourceOf(path, text);
  const pkg = packageOf(path);
  const dir = posix.dirname(path);
  const hits: string[] = [];
  const report = (node: ts.Node, parts: string[], to: string): void => {
    if (to !== pkg && !to.startsWith(`${pkg}/`)) {
      hits.push(`${path}:${lineOf(source, node)}: ${parts.map((p) => JSON.stringify(p)).join(", ")} leads to ${to}`);
    }
  };
  const check = (node: ts.Node, parts: string[]): void => {
    if (RELATIVE(parts[0]!)) report(node, parts, posix.join(dir, ...parts));
  };
  const folded = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (isNewUrl(node) && !folded.has(node)) {
      // the chain's literals from the innermost out, each a URL resolved against the one before, the first against
      // the file itself (import.meta.url)
      const chain: ts.Expression[] = [];
      let at: ts.Node | undefined = node;
      while (isNewUrl(at) && literalOf(at.arguments?.[0]) !== undefined) {
        chain.unshift(at.arguments![0]!);
        folded.add(at);
        at = at.arguments![1];
      }
      if (chain.length > 1) {
        const parts = chain.map((a) => literalOf(a)!);
        const url = parts.reduce((base, part) => new URL(part, base), new URL(`file:///${path}`));
        report(chain[0]!, parts, decodeURIComponent(url.pathname.slice(1)).replace(/\/$/, ""));
        for (const a of chain) folded.add(a);
      }
    }
    if (ts.isCallExpression(node) && ["join", "resolve"].includes(calleeName(node.expression) ?? "")) {
      let run: ts.Expression[] = [];
      const fold = (): void => {
        if (run.length > 0)
          check(
            run[0]!,
            run.map((a) => literalOf(a)!),
          );
        for (const a of run) folded.add(a);
        run = [];
      };
      for (const a of node.arguments) {
        if (literalOf(a) === undefined) fold();
        else run.push(a);
      }
      fold();
    }
    if (!folded.has(node)) {
      const literal = literalOf(node) ?? (ts.isTemplateExpression(node) ? node.head.text : undefined);
      if (literal !== undefined) check(node, [literal]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

test("the fences are found by name, and each one's set holds files", () => {
  const names = FENCES.map((f) => f.name);
  for (const name of ["suite-set-imports-nothing-of-designiq", "engine-level-tests-import-nothing-of-designiq"])
    assert.ok(names.includes(name), `${name} is among the fences (${names.join(", ")})`);
  for (const fence of FENCES) assert.ok(setOf(fence).length > 0, `${fence.name}: its from-set names files`);
});

test("no fenced file imports JSON, nor a specifier computed at run time", () => {
  assert.deepEqual(
    FENCED.flatMap((path) => jsonImportsOf(path, read(path))),
    [],
    "pnpm arch sees no JSON (the cruise's exclude): a fenced file imports none",
  );
});

test("no relative path of a fenced file leads out of its package", () => {
  assert.deepEqual(
    FENCED.flatMap((path) => pathsOutOfPackage(path, read(path))),
    [],
    "read an engine-level input by its declared list (test/engine-<notation>-inputs.ts, test/kit-inputs.ts)",
  );
});

test("both checks find what they look for", () => {
  const file = "packages/model-engines/test/engine-board-fixtures.ts";
  const json = [
    'import data from "./data.json";',
    'export { default as data } from "./fixtures/data.json";',
    'import data from "./data" with { type: "json" };',
    'const data = await import("./data", { with: { type: "json" } });',
    'const data = require("../fixtures/data.json?raw");',
    'import data = require("./data.json#x");',
    'type Data = typeof import("./data.json");',
    "const req = createRequire(import.meta.url);",
    'const url = import.meta.resolve("./data.json");',
    'const url = require.resolve("./data.json");',
    "const mod = await import(name);",
    "const mod = await import(`./${name}`);",
  ];
  for (const text of json) assert.equal(jsonImportsOf(file, `export {};\n${text}`).length, 1, text);
  for (const text of [
    'import { slugOf } from "../src/kit/ids.ts";',
    'const mod = await import("../src/kit/ids.ts");',
    'const name = "data.json";',
    'const map = input("conference.cm.json");',
  ])
    assert.deepEqual(jsonImportsOf(file, `export {};\n${text}`), [], text);

  const out = [
    'read("../../notations/x.tt");',
    'const WEB = "../../../apps/web/test/browser/fixtures/context-map/";',
    "const shop = read(`../../../apps/web/${name}`);",
    'const repo = join(import.meta.dirname, "..", "..");',
    'const repo = path.resolve(import.meta.dirname, "..", "../notations");',
    'const packages = new URL("../", new URL("../", import.meta.url));',
  ];
  for (const text of out) assert.equal(pathsOutOfPackage(file, text).length, 1, text);
  for (const text of [
    'const url = new URL("../src/kit/ids.ts", import.meta.url);',
    'const toy = new URL("fixtures/kit-toy/", new URL("./", import.meta.url));',
    'const pkg = join(import.meta.dirname, "..");',
    'const file = "../x.bpmn";',
    'const file = "processes/../../x.bpmn";',
    'import { slugOf } from "../src/kit/ids.ts";',
  ])
    assert.deepEqual(pathsOutOfPackage(file, text), [], text);
});
