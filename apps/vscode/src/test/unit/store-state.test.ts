import assert from "node:assert/strict";
import { test } from "node:test";

import { STORE_NOTICE, type StoreNotice } from "@designiq/contracts/live";

import { StoreStateNotices } from "../../store-state.ts";

const ROOM = "acme/models/processes/order.bpmn";
const inMemory: StoreNotice = {
  type: STORE_NOTICE,
  stored: false,
  reason: "live.db refused it: database is locked",
  inLiveDb: false,
};
const fileOnly: StoreNotice = {
  type: STORE_NOTICE,
  stored: false,
  reason: "the file refused it: EACCES",
  inLiveDb: true,
};
const stored: StoreNotice = { type: STORE_NOTICE, stored: true };

test("a failure is told once while the session knows of it, and its end once", () => {
  const notices = new StoreStateNotices();
  assert.equal(notices.heard(ROOM, stored), undefined, "nothing failed: nothing to say");
  const first = notices.heard(ROOM, inMemory);
  assert.equal(first?.level, "warning");
  assert.match(first?.text ?? "", /could not store your latest changes to order\.bpmn \(live\.db refused it/);
  assert.equal(notices.heard(ROOM, inMemory), undefined, "the same failure again (a retry, a join): told already");
  assert.deepEqual(notices.heard(ROOM, stored), { level: "info", text: "designIQ: order.bpmn is stored again." });
  assert.equal(notices.heard(ROOM, stored), undefined);
});

test("a failure that gets worse or better is told again", () => {
  const notices = new StoreStateNotices();
  assert.match(
    notices.heard(ROOM, fileOnly)?.text ?? "",
    /stored your changes to order\.bpmn but could not write them/,
  );
  // live.db refuses now too: the change is in memory only
  const worse = notices.heard(ROOM, inMemory);
  assert.equal(worse?.level, "warning");
  assert.match(worse?.text ?? "", /keeps them in memory/);
  assert.match(notices.heard(ROOM, fileOnly)?.text ?? "", /could not write them to its file/);
});

test("after a lost connection the host's word counts anew: a failure is told again, a stale one never silences the next", () => {
  const notices = new StoreStateNotices();
  assert.ok(notices.heard(ROOM, inMemory));
  // offline: the host stored it meanwhile (or a restart gave it up), and says nothing on the rejoin
  notices.forget(ROOM);
  assert.equal(notices.heard(ROOM, stored), undefined, "no 'stored again' for what this session cannot know");
  // days later the room fails again: told
  assert.equal(notices.heard(ROOM, inMemory)?.level, "warning");
  // a rejoin while it still fails: told again, since the session could not know it still does
  notices.forget(ROOM);
  assert.equal(notices.heard(ROOM, inMemory)?.level, "warning");
});

test("a reason the host sends cannot become a link in the notification", () => {
  const notices = new StoreStateNotices();
  const text = notices.heard(ROOM, { ...inMemory, reason: "[open](command:workbench.action.terminal.new)" })?.text;
  assert.ok(text !== undefined && !text.includes("]("), text ?? "no notice");
});
