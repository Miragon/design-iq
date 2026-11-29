/**
 * The repository overview (src/routes/repo.tsx) as a keyboard and screen
 * reader person meets it, rendered with React under jsdom
 * (test/component-dom.ts) in a router on the app's paths:
 *
 *  - review L89, M74: the New menu's dialogs are the app's modal dialog. With
 *    models selected, the first Escape closes the open dialog and leaves the
 *    selection; only the next one clears it. The page's own Escape handling
 *    used to drop the selection first, and its re-render took the dialog's
 *    listener away mid-dispatch, so the dialog stayed open;
 *  - review L98: a folder row has its own ⋯ menu with Rename… and Delete…,
 *    whose dialogs name what goes along;
 *  - review L100: the heading is the repository's name alone (the favorite
 *    toggle sits beside it), every row's buttons are named by the row's file,
 *    and the sortable headers say how the table is sorted; on the start page
 *    a repository's link shows the CI focus ring;
 *  - review L99: the header's actions wrap below the title on a narrow screen
 *    (no part of it refuses to shrink), and the file and type columns hide
 *    there. That the page then stays as wide as a 390 px screen is checked
 *    in Chromium (test/browser/repo-narrow.browser.test.ts).
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

// under node the router renders as on a server, which fails in a document; the jsdom page is the browser here
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "@tanstack/router-core/isServer") return nextResolve(specifier, context);
    return nextResolve(specifier, { ...context, conditions: ["browser", ...context.conditions] });
  },
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } =
  await import("@tanstack/react-router");
const { ProcessList } = await import("../src/routes/repo.tsx");
const { Overview } = await import("../src/routes/overview.tsx");
const { focusRing } = await import("@designiq/ui-kit/components/button");

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** waits until `found` holds, a second at most */
async function until(found: () => unknown): Promise<void> {
  for (let i = 0; i < 50 && !found(); i++) await settle();
}
globalThis.scrollTo = () => {};
// jsdom lays nothing out: scrolling a row into view is a no-op here
Element.prototype.scrollIntoView ??= () => {};

/** the folder of the models the Live Host has now: a rename changes it */
const live = { folder: "sales" };
/** requests that change something, as "METHOD path" */
const changes: string[] = [];

/**
 * What the Live Host answers: a content repo with a folder holding a process and
 * a logo a board outside it shows, a process and a map at the root
 */
function answer(path: string, method = "GET", search = new URLSearchParams()): unknown {
  if (path.endsWith("/folders") && method === "PATCH") {
    changes.push(`PATCH ${path}`);
    live.folder = "deals";
    return {
      path: "deals",
      moved: [{ from: "models/sales/quote.bpmn", to: "models/deals/quote.bpmn" }],
      updatedReferences: ["models/overview.board"],
      failedReferences: [],
    };
  }
  if (path.endsWith("/folders") && search.has("path")) {
    return {
      path: search.get("path"),
      files: [`models/${live.folder}/logo.png`, `models/${live.folder}/quote.bpmn`],
      imageBoards: ["models/overview.board"],
    };
  }
  if (path.endsWith("/sync")) {
    if (method === "POST") {
      changes.push(`POST ${path}`);
      return { branch: "main", changed: ["models/order.bpmn"] };
    }
    return { branch: "main", discard: ["models/order.bpmn"], token: "t1" };
  }
  if (path === "/api/config") return { providers: [], auth: "none", installUrl: null, mcpUrl: "" };
  if (path === "/api/me")
    return { user: { login: "ada", name: "Ada", avatarUrl: null, provider: "local" }, wsToken: "" };
  if (path === "/api/repos") {
    return [{ fullName: "acme/models", owner: "acme", name: "models", defaultBranch: "main", favorite: false }];
  }
  if (path.startsWith("/api/me/recent/")) return { fullName: path.slice(15), lastOpenedAt: new Date(0).toISOString() };
  if (path.endsWith("/folders")) {
    return { isContentRepo: true, folders: [live.folder], otherFiles: [`${live.folder}/logo.png`] };
  }
  const row = { repo: "acme/models", dirty: false, liveSessions: 0 };
  if (path.endsWith("/processes")) {
    return [
      { ...row, id: "order", name: "order", bpmn: "models/order.bpmn", models: [], folder: "" },
      {
        ...row,
        id: "quote",
        name: "quote",
        bpmn: `models/${live.folder}/quote.bpmn`,
        models: [],
        folder: live.folder,
      },
    ];
  }
  if (path.endsWith("/decisions")) return [];
  if (path.endsWith("/models")) {
    return [{ ...row, id: "tea", name: "tea", path: "models/tea.wmap", notation: "wardley", folder: "" }];
  }
  if (path.endsWith("/references")) return [];
  if (path.endsWith("/todos")) return [];
  return undefined;
}
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost/");
  // a reset takes a moment: the page shows it running (its button busy) before it ends
  if (init?.method === "POST" && url.pathname.endsWith("/sync")) await settle(100);
  const body = answer(url.pathname, init?.method ?? "GET", url.searchParams);
  const path = url.pathname;
  return body === undefined
    ? new Response(JSON.stringify({ error: `no ${path}` }), { status: 404 })
    : new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  live.folder = "sales";
  changes.length = 0;
  await settle();
});

