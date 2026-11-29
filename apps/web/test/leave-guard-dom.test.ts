/**
 * Leaving an editor inside the app and a sign-out while it holds changes the
 * Live Host has not confirmed (review of the connection state, findings 4 and
 * 5), with the app's RootLayout (src/routes/root.tsx) over a stand-in editor
 * that registers what it holds (src/lib/unconfirmed-changes.ts), rendered with
 * React under jsdom (test/component-dom.ts) in a router.
 *
 * - A navigation away from the editor asks first while it holds changes
 *   (components/leave-guard.tsx): Stay keeps the editor and its changes,
 *   Leave anyway leaves. Nothing held, or changes the host confirms within
 *   the wait: no question. Its own ?element: no question.
 * - A 401 from /api/me keeps an editor that holds changes, under a banner
 *   whose sign-in opens a new tab, and keeps it while it is mounted; coming
 *   back to the tab reads the session again. It stays the SAME editor all
 *   along: one unmounted and mounted anew is a new live session, without the
 *   changes the banner says this tab keeps. An editor that holds nothing
 *   gives way to the login, as before.
 * - The header's Logout asks first while the editor holds changes, then ends
 *   the session and leaves the page whole (src/lib/sign-out.ts): it cleared
 *   the query cache in place, without a question, and the editor stayed
 *   mounted under the avatar (review H24).
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, test } from "node:test";

import type { Unconfirmed } from "../src/lib/unconfirmed-changes.ts";
import { closeDom } from "./component-dom.ts";

after(closeDom);

// under node the router renders as on a server, which fails in a document; the jsdom page is the browser here
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "@tanstack/router-core/isServer") return nextResolve(specifier, context);
    return nextResolve(specifier, { ...context, conditions: ["browser", ...context.conditions] });
  },
});

const { createElement, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
  await import("@tanstack/react-router");
const { RootLayout } = await import("../src/routes/root.tsx");
const { editorChanges } = await import("../src/lib/unconfirmed-changes.ts");
const { navigation } = await import("../src/lib/sign-out.ts");

/** where the page went (jsdom navigates nowhere) */
const assigned: string[] = [];
navigation.assign = (url) => void assigned.push(url);

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, condition: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await settle(10);
  }
}
// the router restores the scroll after each navigation, which jsdom does not implement
globalThis.scrollTo = () => {};

const EDITOR = "/r/acme/models/f/processes/order.bpmn";

/** the Live Host as the root layout and its header ask it */
const host = { signedIn: true, meCalls: 0, logouts: 0, logoutRedirect: undefined as string | undefined };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost/").pathname;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (path === "/api/config") {
    return json({ providers: [{ id: "oidc", label: "Keycloak" }], auth: "oidc", installUrl: null, mcpUrl: "" });
  }
  if (path === "/api/logout") {
    host.logouts++;
    host.signedIn = false;
    return json({ ok: true, ...(host.logoutRedirect ? { redirect: host.logoutRedirect } : {}) });
  }
  if (path === "/api/me") {
    host.meCalls++;
    return host.signedIn
      ? json({ user: { login: "ada", name: "Ada", avatarUrl: null, provider: "oidc" }, wsToken: "sess-1" })
      : json({ error: "not signed in" }, 401);
  }
  return json({ error: `no ${path}` }, 404);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

/**
 * what the stand-in editor holds right now; it tells the registry when this changes.
 * `mounted` is how many are mounted now, `mounts` how many mounted so far: an editor
 * unmounted and mounted anew reads mounted 1 again, but it is a new live session,
 * without the changes the old one held
 */
const editor = { holds: "none" as Unconfirmed, mounted: 0, mounts: 0, change: () => undefined as void };

function StandInEditor() {
  useEffect(() => {
    const source = editorChanges.register(() => editor.holds);
    editor.mounted++;
    editor.mounts++;
    editor.change = () => source.changed();
    return () => {
      editor.mounted--;
      source.release();
    };
  }, []);
  return createElement("p", { "data-editor": "" }, "the editor");
}

