/**
 * What a release, the start page and the Todos panel say when something
 * cannot work (review M70, L27, L86, L95, L96), rendered with React under jsdom
 * (test/component-dom.ts):
 *
 * - Release → PR: a pool that failed to load says why, with Try again, never
 *   "No changes", and so does one that failed to load again, over the pool
 *   kept from before, with no release until it loads; a refusal of the Live
 *   Host's two gates against a silent revert is worded by its code, its files
 *   listed; on a host without a git connection the dialog says so before a
 *   file is picked, and cannot submit;
 * - the start page's list that failed says why, with Try again; its AI button
 *   says what it is for and opens a dialog with the MCP server URL, the
 *   command for Claude Code and what signing in takes on this host;
 * - the Todos panel on a host without an issue tracker says why, and asks
 *   nothing; a todo move whose progress cannot be loaded is said as such,
 *   and a refusal ends the asking.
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

const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } =
  await import("@tanstack/react-router");
const { ApiError } = await import("@designiq/api-client");
const { ReleaseDialog, ReleaseRefusal } = await import("../src/components/release-dialog.tsx");
const { ConnectAiDialog, claudeCodeCommand } = await import("../src/components/connect-ai-dialog.tsx");
const { TodoPanel } = await import("../src/components/todo-panel.tsx");
const { RenameFolderDialog } = await import("../src/components/folder-dialogs.tsx");
const { modelTarget } = await import("../src/lib/model-target.ts");
const { Overview } = await import("../src/routes/overview.tsx");

const settle = (ms = 40): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
globalThis.scrollTo = () => {};
const noop = (): void => {};

type Answer = { status: number; body: unknown };
let answers: Record<string, Answer> = {};
const asked: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost/").pathname;
  asked.push(path);
  const answer = answers[path] ?? { status: 404, body: { error: `no ${path}` } };
  return new Response(JSON.stringify(answer.body), { status: answer.status });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});
const config = (extra: Record<string, unknown> = {}): Answer => ({
  status: 200,
  body: { providers: [], auth: "none", installUrl: null, mcpUrl: "http://live.test/mcp", ...extra },
});

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  asked.length = 0;
  await settle();
});

/** `element` in the document with a query client of its own; `seed` fills its cache first */
async function render(
  element: ReturnType<typeof createElement>,
  seed?: (client: InstanceType<typeof QueryClient>) => void,
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  seed?.(client);
  flushSync(() => root.render(createElement(QueryClientProvider, { client }, element)));
  await settle(80);
  cleanups.push(() => {
    root.unmount();
    client.clear();
    host.remove();
  });
  return host;
}
const textOf = (el: Element): string => (el.textContent ?? "").replace(/\s+/g, " ");

test("Release → PR: a pool that failed to load says why, with Try again, never 'No changes'", async () => {
  answers = {
    "/api/config": config(),
    "/api/repos/acme/models/changes": { status: 500, body: { error: "git status failed in the workspace" } },
  };
  const host = await render(createElement(ReleaseDialog, { repo: "acme/models", onClose: noop }));
  const dialog = host.querySelector("dialog")!;
  assert.match(textOf(dialog), /The changes could not be loaded/);
  assert.match(textOf(dialog), /git status failed in the workspace/);
  assert.doesNotMatch(textOf(dialog), /No changes to release/);
  assert.ok([...dialog.querySelectorAll("button")].some((b) => b.textContent?.includes("Try again")));
});