async function mount(location = "/r/acme/models") {
  const rootRoute = createRootRoute({ component: () => createElement("main", null, createElement(Outlet)) });
  const editor = () => createElement("p", null, "editor");
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: Overview }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo", component: ProcessList }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/p/$processId", component: editor }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/f/$", component: editor }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [location] }) });
  // no garbage collection timers (five minutes by default, a mutation's too): they keep node running
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  await settle(60);
  cleanups.push(() => {
    root.unmount();
    client.clear();
    host.remove();
  });
  return host;
}

const pointer = (target: Element, type: "pointerdown" | "pointerup"): void =>
  void target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: "mouse", pointerId: 1 }),
  );

/** a radix menu opened from `trigger`, and the entry named `label` chosen in it, as a click does */
async function choose(trigger: Element, label: string): Promise<void> {
  pointer(trigger, "pointerdown");
  await settle();
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
    i.textContent?.includes(label),
  );
  assert.ok(item, `the menu entry ${label}`);
  pointer(item, "pointerup");
  item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
  await settle(40);
}

const button = (host: Element, name: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
  );
  assert.ok(found, `the button ${name}`);
  return found;
};

/** what holds the focus, by name: an element in a failed assertion takes the reporter minutes (and gigabytes) to print */
const focused = (): string => {
  const at = document.activeElement;
  if (!at || at === document.body) return "nothing";
  const id = at.tagName === "INPUT" && at.id ? `#${at.id}` : "";
  return `${at.tagName.toLowerCase()}${id}[${at.getAttribute("aria-label") ?? at.textContent?.trim() ?? ""}]`;
};

const escape = (): void =>
  void document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );

test("the heading is the repository's name alone; the favorite toggle sits beside it", async () => {
  const host = await mount();
  await until(() => host.querySelector('button[aria-label="Favorite acme/models"]'));
  const heading = host.querySelector("h1");
  assert.equal(heading?.textContent, "acme/models");
  assert.equal(heading?.querySelector("button"), null, "no button inside the heading");
  assert.ok(host.querySelector('button[aria-label="Favorite acme/models"]'), "the toggle is there");
});

test("every row's buttons are named by its file, and the sortable headers say how the table is sorted", async () => {
  const host = await mount();
  const names = [...host.querySelectorAll("tbody button")].map((b) => b.getAttribute("aria-label"));
  assert.deepEqual(names.sort(), [
    "Analyse order.bpmn with AI",
    "Analyse tea.wmap with AI",
    "More actions for folder sales",
    "More actions for order.bpmn",
    "More actions for tea.wmap",
  ]);
  assert.equal(new Set(names).size, names.length, "no two alike");
  const sorts = [...host.querySelectorAll("thead th")].map((th) => [th.textContent, th.getAttribute("aria-sort")]);
  assert.deepEqual(
    sorts.filter(([, sort]) => sort !== null),
    [
      ["Name", "ascending"],
      ["File", "none"],
      ["Type", "none"],
      ["Status", "none"],
    ],
  );
  button(host, "File").click();
  await settle();
  assert.equal(
    [...host.querySelectorAll("thead th")].find((th) => th.textContent === "File")?.getAttribute("aria-sort"),
    "ascending",
  );
});

