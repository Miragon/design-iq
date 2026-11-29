import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from "@tanstack/react-router";

import { EditorLoadError } from "@/components/editor-load-error";
import { EDITOR_PENDING_MIN_MS, EDITOR_PENDING_MS, EditorPending } from "@/components/editor-pending";
import { NotFoundPage } from "@/components/not-found";
import type { ShowFilter, SortOrder } from "@/lib/repo-list";
import { Overview } from "@/routes/overview";
import { ProcessList } from "@/routes/repo";
import { RootLayout } from "@/routes/root";

const rootRoute = createRootRoute({ component: RootLayout });

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  // the start page's filter, Show and Sort (#213) — in the URL, so Back from a
  // repository returns to the same list; defaults are absent, unknown values
  // fall back to them
  validateSearch: (search: Record<string, unknown>): { q?: string; show?: ShowFilter; sort?: SortOrder } => ({
    ...(typeof search.q === "string" && search.q.length > 0 ? { q: search.q } : {}),
    ...(search.show === "favorites" || search.show === "live" ? { show: search.show } : {}),
    ...(search.sort === "name" ? { sort: search.sort } : {}),
  }),
  component: Overview,
});
// repo = owner/name (GitHub). GitLab subgroups (multi-segment) are a follow-up —
// they'd need the repo captured as a splat instead of two params.
const repoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/r/$owner/$repo",
  // ?dir=<folder path> shows one folder of the processes tree as its own table
  // (processes-root-relative; absent/empty = root). Slashes are trimmed so a
  // hand-edited "/sub/" matches what the API returns; a value with traversal,
  // empty or dot-leading segments can never name a listed folder — degrade to
  // the root instead of rendering a fake empty folder the creates would reject.
  validateSearch: (search: Record<string, unknown>): { dir?: string } => {
    const dir = typeof search.dir === "string" ? search.dir.replace(/^\/+|\/+$/g, "") : "";
    if (dir.length === 0 || dir.split("/").some((s) => s === "" || s.startsWith("."))) return {};
    return { dir };
  },
  component: ProcessList,
});
// deep links (e.g. from todo/issue bodies): ?element=<element id> reveals that
// element once after the diagram's first import; unknown ids are ignored
const elementSearch = (search: Record<string, unknown>): { element?: string } => ({
  element: typeof search.element === "string" && search.element.length > 0 ? search.element : undefined,
});
// the editor loads with its own chunk (Monaco, y-monaco, the shell; ADR 0006):
// the start page and a repository's page never carry it. A link to an editor
// fetches it on hover (defaultPreload); while it is still on its way the page
// says so (EditorPending) instead of keeping the page left behind; a tab of an
// older build whose chunk is gone reloads once, then shows EditorLoadError
const editorScreen = () => import("@/routes/editor");
const editorLoad = {
  pendingComponent: EditorPending,
  pendingMs: EDITOR_PENDING_MS,
  pendingMinMs: EDITOR_PENDING_MIN_MS,
  errorComponent: EditorLoadError,
};
const processEditorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/r/$owner/$repo/p/$processId",
  validateSearch: elementSearch,
  component: lazyRouteComponent(editorScreen, "ProcessEditorScreen"),
  ...editorLoad,
});
const fileEditorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/r/$owner/$repo/f/$",
  // the same deep link into a model of any other notation (a Wardley component, …)
  validateSearch: elementSearch,
  component: lazyRouteComponent(editorScreen, "FileEditorScreen"),
  ...editorLoad,
});

const routeTree = rootRoute.addChildren([overviewRoute, repoRoute, processEditorRoute, fileEditorRoute]);

// an address no route knows: a page in the app shell that says so and leads back (review M75)
export const router = createRouter({ routeTree, defaultPreload: "intent", defaultNotFoundComponent: NotFoundPage });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