test("Release → PR: a pool that failed to load again is said so, never shown as the current one", async () => {
  const order = { path: "processes/order.bpmn", status: "modified", liveSessions: 0 };
  // the dialog opened before showed a pool; this time the host fails to answer
  for (const cached of [[], [order]]) {
    answers = {
      "/api/config": config(),
      "/api/repos/acme/models/changes": { status: 500, body: { error: "git status failed in the workspace" } },
    };
    const host = await render(
      createElement(ReleaseDialog, { repo: "acme/models", preselect: [order.path], onClose: noop }),
      (client) => client.setQueryData(["changes", "acme/models"], cached),
    );
    const dialog = host.querySelector("dialog")!;
    const what = `a cached pool of ${cached.length}`;
    assert.match(textOf(dialog.querySelector('[role="alert"]') ?? dialog), /git status failed in the workspace/, what);
    assert.doesNotMatch(textOf(dialog), /No changes to release/, `${what}: no empty pool`);
    const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    assert.equal(submit.disabled, true, `${what}: nothing released from a pool that may be out of date`);
    if (cached.length > 0) {
      assert.match(textOf(dialog), /The changes could not be loaded again/, what);
      assert.match(textOf(dialog), /processes\/order\.bpmn/, `${what}: what it loaded before stays in view`);
    }
    // the host answers again: Try again loads the pool and Release is back
    answers["/api/repos/acme/models/changes"] = { status: 200, body: [order] };
    [...dialog.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"))?.click();
    await settle(80);
    assert.ok(!dialog.querySelector('[role="alert"]'), `${what}: the error is gone`);
    assert.equal(submit.disabled, false, `${what}: Release is back`);
  }
});

test("Release → PR: a refusal of the gates is worded by its code, its files listed (review L86)", async () => {
  for (const code of ["release/conflict", "release/upstream-changed"]) {
    const error = new ApiError("whatever the host says", 409, code, {
      files: ["processes/a.bpmn", "processes/b.dmn"],
    });
    const host = await render(createElement(ReleaseRefusal, { error, branch: "trunk" }));
    const alert = host.querySelector('[role="alert"]')!;
    assert.match(textOf(alert), /^These files changed on trunk /, code);
    assert.doesNotMatch(textOf(alert), /whatever the host says/, `${code}: the client words it by its code`);
    assert.deepEqual(
      [...alert.querySelectorAll("li")].map((li) => li.textContent),
      ["processes/a.bpmn", "processes/b.dmn"],
      `${code}: one file per line`,
    );
  }
  // any other refusal: the host's own sentence
  const other = await render(
    createElement(ReleaseRefusal, { error: new ApiError("a release ships at most 200 files", 400), branch: "main" }),
  );
  assert.equal(textOf(other.querySelector('[role="alert"]')!), "a release ships at most 200 files");
});

test("Release → PR on a host without a git connection says so up front and cannot submit (review L95)", async () => {
  answers = {
    "/api/config": config({ releases: false }),
    "/api/repos/acme/models/changes": {
      status: 200,
      body: [{ path: "processes/a.bpmn", status: "modified", liveSessions: 0 }],
    },
  };
  const host = await render(
    createElement(ReleaseDialog, { repo: "acme/models", preselect: ["processes/a.bpmn"], onClose: noop }),
  );
  const dialog = host.querySelector("dialog")!;
  assert.match(textOf(dialog), /Releases are off on this Live Host: it has no git connection/);
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  assert.match(submit.textContent ?? "", /^Release 1 file as a PR$/);
  assert.equal(submit.disabled, true, "nothing to fail after the click");
});

/** the repository list as the dialog reads it: a GitLab's repository */
const gitlabRepo = (client: InstanceType<typeof QueryClient>): void =>
  void client.setQueryData(["repos"], [{ fullName: "acme/models", defaultBranch: "main", provider: "gitlab" }]);

test("the release dialog on a GitLab's repository speaks of merge requests: its title, its button, its words (acceptance)", async () => {
  answers = {
    "/api/config": config({ releases: true }),
    "/api/repos/acme/models/changes": {
      status: 200,
      body: [{ path: "processes/a.bpmn", status: "modified", liveSessions: 0, conflict: false }],
    },
  };
  const host = await render(
    createElement(ReleaseDialog, { repo: "acme/models", preselect: ["processes/a.bpmn"], onClose: noop }),
    gitlabRepo,
  );
  const dialog = host.querySelector("dialog")!;
  assert.equal(
    document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent,
    "Release as a merge request",
  );
  assert.match(textOf(dialog), /as one merge request/);
  assert.match(dialog.querySelector('button[type="submit"]')?.textContent ?? "", /^Release 1 file as an MR$/);
  assert.doesNotMatch(textOf(dialog), /pull request|\bPR\b/);
});

test("the release dialog says a file is in review with its request, and that decision tests fail (acceptance)", async () => {
  answers = {
    "/api/config": config({ releases: true }),
    "/api/repos/acme/models/changes": {
      status: 200,
      body: [
        {
          path: "processes/credit.dmn",
          status: "modified",
          liveSessions: 0,
          conflict: false,
          decisionTests: { cases: 7, failed: 1 },
          inReview: { url: "https://gitlab.test/acme/models/-/merge_requests/1", number: 1, edited: false },
        },
      ],
    },
  };
  const host = await render(
    createElement(ReleaseDialog, { repo: "acme/models", preselect: ["processes/credit.dmn"], onClose: noop }),
    gitlabRepo,
  );
  const dialog = host.querySelector("dialog")!;
  const review = dialog.querySelector<HTMLAnchorElement>(
    'a[href="https://gitlab.test/acme/models/-/merge_requests/1"]',
  );
  assert.ok(review, "a link to the request");
  assert.equal(textOf(review), "in review !1");
  assert.match(textOf(dialog), /1 test failing/);
  assert.match(textOf(dialog), /Decision test cases fail for credit\.dmn/);
  assert.match(
    textOf(dialog),
    /credit\.dmn is in review already, as it is here\. Releasing again opens a second merge request/,
  );
});

test("the release dialog says when a decision's test cases do not run: the engine does not evaluate it", async () => {
  // the engine refuses a text too long, a name too long, or texts that together cost a scenario too much FEEL
  // (@designiq/decisions/feel-size): the wire carries no reason, so the words fit all three
  const why = "a FEEL text or a name in it is too long, or its FEEL costs one scenario too much";
  for (const notRun of [7, 1]) {
    answers = {
      "/api/config": config({ releases: true }),
      "/api/repos/acme/models/changes": {
        status: 200,
        body: [
          {
            path: "processes/credit.dmn",
            status: "modified",
            liveSessions: 0,
            conflict: false,
            decisionTests: { cases: 0, failed: 0, notRun },
          },
        ],
      },
    };
    const host = await render(
      createElement(ReleaseDialog, { repo: "acme/models", preselect: ["processes/credit.dmn"], onClose: noop }),
      gitlabRepo,
    );
    const dialog = host.querySelector("dialog")!;
    assert.match(textOf(dialog), /tests not run/);
    assert.equal(
      dialog.querySelector("[title*='do not run'], [title*='does not run']")?.getAttribute("title"),
      `The decision's ${notRun === 1 ? "1 test case does" : `${notRun} test cases do`} not run: the engine does not ` +
        `evaluate the decision, as ${why}. Edits are saved without this check: you can release anyway.`,
    );
    assert.ok(
      textOf(dialog).includes(
        `Decision test cases do not run for credit.dmn: the engine does not evaluate a decision where ${why}. You ` +
          "can release anyway",
      ),
      textOf(dialog),
    );
    assert.doesNotMatch(textOf(dialog), /Decision test cases fail|failing/);
  }
});

test("a conflict row shows what differs, says who has the file open, and the person's own editor does not hold it back (acceptance)", async () => {
  const conflict = { path: "processes/order.bpmn", status: "modified", liveSessions: 1, conflict: true };
  const versions = (openOnlyByYou: boolean, openBy: string[]) => ({
    status: 200,
    body: {
      path: conflict.path,
      main: '<a>\n  <task name="Check order"/>\n</a>\n',
      workspace: '<a>\n  <task name="Check the order"/>\n</a>\n',
      openBy,
      openOnlyByYou,
    },
  });
  // a colleague has it open: the button waits, and the reason is written, not hidden in a title
  answers = {
    "/api/config": config({ releases: true }),
    "/api/repos/acme/models/changes": { status: 200, body: [conflict] },
    "/api/repos/acme/models/conflicts": versions(false, ["Ana Example (@ana)"]),
  };
  let host = await render(createElement(ReleaseDialog, { repo: "acme/models", onClose: noop }));
  let dialog = host.querySelector("dialog")!;
  const useMain = () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Use main's version")!;
  assert.equal(useMain().disabled, true);
  assert.match(
    textOf(dialog),
    /Open in a live session by Ana Example \(@ana\): main's version can be taken once they close it/,
  );
  [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Show what differs")!.click();
  await settle(40);
  assert.match(textOf(dialog), /on main · \+ in this workspace/);
  assert.match(
    textOf(dialog),
    /line 2\s*− on main: <task name="Check order"\/>\s*\+ here: <task name="Check the order"\/>/,
  );

  // only the person's own editor has it open: the button is on, and says what happens to that editor
  answers["/api/repos/acme/models/conflicts"] = versions(true, ["@petra"]);
  host = await render(createElement(ReleaseDialog, { repo: "acme/models", onClose: noop }));
  dialog = host.querySelector("dialog")!;
  assert.equal(useMain().disabled, false);
  assert.match(textOf(dialog), /Open only in your editor: using main's version opens it there/);
});

test("renaming a folder a colleague has a file of open names whom to ask (acceptance: 'close it first' named nobody)", async () => {
  answers = {
    "/api/config": config(),
    "/api/repos/acme/models/folders": {
      status: 200,
      body: {
        path: "subprocesses",
        files: ["processes/subprocesses/invoice-handling.bpmn"],
        imageBoards: [],
        openBy: [{ path: "processes/subprocesses/invoice-handling.bpmn", people: ["Ana Example (@ana)"] }],
      },
    },
  };
  const folder = {
    path: "subprocesses",
    name: "subprocesses",
    models: [
      modelTarget("processes/subprocesses/invoice-handling.bpmn", {
        folder: "subprocesses",
        liveSessions: 1,
        dirty: false,
      }),
    ],
    otherFiles: [],
  };
  const host = await render(
    createElement(RenameFolderDialog, { repo: "acme/models", folder, onClose: noop, onRenamed: noop }),
  );
  assert.match(
    textOf(host.querySelector("dialog")!),
    /'invoice-handling' is open in a live editing session by Ana Example \(@ana\): ask them to close it before renaming the folder/,
  );
});

test("Connect an AI client on a host that names no guide (a closed network) links none", async () => {
  const host = await render(
    createElement(ConnectAiDialog, { mcpUrl: "https://x/mcp", auth: "oidc", guideUrl: null, onClose: noop }),
  );
  assert.equal(host.querySelector("dialog")!.querySelector("a[href]"), null);
  const pinned = await render(
    createElement(ConnectAiDialog, {
      mcpUrl: "https://x/mcp",
      auth: "oidc",
      guideUrl: "https://github.com/Miragon/design-iq/blob/v5.17.0/docs/mcp-integration.md",
      onClose: noop,
    }),
  );
  assert.ok(
    pinned.querySelector('a[href="https://github.com/Miragon/design-iq/blob/v5.17.0/docs/mcp-integration.md"]'),
  );
});

test("Connect an AI client: the MCP server URL, the Claude Code command and the sign-in of the host (review L96)", async () => {
  const none = await render(
    createElement(ConnectAiDialog, { mcpUrl: "http://live.test/mcp", auth: "none", onClose: noop }),
  );
  const dialog = none.querySelector("dialog")!;
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent, "Connect an AI client");
  const snippets = [...dialog.querySelectorAll("code")].map((c) => c.textContent);
  assert.ok(
    snippets.some((s) => s === "http://live.test/mcp"),
    "the URL",
  );
  assert.ok(snippets.includes("claude mcp add --transport http designiq http://live.test/mcp"), "the command");
  assert.equal(claudeCodeCommand("https://x/mcp"), "claude mcp add --transport http designiq https://x/mcp");
  assert.match(textOf(dialog), /needs no token/);
  assert.ok(dialog.querySelector('a[href*="mcp-integration.md"]'), "the guide for every other client");
  const oidc = await render(createElement(ConnectAiDialog, { mcpUrl: "https://x/mcp", auth: "oidc", onClose: noop }));
  assert.match(textOf(oidc.querySelector("dialog")!), /opens your organization's sign-in in the browser/);
  assert.match(textOf(oidc.querySelector("dialog")!), /--client-id <id> --callback-port <port>/);
});

test("Connect an AI client: the client the administrator registered goes into the command (finding 21)", async () => {
  const client = { clientId: "designiq-mcp", callbackPort: 8765 };
  assert.equal(
    claudeCodeCommand("https://design.acme.example/mcp", client),
    "claude mcp add --transport http designiq https://design.acme.example/mcp --client-id designiq-mcp --callback-port 8765",
  );
  assert.equal(
    claudeCodeCommand("https://x/mcp", { clientId: "0f9e2b7c-1d2e-4c5b-9a8f-112233445566" }),
    "claude mcp add --transport http designiq https://x/mcp --client-id 0f9e2b7c-1d2e-4c5b-9a8f-112233445566",
  );
  const host = await render(
    createElement(ConnectAiDialog, { mcpUrl: "https://design.acme.example/mcp", auth: "oidc", client, onClose: noop }),
  );
  const dialog = host.querySelector("dialog")!;
  const snippets = [...dialog.querySelectorAll("code")].map((c) => c.textContent);
  assert.ok(
    snippets.includes(
      "claude mcp add --transport http designiq https://design.acme.example/mcp --client-id designiq-mcp --callback-port 8765",
    ),
    snippets.join("\n"),
  );
  assert.ok(snippets.includes("designiq-mcp"), "the client id for other clients");
  assert.doesNotMatch(textOf(dialog), /<id>/, "no placeholder to fill in");
  assert.match(textOf(dialog), /signs in again by itself when its access runs out/);
  // a host without authentication needs no client, whatever it names
  const none = await render(
    createElement(ConnectAiDialog, { mcpUrl: "http://live.test/mcp", auth: "none", client, onClose: noop }),
  );
  assert.ok(
    [...none.querySelectorAll("code")].some(
      (c) => c.textContent === "claude mcp add --transport http designiq http://live.test/mcp",
    ),
  );
});

/** the start page in a router, as the app routes it */
async function mountOverview(): Promise<HTMLElement> {
  const rootRoute = createRootRoute({ component: () => createElement("main", null, createElement(Outlet)) });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: Overview }),
  ]);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  await router.load();
  for (let waited = 0; waited < 3000 && !/Repositories/.test(host.textContent ?? ""); waited += 20) await settle(20);
  await settle(80);
  cleanups.push(() => {
    root.unmount();
    client.clear();
    host.remove();
  });
  return host;
}

