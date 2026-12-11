/**
 * Where designIQ local keeps what lies outside a content repository
 * (src/domain/places.ts, docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 * the designIQ workspace in the home folder, refused where the home folder lies in a
 * folder OneDrive or iCloud Drive syncs or below Documents, Desktop or Downloads, and
 * the state file per platform, and the modelers' records beside it. The path flavour comes
 * in, so Linux checks Windows too.
 */
import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import { test } from "node:test";

import {
  caseInsensitive,
  defaultWorkspace,
  MODELERS_DIR_NAME,
  modelersDir,
  type PlacesInput,
  stateFile,
} from "../src/domain/places.ts";

const mac = (home: string, env: PlacesInput["env"] = {}): PlacesInput => ({
  platform: "darwin",
  home,
  env,
  path: posix,
});
const linux = (home: string, env: PlacesInput["env"] = {}): PlacesInput => ({
  platform: "linux",
  home,
  env,
  path: posix,
});
const windows = (home: string, env: PlacesInput["env"] = {}): PlacesInput => ({
  platform: "win32",
  home,
  env,
  path: win32,
});

test("the designIQ workspace is <home>/designIQ on every platform, on Windows below USERPROFILE", () => {
  assert.deepEqual(defaultWorkspace(mac("/Users/me")), { ok: true, path: "/Users/me/designIQ" });
  assert.deepEqual(defaultWorkspace(linux("/home/me")), { ok: true, path: "/home/me/designIQ" });
  assert.deepEqual(defaultWorkspace(windows("C:\\Users\\me")), { ok: true, path: "C:\\Users\\me\\designIQ" });
  assert.deepEqual(
    defaultWorkspace(windows("C:\\Users\\other", { USERPROFILE: "D:\\Profiles\\me" })),
    { ok: true, path: "D:\\Profiles\\me\\designIQ" },
    "on win32 USERPROFILE is the home folder",
  );
  assert.deepEqual(
    defaultWorkspace(windows("C:\\Users\\me", { USERPROFILE: "${user_config.x}" })),
    { ok: true, path: "C:\\Users\\me\\designIQ" },
    "an unsubstituted USERPROFILE counts as unset",
  );
  assert.deepEqual(
    defaultWorkspace(linux("/home/me", { USERPROFILE: "/elsewhere" })),
    { ok: true, path: "/home/me/designIQ" },
    "USERPROFILE is read on win32 only",
  );
  assert.deepEqual(
    defaultWorkspace(linux("/home/mydocuments")),
    { ok: true, path: "/home/mydocuments/designIQ" },
    "only a whole folder name counts",
  );
});

test("no workspace in a folder OneDrive or iCloud Drive syncs, or below Documents, Desktop or Downloads", () => {
  const refused = (input: PlacesInput, path: string, words: RegExp): void => {
    const ws = defaultWorkspace(input);
    assert.ok(!ws.ok, `${input.home}: refused`);
    assert.equal(ws.path, path, `${input.home}: the refusal names the workspace it would be`);
    assert.match(ws.reason, words, `${input.home}: ${ws.reason}`);
  };
  refused(
    windows("C:\\Users\\me\\OneDrive\\home"),
    "C:\\Users\\me\\OneDrive\\home\\designIQ",
    /^lies in C:\\Users\\me\\OneDrive, which OneDrive syncs/,
  );
  refused(
    windows("C:\\Users\\me\\OneDrive - Contoso"),
    "C:\\Users\\me\\OneDrive - Contoso\\designIQ",
    /OneDrive syncs/,
  );
  refused(windows("C:\\Users\\me\\iCloudDrive\\x"), "C:\\Users\\me\\iCloudDrive\\x\\designIQ", /iCloud Drive syncs/);
  refused(
    mac("/Users/me/Library/CloudStorage/OneDrive-Personal/home"),
    "/Users/me/Library/CloudStorage/OneDrive-Personal/home/designIQ",
    /^lies in \/Users\/me\/Library\/CloudStorage\/OneDrive-Personal, which OneDrive syncs/,
  );
  refused(
    mac("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/home"),
    "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/home/designIQ",
    /^lies in \/Users\/me\/Library\/Mobile Documents, which iCloud Drive syncs/,
  );
  refused(mac("/Users/me/Documents"), "/Users/me/Documents/designIQ", /^lies in \/Users\/me\/Documents, a folder/);
  refused(linux("/home/me/Downloads/sub"), "/home/me/Downloads/sub/designIQ", /^lies in \/home\/me\/Downloads/);
  refused(windows("C:\\Users\\me\\desktop"), "C:\\Users\\me\\desktop\\designIQ", /^lies in C:\\Users\\me\\desktop/);
});