function hold(state: Unconfirmed): void {
  editor.holds = state;
  editor.change();
}

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  host.signedIn = true;
  host.logoutRedirect = undefined;
  host.logouts = 0;
  assigned.splice(0);
  editor.holds = "none";
  await settle();
});

async function mount(location = EDITOR) {
  const rootRoute = createRootRoute({ component: RootLayout });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => createElement("p", null, "start") }),
    createRoute({ getParentRoute: () => rootRoute, path: "/r/$owner/$repo/f/$", component: StandInEditor }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [location] }) });
  // a finished mutation (the Logout) is kept 5 minutes by default, its timer keeping the test process up
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  await until("the page", () => element.textContent !== "" && !element.querySelector(".animate-spin"));
  cleanups.push(() => {
    root.unmount();
    client.clear();
    element.remove();
  });
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]");
  const button = (name: string): HTMLElement => {
    const found = [...document.querySelectorAll<HTMLElement>("button, a")].find((b) => b.textContent?.trim() === name);
    assert.ok(found, `a control named ${name}`);
    return found;
  };
  return { element, router, client, dialog, button, path: () => router.state.location.pathname };
}

test("leaving an editor that holds changes asks first: Stay keeps it, Leave anyway leaves", async () => {
  const page = await mount();
  assert.equal(editor.mounted, 1);
  const mounts = editor.mounts;
  hold("held");
  // a blocked navigation's promise stays pending (the router resolves it with the next commit): not awaited
  void page.router.navigate({ to: "/" });
  await settle();
  assert.ok(page.dialog(), "the question");
  assert.match(page.dialog()!.textContent ?? "", /Leave with unsaved changes\?/);
  assert.equal(document.activeElement?.textContent, "Stay", "it opens on Stay");
  assert.equal(page.path(), EDITOR, "still in the editor while it asks");
  page.button("Stay").click();
  await settle();
  assert.equal(page.dialog(), null);
  assert.equal(page.path(), EDITOR);
  assert.equal(editor.mounted, 1, "the editor and its changes are still there");
  assert.equal(editor.mounts, mounts, "the same editor, not one mounted anew");

  const again = page.router.navigate({ to: "/" });
  await settle();
  page.button("Leave anyway").click();
  await again;
  await settle();
  assert.equal(page.path(), "/");
  assert.equal(editor.mounted, 0);
});

test("nothing held, or changes the host confirms within the wait, or the editor's own ?element: no question", async () => {
  const page = await mount();
  // its own deep link keeps the editor mounted
  hold("held");
  await page.router.navigate({ href: `${EDITOR}?element=Task_1` });
  await settle();
  assert.equal(page.dialog(), null);
  assert.equal(editor.mounted, 1);

  // on their way, confirmed a moment later
  hold("sending");
  const leaving = page.router.navigate({ to: "/" });
  await settle(100);
  assert.equal(page.dialog(), null, "no question while it waits");
  hold("none");
  await leaving;
  await settle();
  assert.equal(page.path(), "/");
  assert.equal(page.dialog(), null);

  await page.router.navigate({ href: EDITOR });
  await settle();
  hold("none");
  await page.router.navigate({ to: "/" });
  await settle();
  assert.equal(page.path(), "/", "nothing held: it just goes");
});