test("the start page: a list that failed says why, with Try again; the AI button says what it is for", async () => {
  answers = {
    "/api/config": config(),
    "/api/me": { status: 200, body: { user: { login: "ada" }, wsToken: "" } },
    "/api/repos": { status: 503, body: "<html>Service Unavailable</html>" },
  };
  const host = await mountOverview();
  const alert = host.querySelector('[role="alert"]');
  assert.match(textOf(alert!), /The repository list could not be loaded/);
  assert.match(textOf(alert!), /The Live Host does not answer \(HTTP 503\)/);
  assert.doesNotMatch(textOf(host), /No repositories for/);
  const connect = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Connect an AI client"));
  assert.ok(connect, "named by what it does, not 'MCP'");
  connect.click();
  await settle();
  assert.ok(host.querySelector("dialog"), "the dialog opens");
});

test("the Todos panel on a host without an issue tracker says why and asks nothing (review L95)", async () => {
  answers = {};
  const host = await render(
    createElement(TodoPanel, {
      repo: "acme/models",
      model: { notation: "wardley", id: "tea" },
      noun: "Wardley Map",
      todos: undefined,
      off: true,
      isLoading: false,
      error: null,
      filterElementId: null,
      onClearFilter: noop,
      onClose: noop,
    }),
  );
  assert.match(textOf(host), /Todos are off on this Live Host/);
  assert.deepEqual(asked, [], "no todo jobs asked for");
});

