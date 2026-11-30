/**
 * The live editor's connection state (src/lib/connection-state.ts), as the
 * review of the connection state found it wanting:
 *
 * - a host restart closes every room, flushes, then ends the sockets: the
 *   closed room's timer stops at the dropped socket and never asks for a
 *   reload over a rejoin that is on its way (finding 1);
 * - what leaving the editor would lose is counted in every state once the
 *   editor attached, Reconnecting and Offline included, and never before
 *   (finding 2); a restart or a blip with nothing typed holds nothing;
 * - a board's models count, and their dropped socket reads Reconnecting
 *   (finding 3);
 * - an ended session is named, with the changes it strands (finding 5).
 */
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { goneReason, SESSION_EXPIRED, TOO_MANY_CONNECTIONS, UNREADABLE_DOCUMENT } from "@designiq/contracts/live";

import {
  CLOSED_ROOM_WAIT_MS,
  editorHolds,
  type EditorStatus,
  linkedRefusalText,
  refusalText,
  shownStatus,
  watchClosedRoom,
} from "../src/lib/connection-state.ts";

test("a restart: the room closes, the socket drops, the host is back after the wait: no reload asked for", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stranded = mock.fn();
  const watch = watchClosedRoom({ stranded });
  // the host closes every room over the open sockets (Hocuspocus closeConnections) ...
  watch.closed();
  t.mock.timers.tick(2_000);
  // ... and ends the sockets once its documents are on disk (http/shutdown.ts)
  watch.online(false);
  // the container takes its time; the provider backs off
  t.mock.timers.tick(CLOSED_ROOM_WAIT_MS * 2);
  assert.equal(stranded.mock.callCount(), 0, "a rejoin follows a dropped socket");
  watch.online(true);
  watch.synced();
  t.mock.timers.tick(CLOSED_ROOM_WAIT_MS * 2);
  assert.equal(stranded.mock.callCount(), 0);
});

test("a close the socket outlives, its room never taken back, is stranded after the wait", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stranded = mock.fn();
  const watch = watchClosedRoom({ stranded });
  watch.closed();
  t.mock.timers.tick(CLOSED_ROOM_WAIT_MS - 1);
  assert.equal(stranded.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(stranded.mock.callCount(), 1);
});

test("a socket that dropped after the close and came back without the room: the next close starts the wait again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stranded = mock.fn();
  const watch = watchClosedRoom({ stranded, waitMs: 1_000 });
  watch.closed();
  watch.online(false);
  watch.online(true);
  t.mock.timers.tick(5_000);
  assert.equal(stranded.mock.callCount(), 0, "the rejoin's sync or its refusal decides, not the old timer");
  watch.closed();
  t.mock.timers.tick(1_000);
  assert.equal(stranded.mock.callCount(), 1);
  // a sync and the teardown end the wait
  watch.closed();
  watch.synced();
  watch.closed();
  watch.dispose();
  t.mock.timers.tick(5_000);
  assert.equal(stranded.mock.callCount(), 1);
});

test("a timer that fires while the socket is down asks for nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stranded = mock.fn();
  const watch = watchClosedRoom({ stranded, waitMs: 1_000 });
  watch.online(false);
  watch.closed(); // a close the client heard as the socket went
  t.mock.timers.tick(1_000);
  assert.equal(stranded.mock.callCount(), 0);
});

const STATUSES: EditorStatus[] = ["connecting", "slow", "busy", "reconnecting", "live", "error"];

test("never attached: nothing to lose, whatever the state", () => {
  for (const status of STATUSES) {
    assert.equal(editorHolds({ attached: false, status, unsynced: 3, linkedUnsynced: 1 }), "none", status);
  }
});

test("attached: unconfirmed changes are held in every state but live, Reconnecting and Offline included", () => {
  for (const status of ["busy", "reconnecting", "error"] as const) {
    assert.equal(editorHolds({ attached: true, status, unsynced: 1, linkedUnsynced: 0 }), "held", status);
    assert.equal(editorHolds({ attached: true, status, unsynced: 0, linkedUnsynced: 0 }), "none", status);
  }
  // live: on their way, the host confirms them in a moment
  assert.equal(editorHolds({ attached: true, status: "live", unsynced: 2, linkedUnsynced: 0 }), "sending");
  assert.equal(editorHolds({ attached: true, status: "live", unsynced: 0, linkedUnsynced: 0 }), "none");
});

test("a host restart or a network blip with nothing typed holds nothing: leaving is not asked about", () => {
  // the live client counts a change made while the socket is down from the moment it is made
  assert.equal(editorHolds({ attached: true, status: "reconnecting", unsynced: 0, linkedUnsynced: 0 }), "none");
  // a board whose models' socket is down reads Reconnecting: still nothing typed, nothing held
  assert.equal(
    editorHolds({ attached: true, status: shownStatus("live", true), unsynced: 0, linkedUnsynced: 0 }),
    "none",
  );
});

