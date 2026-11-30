/**
 * An open model that moved while this tab's socket was down (no moved notice
 * reached it): the file editor screen (src/routes/editor.tsx) learns it from
 * the model list loaded anew (a reconnect, a focus) and follows the model to
 * its new path. The editor at the old path stays until the new path is open:
 * it gave way to a spinner first, which unmounted it, and its live session
 * and what was typed meanwhile went with it, with no question asked. A drop
 * of the WebSocket alone (a host restart, a proxy's idle timeout) fires no
 * browser online event: there the room's refusal of the gone file has the
 * lists load anew (lib/queries.ts afterRoomRefused, which the editor calls
 * from its onAuthenticationFailed). An open model renamed or deleted that
 * way, which no move explains, keeps its editor (src/routes/editor.tsx
 * KeepShown): the editor's own refusal banner says the file is gone and keeps
 * what it holds for the route blocker; "This model is not in <repo>" is only
 * for an address opened anew. Rendered
 * with React under jsdom (test/component-dom.ts) in a router on the app's
 * editor paths, over a stand-in editor.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

registerHooks({
  resolve(specifier, context, nextResolve) {
    // under node the router renders as on a server, which fails in a document; the jsdom page is the browser here
    if (specifier === "@tanstack/router-core/isServer") {
      return nextResolve(specifier, { ...context, conditions: ["browser", ...context.conditions] });
    }
    // the editor is a stand-in the test renders (standInEditor below)
    if (specifier === "@/components/live-editor") {
      const source = "export const LiveEditor = (props) => globalThis.__standInEditor(props);";
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { createElement, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } =
  await import("@tanstack/react-router");
const { FileEditorScreen, ProcessEditorScreen } = await import("../src/routes/editor.tsx");
const { afterRoomRefused } = await import("../src/lib/queries.ts");
const { goneReason } = await import("@designiq/contracts/live");
const { useQueryClient } = await import("@tanstack/react-query");

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(10);
  }
}
// the router restores the scroll after each navigation, which jsdom does not implement
globalThis.scrollTo = () => {};

const REPO = "acme/models";
const OLD = "processes/order.bpmn";
const NEW = "processes/archive/order.bpmn";
const row = (path: string) => ({
  repo: REPO,
  id: "order",
  name: "order",
  path,
  notation: "bpmn",
  folder: path === OLD ? "" : "archive",
  dirty: false,
  liveSessions: 0,
});
/** the repository's model list as the Live Host answers it */
let models = [row(OLD)];
/** a process row, as the Live Host lists it */
const processRow = (id: string, bpmn: string) => ({
  repo: REPO,
  id,
  name: id,
  bpmn,
  models: [{ notation: "bpmn", path: bpmn }],
  folder: "",
  dirty: false,
  liveSessions: 0,
});
/** the repository's process list as the Live Host answers it */
let processes: unknown[] = [];

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost/").pathname;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (path === "/api/me") {
    return json({ user: { login: "ada", name: "Ada", avatarUrl: null, provider: "oidc" }, wsToken: "sess-1" });
  }
  // an editor opened is a visit of its repository
  if (path.startsWith("/api/me/recent/")) return json({ fullName: REPO, lastOpenedAt: new Date(0).toISOString() });
  if (path === `/api/repos/${REPO}/models`) return json(models);
  if (path === `/api/repos/${REPO}/processes`) return json(processes);
  if (path === `/api/repos/${REPO}/decisions`) return json([]);
  return json({ error: `no ${path}` }, 404);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

/** what the stand-in editors did, and where the page was when one went */
const events: string[] = [];
let location = (): string => "";
/** the open stand-in's room refused with `reason`, as the live editor's onAuthenticationFailed hears it */
let refuse: (reason: string) => void = () => undefined;
function StandInEditor({ docPath, repo }: { docPath: string; repo: string }) {
  const qc = useQueryClient();
  useEffect(() => {
    events.push(`mount ${docPath}`);
    refuse = (reason) => afterRoomRefused(qc, repo, reason);
    return () => void events.push(`unmount ${docPath} at ${location()}`);
  }, [docPath, qc, repo]);
  return createElement("p", { "data-editor": docPath }, docPath);
}
(globalThis as { __standInEditor?: unknown }).__standInEditor = StandInEditor;

