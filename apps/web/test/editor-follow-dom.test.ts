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
 * from its onAuthenticationFailed). Rendered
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
const { FileEditorScreen } = await import("../src/routes/editor.tsx");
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
  if (path === `/api/repos/${REPO}/processes` || path === `/api/repos/${REPO}/decisions`) return json([]);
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

/** the file editor screen at the old path, in a router on the app's editor paths */
function screen() {
  const rootRoute = createRootRoute({ component: () => createElement(Outlet) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/f/$", component: FileEditorScreen }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo/p/$processId",
      component: () => createElement("p", null, "process"),
    }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/r/${REPO}/f/${OLD}`] }),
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
    assert.deepEqual(events, [`mount ${OLD}`]);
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
