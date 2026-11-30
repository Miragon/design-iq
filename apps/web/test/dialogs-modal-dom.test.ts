/**
 * The live editor's dialogs are modal: the zoom keys stay the browser's
 * under one (guide §5.8 takes a dialog for a modal one), and Team Topology
 * hears no key at all while one is open. Each dialog the editor mounts
 * (Release → PR, Create todo, the history diff, and Rename and Duplicate
 * through DialogShell) rendered with React under jsdom (test/component-dom.ts),
 * with the Monaco diff stubbed out: one native <dialog> shown with
 * showModal(), so the page behind it is inert in a browser, `aria-modal` for
 * the checks that cannot ask for `:modal`, named by its title through
 * `aria-labelledby`, and holding the focus as it opens. That the toolbar,
 * the source and the canvas are out of reach behind one, and the focus goes
 * back as it closes, is checked in the built app by
 * test/canvas-focus-chromium.ts.
 *
 * The overview's dialogs are the same modal dialog (review M74, L89, L101):
 * New folder, New process and every other New model (one form), and Load
 * latest, whose destructive button acts only once the person ticked that
 * they discard the files it names. A dialog's Escape reaches it also when
 * the page's own handling of the key re-renders the dialog's parent first.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, test } from "node:test";

import { closeDom } from "./component-dom.ts";

after(closeDom);

// monaco-editor needs a browser to load; the dialog touches it only in the text view's effect
const STUB = [
  "const anything = () => new Proxy({}, { get: () => () => ({ setModel() {}, dispose() {} }) });",
  "export const editor = anything();",
  "export const languages = anything();",
].join("\n");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "monaco-editor") return nextResolve(specifier, context);
    return { url: `data:text/javascript,${encodeURIComponent(STUB)}`, shortCircuit: true };
  },
});

// test/renderer-dom.ts opens a dialog on showModal() as on show(): only this tells the two apart
const shownModal = new WeakSet<Element>();
const { showModal } = HTMLDialogElement.prototype;
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  shownModal.add(this);
  showModal.call(this);
};

const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { DialogShell } = await import("../src/components/dialog-shell.tsx");
const { CreateFolderDialog } = await import("../src/components/create-folder-dialog.tsx");
const { CreateProcessDialog } = await import("../src/components/create-process-dialog.tsx");
const { SyncRepoDialog } = await import("../src/components/sync-repo-dialog.tsx");
const { useState } = await import("react");
const { HistoryDiffDialog } = await import("../src/components/history-diff-dialog.tsx");
const { ReleaseDialog } = await import("../src/components/release-dialog.tsx");
const { TodoCreateDialog } = await import("../src/components/todo-create-dialog.tsx");

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const noop = (): void => {};

const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await settle();
});

/** the dialog rendered into the document, the way the live editor mounts it, and committed */
function render(dialog: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  // no garbage collection timers: the default five minutes keep node running long after the last case
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  flushSync(() => root.render(createElement(QueryClientProvider, { client }, dialog)));
  cleanups.push(() => {
    root.unmount();
    client.clear();
    host.remove();
  });
  return host;
}

/** `focused` picks, from the dialog, what holds the focus as it opens */
function assertModalDialog(host: HTMLElement, title: string, focused: (dialog: Element) => Element | null): void {
  const dialogs = host.querySelectorAll("dialog");
  assert.equal(dialogs.length, 1, "one dialog");
  const dialog = dialogs[0]!;
  assert.ok(shownModal.has(dialog), "shown with showModal()");
  assert.equal(dialog.getAttribute("aria-modal"), "true", "aria-modal");
  const labelId = dialog.getAttribute("aria-labelledby");
  assert.ok(labelId, "aria-labelledby");
  assert.equal(document.getElementById(labelId)?.textContent, title, "named by its title");
  const target = focused(dialog);
  assert.ok(target, "the element to focus is there");
  assert.equal(document.activeElement, target, "takes the focus as it opens");
}