/** the editor screens in a router on the app's editor paths, at `at` (the file editor at the old path) */
function screen(at = `/r/${REPO}/f/${OLD}`) {
  const rootRoute = createRootRoute({ component: () => createElement(Outlet) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/f/$", component: FileEditorScreen }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo/p/$processId",
      component: ProcessEditorScreen,
    }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  location = () => router.state.location.pathname;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  root.render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
  return {
    router,
    client,
    text: () => container.textContent ?? "",
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}

test("an open model that moved while the socket was down: the editor stays until its new path is open", async () => {
  models = [row(OLD)];
  events.length = 0;
  const { router, client, unmount } = screen();
  try {
    await until("the editor is open", () => events.includes(`mount ${OLD}`));
    await until("the model list is in", () => client.getQueryData(["models", REPO]) !== undefined);

    // a colleague moved it while this tab was away; back online, the list loads anew
    models = [row(NEW)];
    await client.invalidateQueries({ queryKey: ["models", REPO] });
    await until("the editor at the new path is open", () => events.includes(`mount ${NEW}`));
    await settle();

    assert.deepEqual(events, [`mount ${OLD}`, `unmount ${OLD} at /r/${REPO}/f/${NEW}`, `mount ${NEW}`]);
    assert.equal(router.state.location.pathname, `/r/${REPO}/f/${NEW}`);
  } finally {
    unmount();
  }
});

test("an open model that moved while only its WebSocket dropped: the room's refusal of the gone file has the screen follow", async () => {
  models = [row(OLD)];
  events.length = 0;
  const { router, client, unmount } = screen();
  try {
    await until("the editor is open", () => events.includes(`mount ${OLD}`));
    await until("the model list is in", () => client.getQueryData(["models", REPO]) !== undefined);
    // a colleague moved it while the socket was down; the browser stayed online, so nothing
    // loads the list anew on its own
    models = [row(NEW)];
    await settle(100);
    assert.deepEqual([...events], [`mount ${OLD}`]);
    // the room's rejoin is refused: its file is gone
    refuse(goneReason(OLD));
    await until("the editor at the new path is open", () => events.includes(`mount ${NEW}`));
    await settle();
    assert.deepEqual(events, [`mount ${OLD}`, `unmount ${OLD} at /r/${REPO}/f/${NEW}`, `mount ${NEW}`]);
    assert.equal(router.state.location.pathname, `/r/${REPO}/f/${NEW}`);
  } finally {
    unmount();
  }
});

/**
 * An open model that someone renamed or deleted while this tab's socket was
 * down: the room's rejoin is refused (the file is gone), the lists load anew,
 * and no move explains the path. The editor stays, so its refusal banner says
 * what happened and what it holds stays registered for the route blocker and
 * the unload guard. Giving way to "This model is not in <repo>" unmounted it
 * and dropped what was typed meanwhile without a word.
 */
async function goneWhileAway(at: string, docPath: string, change: () => void, list = "models") {
  events.length = 0;
  const { router, client, text, unmount } = screen(at);
  try {
    await until("the editor is open", () => events.includes(`mount ${docPath}`));
    const listed = (): number => client.getQueryState([list, REPO])?.dataUpdatedAt ?? 0;
    await until("the list is in", () => listed() > 0);
    const before = listed();
    change();
    refuse(goneReason(docPath));
    await until("the lists are loaded anew", () => listed() > before);
    await settle(500);
    // a copy: the next case empties the array the failure message would print
    assert.deepEqual([...events], [`mount ${docPath}`], "the editor stays");
    assert.equal(router.state.location.pathname, at, "at its address");
    assert.doesNotMatch(text(), /This model is not in/);
    assert.equal(text(), docPath, "the editor is what the page shows");
  } finally {
    unmount();
  }
}

test("an open model renamed while the socket was down keeps its editor", async () => {
  const OWM = "processes/team/map4.owm";
  models = [{ ...row(OWM), id: "map4", name: "map4", notation: "wardley", folder: "team" }];
  await goneWhileAway(`/r/${REPO}/f/${OWM}`, OWM, () => {
    models = [{ ...row("processes/team/map5.owm"), id: "map5", name: "map5", notation: "wardley", folder: "team" }];
  });
});

test("an open model deleted while the socket was down keeps its editor", async () => {
  models = [row(OLD)];
  await goneWhileAway(`/r/${REPO}/f/${OLD}`, OLD, () => {
    models = [];
  });
});

test("an open process renamed while the socket was down keeps its editor on /p/", async () => {
  models = [row(OLD)];
  processes = [processRow("order", OLD)];
  try {
    await goneWhileAway(
      `/r/${REPO}/p/order`,
      OLD,
      () => {
        processes = [processRow("purchase-order", "processes/purchase-order.bpmn")];
      },
      "processes",
    );
  } finally {
    processes = [];
  }
});

test("a gone model's address opened anew says it is not there", async () => {
  const OTHER = "processes/invoice.bpmn";
  models = [row(OLD), { ...row(OTHER), id: "invoice", name: "invoice" }];
  events.length = 0;
  const { router, client, text, unmount } = screen();
  try {
    await until("the editor is open", () => events.includes(`mount ${OLD}`));
    // deleted while away: the editor stays at its address
    models = [{ ...row(OTHER), id: "invoice", name: "invoice" }];
    refuse(goneReason(OLD));
    await until("the list is loaded anew", () =>
      (client.getQueryData<unknown[]>(["models", REPO]) ?? []).every((m) => (m as { path: string }).path !== OLD),
    );
    await settle(100);
    assert.deepEqual([...events], [`mount ${OLD}`]);
    // the person opens another model, then comes back to the gone one's address
    router.history.push(`/r/${REPO}/f/${OTHER}`);
    await until("the other editor is open", () => events.includes(`mount ${OTHER}`));
    router.history.push(`/r/${REPO}/f/${OLD}`);
    await until("the page says the model is not there", () => /This model is not in acme\/models/.test(text()));
    assert.equal(events.at(-1), `unmount ${OTHER} at /r/${REPO}/f/${OLD}`, "no editor opens on it");
  } finally {
    unmount();
  }
});
