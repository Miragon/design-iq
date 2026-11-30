/**
 * Someone types in a model's text (the source view, five keys a second)
 * while others work on the canvas. The re-import of remote changes waits for
 * a quiet moment (rule 3), and while the typing goes on there is none: the
 * canvases took in nobody's edits as long as anyone typed, for tens of
 * seconds, and a canvas edit merged against the text of the last import
 * instead, gave way wherever a peer had changed the same lines meanwhile
 * (acceptance on a 30-client load: half of the drags undone as conflicts).
 *
 * Pinned: while remote changes arrive every 200 ms, a canvas still takes
 * them in about once a second; a peer's move made meanwhile is on the canvas
 * within that second, so the person's own move of the same element builds
 * on it and merges with the typing instead of giving way; and when the
 * typing stops, every canvas and the text agree.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { updateText } from "../src/text-diff.ts";
import { joinRoom, LINES, linesPeerOn, relay, roomOf, wait, xOf } from "./fixtures/safety-net.ts";

/** the typist's line: a position typed digit by digit into the text, as in the source view */
const typedLine = (text: string, x: number): string =>
  text.replace(/^Task_f \d{3} /m, `Task_f ${String(x).padStart(3, "0")} `);

function room(t: TestContext) {
  const net = relay();
  const state = roomOf(LINES);
  const typist = joinRoom(net, state, 300).getText("content");
  const peer = linesPeerOn(joinRoom(net, state, 200));
  const own = linesPeerOn(joinRoom(net, state, 100));
  // what the canvas under test imports: every text it draws
  const imports: string[] = [];
  const { importText } = own.modeler;
  own.modeler.importText = async (text) => {
    imports.push(text);
    return importText(text);
  };
  let typing = true;
  let typed = 100;
  const keys = (async () => {
    while (typing) {
      await wait(200);
      if (!typing) break;
      typed = typed === 999 ? 100 : typed + 1;
      updateText(typist, typedLine(typist.toString(), typed));
    }
  })();
  const stopTyping = async (): Promise<void> => {
    typing = false;
    await keys;
  };
  // a failed assertion must not leave the keys running, nor the canvases bound
  t.after(async () => {
    await stopTyping();
    own.unbind();
    peer.unbind();
  });
  return {
    typist,
    peer,
    own,
    imports,
    typed: () => typed,
    stopTyping,
  };
}

test("while someone types in the text, a canvas takes in the remote changes about once a second", async (t) => {
  const r = room(t);
  await wait(300);
  r.imports.length = 0;
  await wait(3200);
  // a pure debounce of 350 ms never fires while a key comes every 200 ms: no import at all
  assert.ok(r.imports.length >= 2, `the canvas imported ${r.imports.length} times in 3.2 s of typing`);
  const shown = xOf(r.own.modeler.canvas(), "Task_f")!;
  assert.ok(
    r.typed() - shown <= 7,
    `the canvas is at most about a second behind the typing (${shown} of ${r.typed()})`,
  );
});

test("while someone types in the text, a move builds on a peer's move of the same element instead of giving way", async (t) => {
  const r = room(t);
  await wait(1000);
  r.peer.modeler.set("Task_b", 200);
  await wait(1500);
  assert.equal(xOf(r.own.modeler.canvas(), "Task_b"), 200, "the peer's move is on the canvas within the second");

  r.own.modeler.set("Task_b", 300);
  await wait(1500);
  assert.deepEqual(r.own.conflicts, [], "the move merges with the typing: nothing gives way");
  assert.equal(xOf(r.typist.toString(), "Task_b"), 300, "the text holds the move");

  await r.stopTyping();
  await wait(2500);
  const text = r.typist.toString();
  assert.equal(xOf(text, "Task_f"), r.typed(), "the typing is in the text");
  assert.equal(r.own.modeler.canvas(), text, "the canvas shows the text");
  assert.equal(r.peer.modeler.canvas(), text, "the peer's canvas shows the text");
  assert.deepEqual(r.peer.conflicts, []);
});
