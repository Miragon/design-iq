/**
 * Monaco's sanitizer (patches/monaco-editor@0.55.1.patch): monaco-editor 0.55.1 renders every
 * piece of Markdown it shows (hovers, suggest details, parameter hints) through DOMPurify, and
 * imported the copy of DOMPurify 3.2.7 it vendors, which carries 21 published advisories, none
 * of which an override of its dependency reached (review L55, L83). The patch has the sanitizer
 * import the package, which pnpm-workspace.yaml overrides to the version apps/web sanitizes
 * with, in an instance of its own. Here Monaco's own sanitizer runs on that DOMPurify in jsdom.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { JSDOM } from "jsdom";

const WEB = resolve(import.meta.dirname, "..");
const MONACO = realpathSync(join(WEB, "node_modules/monaco-editor"));
const SANITIZER = join(MONACO, "esm/vs/base/browser/domSanitize.js");

/** the version of the package a file resolves `name` to */
function versionFrom(file: string, name: string): string {
  let dir = dirname(createRequire(file).resolve(name));
  const named = (d: string) =>
    existsSync(join(d, "package.json")) &&
    (JSON.parse(readFileSync(join(d, "package.json"), "utf8")) as { name?: string }).name === name;
  while (!named(dir)) dir = dirname(dir);
  return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }).version;
}

test("Monaco's sanitizer imports the DOMPurify package, not the copy Monaco vendors", () => {
  const source = readFileSync(SANITIZER, "utf8");
  assert.match(source, /^import createDOMPurify from 'dompurify';$/m);
  assert.doesNotMatch(source, /dompurify\/dompurify\.js/);
});

test("…and that package is the DOMPurify apps/web sanitizes with", () => {
  const web = (JSON.parse(readFileSync(join(WEB, "package.json"), "utf8")) as { dependencies: Record<string, string> })
    .dependencies.dompurify;
  assert.equal(versionFrom(SANITIZER, "dompurify"), web);
  assert.notEqual(web, "3.2.7");
});

const { window } = new JSDOM("<!doctype html><html><body></body></html>");
after(() => window.close());

test("Monaco's sanitizer works on it: markup stays, scripts, handlers and javascript: links go", async () => {
  const globals = globalThis as Record<string, unknown>;
  for (const name of ["document", "navigator", "Node", "Element", "HTMLElement", "DocumentFragment", "DOMParser"])
    globals[name] ??= (window as unknown as Record<string, unknown>)[name];
  globals.window ??= window;
  const { sanitizeHtml } = (await import(pathToFileURL(SANITIZER).href)) as {
    sanitizeHtml: (html: string) => { toString(): string };
  };
  const clean = String(
    sanitizeHtml(
      '<p>Team <b>Platform</b> <a href="javascript:alert(1)">owns</a><img src=x onerror="alert(1)"><script>alert(1)</script></p>',
    ),
  );
  assert.match(clean, /<b>Platform<\/b>/);
  assert.doesNotMatch(clean, /script|onerror|javascript:/);
  // twice: Monaco removes every hook of its instance after each run
  assert.equal(String(sanitizeHtml("<em>again</em>")), "<em>again</em>");
});
