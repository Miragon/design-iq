/**
 * An agent's start request against the whole app, without a microphone or a
 * speech model (L44, L87):
 *
 *  - start_listening asks the person in Beluga's window, from the main
 *    process; "Don't start" leaves Beluga idle, writes no transcript file and
 *    tells the agent so
 *  - "Start listening" hands the start to the window, as a click would
 *  - a second Beluga on the same data folder quits at once, and the first one
 *    keeps running
 *
 * The question is Electron's native message box, which no test can click: the
 * test answers it in the main process, and records what it asked. The model
 * files are placeholders of the right size (sparse): enough for Beluga to call
 * the model downloaded, not enough to transcribe, so an accepted start ends in
 * the speech engine's error.
 *
 *     pnpm build && xvfb-run -a node test/e2e/agent-start.e2e.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { toolText } from "@designiq/mcp-kit/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { _electron } from "playwright";

import { downloads } from "../../src/core/models.ts";

const app = fileURLToPath(new URL("../..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "beluga-agent-start-"));
const models = join(work, "models");
const folder = join(work, "transcripts");
for (const d of downloads("parakeet-v3")) {
  const path = join(models, d.path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "");
  truncateSync(path, d.file.bytes); // sparse: the size Beluga checks, no bytes on disk
}

const freePort = await new Promise<number>((resolve) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});
const env = {
  ...process.env,
  BELUGA_MODELS_DIR: models,
  BELUGA_FOLDER: folder,
  BELUGA_AGENT_PORT: String(freePort),
  XDG_CONFIG_HOME: join(work, "config"),
};
const executablePath = createRequire(import.meta.url)("electron") as unknown as string;

function agentKey(dir: string): string {
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name === "agent-key") {
      return (JSON.parse(readFileSync(join(entry.parentPath, entry.name), "utf8")) as { key: string }).key;
    }
  }
  throw new Error("no agent key in Beluga's data folder");
}

const electron = await _electron.launch({ executablePath, args: [app], env, chromiumSandbox: true });
try {
  const page = await electron.firstWindow();
  await page.getByRole("button", { name: "Start listening" }).waitFor({ timeout: 30_000 });
  // the person's answer to the question in the main process, and what it asked
  await electron.evaluate(({ dialog }) => {
    const box = globalThis as unknown as { asked: unknown[]; answer: number };
    box.asked = [];
    box.answer = 1;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      box.asked.push(args.at(-1));
      return { response: box.answer, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  });
  const asked = () =>
    electron.evaluate(() => (globalThis as unknown as { asked: Array<Record<string, unknown>> }).asked);
  const answer = (response: number) =>
    electron.evaluate((_electron, r) => void ((globalThis as unknown as { answer: number }).answer = r), response);

  await page.getByText("Advanced").click();
  await page.getByLabel("Let an agent on this computer control Beluga").check();
  await page.getByText(`http://127.0.0.1:${freePort}/mcp`).waitFor({ timeout: 10_000 });
  const client = new Client({ name: "beluga-agent-start", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${freePort}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${agentKey(join(work, "config"))}` } },
    }),
  );
  const call = async (name: string) => toolText(await client.callTool({ name, arguments: {} }));

  // Don't start: nothing records, the agent hears why
  const declined = await call("start_listening");
  assert.equal(declined.isError, true);
  assert.match(declined.text, /did not start listening in Beluga's window/);
  const [question] = await asked();
  assert.equal(question?.message, "An agent asks Beluga to start listening.");
  assert.match(String(question?.detail), /everyone in the meeting has agreed to be transcribed/);
  assert.equal(question?.defaultId, 1, "Enter does not start");
  assert.equal(question?.cancelId, 1, "Escape does not start");
  assert.equal(JSON.parse((await call("get_status")).text).phase, "idle");
  assert.deepEqual(readdirSync(work).includes("transcripts") ? readdirSync(folder) : [], [], "no transcript file");
  assert.ok(await page.getByRole("button", { name: "Start listening" }).isVisible(), "the window stays idle");
  console.log("ok: an agent's start was refused in the window, nothing was recorded");

  // Start listening: the window starts, as a click does (and the placeholder model fails to load)
  await answer(0);
  const accepted = await call("start_listening");
  assert.equal((await asked()).length, 2);
  assert.doesNotMatch(accepted.text, /did not start listening in Beluga's window/);
  assert.equal(accepted.isError, true, "the placeholder model cannot transcribe");
  // the window carried the start out and shows how it ended, as after a click
  await page.getByText(accepted.text, { exact: true }).waitFor({ timeout: 10_000 });
  console.log(`ok: a confirmed start reached the window, which tried to start ("${accepted.text}")`);
  await client.close();

  // a second Beluga on the same data folder quits at once; the first one stays
  const second = spawn(executablePath, [app], { env, stdio: "ignore" });
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the second Beluga did not quit")), 20_000);
    second.once("exit", (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  assert.equal(code, 0);
  assert.ok(await page.getByRole("button", { name: "Start listening" }).isVisible(), "the first one runs on");
  console.log("ok: a second Beluga quit at once, the first one runs on");
} finally {
  await electron.close();
  rmSync(work, { recursive: true, force: true });
}
