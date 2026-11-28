/**
 * Canvases and the Live Host write line by line (text-diff.ts lineDiffHunks;
 * review findings H22, M5). A BPMN edit touches places far apart (the lane's
 * reference, the process, the diagram); written as one region from the first to
 * the last changed character, it deleted and re-inserted nearly the whole file,
 * and any edit that crossed it on the wire was lost or broke the text. Line by
 * line, crossing edits of different lines merge: both stay, the text stays
 * well-formed, nobody is told, nothing is repaired.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { updateText } from "../src/text-diff.ts";
import { boundsOf, bpmnPeer, hostCopy, relay, roomOf, SETTLED, wait, wellFormed, XML } from "./fixtures/safety-net.ts";

test("two drops of different tasks that cross on the wire: both moves stay, nobody is told, nothing is repaired", async () => {
  const net = relay();
  const room = roomOf(XML);
  const host = hostCopy(net, room);
  const a = bpmnPeer(net, room, 200);
  const b = bpmnPeer(net, room, 100);
  await wait(50);
  const start = { b: boundsOf(XML, "Task_b")!, d: boundsOf(XML, "Task_d")! };

  net.hold();
  a.modeler.move("Task_b", 40, 30);
  b.modeler.move("Task_d", 35, -20);
  await wait(20);
  net.flush();
  const merged = host.ytext.toString();
  assert.ok(wellFormed(merged), "the merge is a text every peer can import");
  net.release();
  await wait(SETTLED);

  const text = host.ytext.toString();
  assert.deepEqual(boundsOf(text, "Task_b"), { x: start.b.x + 40, y: start.b.y + 30 });
  assert.deepEqual(boundsOf(text, "Task_d"), { x: start.d.x + 35, y: start.d.y - 20 });
  assert.equal(a.modeler.canvas(), text);
  assert.equal(b.modeler.canvas(), text);
  assert.deepEqual(host.log.repairs, []);
  assert.deepEqual([a.conflicts, b.conflicts], [[], []]);
  a.unbind();
  b.unbind();
});

test("an agent's save of lines far apart that crosses a drop between them: both stay, the text stays well-formed (H22)", async () => {
  const net = relay();
  const room = roomOf(XML);
  const host = hostCopy(net, room);
  const a = bpmnPeer(net, room, 200);
  await wait(50);
  const start = { a: boundsOf(XML, "Task_a")!, c: boundsOf(XML, "Task_c")!, f: boundsOf(XML, "Task_f")! };

  net.hold();
  // the agent places Task_a and Task_f anew (lines far apart), a save as the Live
  // Host writes it; the canvas moves Task_c, whose lines lie between them
  updateText(
    host.ytext,
    host.ytext
      .toString()
      .replace('element="Task_a"><bounds x="100"', 'element="Task_a"><bounds x="110"')
      .replace('element="Task_f"><bounds x="850"', 'element="Task_f"><bounds x="860"'),
  );
  a.modeler.move("Task_c", 25, 0);
  await wait(20);
  net.flush();
  net.release();
  await wait(SETTLED);

  const text = host.ytext.toString();
  assert.ok(wellFormed(text));
  assert.deepEqual(boundsOf(text, "Task_a"), { x: 110, y: start.a.y }, "the agent's save stays");
  assert.deepEqual(boundsOf(text, "Task_f"), { x: 860, y: start.f.y });
  assert.deepEqual(boundsOf(text, "Task_c"), { x: start.c.x + 25, y: start.c.y }, "and so does the drop");
  assert.equal(a.modeler.canvas(), text, "every element once: the canvas reads the text as it is");
  assert.deepEqual(host.log.repairs, []);
  assert.deepEqual(a.conflicts, []);
  a.unbind();
});
