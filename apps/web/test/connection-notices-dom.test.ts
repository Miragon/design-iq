/**
 * The start page's connection notices (src/routes/overview.tsx): what GET /api/me says
 * the host's git connections cannot do right now (a GitLab whose access token was
 * refused) stands above the repository list as a status, in the host's own words,
 * with an icon besides its colour. Rendered with React under jsdom (test/component-dom.ts).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { ConnectionNotices } = await import("../src/routes/overview.tsx");

test("each notice of the host is a line of one status above the list, with a warning icon", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const notices = [
    "designIQ's connection to GitLab is broken: GitLab refused its access token (it expired or was revoked).",
    "designIQ cannot reach GitHub right now.",
  ];
  // a concurrent root commits on React's scheduler, which a fixed wait can lose to on a busy runner
  flushSync(() => root.render(createElement(ConnectionNotices, { notices })));
  const status = host.querySelector('[role="status"]');
  assert.ok(status, "a status a screen reader announces");
  assert.deepEqual(
    [...status.querySelectorAll("p")].map((p) => p.textContent),
    notices,
  );
  assert.ok(status.querySelector("svg"), "an icon, not the colour alone");
  root.unmount();
  host.remove();
});
