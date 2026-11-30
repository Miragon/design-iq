/**
 * The start page (src/routes/overview.tsx Overview) in Chromium with the app's
 * stylesheet: what GET /api/me says the host's git connections cannot do right
 * now (a GitLab token refused, a GitHub App key refused, a git host that cannot
 * be reached) stands as one status above the repository list, in the host's own
 * words (review of wave A: connection-notices-dom.test.ts covered the component
 * alone, so a start page that stopped mounting it would have passed). Without
 * notices there is no such status.
 */
import "../../src/index.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";

import { Overview } from "../../src/routes/overview.tsx";

const NOTICES = [
  "designIQ's connection to GitLab is broken: GitLab refused its access token (it expired or was revoked). " +
    "You keep the access you had, while releases, todos and new repositories wait until your administrator sets a new token.",
  "designIQ cannot reach GitHub right now: repositories added there do not show up yet, and releases and todos may " +
    "fail. Your administrator sees why in the host's log.",
];

/** what the Live Host answers: one connected repository, and `notices` in GET /api/me */
function answer(path: string, notices: readonly string[] | undefined): unknown {
  if (path === "/api/config") return { providers: [], auth: "none", installUrl: null, mcpUrl: "" };
  if (path === "/api/me") {
    return {
      user: { login: "ada", name: "Ada", avatarUrl: null, provider: "local" },
      ...(notices ? { notices } : {}),
    };
  }
  if (path === "/api/repos") {
    return [{ fullName: "acme/models", owner: "acme", name: "models", defaultBranch: "main", favorite: false }];
  }
  return undefined;
}

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  root?.unmount();
  host?.remove();
  vi.unstubAllGlobals();
});

/** the start page as the router mounts it, with the host answering `notices` */
async function startPage(notices: readonly string[] | undefined): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input), location.href).pathname;
    const body = answer(path, notices);
    return body === undefined
      ? new Response(JSON.stringify({ error: `no ${path}` }), { status: 404 })
      : new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const rootRoute = createRootRoute({ component: () => createElement("main", null, createElement(Outlet)) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: Overview, validateSearch: () => ({}) }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  // the repository list is on screen: GET /api/repos and GET /api/me have been answered
  await expect.poll(() => repoLink(host!) !== null, { timeout: 5000 }).toBe(true);
  return host;
}

/** the repository's row link in the list */
const repoLink = (page: HTMLElement): HTMLAnchorElement | null => page.querySelector('a[href="/r/acme/models"]');

/** the notices' status: the one status whose lines are paragraphs (the list's spinner is a status too) */
const noticesOf = (page: HTMLElement): HTMLElement | undefined =>
  [...page.querySelectorAll<HTMLElement>('[role="status"]')].find((status) => status.querySelector("p"));

test("the start page shows the notices of GET /api/me as one status above the repository list", async () => {
  const page = await startPage(NOTICES);
  await expect.poll(() => noticesOf(page) !== undefined, { timeout: 5000 }).toBe(true);
  const status = noticesOf(page)!;
  expect([...status.querySelectorAll("p")].map((p) => p.textContent)).toEqual(NOTICES);
  expect(status.querySelector("svg"), "an icon, not the colour alone").toBeTruthy();
  expect(status.getBoundingClientRect().height, "it is drawn").toBeGreaterThan(0);
  // above the list: the status comes before the repository's row, on the page and on screen
  const row = repoLink(page)!;
  expect(status.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(status.getBoundingClientRect().bottom).toBeLessThanOrEqual(row.getBoundingClientRect().top);
});

test("without notices the start page shows no such status", async () => {
  const page = await startPage(undefined);
  expect(noticesOf(page)).toBeUndefined();
  expect(page.textContent).not.toContain("designIQ's connection");
});