test("a sign-out keeps an editor that holds changes, under a banner whose sign-in opens a new tab", async () => {
  const page = await mount();
  const mounts = editor.mounts;
  hold("held");
  host.signedIn = false;
  await page.client.invalidateQueries({ queryKey: ["me"] });
  await settle(60);
  assert.equal(editor.mounted, 1, "the editor stays, and its changes with it");
  assert.equal(editor.mounts, mounts, "the same editor: one mounted anew would be a new session, its changes gone");
  const banner = page.element.querySelector('[role="alert"]');
  assert.ok(banner, "the banner");
  assert.match(banner.textContent ?? "", /Your session ended\./);
  const signIn = page.button("Sign in with Keycloak") as HTMLAnchorElement;
  assert.equal(signIn.getAttribute("href"), "/auth/oidc");
  assert.equal(signIn.getAttribute("target"), "_blank", "signing in here would leave the page and drop the changes");
  assert.equal(signIn.getAttribute("rel"), "noopener");

  // confirmed between two edits over a socket that still lives: the page does not swap under the person
  hold("none");
  await settle();
  assert.equal(editor.mounted, 1);
  assert.equal(editor.mounts, mounts);

  // back from the other tab, signed in: the session is read again, the banner goes
  host.signedIn = true;
  const before = host.meCalls;
  window.dispatchEvent(new window.Event("focus"));
  await settle(60);
  assert.ok(host.meCalls > before, "the session was read again");
  assert.equal(page.element.querySelector('[role="alert"]'), null);
  assert.equal(editor.mounted, 1);
  assert.equal(editor.mounts, mounts, "still the same editor: it signs its rooms in again and sends what it kept");
});

test("a sign-out with nothing held gives way to the login, as before", async () => {
  const page = await mount();
  host.signedIn = false;
  await page.client.invalidateQueries({ queryKey: ["me"] });
  await settle(60);
  assert.equal(editor.mounted, 0);
  assert.ok(page.element.textContent?.includes("Sign in with Keycloak"), "the login");
  assert.equal(page.element.querySelector('[role="alert"]'), null);
  assert.equal(page.element.querySelector('[aria-label^="Account @"]'), null, "the header shows nobody's account");
});

test("closing the tab asks while the editor holds changes, whatever its state (the root layout's one guard)", async () => {
  await mount();
  const unload = (): boolean => {
    const event = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(unload(), false);
  hold("held");
  assert.equal(unload(), true);
  hold("sending");
  assert.equal(unload(), true);
  hold("none");
  assert.equal(unload(), false);
});

/** the header's account menu, then its Logout */
async function logOut(page: Awaited<ReturnType<typeof mount>>): Promise<void> {
  const trigger = page.element.querySelector<HTMLElement>('[aria-label="Account @ada"]');
  assert.ok(trigger, "the account menu");
  trigger.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await settle();
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
    /Logout/.test(i.textContent ?? ""),
  );
  assert.ok(item, "Logout");
  item.click();
}

test("Logout while the editor holds changes asks first; Stay keeps the session, the editor and its changes", async () => {
  const page = await mount();
  const mounts = editor.mounts;
  hold("held");
  await logOut(page);
  await until("the question", () => page.dialog() !== null);
  assert.match(page.dialog()!.textContent ?? "", /Log out with unsaved changes\?/);
  assert.equal(document.activeElement?.textContent, "Stay", "it opens on Stay");
  assert.equal(host.logouts, 0, "not signed out while it asks");
  page.button("Stay").click();
  await settle();
  assert.equal(page.dialog(), null);
  assert.equal(host.logouts, 0, "still signed in");
  assert.deepEqual(assigned, [], "the page stays");
  assert.equal(editor.mounted, 1);
  assert.equal(editor.mounts, mounts, "the same editor, its changes with it");
});

test("Log out anyway ends the session and leaves the page whole; the tab's guard asks no second time", async () => {
  const page = await mount();
  hold("held");
  await logOut(page);
  await until("the question", () => page.dialog() !== null);
  page.button("Log out anyway").click();
  await until("the page goes", () => assigned.length === 1);
  assert.equal(host.logouts, 1);
  assert.deepEqual(assigned, ["/"], "a full navigation: no editor stays mounted on the ended session");
  const unload = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, false, "the person chose to leave them: no second question");
});

test("Logout with nothing held asks nothing, and goes to the IdP's sign-out when the host names it", async () => {
  const page = await mount();
  host.logoutRedirect = "http://idp.test/logout?client_id=web";
  await logOut(page);
  await until("the page goes", () => assigned.length === 1);
  assert.equal(page.dialog(), null);
  assert.equal(host.logouts, 1);
  assert.deepEqual(assigned, ["http://idp.test/logout?client_id=web"]);
});
