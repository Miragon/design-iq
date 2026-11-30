/**
 * Failures look like failures, not like empty states (review M70, M72, M75,
 * L102, M73, L97), rendered with React under jsdom (test/component-dom.ts) in
 * a router on the app's paths (src/router.tsx) with its not-found page:
 *
 * - a repository whose lists fail (unknown to the Live Host, no write access,
 *   a clone that failed) says why, with Try again, never "No models yet" with
 *   New and Release; a list that fails alone says the list is incomplete;
 * - a folder the address names that no list knows is said as such;
 * - folder rows show their path on the files' base;
 * - the repository's lists follow what others change while the page is open,
 *   and a model that lands earlier in the list leaves the rows after it (an
 *   open menu, the focus) alone;
 * - a model the address names that is not in the repository (renamed,
 *   deleted, a typo) is said as such, after the list was loaded anew once,
 *   and no editor opens on it; a list that failed says why;
 * - an address no route knows shows the app's not-found page.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { after, afterEach, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

registerHooks({
  resolve(specifier, context, nextResolve) {
    // under node the router renders as on a server, which fails in a document; the jsdom page is the browser here
    if (specifier === "@tanstack/router-core/isServer") {
      return nextResolve(specifier, { ...context, conditions: ["browser", ...context.conditions] });
    }
    // the editor itself is not under test: a stand-in that says it was opened, and on what
    if (specifier === "@/components/live-editor") {
      const stub = "export const LiveEditor = (props) => { globalThis.__openedEditor = props.docPath; return null; };";
      return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } =
  await import("@tanstack/react-router");
const { ProcessList } = await import("../src/routes/repo.tsx");
const { FileEditorScreen, ProcessEditorScreen } = await import("../src/routes/editor.tsx");
const { NotFoundPage } = await import("../src/components/not-found.tsx");
const { LIVE_LIST } = await import("../src/lib/queries.ts");

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
// the router restores the scroll after each navigation, which jsdom does not implement
globalThis.scrollTo = () => {};
const opened = (): string | undefined => (globalThis as { __openedEditor?: string }).__openedEditor;

type Answer = { status: number; body: unknown };
const ok = (body: unknown): Answer => ({ status: 200, body });
/** the Live Host's answers by path, set per case; every ask is counted */
let answers: Record<string, Answer> = {};
const asked: string[] = [];
const base = (): Record<string, Answer> => ({
  "/api/config": ok({ providers: [], auth: "none", installUrl: null, mcpUrl: "http://live.test/mcp" }),
  "/api/me": ok({ user: { login: "ada", name: "Ada", avatarUrl: null, provider: "local" }, wsToken: "" }),
  "/api/repos": ok([]),
  "/api/repos/acme/models/processes": ok([
    {
      repo: "acme/models",
      id: "order",
      name: "order",
      bpmn: "processes/order.bpmn",
      models: [{ notation: "bpmn", path: "processes/order.bpmn" }],
      folder: "",
      dirty: false,
      liveSessions: 0,
    },
  ]),
  "/api/repos/acme/models/decisions": ok([]),
  "/api/repos/acme/models/models": ok([
    {
      repo: "acme/models",
      id: "order",
      name: "order",
      path: "processes/order.bpmn",
      notation: "bpmn",
      folder: "",
      dirty: false,
      liveSessions: 0,
    },
    {
      repo: "acme/models",
      id: "tea",
      name: "tea",
      path: "processes/sub/tea.wmap",
      notation: "wardley",
      folder: "sub",
      dirty: false,
      liveSessions: 0,
    },
  ]),
  "/api/repos/acme/models/folders": ok({ isContentRepo: true, folders: ["sub"], modelsFolder: "processes" }),
});
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://localhost/");
  asked.push(url.pathname);
  if (url.pathname.startsWith("/api/me/recent/")) {
    return new Response(JSON.stringify({ fullName: "acme/models", lastOpenedAt: new Date(0).toISOString() }));
  }
  const answer = answers[url.pathname] ?? { status: 404, body: { error: `no ${url.pathname}` } };
  return new Response(JSON.stringify(answer.body), { status: answer.status });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  asked.length = 0;
  delete (globalThis as { __openedEditor?: string }).__openedEditor;
  await settle();
});

/** the routes of src/router.tsx under a plain shell, opened at `location`; `seed` fills the cache first */
async function mount(location: string, seed?: (client: InstanceType<typeof QueryClient>) => void) {
  const rootRoute = createRootRoute({ component: () => createElement("main", null, createElement(Outlet)) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => createElement("p", null, "start") }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo", component: ProcessList }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/r/$owner/$repo/p/$processId",
      component: ProcessEditorScreen,
    }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/f/$", component: FileEditorScreen }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [location] }),
    defaultNotFoundComponent: NotFoundPage,
  });
  // no garbage collection timers: the default five minutes keep node running long after the last case
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  seed?.(client);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  // the first case also loads the page's modules: wait until no list is loading any more
  const busy = (): boolean => opened() === undefined && (!host.textContent || /Loading…/.test(host.textContent));
  for (let waited = 0; waited < 3000 && busy(); waited += 20) await settle(20);
  await settle(60);
  cleanups.push(() => {
    root.unmount();
    client.clear();
    host.remove();
  });
  const text = (): string => (host.textContent ?? "").replace(/\s+/g, " ");
  const buttons = (): string[] => [...host.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
  return { host, client, router, text, buttons };
}