test("the release dialog is a modal dialog named by its title, which takes the focus itself", () => {
  assertModalDialog(
    render(createElement(ReleaseDialog, { repo: "acme/models", preselect: [], onClose: noop })),
    "Release as a pull request",
    (dialog) => dialog,
  );
});

test("Create todo is a modal dialog named by its title, which opens on the title field", () => {
  assertModalDialog(
    render(
      createElement(TodoCreateDialog, {
        repo: "acme/models",
        model: { notation: "wardley", id: "tea" },
        noun: "Wardley Map",
        docPath: "models/tea.wmap",
        elements: [],
        onClose: noop,
      }),
    ),
    "Create todo",
    (dialog) => dialog.querySelector("#todo-title"),
  );
});

test("the history diff is a modal dialog named by its commit, which opens on Close", () => {
  assertModalDialog(
    render(
      createElement(HistoryDiffDialog, {
        commit: { sha: "0123456789abcdef", subject: "Rename the kettle" },
        historical: "title Tea\n",
        current: "title Tea Shop\n",
        language: "plaintext",
        restorePending: false,
        onRestore: noop,
        onClose: noop,
      } as never),
    ),
    "0123456 · Rename the kettle",
    (dialog) => dialog.querySelector('button[title="Close"]'),
  );
});

test("Rename and Duplicate, which DialogShell draws, are modal dialogs named by their title, on their field", () => {
  assertModalDialog(
    render(
      createElement(
        DialogShell,
        {
          title: "Rename model",
          pending: false,
          submitLabel: "Rename",
          pendingLabel: "Renaming…",
          onSubmit: noop,
          onClose: noop,
        },
        createElement("input", { id: "rename-model-name", "data-autofocus": true }),
      ),
    ),
    "Rename model",
    (dialog) => dialog.querySelector("#rename-model-name"),
  );
});

test("a destructive dialog DialogShell draws opens on Cancel (guide §8)", () => {
  assertModalDialog(
    render(
      createElement(DialogShell, {
        title: "Delete model?",
        pending: false,
        destructive: true,
        submitLabel: "Delete",
        pendingLabel: "Deleting…",
        onSubmit: noop,
        onClose: noop,
      }),
    ),
    "Delete model?",
    (dialog) => [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Cancel") ?? null,
  );
});

test("Escape and a click on the backdrop dismiss a dialog, a click in its panel does not, and the browser never closes it", () => {
  const dismissed: string[] = [];
  const host = render(
    createElement(DialogShell, {
      title: "Rename model",
      pending: false,
      submitLabel: "Rename",
      pendingLabel: "Renaming…",
      onSubmit: noop,
      onClose: () => dismissed.push("close"),
    }),
  );
  const dialog = host.querySelector("dialog")!;
  dialog.querySelector("form")!.click();
  assert.deepEqual(dismissed, [], "a click in the panel");
  dialog.click();
  assert.deepEqual(dismissed, ["close"], "a click on the backdrop");
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  dialog.dispatchEvent(escape);
  assert.deepEqual(dismissed, ["close", "close"], "Escape");
  assert.equal(escape.defaultPrevented, true, "Escape is not left to the browser, which would close the dialog itself");
  const cancel = new Event("cancel", { cancelable: true });
  dialog.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true, "the browser's cancel is held");
  assert.equal(dialog.hasAttribute("open"), true, "it stays open until the editor unmounts it");
});

test("while the action runs, neither Escape nor the backdrop dismisses a dialog", () => {
  const dismissed: string[] = [];
  const host = render(
    createElement(DialogShell, {
      title: "Rename model",
      pending: true,
      submitLabel: "Rename",
      pendingLabel: "Renaming…",
      onSubmit: noop,
      onClose: () => dismissed.push("close"),
    }),
  );
  const dialog = host.querySelector("dialog")!;
  dialog.click();
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  dialog.dispatchEvent(escape);
  assert.deepEqual(dismissed, []);
  assert.equal(escape.defaultPrevented, true, "and the browser does not close it either");
});

