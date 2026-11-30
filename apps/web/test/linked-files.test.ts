/**
 * The shell's linked files (src/lib/linked-files.ts), what a board opens its
 * models through: one socket group opened with the first file, only listed
 * models (never a board), the person announced only while present, and the
 * teardown order: open() refuses as soon as the editor closes, the socket
 * ends only once the editor let go of its sessions (MountedEditor.unmounted).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  goneReason,
  type MovedNotice,
  presenceColor,
  type PresenceUser,
  SESSION_EXPIRED,
  TOO_MANY_CONNECTIONS,
} from "@designiq/contracts/live";
import type { LiveSession, LiveSessionGroup } from "@designiq/live-client";

import { linkedFileRefusal, linkedFiles } from "../src/lib/linked-files.ts";

const USER: PresenceUser = { name: "Ada", color: presenceColor("ada"), avatarUrl: "https://example.test/ada.png" };
const MODELS = new Set(["processes/order.bpmn", "processes/route.dmn", "maps/market.owm"]);

/** a session that records what it was told, its socket and its unconfirmed changes driven from the test */
function fakeSession(room: string) {
  const announced: (PresenceUser | null)[] = [];
  const unsyncedListeners = new Set<(count: number) => void>();
  const onlineListeners = new Set<(online: boolean) => void>();
  const refusedListeners = new Set<(reason: string) => void>();
  const signInListeners = new Set<(reason: string) => void>();
  const syncedListeners = new Set<() => void>();
  const state = { unsynced: 0, online: false };
  const session = {
    room,
    announced,
    destroyed: false,
    reauthenticated: 0,
    setUser: (user: PresenceUser | null) => void announced.push(user),
    onUnsynced(listener: (count: number) => void) {
      unsyncedListeners.add(listener);
      listener(state.unsynced);
      return () => void unsyncedListeners.delete(listener);
    },
    onOnline(listener: (online: boolean) => void) {
      onlineListeners.add(listener);
      listener(state.online);
      return () => void onlineListeners.delete(listener);
    },
    onRefused(listener: (reason: string) => void) {
      refusedListeners.add(listener);
      return () => void refusedListeners.delete(listener);
    },
    onSignInRefused(listener: (reason: string) => void) {
      signInListeners.add(listener);
      return () => void signInListeners.delete(listener);
    },
    onSynced(listener: () => void) {
      syncedListeners.add(listener);
      return () => void syncedListeners.delete(listener);
    },
    reauthenticate() {
      session.reauthenticated++;
    },
    destroy() {
      session.destroyed = true;
    },
    /** the test's: the host has not confirmed `count` changes */
    unsynced(count: number) {
      state.unsynced = count;
      for (const listener of [...unsyncedListeners]) listener(count);
    },
    /** the test's: the socket went up or down */
    online(up: boolean) {
      state.online = up;
      for (const listener of [...onlineListeners]) listener(up);
    },
    /** the test's: the host refused the socket at its connection cap */
    refused() {
      for (const listener of [...refusedListeners]) listener("too many live connections");
    },
    /** the test's: the host refused the room's sign-in or load */
    signInRefused(reason: string) {
      for (const listener of [...signInListeners]) listener(reason);
    },
    /** the test's: the session synced */
    synced() {
      for (const listener of [...syncedListeners]) listener();
    },
    listening: () =>
      unsyncedListeners.size +
      onlineListeners.size +
      refusedListeners.size +
      signInListeners.size +
      syncedListeners.size,
  };
  return session;
}
type FakeSession = ReturnType<typeof fakeSession>;

/** the shell's dependencies, recording the socket groups it opens */
function shell(listed: () => ReadonlySet<string> | undefined = () => MODELS, capRetryMs?: number) {
  const groups: { sessions: FakeSession[]; destroyed: number; reconnected: number; failure?: Error }[] = [];
  const linked = linkedFiles({
    listed,
    room: (path) => `acme/models/${path}`,
    openGroup: () => {
      const group: (typeof groups)[number] = { sessions: [], destroyed: 0, reconnected: 0 };
      groups.push(group);
      return {
        open: (room) => {
          const session = fakeSession(room);
          group.sessions.push(session);
          return session as unknown as LiveSession;
        },
        reauthenticate: () => {
          for (const session of group.sessions) session.reauthenticate();
        },
        reconnect: () => {
          group.reconnected++;
        },
        destroy: () => {
          group.destroyed++;
          if (group.failure) throw group.failure;
        },
      } satisfies LiveSessionGroup;
    },
    user: USER,
    ...(capRetryMs !== undefined ? { capRetryMs } : {}),
  });
  return { linked, groups };
}