test("changes the host keeps in its memory alone, its store failing, are held: confirmed, yet in no store", () => {
  // the room confirmed them (unsynced 0), live.db and the file refused them: a restart loses them there
  assert.equal(
    editorHolds({ attached: true, status: "live", unsynced: 0, linkedUnsynced: 0, inMemoryOnly: true }),
    "held",
  );
  assert.equal(
    editorHolds({ attached: true, status: "live", unsynced: 0, linkedUnsynced: 0, inMemoryOnly: false }),
    "none",
  );
  assert.equal(
    editorHolds({ attached: false, status: "connecting", unsynced: 0, linkedUnsynced: 0, inMemoryOnly: true }),
    "none",
  );
});

test("a board's models count: an edit in a node is held while the board's own room is confirmed", () => {
  assert.equal(editorHolds({ attached: true, status: "live", unsynced: 0, linkedUnsynced: 2 }), "sending");
  assert.equal(editorHolds({ attached: true, status: "error", unsynced: 0, linkedUnsynced: 2 }), "held");
  // their socket dropped: the board reads Reconnecting, and what was typed there is held
  const status = shownStatus("live", true);
  assert.equal(status, "reconnecting");
  assert.equal(editorHolds({ attached: true, status, unsynced: 0, linkedUnsynced: 1 }), "held");
});

test("the toolbar reads Too many connections while the Live Host refuses the linked socket at its cap", () => {
  assert.equal(shownStatus("live", false, true), "busy");
  // the cap's retries take the socket up and down: the refusal is what the toolbar names
  assert.equal(shownStatus("live", true, true), "busy");
  // the room's own state goes first
  for (const own of ["connecting", "slow", "reconnecting", "error"] as const)
    assert.equal(shownStatus(own, true, true), own);
  assert.equal(shownStatus("live", false, false), "live");
});

test("the toolbar reads Reconnecting while the linked socket is down, over a live room only", () => {
  assert.equal(shownStatus("live", false), "live");
  for (const status of STATUSES.filter((s) => s !== "live")) assert.equal(shownStatus(status, true), status, status);
});

test("an ended session is named, with the changes it strands, never as a denied access", () => {
  const ended = refusalText(SESSION_EXPIRED, 0);
  assert.match(ended, /^Your session ended\. Sign in again/);
  assert.doesNotMatch(ended, /not saved|denied/);
  const stranding = refusalText(SESSION_EXPIRED, 2);
  // as the root layout's banner beside it says: signing in in this tab would leave the page and drop them
  assert.match(stranding, /^Your session ended\. Sign in again in a new tab, then come back to this one\./);
  assert.doesNotMatch(stranding, /signed in here/);
  assert.match(stranding, /not saved yet/);
  assert.match(stranding, /copy them from the source view/);
  assert.match(refusalText(TOO_MANY_CONNECTIONS, 0), /^You have too many live connections open\./);
  const unreadable = `processes/x.board is not a board ${UNREADABLE_DOCUMENT}: line 3 is no JSON`;
  assert.equal(refusalText(unreadable, 0), unreadable, "the reason itself, no 'access denied' before it");
  // the Live Host's bare code is said in a sentence (review L92)
  const denied = refusalText("permission-denied", 0);
  assert.match(denied, /^The Live Host does not let you edit this model: you may have lost write access/);
  assert.doesNotMatch(denied, /permission-denied|Access denied/);
  assert.equal(refusalText("installation paused", 0), "This model could not be opened: installation paused");
});

test("a file renamed, moved or deleted while the tab was away: named, never 'access denied'", () => {
  const gone = goneReason("processes/order.bpmn");
  const nothingTyped = refusalText(gone, 0);
  assert.equal(nothingTyped, `${gone}. If it was renamed or moved, the repository page lists it under its new path.`);
  // what was typed here since the host last confirmed it is named, worded at render as the count changes
  const typed = refusalText(gone, 1);
  assert.equal(
    typed,
    `${gone}. What you changed here since is not saved: copy it from the source view before you leave.`,
  );
  assert.doesNotMatch(typed, /denied|Sign in/);
});

test("a model of a board the host refused is named in the banner, as the editor's own room would be", () => {
  const path = "processes/order.bpmn";
  // an ended session reads as for the editor's own room
  assert.equal(linkedRefusalText({ path, reason: SESSION_EXPIRED, unsynced: 2 }), refusalText(SESSION_EXPIRED, 2));
  // the person's connection cap: retried, so no reload is asked for
  const cap = linkedRefusalText({ path, reason: TOO_MANY_CONNECTIONS, unsynced: 0 });
  assert.match(cap, /^You have too many live connections open, so the models on this board cannot connect\./);
  assert.match(cap, /designIQ keeps trying/);
  assert.doesNotMatch(cap, /reload/);
  // a file gone while the board was away: named, with what was typed in it since
  const gone = goneReason(path);
  assert.equal(linkedRefusalText({ path, reason: gone, unsynced: 0 }), `${gone}.`);
  assert.equal(
    linkedRefusalText({ path, reason: gone, unsynced: 1 }),
    `${gone}. What was changed in it on this board since is not saved.`,
  );
  const unreadable = `${path} is not a board ${UNREADABLE_DOCUMENT}: line 3 is no JSON`;
  assert.equal(linkedRefusalText({ path, reason: unreadable, unsynced: 0 }), unreadable);
  assert.equal(
    linkedRefusalText({ path, reason: "permission-denied", unsynced: 0 }),
    "Access denied to processes/order.bpmn: permission-denied",
  );
});