/** which element holds the focus, by tag and text: an element in a failed assertion takes the reporter minutes to print */
const focusedName = (): string =>
  `${document.activeElement?.tagName.toLowerCase()}#${document.activeElement?.id}[${document.activeElement?.textContent ?? ""}]`;

test("New folder and New process (the form of every New model) are modal dialogs named by their title, on their name field", () => {
  for (const [dialog, title, field] of [
    [
      createElement(CreateFolderDialog, { repo: "acme/models", parent: "", onClose: noop, onCreated: noop }),
      "New folder",
      "folder-name",
    ],
    [
      createElement(CreateProcessDialog, { repo: "acme/models", folder: "sales", onClose: noop, onCreated: noop }),
      "New process",
      "process-name",
    ],
  ] as const) {
    const host = render(dialog);
    const shown = host.querySelector("dialog");
    assert.ok(shown && shownModal.has(shown), `${title}: shown with showModal()`);
    assert.equal(shown.getAttribute("aria-modal"), "true", `${title}: aria-modal`);
    assert.equal(document.getElementById(shown.getAttribute("aria-labelledby") ?? "")?.textContent, title);
    assert.equal(document.activeElement?.id, field, `${title}: on its name field`);
    for (const cleanup of cleanups.splice(0)) cleanup();
  }
});

test("New folder says how an empty folder reaches Git", () => {
  const host = render(
    createElement(CreateFolderDialog, { repo: "acme/models", parent: "", onClose: noop, onCreated: noop }),
  );
  assert.match(host.querySelector("dialog")?.textContent ?? "", /\.gitkeep.*next release/);
});

/** what describes a dialog (aria-describedby), as a screen reader reads it after the title */
const description = (dialog: Element): string =>
  (dialog.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `(no #${id})`)
    .join(" ");

test("a dialog is described by its blurb, and Load latest by what it discards (review M74, L101)", () => {
  const folder = render(
    createElement(CreateFolderDialog, { repo: "acme/models", parent: "", onClose: noop, onCreated: noop }),
  );
  assert.match(description(folder.querySelector("dialog")!), /^Created at the root of the models folder\..*\.gitkeep/);
  for (const cleanup of cleanups.splice(0)) cleanup();

  const sync = render(
    createElement(SyncRepoDialog, {
      branch: "main",
      discard: ["models/order.bpmn"],
      pending: false,
      error: null,
      onConfirm: noop,
      onClose: noop,
    }),
  );
  // it opens on Cancel, whose name says nothing of what the dialog does
  assert.match(
    description(sync.querySelector("dialog")!),
    /resets the workspace to main and discards the unreleased changes in this file/,
  );
});

test("a folder name the host would refuse is marked invalid, and the hint saying why is its description, said as it appears", async () => {
  const host = render(
    createElement(CreateFolderDialog, { repo: "acme/models", parent: "", onClose: noop, onCreated: noop }),
  );
  const field = host.querySelector<HTMLInputElement>("#folder-name")!;
  assert.equal(field.getAttribute("aria-invalid"), null);
  assert.equal(field.getAttribute("aria-describedby"), null);
  const set = (value: string): void => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  set("two words");
  await settle();
  assert.equal(field.getAttribute("aria-invalid"), "true");
  const hint = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  assert.match(hint?.textContent ?? "", /no spaces or slashes/);
  assert.equal(hint?.getAttribute("aria-live"), "polite", "a live region: said as it appears");
  set("sales");
  await settle();
  assert.equal(field.getAttribute("aria-invalid"), null);
  assert.equal(hint?.textContent, "", "the hint goes with the invalid name");
});

