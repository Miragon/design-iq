/**
 * Line endings and the byte order mark (D8, docs/local-designiq-design.md#bytes-are-kept):
 * a file keeps its own. bpmn-js, dmn-js and the DSL exports write LF without a BOM, so
 * a save of such a text into a CRLF file with a BOM gets both back
 * (src/domain/line-endings.ts in store.save), and edit_text's `find` and `replace`,
 * written with "\n", are read in the file's dominant line ending.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";
import { templateFor } from "@designiq/notations/templates";

import { dominantEnding, keepEndings } from "../src/domain/line-endings.ts";
import { applyTextEdit } from "../src/domain/text-edit/index.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";

const BOM = "﻿";
const crlf = (text: string): string => text.replace(/\n/g, "\r\n");

test("the dominant line ending: CRLF when most line breaks are CRLF, else LF", () => {
  assert.equal(dominantEnding("a\r\nb\r\nc"), "\r\n");
  assert.equal(dominantEnding("a\r\nb\r\nc\nd"), "\r\n");
  assert.equal(dominantEnding("a\nb\nc\r\nd"), "\n");
  assert.equal(dominantEnding("a\r\nb\nc"), "\n", "a tie is LF");
  assert.equal(dominantEnding("one line"), "\n");
  assert.equal(dominantEnding(""), "\n");
});

test("keepEndings: a text without CRLF and BOM gets the file's; one that has either is kept as given", () => {
  const disk = `${BOM}a\r\nb\r\n`;
  assert.equal(keepEndings(disk, "a\nc\n"), `${BOM}a\r\nc\r\n`);
  assert.equal(keepEndings(disk, "a\r\nc\r\n"), `${BOM}a\r\nc\r\n`, "CRLF given: only the BOM");
  assert.equal(keepEndings(disk, `${BOM}a\nc\n`), `${BOM}a\r\nc\r\n`, "a BOM given: only the line ends");
  assert.equal(keepEndings(disk, "a\r\nc\nd"), `${BOM}a\r\nc\nd`, "a mixed text is the caller's choice");
  assert.equal(keepEndings("a\nb\n", "a\nc\n"), "a\nc\n", "an LF file without BOM: unchanged");
  assert.equal(keepEndings(`${BOM}a\nb\n`, "a\nc\n"), `${BOM}a\nc\n`, "a BOM alone");
  assert.equal(keepEndings("a\r\nb\r\n", "a\nc\n"), "a\r\nc\r\n", "CRLF alone");
  assert.equal(keepEndings("a\r\nb\r\n", "a\rc"), "a\rc", "a lone CR is no line end of ours to change");
  const text = "x\ny\n";
  assert.equal(keepEndings("a\nb\n", text), text, "the same string when nothing changes");
});

test("edit_text in a CRLF file: a find and replace written with LF match and stay CRLF", () => {
  const text = `${BOM}${crlf("# Order\n\nThe order is checked.\nIt is shipped.\n")}`;
  const result = applyTextEdit({
    notation: "markdown",
    path: "processes/order.md",
    text,
    find: "checked.\nIt is",
    replace: "checked.\nThen it is",
  });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.text, `${BOM}${crlf("# Order\n\nThe order is checked.\nThen it is shipped.\n")}`);
  // an LF file is searched as before, and a find written with CRLF matches there too
  const lf = applyTextEdit({
    notation: "markdown",
    path: "processes/order.md",
    text: "# Order\n\nThe order is checked.\nIt is shipped.\n",
    find: "checked.\r\nIt is",
    replace: "checked.\r\nThen it is",
  });
  assert.ok(lf.ok, JSON.stringify(lf));
  assert.equal(lf.text, "# Order\n\nThe order is checked.\nThen it is shipped.\n");
});

test("edit_text in a CRLF Wardley map: a multi-line find matches, and the lines it adds are CRLF", () => {
  const text = crlf("title Tea Shop\nanchor Business [0.95, 0.63]\ncomponent Tea [0.63, 0.81]\nBusiness->Tea\n");
  const result = applyTextEdit({
    notation: "wardley",
    path: "processes/tea.owm",
    text,
    find: "component Tea [0.63, 0.81]\nBusiness->Tea",
    replace: "component Tea [0.63, 0.81]\ncomponent Cup [0.7, 0.6]\nBusiness->Tea",
  });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(
    result.text,
    crlf(
      "title Tea Shop\nanchor Business [0.95, 0.63]\ncomponent Tea [0.63, 0.81]\ncomponent Cup [0.7, 0.6]\n" +
        "Business->Tea\n",
    ),
  );
  assert.ok(!/[^\r]\n/.test(result.text), "no bare LF");
});

test("a widget's LF save into a CRLF file with a BOM keeps CRLF and the BOM; the token is the disk's", async () => {
  const disk = `${BOM}${crlf(bpmnProcess())}`;
  const root = makeRepo({ "processes/order.bpmn": disk });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/order.bpmn");
  const exported = bpmnProcess("order", "Order handling"); // bpmn-js: LF, no BOM
  const out = await store.save(repo, "processes/order.bpmn", {
    content: exported,
    baseVersion: read.baseVersion,
    lint: "warn",
  });
  assert.ok(out.ok, JSON.stringify(out));
  const written = readFileSync(join(root, "processes/order.bpmn"), "utf8");
  assert.equal(written, `${BOM}${crlf(exported)}`);
  assert.equal(out.result.baseVersion, baseVersionOf(written), "the token is the hash of what is on disk");
  assert.equal(out.next, written);
  // the next save over that token takes it, and an LF file stays LF
  const again = await store.save(repo, "processes/order.bpmn", {
    content: bpmnProcess("order", "Order intake"),
    baseVersion: out.result.baseVersion,
  });
  assert.ok(again.ok);
  assert.equal(
    readFileSync(join(root, "processes/order.bpmn"), "utf8"),
    `${BOM}${crlf(bpmnProcess("order", "Order intake"))}`,
  );

  const lfRoot = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  const lfCtx = contextFor(lfRoot);
  const lfRead = await lfCtx.store.read(lfCtx.repo, "processes/order.bpmn");
  const lfOut = await lfCtx.store.save(lfCtx.repo, "processes/order.bpmn", {
    content: exported,
    baseVersion: lfRead.baseVersion,
  });
  assert.ok(lfOut.ok);
  assert.equal(readFileSync(join(lfRoot, "processes/order.bpmn"), "utf8"), exported);
});

test("a CRLF Markdown file saved with LF keeps CRLF; a text that brings CRLF is written as given", async () => {
  const disk = crlf("# Order\n\nThe order is checked.\n");
  const root = makeRepo({ "processes/order.md": disk });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/order.md");
  const out = await store.save(repo, "processes/order.md", {
    content: "# Order\n\nThe order is checked twice.\n",
    baseVersion: read.baseVersion,
  });
  assert.ok(out.ok);
  assert.equal(
    readFileSync(join(root, "processes/order.md"), "utf8"),
    crlf("# Order\n\nThe order is checked twice.\n"),
  );
  const mixed = "# Order\r\n\nThe order is shipped.\n";
  const given = await store.save(repo, "processes/order.md", { content: mixed, baseVersion: out.result.baseVersion });
  assert.ok(given.ok);
  assert.equal(readFileSync(join(root, "processes/order.md"), "utf8"), mixed);
});

test("a JSON notation keeps its line ending but gets no BOM back: JSON with one does not parse", async () => {
  for (const [notation, path] of [
    ["team-topology", "processes/teams.tt"],
    ["context-map", "processes/domains.cm.json"],
    ["value-chain", "processes/chain.vc.json"],
  ] as const) {
    const exported = templateFor(notation, "m", "M") ?? "";
    assert.ok(exported.includes("\n"), `${notation}: a template of several lines`);
    // a file a Windows editor saved with CRLF and a BOM: the validator cannot read it as it is
    const root = makeRepo({ [path]: `${BOM}${crlf(exported)}` });
    const { store, repo } = contextFor(root);
    const read = await store.read(repo, path);
    const out = await store.save(repo, path, { content: exported, baseVersion: read.baseVersion, lint: "warn" });
    assert.ok(out.ok, `${notation}: ${JSON.stringify(out)}`);
    assert.deepEqual(out.result.errors ?? [], [], `${notation}: the saved file parses`);
    assert.equal(readFileSync(join(root, path), "utf8"), crlf(exported), `${notation}: CRLF kept, no BOM`);
  }
});