test("with models selected, Escape closes the New menu's dialog first and keeps the selection; the next clears it", async () => {
  const host = await mount();
  const select = host.querySelector<HTMLInputElement>('input[aria-label="Select order.bpmn"]');
  assert.ok(select);
  select.click();
  await settle();
  assert.ok(host.querySelector('[role="toolbar"][aria-label="Selected models"]'), "the selection bar");

  const trigger = button(host, "New");
  await choose(trigger, "Folder");
  const dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "the New folder dialog is a modal dialog");
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent, "New folder");
  assert.equal(focused(), "input#folder-name[]", "on its name field");
  assert.equal(
    host.querySelector('[role="toolbar"][aria-label="Selected models"]')?.hasAttribute("inert"),
    true,
    "the selection bar behind it is out of reach",
  );

  escape();
  await settle();
  assert.equal(document.querySelector("dialog[open]") === null, true, "the first Escape closes the dialog");
  assert.equal(select.checked, true, "and leaves the selection");
  assert.equal(focused(), "button[New]", "the focus is back on New");

  escape();
  await settle();
  assert.equal(select.checked, false, "the next Escape clears the selection");
});

test("a folder row's ⋯ menu renames and deletes the folder, naming what goes along", async () => {
  const host = await mount();
  await choose(button(host, "More actions for folder sales"), "Rename");
  let dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "Rename folder is a modal dialog");
  assert.match(document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent ?? "", /sales/);
  const field = dialog.querySelector<HTMLInputElement>("#folder-rename-name");
  assert.equal(field?.value, "sales");
  assert.equal(focused(), "input#folder-rename-name[]", "on its name field");
  assert.match(dialog.textContent ?? "", /keeps its id/);
  escape();
  await settle();

  await choose(button(host, "More actions for folder sales"), "Delete");
  dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "Delete folder is a modal dialog");
  assert.match(dialog.querySelector('[aria-label="Models that are deleted"]')?.textContent ?? "", /quote\.bpmn/);
  assert.equal(focused(), "button[Cancel]", "a destructive dialog opens on Cancel");
  escape();
  await settle();
});

test("a folder row says what it holds beside its models; its dialogs name those files and the boards that show one (review L98)", async () => {
  const host = await mount();
  await until(() => host.textContent?.includes("1 other file"));
  assert.match(host.textContent ?? "", /Folder · 1 model, 1 other file/);

  await choose(button(host, "More actions for folder sales"), "Rename");
  let dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "Rename folder");
  await until(() => document.querySelector("dialog[open]")?.textContent?.includes("overview.board"));
  assert.match(dialog.textContent ?? "", /other file, logo\.png, moves along/);
  assert.match(dialog.textContent ?? "", /images on overview\.board follow the new path/);
  escape();
  await settle();

  await choose(button(host, "More actions for folder sales"), "Delete");
  dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "Delete folder");
  assert.match(
    dialog.querySelector('[aria-label="Other files that are deleted"]')?.textContent ?? "",
    /sales\/logo\.png/,
  );
  await until(() => document.querySelector("dialog[open]")?.textContent?.includes("overview.board"));
  const described = (dialog.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id));
  assert.ok(
    described.some((part) =>
      /overview\.board, shows an image from it, which will be missing/.test(part?.textContent ?? ""),
    ),
    "what the delete breaks describes the dialog",
  );
  escape();
  await settle();
});