test("the Todos panel says why a todo move cannot be followed, and stops asking after a refusal (review L27)", async () => {
  const move = {
    id: "move:bpmn:order",
    kind: "move",
    notation: "bpmn",
    from: "order",
    to: "order-to-cash",
    state: "running",
    total: 3,
    done: 1,
    failed: 0,
  };
  answers = {
    "/api/repos/acme/models/todo-jobs": {
      status: 403,
      body: { error: "@ada: no write access to acme/models", code: "repo/no-write-access" },
    },
  };
  const jobsAsked = (): number => asked.filter((p) => p === "/api/repos/acme/models/todo-jobs").length;
  // the panel was open while the move ran; then the access ends
  const host = await render(
    createElement(TodoPanel, {
      repo: "acme/models",
      model: { notation: "bpmn", id: "order-to-cash" },
      noun: "process",
      todos: [],
      isLoading: false,
      error: null,
      filterElementId: null,
      onClearFilter: noop,
      onClose: noop,
    }),
    (client) => client.setQueryData(["todo-jobs", "acme/models"], [move]),
  );
  assert.equal(jobsAsked(), 1, "asked on opening");
  assert.match(textOf(host), /How far the todos of 'order' have moved here could not be loaded/);
  assert.match(textOf(host), /@ada: no write access to acme\/models/, "the host's reason");
  assert.doesNotMatch(textOf(host), /Moving the todos of 'order' here/, "no progress that stopped being true");
  await settle(1300);
  assert.equal(jobsAsked(), 1, "not asked every second after the refusal");
});
