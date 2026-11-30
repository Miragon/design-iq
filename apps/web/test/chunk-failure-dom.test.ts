/**
 * A chunk of the app that cannot load (review M67), rendered with React under
 * jsdom (test/component-dom.ts):
 *
 * - a lazy side panel (Notes, Checks) or the diagram diff whose chunk is gone
 *   after a deploy: its LazyPart leaves it out and the one notice offers
 *   the reload; before, the failed import reached the editor route's boundary
 *   and took the editor down with its live session. Any other error still goes
 *   to the boundary above;
 * - the diagram diff of the history dialog whose chunk is gone: the dialog
 *   says so itself, with a Reload, and drops its Diagram toggle; the notice
 *   sat behind the modal dialog, out of reach;
 * - the editor routes themselves load lazily (router.tsx): while their chunk
 *   is on its way the page says the editor opens (EditorPending) instead of
 *   keeping the list it left, unchanged, for seconds; when their chunk
 *   cannot load even after lazyRouteComponent's one reload, EditorLoadError
 *   says so and offers the reload, instead of an error trace; any other error
 *   shows as before;
 * - the notice (lib/new-version.ts): one, whoever asks, with a Reload.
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
// monaco-editor needs a browser to load; the history dialog touches it only in the text view's effect
const MONACO_STUB = [
  "const anything = () => new Proxy({}, { get: () => () => ({ setModel() {}, dispose() {} }) });",
  "export const editor = anything();",
  "export const languages = anything();",
].join("\n");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "monaco-editor") return nextResolve(specifier, context);
    return { url: `data:text/javascript,${encodeURIComponent(MONACO_STUB)}`, shortCircuit: true };
  },
});

const { Component, createElement, lazy } = await import("react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, RouterProvider } =
  await import("@tanstack/react-router");
const { toast } = await import("sonner");
const { LazyPart } = await import("../src/components/lazy-part.tsx");
const { EditorLoadError } = await import("../src/components/editor-load-error.tsx");
const { HistoryDiffDialog } = await import("../src/components/history-diff-dialog.tsx");
const { router: appRouter } = await import("../src/router.tsx");

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(10);
  }
}
globalThis.scrollTo = () => {};

/** what a browser throws for a chunk a deploy took away (Chromium's words) */
const GONE = (chunk: string) =>
  new TypeError(`Failed to fetch dynamically imported module: http://localhost/assets/${chunk}`);

/** the boundary above the part: the editor route's, in the app */
class Above extends Component<{ children: unknown }, { error: unknown }> {
  override state: { error: unknown } = { error: undefined };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override render() {
    return this.state.error === undefined
      ? (this.props.children as never)
      : createElement("p", { "data-above": "" }, `above: ${(this.state.error as Error).message}`);
  }
}

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  toast.dismiss();
  await settle();
});

function render(element: unknown): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(element as never));
  cleanups.push(() => {
    root.unmount();
    host.remove();
  });
  return host;
}

const notice = () => toast.getToasts().find((t) => "id" in t && t.id === "designiq-new-version");

test("a panel whose chunk is gone is left out, the editor stays, the notice offers the reload", async () => {
  // silence React's report of the caught error
  const error = console.error;
  console.error = () => {};
  cleanups.push(() => {
    console.error = error;
  });
  const Panel = lazy(() => Promise.reject(GONE("notes-panel-OLD.js")));
  let failed = 0;
  const host = render(
    createElement(
      Above,
      null,
      createElement("p", { "data-editor": "" }, "the editor"),
      createElement(LazyPart, {
        part: "The Notes panel",
        onFailed: () => void failed++,
        children: createElement(Panel),
      }),
    ),
  );
  await until("the boundary caught it", () => failed === 1);
  assert.ok(host.querySelector("[data-editor]"), "the editor is still there");
  assert.equal(host.querySelector("[data-above]"), null, "the editor's boundary never saw it");
  await until("the notice", () => notice() !== undefined);
  const shown = notice() as { title?: unknown; description?: unknown; action?: { label?: unknown } };
  assert.equal(shown.title, "The Notes panel could not load");
  assert.match(String(shown.description), /reload the page/i);
  assert.equal(shown.action?.label, "Reload");
});

test("any other error in the part goes on to the boundary above, as before", async () => {
  const error = console.error;
  console.error = () => {};
  cleanups.push(() => {
    console.error = error;
  });
  const Panel = lazy(() => Promise.reject(new Error("the panel broke")));
  let failed = 0;
  const host = render(
    createElement(
      Above,
      null,
      createElement(LazyPart, {
        part: "The Checks panel",
        onFailed: () => void failed++,
        children: createElement(Panel),
      }),
    ),
  );
  await until("the boundary above caught it", () => host.querySelector("[data-above]") !== null);
  assert.equal(host.querySelector("[data-above]")?.textContent, "above: the panel broke");
  assert.equal(failed, 0);
  assert.equal(notice(), undefined, "no reload offered for it");
});

