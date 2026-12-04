/**
 * The board's note sanitizer (pnpm-workspace.yaml, "@miragon/board-renderer>dompurify"):
 * @miragon/board-renderer renders a note's Markdown with markdown-it and sanitizes the HTML with
 * DOMPurify, and 0.2.1 pins DOMPurify 3.4.17, with two published advisories (GHSA-hrxw-jjj6-2g2j,
 * GHSA-qm7q-q8h9-jg8q). The renderer imports DOMPurify at runtime instead of bundling it, so the
 * override alone sets the version the browser runs, without the patch Monaco's vendored copy
 * needs (monaco-dompurify.test.ts). Here: the renderer still imports the package, the import
 * resolves to the DOMPurify apps/web sanitizes with (the one check that tells the versions apart),
 * the renderer's own pin is still the older one, and the DOMPurify the override forces on it does
 * what the board's note sanitizer asks of it, with the board's call.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { JSDOM } from "jsdom";

const WEB = resolve(import.meta.dirname, "..");
const BOARD = realpathSync(join(WEB, "node_modules/@miragon/board-renderer"));
const SCRIPTS = readdirSync(join(BOARD, "dist"), { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".js"))
  .map((file) => join(BOARD, "dist", file));
/** the renderer's chunks that import DOMPurify as a package (the note's Markdown) */
const IMPORTERS = SCRIPTS.filter((file) =>
  /\bimport\(\s*["']dompurify["']\s*\)|\bfrom\s*["']dompurify["']/.test(readFileSync(file, "utf8")),
);
const json = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
/** the DOMPurify a package.json asks for: apps/web's own, or the one the renderer pins */
const dompurifyOf = (dir: string) =>
  json<{ dependencies: { dompurify: string } }>(join(dir, "package.json")).dependencies.dompurify;
const web = dompurifyOf(WEB);

/** the version of the package a file resolves `name` to */
function versionFrom(file: string, name: string): string {
  let dir = dirname(createRequire(file).resolve(name));
  const named = (d: string) =>
    existsSync(join(d, "package.json")) && json<{ name?: string }>(join(d, "package.json")).name === name;
  while (!named(dir)) dir = dirname(dir);
  return json<{ version: string }>(join(dir, "package.json")).version;
}

test("the board renderer imports DOMPurify as a package and bundles no copy of its own", () => {
  assert.notEqual(IMPORTERS.length, 0, "no script of @miragon/board-renderer imports 'dompurify' any more");
  for (const file of SCRIPTS)
    // the attribute DOMPurify's Trusted Types policy reads: in every build of DOMPurify
    assert.doesNotMatch(
      readFileSync(file, "utf8"),
      /data-tt-policy-suffix/,
      `${file} carries a copy of DOMPurify: the override in pnpm-workspace.yaml no longer reaches the browser, check that copy's version`,
    );
});

test("…and that import resolves to the DOMPurify apps/web sanitizes with", () => {
  for (const file of IMPORTERS) assert.equal(versionFrom(file, "dompurify"), web, file);
});

/** an exact version as a string that sorts as the version does; a range fails, it has no one version */
function sortable(version: string, who: string): string {
  assert.match(
    version,
    /^\d+\.\d+\.\d+$/,
    `${who} asks for dompurify "${version}", not one exact version: check what it resolves to without "@miragon/board-renderer>dompurify" in pnpm-workspace.yaml, and drop the entry once that is 3.5.0 or later (its Unblock)`,
  );
  return version
    .split(".")
    .map((part) => part.padStart(6, "0"))
    .join(".");
}

test("…which is newer than the one the renderer pins, or the override has to go", () => {
  const pinned = dompurifyOf(BOARD);
  assert.ok(
    sortable(pinned, "@miragon/board-renderer") < sortable(web, "apps/web"),
    `@miragon/board-renderer pins dompurify ${pinned} now: drop "@miragon/board-renderer>dompurify" from pnpm-workspace.yaml (its Unblock)`,
  );
});

/**
 * The board's note sanitizer, as src/nodes/note-markdown.ts of @miragon/board-renderer 0.2.1 calls
 * DOMPurify: the tags a note's Markdown can produce, two attributes, a fragment for the note's
 * element, and a hook that keeps only web and mail links, opened in a new tab without an opener.
 */
const NOTE_TAGS = [
  ...["p", "br", "strong", "em", "s", "code", "pre", "blockquote", "hr", "a"],
  ...["ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6"],
  ...["table", "thead", "tbody", "tr", "th", "td"],
];
const NOTE_CONFIG = {
  ALLOWED_TAGS: NOTE_TAGS,
  ALLOWED_ATTR: ["href", "start"],
  ALLOW_DATA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};
function noteLinks(node: Element): void {
  if (node.tagName !== "A") return;
  if (/^(https?:|mailto:)/i.test(node.getAttribute("href") ?? "")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  } else node.removeAttribute("href");
}
/** what the renderer's chunk has to say for the mirror above to still be the board's call */
const NOTE_CALL = [
  /ALLOWED_ATTR:\s*\[\s*"href",\s*"start"\s*\]/,
  /ALLOW_DATA_ATTR:\s*(?:!1|false)/,
  /RETURN_DOM_FRAGMENT:\s*(?:!0|true)/,
  /\.addHook\(\s*"afterSanitizeAttributes"/,
  /\/\^\(https\?:\|mailto:\)\/i/,
];

const { window } = new JSDOM("<!doctype html><html><body></body></html>");
after(() => window.close());

test("it sanitizes a note as the board does: markup, web and mail links stay; scripts, handlers, forms and other links go", async () => {
  type Purify = {
    sanitize(html: string, config: typeof NOTE_CONFIG): DocumentFragment;
    addHook(entryPoint: "afterSanitizeAttributes", hook: (node: Element) => void): void;
    isSupported: boolean;
  };
  const [importer] = IMPORTERS;
  assert.ok(importer, "no script of @miragon/board-renderer imports 'dompurify' any more");
  const source = readFileSync(importer, "utf8");
  const tags = /\[([^\]]*"blockquote"[^\]]*)\]/.exec(source)?.[1];
  assert.ok(tags, `${importer} has no list of a note's tags any more: compare its DOMPurify call with NOTE_CONFIG`);
  assert.deepEqual(
    [...tags.matchAll(/"([^"]+)"/g)].map(([, tag]) => tag),
    NOTE_TAGS,
    `${importer} allows other tags in a note now: update NOTE_TAGS`,
  );
  for (const part of NOTE_CALL)
    assert.match(
      source,
      part,
      `${importer} calls DOMPurify for a note differently now: update NOTE_CONFIG and noteLinks`,
    );

  const { default: createDOMPurify } = (await import(
    pathToFileURL(createRequire(importer).resolve("dompurify")).href
  )) as { default: (window: unknown) => Purify };
  // an instance of its own, as the board makes one
  const purify = createDOMPurify(window);
  assert.equal(purify.isSupported, true);
  purify.addHook("afterSanitizeAttributes", noteLinks);
  const note = purify.sanitize(
    [
      '<h2 id="x">Second note</h2>',
      '<ol start="3"><li><a href="https://example.com" onclick="alert(1)">web</a></li>',
      '<li><a href="mailto:team@example.com">mail</a></li><li><a href="ftp://example.com">ftp</a></li>',
      '<li><a href="javascript:alert(1)">script</a></li></ol>',
      '<table><thead><tr><th data-x="1">a</th></tr></thead><tbody><tr><td style="color:red">b</td></tr></tbody></table>',
      '<p>Ship <strong>v2</strong><img src=x onerror="alert(1)"><script>alert(1)</script></p>',
      '<form action="https://example.com"><input name="q"><button>go</button></form>',
    ].join(""),
    NOTE_CONFIG,
  );
  // a fragment: the board's note replaces its children with it
  assert.equal(note.nodeType, window.Node.DOCUMENT_FRAGMENT_NODE);
  const host = window.document.createElement("div");
  host.append(note);
  const opened = 'target="_blank" rel="noopener noreferrer"';
  assert.equal(
    host.innerHTML,
    [
      "<h2>Second note</h2>",
      `<ol start="3"><li><a href="https://example.com" ${opened}>web</a></li>`,
      `<li><a href="mailto:team@example.com" ${opened}>mail</a></li><li><a>ftp</a></li>`,
      "<li><a>script</a></li></ol>",
      "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>",
      "<p>Ship <strong>v2</strong></p>",
      "go",
    ].join(""),
  );
});