test("a repository the Live Host does not know says so, never 'No models yet' with New and Release", async () => {
  answers = base();
  for (const list of ["processes", "decisions", "models", "folders"]) {
    answers[`/api/repos/acme/other/${list}`] = {
      status: 404,
      body: { error: "not a connected repository: acme/other", code: "repo/not-connected" },
    };
  }
  const { host, text, buttons } = await mount("/r/acme/other");
  const alert = host.querySelector('[role="alert"]');
  assert.ok(alert, `an alert: ${text()}`);
  assert.match(alert.textContent ?? "", /acme\/other is not connected to this Live Host/);
  assert.doesNotMatch(text(), /No models yet/);
  assert.ok(!buttons().some((b) => /^(Release|New)$/.test(b)), `no Release, no New: ${buttons().join(", ")}`);
  assert.ok(buttons().includes("Try again"));
  assert.ok(host.querySelector('main a[href="/"]'), "the way to every repository");
});

test("a repository the person cannot write to says so", async () => {
  answers = base();
  for (const list of ["processes", "decisions", "models", "folders"]) {
    answers[`/api/repos/acme/models/${list}`] = {
      status: 403,
      body: { error: "@ada: no write access to acme/models", code: "repo/no-write-access" },
    };
  }
  const { text } = await mount("/r/acme/models");
  assert.match(text(), /You have no write access to acme\/models/);
  assert.doesNotMatch(text(), /No models yet/);
});

test("a repository whose lists fail says why, and Try again loads them", async () => {
  answers = base();
  const failing = { status: 500, body: { error: "clone of acme/models failed: could not resolve host" } };
  for (const list of ["processes", "decisions", "models", "folders"])
    answers[`/api/repos/acme/models/${list}`] = failing;
  const { host, text, buttons } = await mount("/r/acme/models");
  assert.match(text(), /acme\/models could not be loaded/);
  assert.match(text(), /clone of acme\/models failed: could not resolve host/, "the host's reason");
  assert.match(text(), /Nothing is lost/);
  assert.doesNotMatch(text(), /No models yet/);
  assert.ok(!buttons().includes("New"));
  // the host is back: Try again loads the lists
  answers = base();
  const retry = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"));
  retry?.click();
  await settle(80);
  assert.doesNotMatch(text(), /could not be loaded/);
  assert.match(text(), /order/);
  assert.ok(buttons().includes("New"), "the actions are back");
});

test("a list that fails alone says the list is incomplete", async () => {
  answers = base();
  answers["/api/repos/acme/models/models"] = { status: 500, body: { error: "the models folder could not be read" } };
  const { host, text } = await mount("/r/acme/models");
  const alert = host.querySelector('[role="alert"]');
  assert.match(alert?.textContent ?? "", /Some models could not be loaded/);
  assert.match(alert?.textContent ?? "", /the models folder could not be read/);
  assert.match(text(), /order/, "the processes that loaded are listed");
});

test("a folder the address names that no list knows is said as such, with no New in it", async () => {
  answers = base();
  const { text, buttons } = await mount("/r/acme/models?dir=nope%2Fdeeper");
  assert.match(text(), /There is no folder nope\/deeper in acme\/models/);
  assert.doesNotMatch(text(), /This folder is empty/);
  assert.ok(!buttons().includes("New"), "nothing created in a folder named by mistake");
});

test("folder rows show their path on the files' base, repo-relative", async () => {
  answers = base();
  const { host } = await mount("/r/acme/models");
  const paths = [...host.querySelectorAll("td span.font-mono")].map((s) => s.textContent);
  assert.ok(paths.includes("processes/sub/"), `the folder on the repo-relative base: ${paths.join(", ")}`);
  assert.ok(paths.includes("processes/order.bpmn"), "the file on the same base");
});

test("the repository's lists follow what others change while the page is open", async () => {
  answers = base();
  const { client } = await mount("/r/acme/models");
  for (const list of ["processes", "decisions", "models", "folders"]) {
    const query = client.getQueryCache().find({ queryKey: [list, "acme/models"] });
    assert.ok(query, list);
    const observer = query.observers[0];
    assert.equal(observer?.options.refetchInterval, LIVE_LIST.refetchInterval, `${list}: polled`);
    assert.equal(observer?.options.refetchOnWindowFocus, true, `${list}: read again on focus`);
  }
  assert.ok(LIVE_LIST.refetchInterval <= 60_000, "within a minute");
});

