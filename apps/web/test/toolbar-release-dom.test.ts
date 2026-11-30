/**
 * Where an edit is stored, as the editor's toolbar says it (review L91,
 * src/components/editor-toolbar.tsx), rendered with React under jsdom
 * (test/component-dom.ts): the Live status says an edit is saved in designIQ
 * at once and reaches Git with a release; while the model has changes no
 * release has shipped, an "Unreleased" chip beside it says so and opens the
 * release; and Release sits in the bar itself, not only behind the ⋯ menu.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } =
  await import("@tanstack/react-router");
const { EditorToolbar } = await import("../src/components/editor-toolbar.tsx");

type ToolbarProps = Parameters<typeof EditorToolbar>[0];

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await settle();
});

async function mount(props: Partial<ToolbarProps>) {
  const host = document.createElement("div");
  document.body.append(host);
  const released: string[] = [];
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
  const root = createRoot(host);
  root.render(
    createElement(RouterContextProvider, {
      router: router as never,
      children: createElement(EditorToolbar, {
        repo: "miragon/models",
        title: "Checkout",
        status: "live",
        presence: [],
        modeActions: [],
        panels: [],
        menuPanels: [],
        activePanel: null,
        onTogglePanel: () => {},
        onRelease: () => released.push("release"),
        ...props,
      }),
    }),
  );
  await settle();
  cleanups.push(() => {
    root.unmount();
    host.remove();
  });
  return { host, released };
}

const chip = (host: Element): HTMLButtonElement | undefined =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Unreleased"));

test("with changes no release shipped, the Unreleased chip says where they are and opens the release", async () => {
  const { host, released } = await mount({ unreleased: true });
  const found = chip(host);
  assert.ok(found, "the chip");
  assert.match(found.title, /Saved live in designIQ, not yet in Git/);
  assert.match(found.textContent ?? "", /not yet in Git/, "its name says it too, for a screen reader");
  found.click();
  assert.deepEqual(released, ["release"]);
});

test("a released model, one not known yet and a document that is not live show no chip", async () => {
  for (const props of [{ unreleased: false }, {}, { unreleased: true, status: "reconnecting" as const }]) {
    const { host } = await mount(props);
    assert.equal(chip(host), undefined, JSON.stringify(props));
    for (const cleanup of cleanups.splice(0)) cleanup();
  }
});

test("Release is a button in the bar, and Live says that Git gets the edits with a release", async () => {
  const { host, released } = await mount({});
  const release = host.querySelector<HTMLButtonElement>('header button[aria-label="Release"]');
  assert.ok(release, "Release in the bar");
  release.click();
  assert.deepEqual(released, ["release"]);
  const live = [...host.querySelectorAll('[role="status"]')].find((s) => s.textContent === "Live");
  assert.match(live?.getAttribute("title") ?? "", /saved in designIQ at once.*reaches Git when a release ships it/);
});

test("on a GitLab's repository the bar speaks of merge requests; a conflict and an open release show in place of Unreleased (acceptance)", async () => {
  const { requestWords } = await import("../src/lib/git-host.ts");
  const words = requestWords("gitlab");
  const plain = await mount({ unreleased: true, words });
  assert.match(chip(plain.host)?.title ?? "", /as a merge request\.$/);
  assert.match(
    plain.host.querySelector<HTMLButtonElement>('header button[aria-label="Release"]')?.title ?? "",
    /merge request/,
  );
  for (const cleanup of cleanups.splice(0)) cleanup();

  const conflict = await mount({ unreleased: true, words, releaseMark: { conflict: true } });
  const conflictChip = [...conflict.host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Conflict"));
  assert.ok(conflictChip, "Conflict in place of Unreleased");
  assert.equal(chip(conflict.host), undefined);
  conflictChip.click();
  assert.deepEqual(conflict.released, ["release"], "it opens the release, where it is resolved");
  for (const cleanup of cleanups.splice(0)) cleanup();

  const review = await mount({
    unreleased: true,
    words,
    releaseMark: { conflict: false, inReview: { url: "https://gitlab.test/mr/4", number: 4, edited: true } },
  });
  const link = review.host.querySelector<HTMLAnchorElement>('a[href="https://gitlab.test/mr/4"]');
  assert.equal(link?.textContent, "In review !4, edited since");
  assert.match(link?.title ?? "", /merge request !4\. Edited since/);
});

test("the ⋯ menu's Release says the request as it is said: as a PR on GitHub, as an MR on a GitLab (review)", async () => {
  const { requestWords } = await import("../src/lib/git-host.ts");
  const releaseEntry = async (props: Partial<ToolbarProps>): Promise<string | undefined> => {
    const { host } = await mount(props);
    const trigger = host.querySelector<HTMLElement>('button[aria-label="More"]');
    assert.ok(trigger, "the ⋯ trigger");
    trigger.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerType: "mouse",
        pointerId: 1,
      }),
    );
    await settle();
    const entry = [...document.querySelectorAll('[role="menuitem"]')].find((item) =>
      item.textContent?.startsWith("Release"),
    );
    for (const cleanup of cleanups.splice(0)) cleanup();
    await settle();
    return entry?.textContent ?? undefined;
  };
  assert.equal(await releaseEntry({}), "Release as a PR…");
  assert.equal(await releaseEntry({ words: requestWords("gitlab") }), "Release as an MR…");
});

test("a device without a network says so at once instead of Live or Reconnecting", async () => {
  const onLine = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), "onLine");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  try {
    const { host } = await mount({ status: "reconnecting" });
    const status = [...host.querySelectorAll('[role="status"]')].find((s) => s.textContent === "No network");
    assert.ok(status, "No network");
    assert.match(status.getAttribute("title") ?? "", /kept in this tab/);
  } finally {
    if (onLine) Object.defineProperty(navigator, "onLine", onLine);
    else delete (navigator as { onLine?: boolean }).onLine;
  }
});