test("Load latest is a destructive modal dialog: it names the files, opens on Cancel and acts only once the person ticked the discard", async () => {
  const confirmed: string[] = [];
  const host = render(
    createElement(SyncRepoDialog, {
      branch: "main",
      discard: ["models/order.bpmn", "models/sales/.gitkeep"],
      pending: false,
      error: null,
      onConfirm: () => confirmed.push("confirm"),
      onClose: noop,
    }),
  );
  const dialog = host.querySelector("dialog");
  assert.ok(dialog && shownModal.has(dialog), "shown with showModal()");
  assert.equal(
    document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")?.textContent,
    "Load latest from main?",
  );
  assert.equal(focusedName(), "button#[Cancel]", "opens on Cancel");
  assert.deepEqual(
    [...dialog.querySelectorAll('[aria-label="Files whose changes are lost"] li')].map((li) => li.textContent),
    ["models/order.bpmn", "models/sales/.gitkeep"],
  );
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
  assert.equal(submit?.disabled, true, "the red button waits for the tick");
  dialog.querySelector("form")?.requestSubmit();
  await settle();
  assert.deepEqual(confirmed, [], "a submit before the tick does nothing");
  const tick = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]');
  assert.match(tick?.labels?.[0]?.textContent ?? "", /Discard the unreleased changes in these 2 files/);
  tick?.click();
  await settle();
  assert.equal(submit?.disabled, false);
  submit?.click();
  await settle();
  assert.deepEqual(confirmed, ["confirm"]);
});

test("Escape reaches a dialog whose parent a page's own Escape handler re-renders first (review L89)", async () => {
  const closed: string[] = [];
  /**
   * A page that re-renders on every Escape, as the overview's selection did,
   * its handler added before the dialog's. A browser runs the microtasks
   * between the listeners of a key the person pressed, React's render among
   * them: flushSync renders right there, as a script-dispatched event would not.
   */
  function Page() {
    const [presses, setPresses] = useState(0);
    useState(() => {
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === "Escape") flushSync(() => setPresses((n) => n + 1));
      };
      window.addEventListener("keydown", onKey);
      cleanups.push(() => window.removeEventListener("keydown", onKey));
      return 0;
    });
    return createElement(DialogShell, {
      title: `Rename model (${presses})`,
      pending: false,
      submitLabel: "Rename",
      pendingLabel: "Renaming…",
      onSubmit: noop,
      onClose: () => closed.push("close"),
    });
  }
  const host = render(createElement(Page));
  const dialog = host.querySelector("dialog")!;
  dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(closed, ["close"], "the dialog heard the Escape the page re-rendered on");
});

test("the focus goes back to an opener that the commit closing the dialog makes reachable again (guide §8)", async () => {
  /**
   * The overview's selection bar stays mounted, inert, under an open dialog,
   * and its Delete… opens one. React runs the closing dialog's cleanup before
   * it takes `inert` off the bar in that same commit, so the opener refuses
   * the focus there. jsdom ignores `inert`: a disabled button refuses it as
   * the inert one does in a browser.
   */
  function Page() {
    const [open, setOpen] = useState(false);
    return createElement(
      "div",
      null,
      open &&
        createElement(DialogShell, {
          title: "Delete models?",
          pending: false,
          destructive: true,
          submitLabel: "Delete",
          pendingLabel: "Deleting…",
          onSubmit: noop,
          onClose: () => setOpen(false),
        }),
      createElement("button", { id: "opener", disabled: open, onClick: () => setOpen(true) }, "Delete…"),
    );
  }
  const host = render(createElement(Page));
  const opener = host.querySelector<HTMLButtonElement>("#opener")!;
  opener.focus();
  opener.click();
  await settle();
  const dialog = host.querySelector("dialog");
  assert.ok(dialog, "the dialog is open");
  assert.equal(focusedName(), "button#[Cancel]", "on Cancel");
  dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  assert.equal(host.querySelector("dialog") === null, true, "Escape closed it");
  assert.equal(focusedName(), "button#opener[Delete…]", "back on the button that opened it");
});