test("a row's ⋯ menu, the selection bar and a menu closed by Escape give the focus back to their button (guide §8)", async () => {
  const host = await mount();
  // a dialog of a model row's ⋯ menu
  await choose(button(host, "More actions for order.bpmn"), "Rename");
  assert.ok(document.querySelector("dialog[open]"), "Rename model");
  escape();
  await settle();
  assert.equal(focused(), "button[More actions for order.bpmn]", "back on the row's ⋯ button");

  // a menu closed by Escape
  pointer(button(host, "New"), "pointerdown");
  await settle();
  assert.ok(document.querySelector('[role="menu"]'), "the New menu is open");
  escape();
  await settle(60);
  assert.equal(document.querySelector('[role="menu"]') === null, true, "Escape closes it");
  assert.equal(focused(), "button[New]", "back on New");

  // a dialog of the selection bar, which stays (out of reach) under it
  host.querySelector<HTMLInputElement>('input[aria-label="Select order.bpmn"]')?.click();
  await settle();
  const remove = button(host, "Delete…");
  remove.focus();
  remove.click();
  await settle();
  assert.ok(document.querySelector("dialog[open]"), "Delete model");
  escape();
  await settle();
  assert.equal(focused(), "button[Delete…]", "back on the bar's Delete…");
});

test("after Load latest, and after a folder's rename, the focus is on the button that opened the dialog, or on the renamed row's", async () => {
  const host = await mount();
  const loadLatest = button(host, "Load latest from main");
  loadLatest.focus();
  loadLatest.click();
  await until(() => document.querySelector("dialog[open]"));
  const dialog = document.querySelector("dialog[open]");
  assert.ok(dialog, "Load latest");
  dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
  await settle();
  dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await until(() => document.querySelector("dialog[open]") === null);
  assert.deepEqual(changes, ["POST /api/repos/acme/models/sync"]);
  assert.equal(focused(), "button[Load latest from main]", "back on Load latest");

  await choose(button(host, "More actions for folder sales"), "Rename");
  const rename = document.querySelector("dialog[open]");
  assert.ok(rename, "Rename folder");
  const field = rename.querySelector<HTMLInputElement>("#folder-rename-name");
  assert.ok(field);
  // React reads a field's value through its own setter: the native one, then the input event
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "deals");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  rename.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  await until(() => focused() === "button[More actions for folder deals]");
  assert.deepEqual(changes.slice(1), ["PATCH /api/repos/acme/models/folders"]);
  assert.equal(focused(), "button[More actions for folder deals]", "on the renamed folder's ⋯ button");
});

test("the header's actions wrap below the title on a narrow screen, and the file and type columns hide there", async () => {
  const host = await mount();
  const actions = button(host, "New").closest("div.flex-wrap");
  assert.ok(actions, "the actions wrap");
  const header = actions.parentElement;
  assert.ok(header, "the header row");
  assert.ok(header.classList.contains("flex-wrap"), "the row of title and actions wraps");
  for (const part of [header, actions, ...header.children]) {
    assert.equal(part.classList.contains("shrink-0"), false, "nothing in it refuses to shrink");
  }
  const hidden = [...host.querySelectorAll("thead th")]
    .filter((th) => th.classList.contains("max-sm:hidden"))
    .map((th) => th.textContent);
  assert.deepEqual(hidden, ["File", "Type"]);
  for (const row of host.querySelectorAll("tbody tr")) {
    assert.equal(row.querySelectorAll("td.max-sm\\:hidden").length, 2, "each row hides the same two cells");
  }
});

test("on the start page a repository's link shows the CI focus ring, not just an underline", async () => {
  const host = await mount("/");
  await until(() => host.querySelector('a[href="/r/acme/models"]'));
  const link = host.querySelector('a[href="/r/acme/models"]');
  assert.ok(link, "the repository's link");
  for (const ring of focusRing.split(" ")) assert.ok(link.classList.contains(ring), `the focus ring: ${ring}`);
  assert.equal(link.classList.contains("focus-visible:outline-none"), false, "no outline taken away without a ring");
});