/** a promise settled from outside, like a board's unmounted */
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** every promise reaction queued so far has run */
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("one socket group for every linked file, opened with the first: no socket for an editor that links none", () => {
  const { linked, groups } = shell();
  assert.equal(groups.length, 0);
  const order = linked.files.open("processes/order.bpmn") as unknown as FakeSession;
  const map = linked.files.open("maps/market.owm") as unknown as FakeSession;
  // two nodes of a board on one model: two sessions of that room
  linked.files.open("processes/order.bpmn");
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0]!.sessions.map((s) => s.room),
    ["acme/models/processes/order.bpmn", "acme/models/maps/market.owm", "acme/models/processes/order.bpmn"],
  );
  assert.deepEqual(order.announced, [], "a linked session is not announced when it opens");
  assert.deepEqual(map.announced, []);
});

test("only the repository's listed models: never a path the list lacks, never while it loads, never a board", () => {
  assert.equal(linkedFileRefusal("processes/order.bpmn", MODELS), undefined);
  assert.equal(linkedFileRefusal("processes/new.bpmn", MODELS), "processes/new.bpmn is not a model of this repository");
  assert.equal(
    linkedFileRefusal("processes/order.bpmn", undefined),
    "processes/order.bpmn is not a model of this repository",
  );
  // a board is no linked file even when listed (a board in a board is not supported)
  const withBoard = new Set([...MODELS, "boards/workshop.board"]);
  assert.equal(linkedFileRefusal("boards/workshop.board", withBoard), "a board is not shown inside another model");

  const { linked, groups } = shell();
  for (const path of ["processes/new.bpmn", "boards/workshop.board", "../../etc/passwd"]) {
    assert.throws(() => linked.files.open(path), /not a model of this repository|not shown inside/, path);
  }
  assert.equal(groups.length, 0, "a refused file opens no socket");
  const loading = shell(() => undefined);
  assert.throws(() => loading.linked.files.open("processes/order.bpmn"), /not a model/);
  assert.equal(loading.groups.length, 0);
});

test("present announces the person exactly as the editor's own room does, and takes it back", () => {
  const { linked } = shell();
  const session = linked.files.open("processes/route.dmn") as unknown as FakeSession;
  linked.files.present(session as unknown as LiveSession, true);
  linked.files.present(session as unknown as LiveSession, false);
  assert.equal(session.announced.length, 2);
  assert.equal(session.announced[0], USER, "the same user object");
  assert.equal(session.announced[1], null);
});

test("close: open() refuses at once, the socket ends only after the editor let go of its sessions", async () => {
  const { linked, groups } = shell();
  linked.files.open("processes/order.bpmn");
  const unmounted = deferred();
  linked.close(unmounted.promise);
  assert.throws(() => linked.files.open("processes/route.dmn"), /the editor was closed/);
  await settle();
  assert.equal(groups[0]!.destroyed, 0, "the board's editors may still be bound to their sessions");
  unmounted.resolve();
  await settle();
  assert.equal(groups[0]!.destroyed, 1);
  assert.equal(groups.length, 1, "no second socket");
  // a second close finds nothing left to end
  linked.close();
  await settle();
  assert.equal(groups[0]!.destroyed, 1);
});

test("close: without an unmount to wait for the socket ends at once, and a failed unmount ends it too", async () => {
  const atOnce = shell();
  atOnce.linked.files.open("processes/order.bpmn");
  atOnce.linked.close();
  assert.equal(atOnce.groups[0]!.destroyed, 1);

  const failed = shell();
  failed.linked.files.open("processes/order.bpmn");
  const unmounted = deferred();
  failed.linked.close(unmounted.promise);
  unmounted.reject(new Error("an embedded editor threw in its destroy"));
  await settle();
  assert.equal(failed.groups[0]!.destroyed, 1);

  // an editor that linked nothing: nothing to end, and no socket opened for it
  const none = shell();
  none.linked.close(Promise.resolve());
  await settle();
  assert.equal(none.groups.length, 0);
  assert.throws(() => none.linked.files.open("processes/order.bpmn"), /closed/);
});

test("close: a socket group whose teardown throws is reported, never thrown into the shell's cleanup", async () => {
  const errors = mock.method(console, "error", () => {});
  try {
    const sync = shell();
    sync.linked.files.open("processes/order.bpmn");
    sync.groups[0]!.failure = new Error("provider teardown failed");
    assert.doesNotThrow(() => sync.linked.close());
    assert.equal(sync.groups[0]!.destroyed, 1);

    const later = shell();
    later.linked.files.open("processes/order.bpmn");
    later.groups[0]!.failure = new Error("provider teardown failed");
    later.linked.close(Promise.resolve());
    await settle();
    assert.equal(later.groups[0]!.destroyed, 1);
    assert.equal(errors.mock.callCount(), 2);
  } finally {
    errors.mock.restore();
  }
});

