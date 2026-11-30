/**
 * Launches a real VS Code (downloaded on first run) and runs a suite inside it.
 *
 *   node src/test/runTest.mts          src/test/e2e.ts against a running Live Host
 *                                      (apps/live-host: LIVE_AUTH=none pnpm start),
 *                                      with the Miragon BPMN Modeler installed
 *   node src/test/runTest.mts auth     src/test/e2e-auth.ts against a Live Host that
 *                                      signs people in, which it starts itself
 *                                      (auth-host.mts: ports 8650 to 8652, or
 *                                      DESIGNIQ_E2E_PORTS=<host>,<idp>,<github>)
 *
 * DESIGNIQ_E2E_HOST points the first suite at another host (default
 * http://localhost:8301); VSCODE_TEST_CACHE keeps the VS Code download elsewhere
 * than .vscode-test. On a machine without a display: xvfb-run -a.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from "@vscode/test-electron";

import { type AuthHost, startAuthHost } from "./auth-host.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const suite = process.argv[2] === "auth" ? "auth" : "sync";
const scratch = mkdtempSync(join(tmpdir(), "designiq-vscode-e2e-"));
const extensionsDir = join(scratch, "extensions");
const userDataDir = join(scratch, "user");

const vscodeExecutablePath = await downloadAndUnzipVSCode({
  version: "stable",
  ...(process.env.VSCODE_TEST_CACHE ? { cachePath: process.env.VSCODE_TEST_CACHE } : {}),
});

let host: AuthHost | undefined;
const env: Record<string, string> = {};
let serverUrl = process.env.DESIGNIQ_E2E_HOST ?? "http://localhost:8301";
try {
  if (suite === "auth") {
    const [hostPort = 8650, idp = 8651, github = 8652] = (process.env.DESIGNIQ_E2E_PORTS ?? "")
      .split(",")
      .filter(Boolean)
      .map(Number);
    host = await startAuthHost({ host: hostPort, idp, github });
    serverUrl = host.url;
    // "the browser": VS Code opens a URL externally through xdg-open, which this one only records
    const bin = join(scratch, "bin");
    const opened = join(scratch, "opened.txt");
    mkdirSync(bin);
    writeFileSync(join(bin, "xdg-open"), `#!/bin/sh\nprintf '%s\\n' "$1" >> "${opened}"\n`);
    chmodSync(join(bin, "xdg-open"), 0o755);
    process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;
    Object.assign(env, {
      DESIGNIQ_E2E_HOST: host.url,
      DESIGNIQ_E2E_CONTROL: host.control,
      DESIGNIQ_E2E_CONTENT: host.content,
      DESIGNIQ_E2E_OPENED: opened,
    });
  } else {
    // BPM_MODELER_VSIX=<path> installs a locally built modeler instead of the marketplace build.
    const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
    if (!cli) throw new Error("could not resolve the VS Code CLI path");
    const modeler = process.env.BPM_MODELER_VSIX ?? "miragon-gmbh.vs-code-bpmn-modeler";
    console.log(`installing Miragon BPMN Modeler into the test instance: ${modeler}`);
    const install = spawnSync(
      cli,
      [...cliArgs, "--extensions-dir", extensionsDir, "--install-extension", modeler, "--force"],
      { encoding: "utf8" },
    );
    console.log(install.stdout?.trim(), install.stderr?.trim() ?? "");
    // e2e.ts reads the file the Live Host serves in place: default to the monorepo
    // root (its contract file points at process-documentation/processes), overridable for any other checkout
    env.LIVE_HOST_CONTENT_DIR = process.env.LIVE_HOST_CONTENT_DIR ?? resolve(ROOT, "..", "..");
    env.DESIGNIQ_E2E_HOST = serverUrl;
  }
  // the extension's host, and its link back from the sign-in without VS Code's
  // "Allow an extension to open this URI?" (a person answers it once)
  mkdirSync(join(userDataDir, "User"), { recursive: true });
  writeFileSync(
    join(userDataDir, "User", "settings.json"),
    JSON.stringify({
      "designiq.serverUrl": serverUrl,
      "extensions.confirmedUriHandlerExtensionIds": ["miragon-gmbh.design-iq"],
    }),
  );

  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: ROOT,
    extensionTestsPath: join(ROOT, "out", suite === "auth" ? "test-e2e-auth.js" : "test-e2e.js"),
    extensionTestsEnv: env,
    launchArgs: [
      "--extensions-dir",
      extensionsDir,
      "--user-data-dir",
      userDataDir,
      "--disable-workspace-trust",
      "--skip-welcome",
    ],
  });
  console.log(`VS Code E2E (${suite}) finished OK`);
} finally {
  await host?.stop();
  rmSync(scratch, { recursive: true, force: true });
}
