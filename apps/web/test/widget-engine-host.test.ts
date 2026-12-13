/**
 * Every widget engine mounts into a host of its own inside #canvas
 * (src/mcp-app/engines/host.ts): a `div.engine-host` with the spec's id
 * (bpmn-js and dmn-js: `bpmn-io-canvas`, the id lib/bpmn-io-theme.css themes)
 * or class (a Miragon renderer's scope class), appended before the engine
 * mounts into it and removed with the engine, also when the engine cannot
 * mount. The superseded freeze and designIQ local's engine swap then destroy
 * one engine and mount the next without anything of the old one left in the
 * canvas. Driven through the minimal fake DOM.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { inHost } from "../src/mcp-app/engines/host.ts";
import { asEl, type FakeElement, installFakeDom } from "./fake-dom.ts";

let canvas: FakeElement;
beforeEach(() => {
  const dom = installFakeDom();
  canvas = dom.el("div", { id: "canvas" });
});

const engineIn = (seen: FakeElement[]) => (host: HTMLElement) => {
  seen.push(host as unknown as FakeElement);
  return {
    editable: true,
    destroyed: 0,
    destroy() {
      this.destroyed++;
    },
  };
};

test("the host is made inside #canvas before the engine mounts, with the spec's id", () => {
  const seen: FakeElement[] = [];
  const engine = inHost(asEl(canvas), { id: "bpmn-io-canvas" }, engineIn(seen));
  assert.equal(seen.length, 1);
  const host = seen[0]!;
  assert.equal(host.tagName, "DIV");
  assert.equal(host.parentElement, canvas, "the host is a child of #canvas");
  assert.equal(host.id, "bpmn-io-canvas");
  assert.equal(host.className, "engine-host");
  assert.equal(canvas.childElementCount, 1);
  assert.equal(engine.editable, true, "the engine's own surface stays as it was");
});

test("a Miragon host carries the renderer's scope class beside engine-host", () => {
  const seen: FakeElement[] = [];
  inHost(asEl(canvas), { className: "wardley-canvas" }, engineIn(seen));
  assert.equal(seen[0]!.className, "engine-host wardley-canvas");
  assert.equal(seen[0]!.id, "");
});

test("no host spec: a plain engine-host", () => {
  const seen: FakeElement[] = [];
  inHost(asEl(canvas), undefined, engineIn(seen));
  assert.equal(seen[0]!.className, "engine-host");
});

test("destroy destroys the engine, then removes its host", () => {
  const seen: FakeElement[] = [];
  const engine = inHost(asEl(canvas), { id: "bpmn-io-canvas" }, engineIn(seen));
  engine.destroy();
  assert.equal(engine.destroyed, 1);
  assert.equal(seen[0]!.isConnected, false);
  assert.equal(canvas.childElementCount, 0, "nothing of the engine is left in #canvas");
});

test("the engine's destroy still sees its host in the page", () => {
  let connected: boolean | undefined;
  const engine = inHost(asEl(canvas), undefined, (host) => ({
    destroy: () => void (connected = (host as unknown as FakeElement).isConnected),
  }));
  engine.destroy();
  assert.equal(connected, true);
});

test("a throwing destroy still removes the host", () => {
  const seen: FakeElement[] = [];
  const engine = inHost(asEl(canvas), undefined, (host) => {
    seen.push(host as unknown as FakeElement);
    return {
      destroy: () => {
        throw new Error("renderer destroy failed");
      },
    };
  });
  assert.throws(() => engine.destroy(), /renderer destroy failed/);
  assert.equal(seen[0]!.isConnected, false);
});

test("an engine that cannot mount leaves no host behind, and the error reaches the caller", () => {
  const seen: FakeElement[] = [];
  assert.throws(
    () =>
      inHost(asEl(canvas), { id: "bpmn-io-canvas" }, (host) => {
        seen.push(host as unknown as FakeElement);
        throw new Error("no renderer");
      }),
    /no renderer/,
  );
  assert.equal(seen[0]!.isConnected, false);
  assert.equal(canvas.childElementCount, 0);
});

test("one engine after another: each mount gets a fresh host, never two in #canvas", () => {
  const seen: FakeElement[] = [];
  const first = inHost(asEl(canvas), { id: "bpmn-io-canvas" }, engineIn(seen));
  first.destroy();
  const second = inHost(asEl(canvas), { className: "vc-canvas" }, engineIn(seen));
  assert.notEqual(seen[0], seen[1]);
  assert.equal(canvas.childElementCount, 1);
  second.destroy();
  assert.equal(canvas.childElementCount, 0);
});
