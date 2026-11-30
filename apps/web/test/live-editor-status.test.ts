/**
 * The live editor's connection state (src/components/live-editor.tsx): the
 * hint that a room is slow to sync never stands over a refusal. A room the
 * host refused (access, or a board it cannot open without losing content) or
 * closed before it synced is Offline, next to the banner that says why, and
 * stays so after the 10 s hint, which has nothing left to wait for.
 *
 * The shell needs Monaco and a socket, so the hint's state update is read
 * from its source and run here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type Status = "connecting" | "slow" | "busy" | "reconnecting" | "live" | "error";

const source = readFileSync(fileURLToPath(new URL("../src/components/live-editor.tsx", import.meta.url)), "utf8");

/** the 10 s hint's update of the status, as a function of the status it finds */
function slowHint(): (now: Status) => Status {
  const timer = /const slow = setTimeout\(\(\) => \{([\s\S]*?)\}, 10_000\);/.exec(source);
  assert.ok(timer?.[1], "live-editor.tsx sets the slow hint with a 10 s timer");
  const update = /setStatus\(([\s\S]*)\);\s*$/.exec(timer[1].trim());
  assert.ok(update?.[1], "the timer sets the status");
  const argument = update[1].trim();
  // a plain value replaces whatever the status is by then
  if (/^["']/.test(argument)) return () => JSON.parse(argument.replaceAll("'", '"')) as Status;
  // an updater: plain JavaScript as written (no types in it)
  return new Function(`return ${argument};`)() as (now: Status) => Status;
}

test("the slow hint shows while the room still connects, and never over a refusal or a close", () => {
  const hint = slowHint();
  assert.equal(hint("connecting"), "slow");
  assert.equal(hint("error"), "error", "Offline stays, next to the banner that says why");
  assert.equal(hint("busy"), "busy", "a refusal at the connection cap keeps its words");
});

/** the update onRefused makes: the host refused the socket at its connection cap */
function refusedUpdate(): (now: Status) => Status {
  const handler = /session\.onRefused\(\(\) => \{([\s\S]*?)\}\);/.exec(source);
  assert.ok(handler?.[1], "live-editor.tsx listens for refusals at the connection cap");
  const update = /setStatus\(([\s\S]*)\);\s*$/.exec(handler[1].trim());
  assert.ok(update?.[1], "the refusal sets the status");
  return new Function(`return ${update[1].trim()};`)() as (now: Status) => Status;
}

test("a refusal at the connection cap reads busy, but never over Offline", () => {
  const refused = refusedUpdate();
  assert.equal(refused("connecting"), "busy");
  assert.equal(refused("slow"), "busy");
  assert.equal(refused("live"), "busy", "a reconnect refused after a drop: not live");
  assert.equal(refused("error"), "error");
});

test("a refused room's banner comes from refusalText (lib/connection-state.ts, pinned by test/connection-state.test.ts)", () => {
  assert.match(source, /onAuthenticationFailed: \(reason\) => \{[\s\S]*?setRefusal\(reason\);/);
  // worded at render, so the changes typed after the refusal are named too
  // ... over the editor's own error, and that over a model of a board refused (linkedRefusalText)
  assert.match(
    source,
    /const banner =\s*refusal !== null\s*\? refusalText\(refusal, holdsUnsaved \? 1 : 0\)\s*: \(error \?\? \(linkedRefusal !== null \? linkedRefusalText\(linkedRefusal\) : null\)\);/,
  );
});

test("a refusal of the editor's own room reloads what it asks for: the session when it ended, the model lists when the file is gone", () => {
  // lib/queries.ts afterRoomRefused, pinned by test/editor-follow-dom.test.ts: a socket that dropped
  // alone fires no browser online event, so the lists did not load anew and the screen never followed
  assert.match(source, /onAuthenticationFailed: \(reason\) => \{[\s\S]*?afterRoomRefused\(qc, repo, reason\);/);
});

test("a model of a board refused by the host is said in the banner, from the linked files' state", () => {
  assert.match(source, /const next = linked\.state\(\)\.refusal \?\? null;/);
});

/** an updater the source passes to setStatus inside `handler` (a regex on its body) */
function updaterIn(handler: RegExp, what: string): (now: Status) => Status {
  const body = handler.exec(source)?.[1];
  assert.ok(body, what);
  const update = /setStatus\((\(now\) => [^;]*?)\);/.exec(body);
  assert.ok(update?.[1], `${what}: an updater`);
  return new Function(`return ${update[1]};`)() as (now: Status) => Status;
}

test("a dropped connection reads Reconnecting, never over Offline, and stops the closed room's timer", () => {
  const handler = /session\.onOnline\(\(online\) => \{([\s\S]*?)\n {4}\}\);/.exec(source)?.[1];
  assert.ok(handler, "live-editor.tsx follows the socket");
  const offline = updaterIn(/session\.onOnline\(\(online\) => \{([\s\S]*?)\n {4}\}\);/, "the drop's update");
  assert.equal(offline("live"), "reconnecting");
  assert.equal(offline("error"), "error");
  assert.match(handler, /if \(!online && attached\)/, "only once the room was shown, and only on a drop");
  // a drop after a close is a restart: the rejoin follows (lib/connection-state watchClosedRoom)
  assert.match(handler, /closedRoom\.online\(online\);/);
});

test("a room closed for a restart reads Reconnecting; a refused history or the size limit is Offline with its reason", () => {
  const closed = updaterIn(
    /session\.onDocClose\(\(reason\) => \{([\s\S]*?)\n {4}\}\);/,
    "live-editor.tsx handles a closed room",
  );
  assert.equal(closed("live"), "reconnecting");
  assert.equal(closed("error"), "error");
  assert.match(source, /reason === STALE_HISTORY \|\| reason === HISTORY_RENEWED \|\| reason === DOC_TOO_LARGE/);
  const body = /session\.onDocClose\(\(reason\) => \{([\s\S]*?)\n {4}\}\);/.exec(source)?.[1] ?? "";
  assert.match(body, /closedRoom\.closed\(\);/, "the close arms the closed room's watch");
  assert.match(source, /closedRoom\.synced\(\);/, "a sync ends it");
});

test("the editor registers what it holds for the unload guard, the route blocker, the sign-out and the reload", () => {
  // lib/unconfirmed-changes.ts and lib/connection-state.ts editorHolds, pinned by their own tests
  assert.match(source, /editorChanges\.register\(\s*\(\) =>\s*editorHolds\(\{/);
  // a reload for a new version waits for what it holds: the socket of its own room
  // and the one of a board's models try again at once (lib/new-version.ts)
  assert.match(source, /\(\) => \{\s*session\.reconnect\(\);\s*linked\.reconnect\(\);\s*\},\s*\);/);
  assert.match(source, /linkedUnsynced: linked\.state\(\)\.unsynced/, "a board's models count too");
  assert.match(source, /changes\.release\(\);/, "and leaves it as it unmounts");
  assert.doesNotMatch(source, /addEventListener\("beforeunload"/, "one guard for the whole tab, in routes/root.tsx");
  assert.match(source, /status=\{toolbarStatus\}/, "the toolbar reads the linked socket too");
});

test("an ended session is a sign-out, and a new sign-in reaches the open session instead of a new one", () => {
  // the refusal's follow-up (lib/queries.ts afterRoomRefused) reads the session again
  const queries = readFileSync(fileURLToPath(new URL("../src/lib/queries.ts", import.meta.url)), "utf8");
  assert.match(queries, /if \(reason === SESSION_EXPIRED\) void qc\.invalidateQueries\(\{ queryKey: \["me"\] \}\);/);
  assert.match(source, /afterRoomRefused\(qc, repo, reason\);/);
  assert.match(
    source,
    /\}, \[repo, docPath, sessionGeneration\]\);/,
    "the session effect does not follow the session's reads (a new generation: the file took main's version over it)",
  );
  assert.match(source, /token,\n/, "the session signs in with the token getter");
  // a ticket of the room at each sign-in, asked for with the cookie: the page holds no
  // session id (finding 1), and a new sign-in is a new read of the session
  assert.match(source, /const token = liveTicket;/);
  assert.doesNotMatch(source, /wsToken/, "no session id in the page");
  assert.match(source, /if \(signedInAt !== firstRead\.current\) reauthenticateRef\.current\(\);/);
});

test("a sync ends a refusal's banner, the first one too: a room refused before it was shown, then signed in again", () => {
  // the room's syncs as the source handles them, run here with stand-ins
  const body = /session\.onSynced\(\(\) => \{([\s\S]*?)\n {4}\}\);/.exec(source)?.[1];
  assert.ok(body, "live-editor.tsx follows the room's syncs");
  const sync = (attached: boolean): string[] => {
    const calls: string[] = [];
    const handler = new Function(
      "cancelled",
      "closedRoom",
      "attached",
      "attach",
      "setStatus",
      "setError",
      "setRefusal",
      body,
    ) as (...args: unknown[]) => void;
    handler(
      false,
      { synced: () => calls.push("watch ended") },
      attached,
      () => calls.push("attach"),
      (status: unknown) => calls.push(`status ${String(status)}`),
      (error: unknown) => calls.push(`error ${String(error)}`),
      (reason: unknown) => calls.push(`refusal ${String(reason)}`),
    );
    return calls;
  };
  // an ended session refused the room before it synced (a stale token, or an editor
  // opened under the session-ended banner); reauthenticate signed it in, and this
  // first sync shows the room: the banner saying the session ended must go with it
  const first = sync(false);
  assert.ok(first.includes("attach"), "the first sync shows the room");
  assert.ok(first.includes("refusal null"), `the refusal's banner goes: ${first.join(", ")}`);
  const again = sync(true);
  assert.ok(again.includes("status live"));
  assert.ok(again.includes("refusal null"));
  assert.ok(again.includes("error null"));
});

test("the host's notice that it could not store the room turns Live into Not saved; closing such a tab asks first", () => {
  const toolbar = readFileSync(fileURLToPath(new URL("../src/components/editor-toolbar.tsx", import.meta.url)), "utf8");
  // the room has every change (unsynced 0), and the host says it could not store them, or stored them again
  assert.match(source, /session\.onStoreState\(\(notice\) => \{[\s\S]*?notice\.stored \? null :/);
  // a drop forgets it: the host says it again once the client is back
  assert.match(source, /if \(!online\) \{[\s\S]*?setNotStored\(null\);/);
  // the tab's guard and the route blocker count a change the host keeps in memory alone
  // as held (lib/connection-state editorHolds, test/connection-state.test.ts)
  assert.match(source, /inMemoryOnly: notStoredRef\.current !== null && !notStoredRef\.current\.inLiveDb,/);
  assert.match(source, /\[toolbarStatus, notStored\]/, "the registry hears a store notice as it comes");
  assert.match(source, /notStored=\{notStored\}/);
  assert.match(toolbar, /if \(live && notStored\)/, "said instead of Live");
  assert.match(toolbar, /notStored\.inLiveDb \? "Not written to file" : "Not saved"/);
});