test("the live editor hands its editor the linked files and closes them after the editor's destroy, waiting for its unmount", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/components/live-editor.tsx", import.meta.url)), "utf8");
  assert.match(source, /linkedFiles: linked\.files,/, "the mounted editor gets them");
  const cleanup = source.slice(source.indexOf("mounted?.destroy();"));
  const close = cleanup.indexOf("linked.close(");
  assert.ok(close > 0, "closed after the editor's destroy()");
  assert.ok(close < cleanup.indexOf("session.destroy();"), "in the same cleanup");
  // the mounted editor's unmount, or the one of an editor whose mount was still on its way
  assert.match(cleanup.slice(close), /^linked\.close\(\s*mounted\s*\?\s*mounted\.unmounted\s*:\s*late\?\.then\(/);
});

test("a linked file that moves tells the shell, whose model list then loads again", () => {
  const told: MovedNotice[] = [];
  const listeners: ((notice: MovedNotice) => void)[] = [];
  const linked = linkedFiles({
    listed: () => MODELS,
    room: (path) => `acme/models/${path}`,
    openGroup: () => ({
      open: () =>
        ({
          setUser: () => undefined,
          onMoved: (listener: (notice: MovedNotice) => void) => {
            listeners.push(listener);
            return () => undefined;
          },
          onUnsynced: () => () => undefined,
          onOnline: () => () => undefined,
          onRefused: () => () => undefined,
          onSignInRefused: () => () => undefined,
          onSynced: () => () => undefined,
          destroy: () => undefined,
        }) as unknown as LiveSession,
      reauthenticate: () => undefined,
      reconnect: () => undefined,
      destroy: () => undefined,
    }),
    user: USER,
    onMoved: (notice) => void told.push(notice),
  });
  linked.files.open("processes/order.bpmn");
  assert.equal(listeners.length, 1, "the session's notice is listened to");
  const notice: MovedNotice = {
    type: "bpmiq/moved",
    to: "processes/sales/order.bpmn",
    room: "acme/models/processes/sales/order.bpmn",
    by: "Ada",
  };
  listeners[0]?.(notice);
  assert.deepEqual(told, [notice]);
});

test("what the linked files hold: their unconfirmed changes summed, until whoever opened one destroys it", () => {
  const { linked, groups } = shell();
  let told = 0;
  linked.onState(() => told++);
  assert.deepEqual(linked.state(), { unsynced: 0, offline: false, refused: false }, "nothing open holds nothing");
  const order = linked.files.open("processes/order.bpmn");
  const route = linked.files.open("processes/route.dmn");
  const [orderFake, routeFake] = groups[0]!.sessions;
  orderFake!.online(true);
  routeFake!.online(true);
  orderFake!.unsynced(2);
  routeFake!.unsynced(1);
  assert.deepEqual(linked.state(), { unsynced: 3, offline: false, refused: false });
  assert.ok(told > 0, "the editor is told");
  // the board destroys a node's session: it holds nothing here any more, and is no longer listened to
  route.destroy();
  assert.equal(routeFake!.destroyed, true, "the session itself is destroyed");
  assert.equal(routeFake!.listening(), 0);
  assert.deepEqual(linked.state(), { unsynced: 2, offline: false, refused: false });
  route.destroy();
  assert.deepEqual(linked.state(), { unsynced: 2, offline: false, refused: false }, "a second destroy changes nothing");
  orderFake!.unsynced(0);
  assert.deepEqual(linked.state(), { unsynced: 0, offline: false, refused: false });
  assert.equal(order.setUser, orderFake!.setUser, "the session the board gets is the group's, destroy aside");
});

test("their socket reads offline only once it dropped after it was up, while a file is open", () => {
  const { linked, groups } = shell();
  linked.files.open("processes/order.bpmn");
  const fake = groups[0]!.sessions[0]!;
  assert.equal(linked.state().offline, false, "a socket still connecting for the first time has dropped nothing");
  fake.online(true);
  assert.equal(linked.state().offline, false);
  fake.online(false);
  assert.equal(linked.state().offline, true, "dropped: the editor reads Reconnecting");
  // a file opened while it is down is down too
  linked.files.open("maps/market.owm");
  fake.online(true);
  assert.equal(linked.state().offline, true, "the second session's socket has not said it is up yet");
  groups[0]!.sessions[1]!.online(true);
  assert.equal(linked.state().offline, false, "back up");
});

test("their socket reads refused while the Live Host refuses it at its connection cap, until a file synced", () => {
  const { linked, groups } = shell();
  let told = 0;
  linked.onState(() => told++);
  const order = linked.files.open("processes/order.bpmn");
  const fake = groups[0]!.sessions[0]!;
  assert.equal(linked.state().refused, false);
  // the upgrade is taken and closed at once with the cap's code, again at every retry
  fake.online(true);
  fake.refused();
  fake.online(false);
  assert.equal(linked.state().refused, true, "the editor reads Too many connections, not Reconnecting");
  assert.ok(told > 0, "the editor is told");
  // a connection closed elsewhere lets it in: it syncs
  fake.online(true);
  fake.synced();
  assert.equal(linked.state().refused, false);
  // a refused file the board closes holds nothing any more
  fake.refused();
  assert.equal(linked.state().refused, true);
  order.destroy();
  assert.equal(linked.state().refused, false);
  assert.equal(fake.listening(), 0);
});

test("a new sign-in reaches every linked file the host refused, over the group", () => {
  const { linked, groups } = shell();
  linked.reauthenticate();
  assert.equal(groups.length, 0, "no linked file: no socket opened for it");
  linked.files.open("processes/order.bpmn");
  linked.reauthenticate();
  assert.equal(groups[0]!.sessions[0]!.reauthenticated, 1);
});

test("a linked file whose sign-in or load the host refused is said, with its path, until it synced again", () => {
  const { linked, groups } = shell();
  let told = 0;
  linked.onState(() => told++);
  const order = linked.files.open("processes/order.bpmn");
  linked.files.open("maps/market.owm");
  const [orderFake, mapFake] = groups[0]!.sessions;
  orderFake!.online(true);
  mapFake!.online(true);
  orderFake!.unsynced(1);
  // refused at a rejoin: its file is gone, as for the editor's own room
  orderFake!.signInRefused(goneReason("processes/order.bpmn"));
  assert.ok(told > 0, "the editor is told");
  assert.deepEqual(linked.state().refusal, {
    path: "processes/order.bpmn",
    reason: goneReason("processes/order.bpmn"),
    unsynced: 1,
  });
  assert.equal(linked.state().refused, false, "no retry: the toolbar keeps its state, the banner says why");
  mapFake!.signInRefused(SESSION_EXPIRED);
  assert.equal(linked.state().refusal?.path, "processes/order.bpmn", "the first refused file is said");
  // the board lets go of the gone one: the other refusal is said
  order.destroy();
  assert.deepEqual(linked.state().refusal, { path: "maps/market.owm", reason: SESSION_EXPIRED, unsynced: 0 });
  // signed in again: nothing to say
  mapFake!.synced();
  assert.equal(linked.state().refusal, undefined);
  assert.deepEqual(linked.state(), { unsynced: 0, offline: false, refused: false });
});

test("linked files refused at the person's connection cap read refused and sign in again until one passes", async () => {
  const { linked, groups } = shell(() => MODELS, 10);
  linked.files.open("processes/order.bpmn");
  linked.files.open("maps/market.owm");
  const [orderFake, mapFake] = groups[0]!.sessions;
  // the person's cap refuses the sign-in (not the socket): every room on the socket is refused
  orderFake!.signInRefused(TOO_MANY_CONNECTIONS);
  mapFake!.signInRefused(TOO_MANY_CONNECTIONS);
  assert.equal(linked.state().refused, true, "the toolbar reads Too many connections, retrying");
  assert.equal(linked.state().refusal?.reason, TOO_MANY_CONNECTIONS);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(orderFake!.reauthenticated, 1, "signed in again once, over the group");
  assert.equal(mapFake!.reauthenticated, 1);
  // still at the cap: refused again, and tried again
  orderFake!.signInRefused(TOO_MANY_CONNECTIONS);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(orderFake!.reauthenticated, 2);
  // a connection was free: both synced, no more tries
  orderFake!.synced();
  mapFake!.synced();
  assert.equal(linked.state().refused, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(orderFake!.reauthenticated, 2);
  // closed while refused: no try after the editor went
  orderFake!.signInRefused(TOO_MANY_CONNECTIONS);
  linked.close();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(orderFake!.reauthenticated, 2);
});

test("a reload that waits for their changes hurries their socket's reconnect, over the group", () => {
  const { linked, groups } = shell();
  linked.reconnect();
  assert.equal(groups.length, 0, "no linked file: no socket opened for it");
  linked.files.open("processes/order.bpmn");
  linked.reconnect();
  assert.equal(groups[0]!.reconnected, 1);
  linked.close();
  linked.reconnect();
  assert.equal(groups[0]!.reconnected, 1, "closed: the socket is ended, nothing tries again");
});