test("a model that lands earlier in the list leaves the rows after it alone: their menus and focus stay", async () => {
  answers = base();
  const models = answers["/api/repos/acme/models/models"]!.body as Array<Record<string, unknown>>;
  const wardley = (id: string) => ({ ...models[1], id, name: id, path: `processes/${id}.wmap`, folder: "" });
  answers["/api/repos/acme/models/models"] = ok([models[0], wardley("tea")]);
  const { host, client } = await mount("/r/acme/models");
  const more = (path: string) =>
    document
      .getElementById(`model-row:${path}`)
      ?.querySelector<HTMLButtonElement>('button[aria-label^="More actions"]');
  const button = more("processes/tea.wmap");
  assert.ok(button, "the row's menu button");
  button.focus();
  // DOM nodes are compared to a boolean: a failing assert.equal would print the whole jsdom tree
  assert.ok(document.activeElement === button, "focused");
  // a colleague (or an assistant) creates a map while the list is open: the next poll brings it in before tea
  client.setQueryData(["models", "acme/models"], [models[0], wardley("aaa"), wardley("tea")]);
  await settle(60);
  assert.ok(host.textContent?.includes("aaa"), "the new model is listed");
  assert.ok(button.isConnected, "the row's cells were kept, not mounted anew");
  assert.ok(more("processes/tea.wmap") === button, "the row shows the same button");
  assert.ok(document.activeElement === button, "the focus stays where the person left it");
});

test("a model the address names that is not in the repository is said as such, and no editor opens", async () => {
  answers = base();
  const { host, text } = await mount("/r/acme/models/f/processes/typo-model.wmap");
  assert.match(text(), /This model is not in acme\/models/);
  assert.match(text(), /processes\/typo-model\.wmap was renamed or deleted, or the address has a typo/);
  assert.doesNotMatch(text(), /Access denied|permission-denied/);
  assert.equal(opened(), undefined, "no editor on a model that is not there");
  const back = host.querySelector<HTMLAnchorElement>('a[href="/r/acme/models"]');
  assert.equal(back?.textContent, "Back to acme/models");
});

test("a list older than the page loads anew once before the page says a model is not there", async () => {
  answers = base();
  // a colleague created the map a moment ago: the list this tab holds is older
  const fresh = (answers["/api/repos/acme/models/models"]!.body as unknown[]).concat({
    repo: "acme/models",
    id: "landscape",
    name: "landscape",
    path: "processes/landscape.wmap",
    notation: "wardley",
    folder: "",
    dirty: false,
    liveSessions: 0,
  });
  answers["/api/repos/acme/models/models"] = ok(fresh);
  await mount("/r/acme/models/f/processes/landscape.wmap", (client) =>
    client.setQueryData(["models", "acme/models"], [], { updatedAt: Date.now() - 10_000 }),
  );
  assert.equal(asked.filter((p) => p === "/api/repos/acme/models/models").length, 1, "asked once more");
  assert.equal(opened(), "processes/landscape.wmap", "the editor opens on the new model");
});

test("a file of no notation (a decision's tests) opens without the list's say", async () => {
  answers = base();
  await mount("/r/acme/models/f/processes/credit.tests.yaml");
  assert.equal(opened(), "processes/credit.tests.yaml");
});

test("a process the address names that is not in the repository is said as such", async () => {
  answers = base();
  const { text } = await mount("/r/acme/models/p/nope");
  assert.match(text(), /This model is not in acme\/models/);
  assert.match(text(), /The process nope was renamed or deleted/);
  assert.equal(opened(), undefined);
});

test("an editor whose list fails says why, with Try again", async () => {
  answers = base();
  answers["/api/repos/acme/models/models"] = { status: 502, body: "<html>Bad Gateway</html>" };
  const { text, buttons } = await mount("/r/acme/models/f/processes/sub/tea.wmap");
  assert.match(text(), /The models of acme\/models could not be loaded/);
  assert.match(text(), /The Live Host does not answer \(HTTP 502\)/);
  assert.ok(buttons().includes("Try again"));
  assert.equal(opened(), undefined);
});

test("the app's router shows its not-found page for an address no route knows", () => {
  const source = readFileSync(new URL("../src/router.tsx", import.meta.url), "utf8");
  assert.match(source, /defaultNotFoundComponent: NotFoundPage/);
});

test("an address no route knows shows the app's not-found page with the way back", async () => {
  answers = base();
  const { host, text } = await mount("/does/not/exist");
  assert.match(text(), /This page does not exist/);
  assert.equal(host.querySelector("main h1")?.textContent, "This page does not exist", "inside the app's shell");
  assert.ok(host.querySelector('main a[href="/"]'), "the way to the repositories");
});