test("the state file: Application Support on macOS, LOCALAPPDATA on Windows, XDG_STATE_HOME on Linux", () => {
  assert.equal(stateFile(mac("/Users/me")), "/Users/me/Library/Application Support/designIQ/state.json");
  assert.equal(stateFile(windows("C:\\Users\\me", { LOCALAPPDATA: "E:\\Local" })), "E:\\Local\\designIQ\\state.json");
  assert.equal(
    stateFile(windows("C:\\Users\\me")),
    "C:\\Users\\me\\AppData\\Local\\designIQ\\state.json",
    "without LOCALAPPDATA: <home>\\AppData\\Local",
  );
  assert.equal(
    stateFile(windows("C:\\Users\\other", { USERPROFILE: "D:\\Profiles\\me" })),
    "D:\\Profiles\\me\\AppData\\Local\\designIQ\\state.json",
  );
  assert.equal(stateFile(linux("/home/me")), "/home/me/.local/state/designiq/state.json");
  assert.equal(stateFile(linux("/home/me", { XDG_STATE_HOME: "/var/state/me" })), "/var/state/me/designiq/state.json");
  assert.equal(
    stateFile(linux("/home/me", { XDG_STATE_HOME: "relative/state" })),
    "/home/me/.local/state/designiq/state.json",
    "a relative XDG_STATE_HOME is ignored, as the XDG spec says",
  );
});

test("DESIGNIQ_STATE_DIR wins on every platform", () => {
  assert.equal(stateFile(mac("/Users/me", { DESIGNIQ_STATE_DIR: "/tmp/s" })), "/tmp/s/state.json");
  assert.equal(
    stateFile(linux("/home/me", { DESIGNIQ_STATE_DIR: "/tmp/s", XDG_STATE_HOME: "/x" })),
    "/tmp/s/state.json",
  );
  assert.equal(
    stateFile(windows("C:\\Users\\me", { DESIGNIQ_STATE_DIR: "C:\\Temp\\s", LOCALAPPDATA: "E:\\Local" })),
    "C:\\Temp\\s\\state.json",
  );
  assert.equal(
    stateFile(linux("/home/me", { DESIGNIQ_STATE_DIR: "  " })),
    "/home/me/.local/state/designiq/state.json",
    "a blank value counts as unset",
  );
});

test("modelersDir lies beside the state file", () => {
  assert.equal(MODELERS_DIR_NAME, "modelers");
  assert.equal(modelersDir(mac("/Users/me")), "/Users/me/Library/Application Support/designIQ/modelers");
  assert.equal(modelersDir(windows("C:\\Users\\me", { LOCALAPPDATA: "E:\\Local" })), "E:\\Local\\designIQ\\modelers");
  assert.equal(
    modelersDir(windows("C:\\Users\\me")),
    "C:\\Users\\me\\AppData\\Local\\designIQ\\modelers",
    "without LOCALAPPDATA: <home>\\AppData\\Local",
  );
  assert.equal(modelersDir(linux("/home/me")), "/home/me/.local/state/designiq/modelers");
  assert.equal(modelersDir(linux("/home/me", { XDG_STATE_HOME: "/var/state/me" })), "/var/state/me/designiq/modelers");
  assert.equal(
    modelersDir(linux("/home/me", { DESIGNIQ_STATE_DIR: "/tmp/s", XDG_STATE_HOME: "/x" })),
    "/tmp/s/modelers",
    "DESIGNIQ_STATE_DIR first",
  );
  assert.equal(
    modelersDir(windows("C:\\Users\\me", { DESIGNIQ_STATE_DIR: "C:\\Temp\\s", LOCALAPPDATA: "E:\\Local" })),
    "C:\\Temp\\s\\modelers",
  );
  assert.equal(
    modelersDir(mac("/Users/me", { DESIGNIQ_STATE_DIR: "relative/state" })),
    "/Users/me/Library/Application Support/designIQ/modelers",
    "a relative DESIGNIQ_STATE_DIR is ignored",
  );
  assert.equal(
    modelersDir(linux("/home/me", { XDG_STATE_HOME: "relative/state" })),
    "/home/me/.local/state/designiq/modelers",
    "a relative XDG_STATE_HOME is ignored",
  );
  for (const input of [mac("/Users/me"), windows("C:\\Users\\me"), linux("/home/me")]) {
    assert.equal(input.path.dirname(modelersDir(input)), input.path.dirname(stateFile(input)), input.platform);
  }
});

test("folder names compare without case on macOS and Windows", () => {
  assert.equal(caseInsensitive("darwin"), true);
  assert.equal(caseInsensitive("win32"), true);
  assert.equal(caseInsensitive("linux"), false);
});
