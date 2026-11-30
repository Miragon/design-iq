import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "bpmn-js/dist/assets/bpmn-font/css/bpmn.css";
// dmn-js view styles — its own diagram-js.css is skipped: bpmn-js already ships
// the (newer) copy and both target the same global .djs-* classes
import "dmn-js/dist/assets/dmn-js-shared.css";
import "dmn-js/dist/assets/dmn-js-drd.css";
import "dmn-js/dist/assets/dmn-js-decision-table.css";
import "dmn-js/dist/assets/dmn-js-decision-table-controls.css";
import "dmn-js/dist/assets/dmn-js-literal-expression.css";
import "dmn-js/dist/assets/dmn-js-boxed-expression.css";
import "dmn-js/dist/assets/dmn-js-boxed-expression-controls.css";
import "dmn-js/dist/assets/dmn-font/css/dmn.css";
// the simulation add-on's own styles (matched/reported row highlighting) — the
// live DMN editor mounts it, exactly like the MCP-App decision widget does
import "@emaarco/dmn-js-simulation/assets/dmn-js-simulation.css";
import "./index.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { ReloadGuard } from "@/components/reload-guard";
import { startVersionWatch } from "@/lib/new-version";
import { queryClient } from "@/lib/queries";
import { router } from "@/router";

// legacy hash-route deep links (#/r/owner/repo/p/id) from the pre-React client →
// rewrite to the real path so old bookmarks / shared links still land correctly.
if (location.hash.startsWith("#/")) {
  history.replaceState(null, "", location.hash.slice(1));
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
    {/* the reload for a new version asks before it drops changes (lib/new-version.ts) */}
    <ReloadGuard />
  </QueryClientProvider>,
);

// a deploy since this tab opened: it offers the reload (lib/new-version.ts). The
// dev server has no build to compare
if (import.meta.env.PROD) startVersionWatch();
