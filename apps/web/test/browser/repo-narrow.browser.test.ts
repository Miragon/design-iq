/**
 * The repository overview (src/routes/repo.tsx) on a phone's 390 px screen,
 * in Chromium with the app's stylesheet (review L99): the actions in the
 * header (Load latest, Release, New) wrap below the title instead of making
 * the page 602 px wide, so each of them is on screen, and no part of the page
 * scrolls sideways. The table keeps the name, the status and the row's
 * actions; the file and type columns hide there.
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
import { page } from "vitest/browser";

import { ProcessList } from "../../src/routes/repo.tsx";

const row = { repo: "acme/a-repository-with-a-long-name", dirty: true, liveSessions: 0 };
/** what the Live Host answers: a content repo with a folder and models of three notations */
function answer(path: string): unknown {
  if (path === "/api/config") return { providers: [], auth: "none", installUrl: null, mcpUrl: "" };
  if (path === "/api/me")
    return { user: { login: "ada", name: "Ada", avatarUrl: null, provider: "local" }, wsToken: "" };
  if (path === "/api/repos") {
    return [
      {
        fullName: "acme/a-repository-with-a-long-name",
        owner: "acme",
        name: "a-repository-with-a-long-name",
        defaultBranch: "main",
        favorite: true,
      },
    ];
  }
  if (path.startsWith("/api/me/recent/")) return { fullName: "acme/a-repository-with-a-long-name" };
  if (path.endsWith("/folders")) return { isContentRepo: true, folders: ["sales"] };
  if (path.endsWith("/processes")) {
    return [
      { ...row, id: "order-to-cash", name: "order-to-cash", bpmn: "models/order-to-cash.bpmn", models: [], folder: "" },
    ];
  }
  if (path.endsWith("/decisions")) {
    return [
      {
        ...row,
        id: "credit-limit-check",
        name: "credit-limit-check",
        path: "models/credit-limit-check.dmn",
        folder: "",
      },
    ];
  }
  if (path.endsWith("/models")) {
    return [
      { ...row, id: "landscape", name: "landscape", path: "models/landscape.wmap", notation: "wardley", folder: "" },
    ];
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

test("at 390 px the page is no wider than the screen, and Load latest, Release and New are on it", async () => {
  await page.viewport(390, 844);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input), location.href).pathname;
    const body = answer(path);
    return body === undefined
      ? new Response(JSON.stringify({ error: `no ${path}` }), { status: 404 })
      : new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const rootRoute = createRootRoute({ component: () => createElement("main", null, createElement(Outlet)) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo", component: ProcessList }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/r/acme/a-repository-with-a-long-name"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  await expect.poll(() => host?.querySelectorAll("tbody tr").length, { timeout: 5000 }).toBe(4);

  const width = document.documentElement.clientWidth;
  expect(width).toBeLessThanOrEqual(390);
  expect(document.documentElement.scrollWidth, "nothing scrolls sideways").toBeLessThanOrEqual(width);
  for (const name of ["Load latest from main", "Release", "New"]) {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
    expect(button, name).toBeTruthy();
    const box = button!.getBoundingClientRect();
    expect(box.left, `${name}: on screen`).toBeGreaterThanOrEqual(0);
    expect(box.right, `${name}: on screen`).toBeLessThanOrEqual(width);
  }
  // each row's ⋯ menu stays on screen too
  for (const menu of host.querySelectorAll('tbody button[aria-label^="More actions for"]')) {
    expect(menu.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  }
});
