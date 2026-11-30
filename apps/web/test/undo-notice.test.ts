/**
 * What the canvas says about the person's undo across a peer's change
 * (review M71, src/lib/undo-notice.ts): whose change it was and what the key
 * does now, once, then again only after a quiet minute, so a busy workshop
 * does not stack a toast per edit; and why an undo the shared text cannot
 * take is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RESET_QUIET_MS, undoNotices, whoChanged } from "../src/lib/undo-notice.ts";

function toasts() {
  const shown: Array<[string, string, string]> = [];
  const toast = Object.assign(
    (title: string, options: { id: string; description: string }) => void shown.push(["info", title, options.id]),
    { warning: (title: string, options: { id: string }) => void shown.push(["warning", title, options.id]) },
  );
  return { toast, shown };
}

test("the peers are named as their presence announces them, an agent too; nobody is named where none is known", () => {
  assert.equal(whoChanged([]), undefined);
  assert.equal(whoChanged(["AI · Ada"]), "AI · Ada");
  assert.equal(whoChanged(["Bea"]), "Bea");
  assert.equal(whoChanged(["Bea", "Carl"]), "Bea and Carl");
  assert.equal(whoChanged(["Bea", "Carl", "Dora"]), "Bea, Carl and Dora");
});

test("a reset is said once, and again only after a quiet minute; a refusal always", () => {
  let now = 0;
  const { toast, shown } = toasts();
  const notices = undoNotices(toast, "process", () => now);
  notices.onReset(["Bea"]);
  now += 1000;
  notices.onReset(["Carl"]);
  now += RESET_QUIET_MS - 1;
  notices.onReset(["Bea"]);
  assert.deepEqual(shown, [["info", "Bea changed this process", "undo-history"]], "a busy minute is said once");
  now += RESET_QUIET_MS;
  notices.onReset([]);
  notices.onRefused("Your earlier edit cannot be undone: a colleague has changed the same part of the model since.");
  assert.deepEqual(shown.slice(1), [
    ["info", "This process was changed", "undo-history"],
    [
      "warning",
      "Your earlier edit cannot be undone: a colleague has changed the same part of the model since.",
      "undo-refused",
    ],
  ]);
});