test("the diagram diff whose chunk is gone: the dialog says so itself, with the reload, and shows the text diff", async () => {
  const error = console.error;
  console.error = () => {};
  cleanups.push(() => {
    console.error = error;
  });
  const Diff = lazy(() => Promise.reject(GONE("bpmn-diff-OLD.js")));
  const host = render(
    createElement(HistoryDiffDialog, {
      commit: {
        sha: "0123456789abcdef",
        subject: "Rename the task",
        body: "",
        author: "Ada",
        authoredAt: "2026-11-01",
      },
      historical: "<definitions/>",
      current: "<definitions />",
      language: "xml",
      diagramDiff: { component: Diff as never, legend: [] },
      restorePending: false,
      onRestore: () => {},
      onClose: () => {},
    }),
  );
  // the page behind a modal dialog is out of reach (the notice too): the dialog has to say it
  await until("the dialog's own note", () => host.querySelector('dialog [role="alert"]') !== null);
  const note = host.querySelector('dialog [role="alert"]')!;
  assert.match(note.textContent ?? "", /The diagram diff could not load/);
  assert.match(note.textContent ?? "", /updated since this tab opened/);
  assert.ok(
    [...note.querySelectorAll("button")].some((b) => b.textContent === "Reload"),
    "the reload, inside the dialog",
  );
  const toggles = [...host.querySelectorAll("button")].map((b) => b.textContent);
  assert.ok(!toggles.includes("Diagram"), "no toggle back to a view that cannot load");
  assert.ok(!toggles.includes("XML"), "the text diff is the one view");
});

test("the editor routes load lazily and show EditorLoadError when they fail", () => {
  for (const path of ["/r/$owner/$repo/p/$processId", "/r/$owner/$repo/f/$"]) {
    const route = Object.values(appRouter.routesById).find((r) => r.fullPath === path);
    assert.ok(route, path);
    assert.equal(typeof (route.options.component as { preload?: unknown }).preload, "function", `${path} is lazy`);
    assert.equal(route.options.errorComponent, EditorLoadError, path);
  }
});

test("an editor whose chunk is still on its way: within a moment the page says the editor opens, not the list it left", async () => {
  const appRoute = Object.values(appRouter.routesById).find((r) => r.fullPath === "/r/$owner/$repo/f/$");
  const { pendingComponent, pendingMs, pendingMinMs, errorComponent } = appRoute!.options;
  // the router's own default waits a second, and shows nothing without a pending view
  assert.ok(typeof pendingMs === "number" && pendingMs <= 300, "the page says it within a moment");
  let arrive!: () => void;
  const chunk = new Promise<void>((resolve) => (arrive = resolve));
  const rootRoute = createRootRoute();
  const routeTree = rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo",
      component: () => createElement("p", { "data-list": "" }, "the list"),
    }),
    // the app's editor route as router.tsx makes it, its chunk on a slow line
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo/f/$",
      component: lazyRouteComponent(async () => {
        await chunk;
        return { FileEditorScreen: () => createElement("p", { "data-editor": "" }, "the editor") };
      }, "FileEditorScreen"),
      pendingComponent,
      pendingMs,
      pendingMinMs,
      errorComponent,
    }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/r/acme/models"] }) });
  const host = render(createElement(RouterProvider, { router } as never));
  await until("the list", () => host.querySelector("[data-list]") !== null);
  router.history.push("/r/acme/models/f/processes/order.bpmn");
  await until("the page says the editor opens", () => host.querySelector('[role="status"]') !== null);
  assert.equal(host.querySelector("[data-list]"), null, "the list it left is gone");
  assert.equal(host.querySelector('[role="status"]')?.getAttribute("aria-busy"), "true");
  assert.match(host.querySelector('[role="status"]')?.textContent ?? "", /Opening the editor/);
  arrive();
  await until("the editor", () => host.querySelector("[data-editor]") !== null);
  assert.equal(host.querySelector('[role="status"]'), null, "the editor in its place");
});

async function mountEditorRoute(importer: () => Promise<Record<string, unknown>>) {
  const rootRoute = createRootRoute();
  const routeTree = rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo/f/$",
      component: lazyRouteComponent(importer, "FileEditorScreen"),
      errorComponent: EditorLoadError,
    }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/r/acme/models/f/processes/order.bpmn"] }),
  });
  return render(createElement(RouterProvider, { router } as never));
}

test("an editor route whose chunk is still gone after the one reload: a page that offers the reload", async () => {
  const error = console.error;
  console.error = () => {};
  cleanups.push(() => {
    console.error = error;
  });
  const gone = GONE("editor-OLD.js");
  // lazyRouteComponent reloaded once already for this chunk (jsdom cannot reload)
  sessionStorage.setItem(`tanstack_router_reload:${gone.message}`, "1");
  cleanups.push(() => sessionStorage.clear());
  const host = await mountEditorRoute(() => Promise.reject(gone));
  await until("the error view", () => host.querySelector('[role="alert"]') !== null);
  const alert = host.querySelector('[role="alert"]');
  assert.equal(alert?.querySelector("h1")?.textContent, "The editor could not load");
  assert.match(alert?.textContent ?? "", /updated since this tab opened/);
  assert.equal(alert?.querySelector("button")?.textContent, "Reload");
});

test("any other error of an editor route shows as the router shows errors", async () => {
  const error = console.error;
  console.error = () => {};
  cleanups.push(() => {
    console.error = error;
  });
  const host = await mountEditorRoute(async () => ({
    FileEditorScreen: () => {
      throw new Error("the editor broke");
    },
  }));
  await until("the router's error view", () => (host.textContent ?? "").includes("Something went wrong"));
  assert.equal(host.querySelector("h1"), null, "not the reload page");
});
