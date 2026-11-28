/**
 * carry.ts: a renamed model's in-flight edits follow it into the new room, only
 * over the same history (#208).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as Y from "yjs";

import { carriedState, carryInto } from "../src/carry.ts";

/** the old room's document as the host retired it, and a client's copy of it */
function retired() {
  const host = new Y.Doc();
  host.getText("content").insert(0, '<definitions>\n  <task id="a"/>\n</definitions>\n');
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(host));
  return { host, client };
}

/** the new room: the retired room's final state, synced into a fresh session */
function newRoom(host: Y.Doc) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(host));
  return doc;
}

test("carryInto: an edit the old room never got reaches the new one, once", () => {
  const { host, client } = retired();
  client
    .getText("content")
    .insert(client.getText("content").toString().indexOf("</definitions>"), '  <task id="b"/>\n');
  const into = newRoom(host);
  const sent: Uint8Array[] = [];
  into.on("update", (u: Uint8Array) => sent.push(u));
  assert.equal(carryInto(into, carriedState(client)), "carried");
  assert.equal(into.getText("content").toString(), client.getText("content").toString());
  assert.equal(sent.length, 1, "one local change, which the session sends on");
  assert.equal(carryInto(into, carriedState(client)), "nothing", "a second carry adds nothing");
});

test("carryInto: a deletion still on its way is carried too", () => {
  const { host, client } = retired();
  const text = client.getText("content");
  const at = text.toString().indexOf("  <task");
  text.delete(at, '  <task id="a"/>\n'.length);
  const into = newRoom(host);
  assert.equal(carryInto(into, carriedState(client)), "carried");
  assert.equal(into.getText("content").toString(), "<definitions>\n</definitions>\n");
});

test("carryInto: nothing in flight changes nothing; others' later edits stay", () => {
  const { host, client } = retired();
  const into = newRoom(host);
  // a co-editor wrote in the new room already
  into.getText("content").insert(0, '<?xml version="1.0"?>\n');
  const before = into.getText("content").toString();
  assert.equal(carryInto(into, carriedState(client)), "nothing");
  assert.equal(into.getText("content").toString(), before);
});

test("carryInto: a new room on another history gets nothing (no second copy)", () => {
  const { client } = retired();
  client.getText("content").insert(0, "x");
  // the lineage was lost: the new room seeded anew from the file
  const into = new Y.Doc();
  into.getText("content").insert(0, '<definitions>\n  <task id="a"/>\n</definitions>\n');
  const before = into.getText("content").toString();
  assert.equal(carryInto(into, carriedState(client)), "diverged");
  assert.equal(into.getText("content").toString(), before);
});

test("carryInto: an edit by someone else the new room lacks is another history", () => {
  const { host, client } = retired();
  const into = newRoom(host);
  // the client got a co-editor's edit the retired snapshot did not hold
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(client));
  other.getText("content").insert(0, "y");
  Y.applyUpdate(client, Y.encodeStateAsUpdate(other));
  assert.equal(carryInto(into, carriedState(client)), "diverged");
});
