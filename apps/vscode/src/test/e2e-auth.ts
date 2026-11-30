/**
 * The extension's sign-in and its held changes, INSIDE a real VS Code against
 * a real Live Host that signs people in (LIVE_AUTH=oidc, auth-host.mts; started
 * by runTest.mts auth):
 *
 *   1. the editor sign-in: designIQ: Sign in opens the host's login in "the
 *      browser" (a recording xdg-open: this suite walks the login, the IdP and
 *      the callback page), whose vscode:// link brings the one-time code back
 *      to the extension's URI handler; the model then opens with that session
 *   2. an edit reaches the file the host writes through
 *   3. the session ends on the host while the model is open (its rows deleted,
 *      as at its 12 h): the next edit is refused, the document keeps it and
 *      stays unsaved (VS Code keeps it at a quit), a save fails, and the next
 *      sign-in sends it; the document is saved once the host has it (M17, #451)
 *   4. the Live Host goes away, the person types, signs out, types again (the
 *      document turns unsaved), the host comes back and the person signs in: both
 *      edits reach the file, nothing is pulled over the document (M17)
 */
import { readFileSync } from "node:fs";

import * as vscode from "vscode";

import { SCHEME } from "../scheme.ts";

const HOST = need("DESIGNIQ_E2E_HOST");
const CONTROL = need("DESIGNIQ_E2E_CONTROL");
const CONTENT = need("DESIGNIQ_E2E_CONTENT");
/** where the recording xdg-open writes every URL VS Code opens externally */
const OPENED = need("DESIGNIQ_E2E_OPENED");
const MODEL = "processes/order.bpmn";
const uri = vscode.Uri.parse(`${SCHEME}:/acme/models/${MODEL}`);

const results: string[] = [];
const pass = (m: string) => results.push(`PASS  ${m}`);
const fail = (m: string) => results.push(`FAIL  ${m}`);

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run this suite with runTest.mts auth`);
  return value;
}

async function until(what: string, pred: () => boolean, ms = 15_000): Promise<number> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  return Date.now() - start;
}

const disk = (): string => readFileSync(`${CONTENT}/${MODEL}`, "utf8");
const opened = (): string[] => {
  try {
    return readFileSync(OPENED, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const control = async (path: string): Promise<void> => {
  const res = await fetch(`${CONTROL}${path}`, { method: "POST" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
};

/** a keystroke's worth: text at the end of the document */
async function type(doc: vscode.TextDocument, text: string): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.insert(doc.uri, doc.positionAt(doc.getText().length), text);
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error("the edit was not applied");
}

/**
 * designIQ: Sign in, with this suite as the browser: the host's start URL
 * (recorded by xdg-open), the IdP's authorize step, the host's callback page;
 * its link back into the editor goes through VS Code's own URL handling to the
 * extension, as a browser's would.
 */
async function signIn(): Promise<void> {
  const before = opened().length;
  const login = vscode.commands.executeCommand("designiq.login");
  await until("the sign-in opens the browser", () => opened().length > before, 20_000);
  const start = opened()[before] ?? "";
  if (!start.startsWith(`${HOST}/auth/oidc?`)) throw new Error(`the browser was sent to ${start}`);
  const cookies = new Map<string, string>();
  const step = async (url: string): Promise<Response> => {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(";")[0] ?? "";
      const at = pair.indexOf("=");
      if (at > 0) cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  };
  const toIdp = await step(start);
  const toCallback = await step(new URL(toIdp.headers.get("location") ?? "", start).toString());
  const page = await (await step(toCallback.headers.get("location") ?? "")).text();
  const back = page.match(/[a-z-]+:\/\/miragon-gmbh\.design-iq\/auth\?code=[\w-]+&amp;state=[\w-]+/)?.[0];
  if (!back) throw new Error("the callback page carries no link back into the editor");
  await vscode.env.openExternal(vscode.Uri.parse(back.replace("&amp;", "&"), true));
  await Promise.race([
    login,
    new Promise((_, reject) => setTimeout(() => reject(new Error("the sign-in did not finish")), 30_000)),
  ]);
}

export async function run(): Promise<void> {
  try {
    // 1 — the editor sign-in, then the model opens with that session
    await signIn();
    pass("editor sign-in: the URI callback brought the session into the extension");
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc, { preview: false });
    if (doc.getText() === disk()) pass("the signed-in session opens the model: its text is the file's");
    else fail(`content mismatch: ${JSON.stringify(doc.getText())} vs ${JSON.stringify(disk())}`);

    // 2 — an edit reaches the file
    await type(doc, "<!-- signed-in -->\n");
    const t2 = await until("the edit is on disk", () => disk().includes("<!-- signed-in -->"));
    pass(`an edit reached the file after ${t2}ms`);

    // 3 — the session ends while the model is open: the edit is held, the sign-in sends it
    await control("/_e2e/forget");
    await type(doc, "<!-- after-the-end -->\n");
    await new Promise((r) => setTimeout(r, 4000)); // the host reads the session again within a second
    if (!disk().includes("after-the-end")) pass("the ended session's edit was refused by the host");
    else fail("the host took an edit of an ended session");
    if (doc.getText().includes("after-the-end")) pass("the document keeps the refused edit");
    else fail("the refused edit is gone from the document");
    if (doc.isDirty) pass("the document shows the refused edit as unsaved");
    else fail("the document claims to be saved while the host has none of the refused edit");
    const saved = await Promise.resolve(doc.save()).catch(() => false);
    if (saved && !doc.isDirty) fail("a save passed while the host refuses the session");
    else pass("a save fails while the host refuses the session");
    await signIn();
    const t3 = await until("the held edit is on disk", () => disk().includes("<!-- after-the-end -->"));
    pass(`a new sign-in sent the held edit to the file after ${t3}ms`);
    await until("the document is saved once the host has the held edit", () => !doc.isDirty, 5000);
    pass("the document is saved once the host has the held edit");

    // 4 — offline, a sign-out and a sign-in: nothing typed meanwhile is lost
    await control("/_e2e/host/stop");
    await new Promise((r) => setTimeout(r, 500));
    await type(doc, "<!-- offline -->\n");
    await vscode.commands.executeCommand("designiq.logout");
    await type(doc, "<!-- signed-out -->\n");
    await new Promise((r) => setTimeout(r, 1000));
    if (doc.isDirty) pass("after the sign-out the document shows what it holds as unsaved");
    else fail("after the sign-out the held document claims to be saved");
    await control("/_e2e/host/start");
    await signIn();
    const t4 = await until(
      "both held edits are on disk",
      () => disk().includes("<!-- offline -->") && disk().includes("<!-- signed-out -->"),
      30_000,
    );
    pass(`the sign-in carried what was typed offline and signed out into the file after ${t4}ms`);
    await until("the document and the file agree", () => doc.getText() === disk(), 15_000);
    pass("the document and the file agree; nothing was pulled over the document");
    await until("the document settles clean", () => !doc.isDirty, 5000);
    pass("the document is saved again once its changes are in the room");
  } catch (err) {
    fail(`unexpected: ${(err as Error).message}`);
  }

  console.log("\n=== VS Code auth E2E ===");
  for (const r of results) console.log(r);
  if (results.some((r) => r.startsWith("FAIL"))) throw new Error("VS Code auth E2E failed");
}
