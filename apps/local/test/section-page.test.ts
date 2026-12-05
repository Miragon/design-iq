/**
 * A Markdown section's page as get_outline returns it (src/application/outline.ts,
 * docs/local-designiq-design.md#outline-budget): the whole result, its header,
 * the version line and the line above the page included, stays within
 * SECTION_PAGE bytes, also when the page is filled to the last byte.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { BpmnEngineRunner } from "@designiq/model-engines";

import { getOutline } from "../src/application/outline.ts";
import { utf8Bytes } from "../src/domain/outline/budget.ts";
import { SECTION_PAGE } from "../src/domain/outline/types.ts";
import { contextFor, makeRepo } from "./fixtures.ts";

/** a Markdown outline never runs the BPMN engine */
const noEngine: BpmnEngineRunner = {
  run: () => Promise.reject(new Error("the BPMN engine is not for Markdown")),
};

test("every page of a long section, the version line included, stays within SECTION_PAGE bytes", async () => {
  // two-byte lines fill a page to its last byte or the one before
  const body = "a\n".repeat(3 * SECTION_PAGE);
  for (const text of [`# Guide\n${body}`, `# Grüße\n${"ü\n".repeat(2 * SECTION_PAGE)}`]) {
    const ctx = contextFor(makeRepo({ "processes/guide.md": text }));
    const first = await getOutline(ctx, noEngine, { path: "processes/guide.md", view: { kind: "section", id: "s1" } });
    const pages = first.counts["pages"]!;
    assert.ok(pages >= 3, "the section has pages");
    let joined = "";
    for (let page = 1; page <= pages; page++) {
      const answer = await getOutline(ctx, noEngine, {
        path: "processes/guide.md",
        view: { kind: "section", id: "s1", page },
      });
      const bytes = utf8Bytes(answer.text);
      assert.ok(bytes <= SECTION_PAGE, `page ${page}: ${bytes} bytes, over SECTION_PAGE`);
      if (page < pages) assert.ok(bytes > SECTION_PAGE - 64, `page ${page}: filled to the boundary (${bytes} bytes)`);
      assert.match(answer.text.split("\n")[1]!, /^baseVersion \S+$/, `page ${page}: the version line`);
      joined += answer.text.split("\n").slice(3).join("\n");
    }
    assert.equal(joined, text.replace(/\n$/, ""), "the pages put together are the section");
  }
});
