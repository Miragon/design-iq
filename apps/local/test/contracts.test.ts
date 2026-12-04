/**
 * The contracts the outline and the text lane are built against
 * (docs/local-designiq-design.md#outline-budget, #text-lane).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { byId } from "@designiq/notations";

import { ITEM_TEXT_CAP, OUTLINE_BUDGET, SECTION_PAGE } from "../src/domain/outline/types.ts";
import { TEXT_LANE } from "../src/domain/text-edit/types.ts";

test("the outline budget sits in the 4 to 8 KB the design fixes; a Markdown page is 8 KB", () => {
  assert.ok(OUTLINE_BUDGET >= 4096 && OUTLINE_BUDGET <= 8192);
  assert.equal(SECTION_PAGE, 8192);
  assert.equal(ITEM_TEXT_CAP, 120);
});

test("the text lane edits Wardley, Event Storming and Markdown, all registered notations", () => {
  assert.deepEqual([...TEXT_LANE], ["wardley", "event-storming", "markdown"]);
  for (const id of TEXT_LANE) assert.ok(byId(id), id);
});
