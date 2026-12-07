/**
 * import_model (src/application/import.ts, src/adapters/fs/import-source.ts,
 * docs/local-designiq-design.md#import): a model file from anywhere on disk into
 * the models folder, over the real file store and the real source adapter on temp
 * folders, and over stdio for what needs the server (the start answer, rule e).
 *
 * The source rules and their refusals (an absolute path, a folder, a file that is
 * no model, .xml with and without a target, a named pipe, a device, a socket,
 * UTF-16, bytes that are no UTF-8, the size cap, a file inside this repository's
 * own models folder, also through a link and in another letter case, a private
 * place: a hidden folder or file, ~/Library and AppData but the cloud drives a Mac
 * keeps there, by the path as given and by the path it leads to, a missing file
 * there answered as one there is), the target
 * rules (a free default name, the same text already there, -2 to -99, a model of
 * the notation with that name elsewhere, an explicit target that exists, names a
 * checkout on Windows cannot hold), a decision's test file renamed with it, lint
 * "warn" (a legacy file lands with its errors), a board its strict reader refuses.
 * It runs on Windows too (test:portable): the cases that need a named pipe, a
 * socket, a device or a link say why they do not run there.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import path, { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf } from "@designiq/content-core";

import { fsFolderProbe } from "../src/adapters/fs/folder-probe.ts";
import { fsImportSource } from "../src/adapters/fs/import-source.ts";
import { MAX_DOC_BYTES } from "../src/adapters/fs/store.ts";
import type { RepoContext } from "../src/application/context.ts";
import { importModel, type ImportRequest, type ImportResult } from "../src/application/import.ts";
import {
  candidateNames,
  cleanSource,
  decodeText,
  privatePlace,
  sourceExtensions,
  sourceType,
} from "../src/domain/import-rules.ts";
import { Refusal } from "../src/domain/refusal.ts";
import type { ImportSource } from "../src/ports/import-source.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";
import { homeDir, type Recorded, Session } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const WINDOWS = process.platform === "win32";
const NO_FIFO = WINDOWS ? "Windows has no named pipes, sockets or devices in the file system" : false;
const NO_LINKS = WINDOWS ? "a symbolic link on Windows needs a privilege the runner may not have" : false;
const REPO = path.resolve(import.meta.dirname, "../../..");
const example = (name: string): string => readFileSync(join(REPO, "process-documentation/processes", name), "utf8");

/** a source folder outside every repository, as ~/Downloads is */
function downloads(files: Record<string, string | Uint8Array> = {}): string {
  const dir = tempDir("designiq-downloads-");
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

/**
 * The source adapter, with every path it read; `afterInspect` runs right after the
 * look at a path, as another process on the computer could change it there.
 */
function source(
  options: { maxBytes?: number; caseInsensitive?: boolean } = {},
  afterInspect: (path: string) => void = () => {},
): ImportSource & { reads: string[] } {
  const real = fsImportSource(options);
  const reads: string[] = [];
  return {
    maxBytes: real.maxBytes,
    caseInsensitive: real.caseInsensitive,
    inspect: (p) => {
      const entry = real.inspect(p);
      afterInspect(p);
      return entry;
    },
    canonical: (p) => real.canonical(p),
    read: (p, id) => {
      reads.push(p);
      return real.read(p, id);
    },
    reads,
  };
}

/** `swap` once, right after the look at the path whose name is `name` */
function swapAfter(name: string, swap: () => void): (path: string) => void {
  let done = false;
  return (p) => {
    if (done || path.basename(p) !== name) return;
    done = true;
    swap();
  };
}

interface Importer {
  readonly ctx: RepoContext;
  readonly root: string;
  readonly src: ImportSource & { reads: string[] };
  readonly home: string;
  run(req: ImportRequest): Promise<ImportResult>;
  refused(req: ImportRequest): Promise<Refusal>;
}

function importer(root: string, src = source(), home = homeDir()): Importer {
  const ctx = contextFor(root);
  const run = (req: ImportRequest): Promise<ImportResult> =>
    importModel(ctx, { source: src, probe: fsFolderProbe, home }, req);
  return {
    ctx,
    root: ctx.repo.root,
    src,
    home,
    run,
    async refused(req) {
      try {
        await run(req);
      } catch (e) {
        if (e instanceof Refusal) return e;
        throw e;
      }
      assert.fail(`${JSON.stringify(Object.keys(req))}: not refused`);
    },
  };
}

const disk = (root: string, p: string): string => readFileSync(join(root, p), "utf8");
const files = (root: string, folder = "processes"): string[] => readdirSync(join(root, folder)).sort();

// ── the domain rules ─────────────────────────────────────────────────────────

test("a source's name: a notation's extension in any letter case, the longest first, .xml, nothing else", () => {
  assert.deepEqual(sourceType("Order.BPMN"), { kind: "model", notation: "bpmn", ext: ".bpmn", stem: "Order" });
  assert.deepEqual(sourceType("shop.cm.json"), {
    kind: "model",
    notation: "context-map",
    ext: ".cm.json",
    stem: "shop",
  });
  assert.deepEqual(sourceType("tea.WMAP"), { kind: "model", notation: "wardley", ext: ".wmap", stem: "tea" });
  assert.deepEqual(sourceType("export.XML"), { kind: "xml", stem: "export" });
  for (const name of [
    "notes.txt",
    "id_ed25519",
    ".designiq-widget-key",
    "state.json",
    "x.tests.yaml",
    ".bpmn",
    "a.json",
  ]) {
    assert.deepEqual(sourceType(name), { kind: "other" }, name);
  }
  assert.equal(candidateNames("order", ".bpmn").length, 99, "the name, then -2 to -99");
  assert.equal(candidateNames("order", ".bpmn")[1], "order-2.bpmn");
  assert.equal(candidateNames("order", ".bpmn").at(-1), "order-99.bpmn");
});

test("a pasted source path: quotes go, ~ and %USERPROFILE% are the home folder, a Windows path is absolute there", () => {
  assert.deepEqual(cleanSource(' "~/Downloads/a b.bpmn" ', "/home/me", path.posix), {
    path: "/home/me/Downloads/a b.bpmn",
    absolute: true,
  });
  assert.deepEqual(cleanSource("'/tmp/x/../order.bpmn'", "/home/me", path.posix), {
    path: "/tmp/order.bpmn",
    absolute: true,
  });
  assert.deepEqual(cleanSource("order.bpmn", "/home/me", path.posix), { path: "order.bpmn", absolute: false });
  // Explorer's "Copy as path" puts double quotes around it
  assert.deepEqual(cleanSource('"C:\\Users\\me\\Downloads\\Order.bpmn"', "C:\\Users\\me", path.win32), {
    path: "C:\\Users\\me\\Downloads\\Order.bpmn",
    absolute: true,
  });
  assert.deepEqual(cleanSource("%USERPROFILE%\\Downloads\\Order.bpmn", "C:\\Users\\me", path.win32), {
    path: "C:\\Users\\me\\Downloads\\Order.bpmn",
    absolute: true,
  });
  assert.equal(cleanSource("C:\\Users\\me\\Order.bpmn", "/home/me", path.posix).absolute, false, "not on POSIX");
});

test("a private place: a hidden folder or file anywhere on the path, Library or AppData below the home folder in any letter case, not the cloud drives a Mac keeps there", () => {
  const posix = (p: string, homes = ["/home/me"], caseless = false): unknown =>
    privatePlace(p, homes, caseless, path.posix);
  const win = (p: string): unknown => privatePlace(p, ["C:\\Users\\me"], true, path.win32);
  const folder = (segment: string): unknown => ({ segment, hidden: "folder" });
  assert.deepEqual(posix("/home/me/.claude/CLAUDE.md"), folder(".claude"));
  assert.deepEqual(posix("/home/me/.ssh/x.bpmn"), folder(".ssh"));
  assert.deepEqual(posix("/home/me/.config/designiq/models/a.bpmn"), folder(".config"), "the outermost one");
  assert.deepEqual(posix("/home/me/notes/.drafts/a.md"), folder(".drafts"), "deep down");
  // the source's own name: a file or a folder, which the path alone does not tell
  assert.deepEqual(posix("/home/me/.notes.md"), { segment: ".notes.md", hidden: "name" });
  assert.deepEqual(posix("/home/me/.config"), { segment: ".config", hidden: "name" });
  assert.deepEqual(posix("/srv/share/.git/a.bpmn"), folder(".git"), "outside the home folder too");
  for (const name of ["Library", "library", "LIBRARY"]) {
    assert.deepEqual(posix(`/home/me/${name}/Preferences/x.bpmn`), { place: "Library" }, name);
  }
  for (const name of ["AppData", "appdata", "APPDATA"]) {
    assert.deepEqual(posix(`/home/me/${name}/Roaming/x.bpmn`), { place: "AppData" }, `${name}, on every platform`);
  }
  assert.deepEqual(win("C:\\Users\\me\\AppData\\Local\\Temp\\x.bpmn"), { place: "AppData" });
  assert.deepEqual(win("c:\\users\\ME\\APPDATA\\x.bpmn"), { place: "AppData" }, "the home folder in another case");
  assert.deepEqual(win("C:\\Users\\me\\.ssh\\x.bpmn"), folder(".ssh"));
  assert.equal(win("C:\\Users\\me\\Downloads\\x.bpmn"), undefined);
  // the spellings Windows reads as the same folder: the device paths, an admin share, a share of the home folder's
  // folders, a name's trailing dots and spaces
  for (const p of [
    "\\\\?\\C:\\Users\\me\\AppData\\Roaming\\x.md",
    "\\\\.\\C:\\Users\\me\\AppData\\Roaming\\x.md",
    "\\\\localhost\\C$\\Users\\me\\AppData\\Roaming\\x.md",
    "\\\\127.0.0.1\\c$\\users\\me\\appdata\\x.md",
    "\\\\?\\UNC\\localhost\\C$\\Users\\me\\AppData\\x.md",
    "\\\\localhost\\Users\\me\\AppData\\Roaming\\x.md",
    "\\\\desktop-1\\me\\AppData\\Roaming\\x.md",
    "C:\\Users\\me\\AppData.\\Roaming\\x.bpmn",
    "C:\\Users\\me\\AppData . \\Roaming\\x.bpmn",
    "C:\\Users\\me.\\AppData\\Roaming\\x.bpmn",
  ]) {
    assert.deepEqual(win(p), { place: "AppData" }, p);
  }
  assert.deepEqual(win("\\\\?\\C:\\Users\\me\\.ssh\\x.bpmn"), folder(".ssh"), "a hidden folder in any spelling");
  for (const p of [
    "\\\\localhost\\C$\\Users\\me\\Downloads\\x.bpmn",
    "\\\\?\\C:\\Users\\me\\Downloads\\x.bpmn",
    "\\\\nas\\team\\models\\AppData\\x.bpmn",
    "\\\\localhost\\D$\\Users\\me\\AppData\\x.bpmn",
    "\\\\localhost\\Users\\you\\AppData\\x.bpmn",
    "\\\\localhost\\Users\\me\\AppData",
  ]) {
    assert.equal(win(p), undefined, p);
  }
  // a short name (APPDAT~1) only the disk knows: the real path the look finds is asked (importModel)
  assert.equal(win("C:\\Users\\me\\APPDAT~1\\Roaming\\x.bpmn"), undefined, "a short name, by the path alone");
  assert.equal(posix("/home/me/Library./x.bpmn"), undefined, "on POSIX, a trailing dot is part of a name");
  // the cloud drives a Mac keeps in Library: iCloud Drive and the File Provider's (OneDrive, Dropbox, ...)
  const mac = (p: string): unknown => privatePlace(p, ["/Users/me"], true, path.posix);
  assert.equal(mac("/Users/me/Library/Mobile Documents/com~apple~CloudDocs/order.bpmn"), undefined, "iCloud Drive");
  assert.equal(mac("/Users/me/Library/CloudStorage/OneDrive-Personal/Models/order.bpmn"), undefined, "OneDrive");
  assert.equal(mac("/Users/me/library/cloudstorage/Dropbox/order.bpmn"), undefined, "in any letter case");
  // an app's folder in iCloud Drive (Obsidian, Pages, ...) is its container's Documents folder, which Finder shows there
  const vault = "/Users/me/Library/Mobile Documents/iCloud~md~obsidian/Documents";
  assert.equal(mac(`${vault}/vault/note.md`), undefined, "Obsidian's folder in iCloud Drive");
  assert.equal(mac("/Users/me/Library/Mobile Documents/com~apple~Pages/Documents/order.bpmn"), undefined, "Pages'");
  assert.equal(mac("/Users/me/library/mobile documents/ICLOUD~MD~OBSIDIAN/documents/n.md"), undefined, "any case");
  assert.deepEqual(mac(`${vault}/vault/.obsidian/x.md`), folder(".obsidian"), "a hidden folder in it still is");
  assert.deepEqual(mac("/Users/me/Library/Mobile Documents/iCloud~md~obsidian/n.md"), { place: "Library" }, "an app's");
  assert.deepEqual(
    mac("/Users/me/Library/Mobile Documents/iCloud~md~obsidian/Library/n.md"),
    { place: "Library" },
    "the rest of an app's container, which Finder does not show",
  );
  assert.deepEqual(mac("/Users/me/Library/Mobile Documents/order.bpmn"), { place: "Library" });
  assert.deepEqual(mac("/Users/me/Library/Mobile Documents/Documents/order.bpmn"), { place: "Library" }, "no app");
  assert.deepEqual(mac("/Users/me/Library/CloudStorage/Dropbox/.dropbox.cache/a.bpmn"), folder(".dropbox.cache"));
  assert.deepEqual(mac("/users/ME/library/x.bpmn"), { place: "Library" }, "a home folder spelled in another case");
  assert.equal(posix("/users/ME/library/x.bpmn", ["/Users/me"]), undefined, "where letter case counts, another folder");
  // nothing private
  for (const p of [
    "/home/me/Downloads/order.bpmn",
    "/home/me/Documents/Library/order.bpmn",
    "/home/me/AppData",
    "/Library/order.bpmn",
    "/home/me/my.notes/order.v2.bpmn",
    // names an object has of its own
    "/home/me/constructor/order.bpmn",
    "/home/me/__proto__/order.bpmn",
    "/home/me/toString/order.bpmn",
  ]) {
    assert.equal(posix(p), undefined, p);
  }
  // the home folder by its real path as well as as given (macOS: /var is /private/var)
  assert.deepEqual(posix("/private/var/h/Library/x.bpmn", ["/var/h", "/private/var/h"]), { place: "Library" });
  assert.equal(posix("/x/Library/a.bpmn", [""]), undefined, "no home folder");
});

test("a source's bytes: UTF-8 (its byte order mark kept), never UTF-16 or bytes that are no UTF-8", () => {
  assert.deepEqual(decodeText(Buffer.from("\uFEFF<a/>", "utf8")), { ok: true, text: "\uFEFF<a/>" });
  assert.deepEqual(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<a/>", "utf16le")])), {
    ok: false,
    reason: "utf16",
  });
  assert.deepEqual(decodeText(Buffer.from([0xfe, 0xff, 0, 0x3c])), { ok: false, reason: "utf16" });
  assert.deepEqual(decodeText(Buffer.from("<a/>", "utf16le")), { ok: false, reason: "nul" }, "UTF-16 without a mark");
  assert.deepEqual(decodeText(Buffer.from([0x3c, 0xc3, 0x28, 0x3e])), { ok: false, reason: "not-utf8" });
});

// ── a file comes in ──────────────────────────────────────────────────────────

test("a BPMN file from another folder lands in the models folder under its name, byte for byte, then is already imported", async () => {
  const text = `\uFEFF${bpmnProcess("order", "Order")}`.replace(/\n/g, "\r\n");
  const dl = downloads({ "order.bpmn": text });
  const im = importer(makeRepo());
  const out = await im.run({ source: join(dl, "order.bpmn") });
  assert.equal(out.path, "processes/order.bpmn");
  assert.equal(out.notation, "bpmn");
  assert.equal(out.root, im.root);
  assert.equal(out.repo, im.ctx.id);
  assert.equal(out.source, join(dl, "order.bpmn"));
  assert.equal(out.alreadyImported, false);
  assert.equal(out.renamed, false);
  assert.equal(out.taken, undefined);
  assert.equal(out.errors, 0);
  assert.equal(out.otherRepo, undefined);
  assert.ok(readFileSync(join(im.root, out.path)).equals(readFileSync(join(dl, "order.bpmn"))), "the same bytes");

  const again = await im.run({ source: join(dl, "order.bpmn") });
  assert.equal(again.alreadyImported, true, "the same file again");
  assert.equal(again.path, "processes/order.bpmn");
  assert.equal(again.errors, 0);
  assert.deepEqual(files(im.root), ["order.bpmn"], "nothing more was written");
});

test("~ in the source is the home folder, quotes around a pasted path go, and the extension takes the registry's spelling", async () => {
  const home = homeDir();
  mkdirSync(join(home, "Downloads"));
  writeFileSync(join(home, "Downloads", "Order Intake.BPMN"), bpmnProcess("intake", "Intake"));
  const im = importer(makeRepo(), source(), home);
  const out = await im.run({ source: ` "~/Downloads/Order Intake.BPMN" ` });
  assert.equal(out.path, "processes/Order Intake.bpmn");
  assert.equal(out.renamed, true, "the extension in the registry's spelling");
  assert.equal(out.source, join(home, "Downloads", "Order Intake.BPMN"));
});

test("a taken name gets -2, -3, ...: a different file there, a model of the notation with that name elsewhere, a test file a decision would bring", async () => {
  const dl = downloads({
    "order.bpmn": bpmnProcess("order", "Order"),
    "tea.wmap": "title Tea\ncomponent Tea [0.5, 0.5]\n",
    "credit.dmn": example("credit-limit-check.dmn"),
    "credit.tests.yaml": example("credit-limit-check.tests.yaml"),
  });
  const root = makeRepo({
    "processes/order.bpmn": bpmnProcess("other", "Another order"),
    "processes/order-2.bpmn": bpmnProcess("third", "A third order"),
    // the same stem under the notation's other extension, in a subfolder
    "processes/maps/tea.owm": "title Old tea\ncomponent Cup [0.4, 0.4]\n",
    // the same stem under another notation's extension: no clash
    "processes/order.storm": "title Order flow\nevent Order Placed [10, 10]\n",
    // a test file without its decision: a decision named credit would bring its own there
    "processes/credit.tests.yaml": "decision: credit\ncases: []\n",
  });
  const im = importer(root);
  const order = await im.run({ source: join(dl, "order.bpmn") });
  assert.equal(order.path, "processes/order-3.bpmn");
  assert.equal(order.taken, "processes/order.bpmn");
  assert.equal(order.renamed, true);
  const tea = await im.run({ source: join(dl, "tea.wmap") });
  assert.equal(tea.path, "processes/tea-2.wmap", "a Wardley map named tea is in processes/maps already");
  const credit = await im.run({ source: join(dl, "credit.dmn") });
  assert.equal(credit.path, "processes/credit-2.dmn", "the test file credit.tests.yaml is there already");
  assert.deepEqual(credit.tests, { source: join(dl, "credit.tests.yaml"), path: "processes/credit-2.tests.yaml" });
  assert.equal(disk(im.root, "processes/credit-2.tests.yaml"), readFileSync(join(dl, "credit.tests.yaml"), "utf8"));
  assert.equal(disk(im.root, "processes/order.bpmn"), bpmnProcess("other", "Another order"), "nothing replaced");
  const again = await im.run({ source: join(dl, "order.bpmn") });
  assert.equal(again.alreadyImported, true, "the same file again finds its renamed copy");
  assert.equal(again.path, "processes/order-3.bpmn");
});

test("a refusal's facts state what its message names: the target, the board's findings, the extensions, the notations", async () => {
  const dl = downloads({
    "wall.board": "this is no board\n",
    "export.xml": bpmnProcess(),
    "notes.txt": "x",
    "order.bpmn": bpmnProcess(),
  });
  const im = importer(makeRepo());
  const source = (name: string): string => join(dl, name);
  const board = await im.refused({ source: source("wall.board") });
  assert.equal(board.code, "content/invalid-model");
  assert.equal(board.facts?.source, source("wall.board"));
  assert.equal(board.facts?.path, "processes/wall.board");
  const findings = board.facts?.diagnostics as string[];
  assert.ok(findings.length > 0 && findings.every((d) => board.message.includes(`- ${d}`)), "the findings it lists");
  const xml = await im.refused({ source: source("export.xml"), path: "processes/x.owm" });
  assert.equal(xml.code, "import/xml-target");
  assert.equal(xml.facts?.pathNotation, "wardley");
  assert.deepEqual(xml.facts?.notations, ["bpmn", "dmn"]);
  const notes = await im.refused({ source: source("notes.txt") });
  assert.deepEqual(notes.facts?.extensions, sourceExtensions());
  const txt = await im.refused({ source: source("order.bpmn"), path: "processes/x.txt" });
  assert.equal(txt.code, "path/not-a-model");
  assert.deepEqual(txt.facts?.extensions, sourceExtensions().slice(0, -1));
  const mismatch = await im.refused({ source: source("order.bpmn"), path: "processes/x.storm" });
  assert.equal(mismatch.facts?.ext, ".bpmn");
  for (const target of ["elsewhere/order.bpmn", "processes/con.bpmn"]) {
    const gated = await im.refused({ source: source("order.bpmn"), path: target });
    assert.equal(gated.facts?.source, source("order.bpmn"), target);
    assert.equal(gated.facts?.path, target, target);
  }
});

test("the same file imported twice at once (a client's retry): one copy, and the other answer is already imported", async () => {
  const dl = downloads({ "order.bpmn": bpmnProcess("order", "Order") });
  const im = importer(makeRepo());
  const both = await Promise.all([1, 2].map(() => im.run({ source: join(dl, "order.bpmn") })));
  assert.deepEqual(
    both.map((r) => r.path),
    ["processes/order.bpmn", "processes/order.bpmn"],
  );
  assert.deepEqual(both.map((r) => r.alreadyImported).sort(), [false, true]);
  assert.deepEqual(files(im.root), ["order.bpmn"]);
});

test(
  "a default name a link that leads nowhere holds is taken: the next free name, never a refusal",
  { skip: NO_LINKS },
  async () => {
    const dl = downloads({ "order.bpmn": bpmnProcess("order", "Order") });
    const root = makeRepo();
    symlinkSync(join(root, "processes", "gone.bpmn"), join(root, "processes", "order.bpmn"));
    const im = importer(root);
    const out = await im.run({ source: join(dl, "order.bpmn") });
    assert.equal(out.path, "processes/order-2.bpmn");
    assert.equal(out.taken, "processes/order.bpmn");
  },
);

test("all of -2 to -99 taken: refused, and an explicit path is the way out", async () => {
  const taken: Record<string, string> = {};
  for (const name of candidateNames("order", ".bpmn")) taken[`processes/${name}`] = bpmnProcess("p", name);
  const dl = downloads({ "order.bpmn": bpmnProcess("order", "Order") });
  const im = importer(makeRepo(taken));
  const refused = await im.refused({ source: join(dl, "order.bpmn") });
  assert.equal(refused.code, "import/no-free-name");
  assert.match(refused.message, /Pass `path`/);
  assert.equal(refused.facts?.path, "processes/order.bpmn", "the name it names");
  assert.deepEqual(refused.facts?.suffixes, { from: 2, to: 99 }, "and the suffixes it tried");
  const out = await im.run({ source: join(dl, "order.bpmn"), path: "processes/intake/order-new.bpmn" });
  assert.equal(out.path, "processes/intake/order-new.bpmn");
});

test("an explicit target: gated as create_model's, never over a file, never a second model of the notation's name", async () => {
  const dl = downloads({ "order.bpmn": bpmnProcess("order", "Order") });
  const root = makeRepo({
    "processes/taken.bpmn": bpmnProcess("taken", "Taken"),
    "processes/sub/dup.bpmn": bpmnProcess(),
  });
  const im = importer(root);
  const src = join(dl, "order.bpmn");
  const exists = await im.refused({ source: src, path: "processes/taken.bpmn" });
  assert.equal(exists.code, "path/exists");
  assert.equal(exists.facts?.sameText, false);
  assert.equal(disk(im.root, "processes/taken.bpmn"), bpmnProcess("taken", "Taken"), "not replaced");
  assert.equal((await im.refused({ source: src, path: "elsewhere/order.bpmn" })).code, "path/outside-models");
  assert.equal((await im.refused({ source: src, path: "processes/con.bpmn" })).code, "path/not-portable");
  assert.equal((await im.refused({ source: src, path: "processes/a:b.bpmn" })).code, "path/not-portable");
  assert.equal((await im.refused({ source: src, path: "processes/dup.bpmn" })).code, "import/same-name");
  assert.equal((await im.refused({ source: src, path: "processes/order.owm" })).code, "import/notation-mismatch");
  assert.equal((await im.refused({ source: src, path: "processes/order.txt" })).code, "path/not-a-model");
  const out = await im.run({ source: src, path: "processes/intake.bpmn" });
  assert.equal(out.path, "processes/intake.bpmn");
  assert.equal(out.renamed, true);
  const same = await im.refused({ source: src, path: "processes/intake.bpmn" });
  assert.equal(same.code, "path/exists");
  assert.equal(same.facts?.sameText, true, "it says the same text is there");
  assert.match(same.message, /it was imported before/);
});

test("a target name Windows cannot hold is refused as such, and a Windows absolute path as absolute", async () => {
  const dl = downloads({ "order.bpmn": bpmnProcess("order", "Order") });
  const im = importer(makeRepo());
  const src = join(dl, "order.bpmn");
  for (const path of ["processes/a:b.bpmn", "processes/con.bpmn", "processes/x./order.bpmn"]) {
    const refused = await im.refused({ source: src, path });
    assert.equal(refused.code, "path/not-portable", path);
    assert.equal(refused.facts?.path, path, "the target, in its facts");
    assert.equal(refused.facts?.source, src, "and the source");
    assert.doesNotMatch(refused.message, /comes from the source file/, "the caller named it");
  }
  assert.equal((await im.refused({ source: src, path: "C:/models/order.bpmn" })).code, "path/absolute");
  assert.deepEqual(files(im.root), [], "nothing written");
});

test(
  "the look at a target checks its name before the disk: Windows reads a:b.bpmn as a file on drive A:, con.bpmn as a device",
  { skip: WINDOWS ? "Windows cannot hold such a file, so no repository has one there" : false },
  async () => {
    // made on Linux or macOS, where the names are files: the look must not find them
    const text = bpmnProcess("order", "Order");
    const dl = downloads({ "order.bpmn": text, "aux.bpmn": text });
    const root = makeRepo({ "processes/a:b.bpmn": text, "processes/con.bpmn": text, "processes/aux.bpmn": text });
    const im = importer(root);
    for (const path of ["processes/a:b.bpmn", "processes/con.bpmn"]) {
      const refused = await im.refused({ source: join(dl, "order.bpmn"), path });
      assert.equal(refused.code, "path/not-portable", `${path}: the name, not what lies there`);
      assert.equal(refused.facts?.sameText, undefined, path);
    }
    const aux = await im.refused({ source: join(dl, "aux.bpmn") });
    assert.equal(aux.code, "path/not-portable", "a default name: not already imported");
    assert.match(aux.message, /pass `path` with a name Windows can hold/);
    // an existing file of such a name is read as before
    assert.equal(await im.ctx.store.version(im.ctx.repo, "processes/a:b.bpmn"), baseVersionOf(text));
    await assert.rejects(im.ctx.store.version(im.ctx.repo, "processes/a:b.bpmn", { create: true }), {
      code: "path/not-portable",
    });
  },
);

test(
  "a source name a checkout on Windows cannot hold: refused, with the way out (`path`)",
  { skip: WINDOWS ? "Windows cannot hold such a file, so no source has such a name there" : false },
  async () => {
    const im = importer(makeRepo());
    const dl = downloads({ "Order: v2.bpmn": bpmnProcess(), "aux.bpmn": bpmnProcess() });
    const colon = await im.refused({ source: join(dl, "Order: v2.bpmn") });
    assert.equal(colon.code, "path/not-portable");
    assert.match(colon.message, /pass `path` with a name Windows can hold/);
    const device = await im.refused({ source: join(dl, "aux.bpmn") });
    assert.equal(device.code, "path/not-portable", "a device name");
    assert.equal(device.facts?.path, "processes/aux.bpmn", "the default target it refused, in its facts");
    assert.equal(device.facts?.source, join(dl, "aux.bpmn"));
    assert.deepEqual(files(im.root), [], "nothing written");
    const out = await im.run({ source: join(dl, "aux.bpmn"), path: "processes/auxiliary.bpmn" });
    assert.equal(out.path, "processes/auxiliary.bpmn");
  },
);

// ── what a source may be ─────────────────────────────────────────────────────

test("a source is an absolute path to something there; a folder is refused with a pointer to use_folder", async () => {
  const im = importer(makeRepo());
  const relative = await im.refused({ source: "order.bpmn" });
  assert.equal(relative.code, "import/not-absolute");
  assert.match(relative.message, /Copy … as Pathname/, "how to copy a path on a Mac");
  assert.match(relative.message, /Copy as path/, "and on Windows");
  assert.equal((await im.refused({ source: "" })).code, "import/not-absolute");
  const dl = downloads();
  assert.equal((await im.refused({ source: join(dl, "gone.bpmn") })).code, "import/not-found");
  mkdirSync(join(dl, "models"));
  mkdirSync(join(dl, "looks-like.bpmn"));
  for (const folder of ["models", "looks-like.bpmn"]) {
    const refused = await im.refused({ source: join(dl, folder) });
    assert.equal(refused.code, "import/folder", folder);
    assert.match(refused.message, /call use_folder/, folder);
  }
  assert.deepEqual(im.src.reads, [], "nothing was read");
});

test("a file that is no model is refused unread, even with a target path: a key, a document, designIQ's own files", async () => {
  const secret = canary();
  const dl = downloads({
    "notes.txt": secret,
    id_ed25519: secret,
    ".designiq-widget-key": secret,
    "state.json": JSON.stringify({ folders: [secret] }),
    "order.tests.yaml": secret,
  });
  const im = importer(makeRepo());
  for (const name of ["notes.txt", "id_ed25519", ".designiq-widget-key", "state.json", "order.tests.yaml"]) {
    for (const target of [undefined, "processes/x.bpmn", "processes/x.md"]) {
      const refused = await im.refused({ source: join(dl, name), ...(target ? { path: target } : {}) });
      // a hidden file is refused for its place before its name is looked at
      const code = name.startsWith(".") ? "import/private-place" : "import/not-a-model";
      assert.equal(refused.code, code, `${name} → ${target ?? "default"}`);
      assert.ok(!JSON.stringify([refused.message, refused.facts]).includes(secret), `${name}: no text in the refusal`);
    }
  }
  assert.deepEqual(im.src.reads, [], "no such file was read");
  assert.deepEqual(files(im.root), [], "nothing written");
});

test("a link with a model's name to a file that is none is refused unread", { skip: NO_LINKS }, async () => {
  const dl = downloads({ "secret.txt": canary() });
  symlinkSync(join(dl, "secret.txt"), join(dl, "harmless.bpmn"));
  const im = importer(makeRepo());
  assert.equal((await im.refused({ source: join(dl, "harmless.bpmn") })).code, "import/not-a-model");
  assert.deepEqual(im.src.reads, []);
});

/** what a secret file holds, and whether a result or the models folder carries it */
function secretFile(): { text: string; seen: (root: string, ...results: unknown[]) => boolean } {
  const secret = canary();
  return {
    text: `AWS_SECRET_ACCESS_KEY=${secret}\n`,
    seen: (root, ...results) =>
      JSON.stringify(results).includes(secret) ||
      readdirSync(join(root, "processes"), { recursive: true, encoding: "utf8" }).some((f) => {
        try {
          return readFileSync(join(root, "processes", f), "utf8").includes(secret);
        } catch {
          return false; // a folder
        }
      }),
  };
}

test("a file renamed over the source after it was checked is refused: the read is of the file that was checked", async () => {
  const secret = secretFile();
  const dl = downloads({ "order.bpmn": bpmnProcess(), "secret.txt": secret.text });
  const swap = swapAfter("order.bpmn", () => renameSync(join(dl, "secret.txt"), join(dl, "order.bpmn")));
  const im = importer(makeRepo(), source({}, swap));
  const refused = await im.refused({ source: join(dl, "order.bpmn") });
  assert.equal(refused.code, "import/changed");
  assert.equal(refused.facts?.source, join(dl, "order.bpmn"));
  assert.match(refused.message, /import it again/i);
  assert.deepEqual(files(im.root), [], "nothing written");
  assert.equal(secret.seen(im.root, refused.message, refused.facts), false);
});

test(
  "a link re-pointed after it was checked is refused: a link named .bpmn never reads the file it leads to later",
  { skip: NO_LINKS },
  async () => {
    const secret = secretFile();
    const dl = downloads({ "real.bpmn": bpmnProcess(), "secret.txt": secret.text });
    const link = join(dl, "order.bpmn");
    symlinkSync(join(dl, "real.bpmn"), link);
    const swap = swapAfter("order.bpmn", () => {
      unlinkSync(link);
      symlinkSync(join(dl, "secret.txt"), link);
    });
    const im = importer(makeRepo(), source({}, swap));
    const refused = await im.refused({ source: link });
    assert.equal(refused.code, "import/changed");
    assert.deepEqual(files(im.root), [], "nothing written");
    assert.equal(secret.seen(im.root, refused.message, refused.facts), false);
  },
);

test("a decision's test file renamed over after it was checked refuses the import, with the way out", async () => {
  const secret = secretFile();
  const dl = downloads({
    "credit.dmn": example("credit-limit-check.dmn"),
    "credit.tests.yaml": example("credit-limit-check.tests.yaml"),
    "secret.txt": secret.text,
  });
  const swap = swapAfter("credit.tests.yaml", () => renameSync(join(dl, "secret.txt"), join(dl, "credit.tests.yaml")));
  const im = importer(makeRepo(), source({}, swap));
  const refused = await im.refused({ source: join(dl, "credit.dmn") });
  assert.equal(refused.code, "import/changed");
  assert.match(refused.message, /withTests: false/);
  assert.deepEqual(files(im.root), [], "nothing written");
  assert.equal(secret.seen(im.root, refused.message, refused.facts), false);
});

test(".xml: refused without a target path, landed with a .bpmn or .dmn one, refused with another notation's", async () => {
  const dl = downloads({
    "export.xml": bpmnProcess("exported", "Exported"),
    "rules.XML": example("credit-limit-check.dmn"),
  });
  const im = importer(makeRepo());
  const bare = await im.refused({ source: join(dl, "export.xml") });
  assert.equal(bare.code, "import/xml-needs-path");
  assert.match(bare.message, /\.bpmn/);
  assert.equal(
    (await im.refused({ source: join(dl, "export.xml"), path: "processes/x.owm" })).code,
    "import/xml-target",
  );
  assert.deepEqual(im.src.reads, [], "nothing read before the target was clear");
  const bpmn = await im.run({ source: join(dl, "export.xml"), path: "processes/exported.bpmn" });
  assert.equal(bpmn.notation, "bpmn");
  assert.equal(bpmn.errors, 0);
  const dmn = await im.run({ source: join(dl, "rules.XML"), path: "processes/rules.dmn" });
  assert.equal(dmn.notation, "dmn");
  assert.equal(dmn.tests, undefined, "no rules.tests.yaml beside it");
});

test(
  "a named pipe, a socket and a device are refused unread; the read itself never waits for a writer",
  { skip: NO_FIFO },
  async () => {
    const dl = downloads();
    const fifo = join(dl, "pipe.bpmn");
    const made = spawnSync("mkfifo", [fifo]);
    assert.equal(made.status, 0, "mkfifo");
    const socketPath = join(dl, "sock.bpmn");
    const server = createServer();
    await new Promise<void>((done) => server.listen(socketPath, done));
    try {
      const im = importer(makeRepo());
      for (const [name, kind] of [
        ["pipe.bpmn", "fifo"],
        ["sock.bpmn", "socket"],
      ] as const) {
        const refused = await im.refused({ source: join(dl, name) });
        assert.equal(refused.code, "import/not-a-file", name);
        assert.equal(refused.facts?.kind, kind, name);
      }
      assert.deepEqual(im.src.reads, [], "refused before any open");
      // a path swapped for a pipe after the stat: the open does not wait, the open descriptor's stat refuses it
      const started = Date.now();
      const read = fsImportSource().read(fifo, "0:0");
      assert.deepEqual(read, { ok: false, reason: "not-a-file", kind: "fifo" });
      assert.ok(Date.now() - started < 2000, "the read did not wait for a writer");
      // a device: told by the stat, and by the open descriptor's stat (a link named .bpmn to one is no model file)
      const zero = fsImportSource().inspect("/dev/zero");
      assert.ok(zero.found);
      assert.deepEqual([zero.kind, zero.real, zero.size], ["device", "/dev/zero", 0]);
      assert.deepEqual(fsImportSource().read("/dev/zero", zero.id), {
        ok: false,
        reason: "not-a-file",
        kind: "device",
      });
    } finally {
      server.close();
    }
  },
);

test("UTF-16 is refused with 'save it as UTF-8', bytes that are no UTF-8 too; neither is echoed", async () => {
  const secret = canary();
  const xml = bpmnProcess("p", secret);
  const dl = downloads({
    "bom.bpmn": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]),
    "plain16.bpmn": Buffer.from(xml, "utf16le"),
    "latin1.bpmn": Buffer.from(xml.replace("Order", "Größe"), "latin1"),
  });
  const im = importer(makeRepo());
  const bom = await im.refused({ source: join(dl, "bom.bpmn") });
  assert.equal(bom.code, "import/utf16");
  assert.match(bom.message, /save it as UTF-8/);
  const plain = await im.refused({ source: join(dl, "plain16.bpmn") });
  assert.equal(plain.code, "import/not-utf8");
  assert.match(plain.message, /UTF-16/);
  const latin = await im.refused({ source: join(dl, "latin1.bpmn") });
  assert.equal(latin.code, "import/not-utf8");
  assert.match(latin.message, /save it as UTF-8/);
  for (const r of [bom, plain, latin]) assert.ok(!JSON.stringify([r.message, r.facts]).includes(secret));
  assert.deepEqual(files(im.root), []);
});

test("the size cap: MAX_DOC_BYTES, the save path's own; a larger file is refused before it is read", async () => {
  assert.equal(fsImportSource().maxBytes, MAX_DOC_BYTES);
  const dl = downloads();
  const big = join(dl, "big.md");
  writeFileSync(big, `# Big\n\n${"x".repeat(MAX_DOC_BYTES)}\n`);
  const im = importer(makeRepo());
  const refused = await im.refused({ source: big });
  assert.equal(refused.code, "import/too-large");
  assert.equal(refused.facts?.maxBytes, MAX_DOC_BYTES);
  assert.deepEqual(im.src.reads, [], "not read");
  // the descriptor's own check: a smaller cap, read through the adapter
  const small = fsImportSource({ maxBytes: 100 });
  writeFileSync(join(dl, "mid.md"), `# Mid\n\n${"y".repeat(200)}\n`);
  const mid = small.inspect(join(dl, "mid.md"));
  assert.ok(mid.found);
  assert.deepEqual(small.read(join(dl, "mid.md"), mid.id), { ok: false, reason: "too-large", size: 208 });
});

test("a source inside this repository's own models folder: refused as already here, also through a link", async () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  const im = importer(root);
  const inside = await im.refused({ source: join(im.root, "processes", "order.bpmn") });
  assert.equal(inside.code, "path/already-here");
  assert.equal(inside.facts?.path, "processes/order.bpmn");
  assert.match(inside.message, /nothing to import/);
  if (!NO_LINKS) {
    const dl = downloads();
    symlinkSync(join(im.root, "processes", "order.bpmn"), join(dl, "link.bpmn"));
    assert.equal((await im.refused({ source: join(dl, "link.bpmn") })).code, "path/already-here", "through a link");
  }
  // a models folder "." makes the whole repository the models folder
  const flat = importer(makeRepo({ "a.bpmn": bpmnProcess() }, { models: "." }));
  assert.equal((await flat.refused({ source: join(flat.root, "a.bpmn") })).code, "path/already-here");
  // the repository's other folders are no models folder: a file there comes in
  const docs = makeRepo({ "docs/sketch.bpmn": bpmnProcess("sketch", "Sketch") });
  const out = await importer(docs).run({ source: join(docs, "docs", "sketch.bpmn") });
  assert.equal(out.path, "processes/sketch.bpmn");
  assert.equal(out.otherRepo, undefined, "the same repository is no other one");
});

test("a hard link to a model of this models folder is that model: refused as already here, unread", async () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess(), "processes/sub/other.bpmn": bpmnProcess("o", "O") });
  const im = importer(root);
  const dl = downloads();
  linkSync(join(im.root, "processes", "sub", "other.bpmn"), join(dl, "copy.bpmn"));
  const refused = await im.refused({ source: join(dl, "copy.bpmn") });
  assert.equal(refused.code, "path/already-here");
  assert.equal(refused.facts?.path, "processes/sub/other.bpmn");
  assert.match(refused.message, /the same file as processes\/sub\/other\.bpmn/);
  assert.deepEqual(im.src.reads, [], "not read");
  assert.deepEqual(files(im.root), ["order.bpmn", "sub"], "nothing written");
  // a file with a second name outside the models folder comes in
  const elsewhere = downloads({ "backup.bpmn": bpmnProcess("backup", "Backup") });
  linkSync(join(elsewhere, "backup.bpmn"), join(elsewhere, "backup-link.bpmn"));
  assert.equal((await im.run({ source: join(elsewhere, "backup.bpmn") })).path, "processes/backup.bpmn");
});

test("on a file system that ignores letter case, the models folder spelled in another case is the same folder", async () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  const real = realpathSync.native(root);
  const spelled = join(real, "PROCESSES", "Order.bpmn");
  const fs = fsImportSource({ caseInsensitive: true });
  // what macOS or Windows answers for the same file under another spelling
  const caseless: ImportSource = {
    ...fs,
    inspect: (p) =>
      p === spelled ? { found: true, kind: "file", real: spelled, size: 100, id: "1:1", links: 1 } : fs.inspect(p),
    read: () => assert.fail("not read"),
  };
  const refused = await importer(root, Object.assign(caseless, { reads: [] })).refused({ source: spelled });
  assert.equal(refused.code, "path/already-here");
});

test("a source in another content repository comes in, with a note that names that folder", async () => {
  const other = makeRepo({ "processes/shared.bpmn": bpmnProcess("shared", "Shared") });
  const im = importer(makeRepo());
  const out = await im.run({ source: join(other, "processes", "shared.bpmn") });
  assert.equal(out.path, "processes/shared.bpmn");
  assert.equal(out.otherRepo, realpathSync.native(other));
});

// ── a private place ──────────────────────────────────────────────────────────

/** a file at `rel` (slashes) below `dir`, its folders made */
function put(dir: string, rel: string, content: string): string {
  const file = join(dir, ...rel.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** the source adapter, with every path it looked at */
function watched(): { src: ImportSource & { reads: string[] }; looked: string[] } {
  const looked: string[] = [];
  return { src: source({}, (p) => looked.push(p)), looked };
}

const WAY_OUT = "Ask the user to copy the file to another folder, for example Downloads, then import it from there.";

test("a source in a hidden folder or a hidden file is refused before the disk is asked: nothing looked at, read or written", async () => {
  const secret = canary();
  const home = homeDir();
  const { src, looked } = watched();
  const im = importer(makeRepo(), src, home);
  const cases: Array<[string, Record<string, string>]> = [
    [".claude/CLAUDE.md", { segment: ".claude", hidden: "folder" }],
    [".ssh/x.bpmn", { segment: ".ssh", hidden: "folder" }],
    [".config/designiq/models/deep/a.bpmn", { segment: ".config", hidden: "folder" }],
    ["notes/.drafts/a.md", { segment: ".drafts", hidden: "folder" }],
    [".notes.md", { segment: ".notes.md", hidden: "name" }],
  ];
  for (const [rel, expected] of cases) {
    const file = put(home, rel, rel.endsWith(".md") ? `# ${secret}\n` : bpmnProcess("p", secret));
    const refused = await im.refused({ source: file });
    assert.equal(refused.code, "import/private-place", rel);
    assert.deepEqual(refused.facts, { source: file, ...expected }, rel);
    const why =
      expected.hidden === "name"
        ? `is a hidden file or folder ("${expected.segment}")`
        : `lies in the hidden folder "${expected.segment}"`;
    assert.ok(refused.message.startsWith(`Refused: ${file} ${why}.`), `${rel}: the source, and why`);
    assert.ok(refused.message.includes("not even when the user agrees in the chat"), `${rel}: no exception`);
    assert.ok(refused.message.endsWith(WAY_OUT), `${rel}: the way out`);
    assert.ok(!JSON.stringify([refused.message, refused.facts]).includes(secret), `${rel}: no file text`);
  }
  // as pasted: "~", %USERPROFILE%, quotes
  for (const [raw, rel] of [
    ["~/.ssh/x.bpmn", ".ssh/x.bpmn"],
    ["%USERPROFILE%/.claude/CLAUDE.md", ".claude/CLAUDE.md"],
    [' "~/.notes.md" ', ".notes.md"],
  ] as const) {
    const refused = await im.refused({ source: raw });
    assert.equal(refused.code, "import/private-place", raw);
    assert.equal(refused.facts?.source, join(home, ...rel.split("/")), raw);
  }
  // with a target path, too: the place decides before the name
  assert.equal((await im.refused({ source: "~/.ssh/x.bpmn", path: "processes/x.bpmn" })).code, "import/private-place");
  // a hidden folder named as the source: what it is, the path alone does not tell
  const vault = join(home, ".vault");
  mkdirSync(vault);
  const folder = await im.refused({ source: "~/.vault" });
  assert.deepEqual(folder.facts, { source: vault, segment: ".vault", hidden: "name" });
  assert.ok(folder.message.startsWith(`Refused: ${vault} is a hidden file or folder (".vault").`), folder.message);
  assert.deepEqual(looked, [], "nothing looked at");
  assert.deepEqual(im.src.reads, [], "nothing read");
  assert.deepEqual(files(im.root), [], "nothing written");
});

test("a source below Library or AppData in the home folder, in any letter case, is refused before the disk is asked", async () => {
  const secret = canary();
  for (const [name, place] of [
    ["Library", "Library"],
    ["library", "Library"],
    ["LIBRARY", "Library"],
    ["AppData", "AppData"],
    ["appdata", "AppData"],
    ["APPDATA", "AppData"],
  ] as const) {
    // a home folder each: a file system that ignores letter case holds one of these at a time
    const home = homeDir();
    const file = put(home, `${name}/Preferences/x.bpmn`, bpmnProcess("p", secret));
    const { src, looked } = watched();
    const im = importer(makeRepo(), src, home);
    const refused = await im.refused({ source: file });
    assert.equal(refused.code, "import/private-place", name);
    assert.deepEqual(refused.facts, { source: file, place }, name);
    const where = place === "Library" ? "~/Library" : "AppData";
    assert.ok(
      refused.message.startsWith(
        `Refused: ${file} lies in ${where}, the folder where programs keep their settings and keys.`,
      ),
      `${name}: the source, and why`,
    );
    assert.ok(refused.message.endsWith(WAY_OUT), `${name}: the way out`);
    const pasted = await im.refused({ source: `%USERPROFILE%/${name}/Preferences/x.bpmn` });
    assert.deepEqual(pasted.facts, { source: file, place }, `${name}: as %USERPROFILE%`);
    assert.equal((await im.refused({ source: `~/${name}/Preferences/x.bpmn` })).code, "import/private-place");
    assert.ok(!JSON.stringify([refused.message, refused.facts]).includes(secret), `${name}: no file text`);
    assert.deepEqual(looked, [], `${name}: nothing looked at`);
    assert.deepEqual(im.src.reads, [], `${name}: nothing read`);
    assert.deepEqual(files(im.root), [], `${name}: nothing written`);
  }
});

test("the cloud drives a Mac keeps in ~/Library come in: iCloud Drive and its app folders, and the File Provider's OneDrive, Dropbox, ...", async () => {
  const home = homeDir();
  const icloud = put(home, "Library/Mobile Documents/com~apple~CloudDocs/order.bpmn", bpmnProcess("order", "Order"));
  put(home, "Library/CloudStorage/OneDrive-Personal/Models/plan.bpmn", bpmnProcess("plan", "Plan"));
  // Obsidian's folder in iCloud Drive, as Finder's "Copy as Pathname" names a note in it
  const vault = put(home, "Library/Mobile Documents/iCloud~md~obsidian/Documents/vault/note.md", "# Note\n");
  const container = put(home, "Library/Mobile Documents/iCloud~md~obsidian/state.md", "# State\n");
  const im = importer(makeRepo(), source(), home);
  assert.equal((await im.run({ source: icloud })).path, "processes/order.bpmn", "iCloud Drive");
  const onedrive = await im.run({ source: "~/Library/CloudStorage/OneDrive-Personal/Models/plan.bpmn" });
  assert.equal(onedrive.path, "processes/plan.bpmn", "a File Provider's folder");
  assert.equal((await im.run({ source: vault })).path, "processes/note.md", "an app's folder in iCloud Drive");
  // the rest of an app's iCloud container, outside its Documents folder, is no folder the user browses
  const refused = await im.refused({ source: container });
  assert.equal(refused.code, "import/private-place");
  assert.deepEqual(refused.facts, { source: container, place: "Library" });
  assert.deepEqual(files(im.root), ["note.md", "order.bpmn", "plan.bpmn"]);
});

test(
  "a path that is fine but leads into a private place is refused by where it leads, before any read: a link from Downloads",
  { skip: NO_LINKS },
  async () => {
    const secret = secretFile();
    const home = homeDir();
    const ssh = put(home, ".ssh/order.bpmn", bpmnProcess("order", "Order"));
    const prefs = put(home, "Library/Preferences/plan.bpmn", bpmnProcess("plan", "Plan"));
    put(home, ".config/stuff/a.bpmn", bpmnProcess("a", "A"));
    put(home, ".hidden.bpmn", secret.text);
    const dl = downloads();
    symlinkSync(ssh, join(dl, "order.bpmn"));
    symlinkSync(prefs, join(dl, "plan.bpmn"));
    symlinkSync(join(home, ".config", "stuff"), join(dl, "stuff"), "dir");
    symlinkSync(join(home, ".hidden.bpmn"), join(dl, "visible.bpmn"));
    symlinkSync(join(home, ".config"), join(dl, "conf"), "dir");
    const im = importer(makeRepo(), source(), home);
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["order.bpmn", { segment: ".ssh", hidden: "folder" }, 'leads into the hidden folder ".ssh"'],
      [
        "plan.bpmn",
        { place: "Library" },
        "leads into ~/Library, the folder where programs keep their settings and keys",
      ],
      ["stuff/a.bpmn", { segment: ".config", hidden: "folder" }, 'leads into the hidden folder ".config"'],
      ["visible.bpmn", { segment: ".hidden.bpmn", hidden: "file" }, 'leads to a hidden file (".hidden.bpmn")'],
      // a folder: what the look found, never "a hidden file"
      ["stuff", { segment: ".config", hidden: "folder" }, 'leads into the hidden folder ".config"'],
      ["conf", { segment: ".config", hidden: "folder" }, 'leads to the hidden folder ".config"'],
    ];
    for (const [rel, expected, why] of cases) {
      const file = join(dl, ...rel.split("/"));
      const refused = await im.refused({ source: file });
      assert.equal(refused.code, "import/private-place", rel);
      assert.deepEqual(refused.facts, { source: file, ...expected, resolved: true }, rel);
      assert.ok(refused.message.startsWith(`Refused: ${file} ${why}.`), `${rel}: the source, and why`);
      assert.ok(refused.message.endsWith(WAY_OUT), `${rel}: the way out`);
      assert.equal(secret.seen(im.root, refused.message, refused.facts), false, rel);
    }
    assert.deepEqual(im.src.reads, [], "nothing read");
    assert.deepEqual(files(im.root), [], "nothing written");
  },
);

test(
  "a missing file a path would lead to in a private place is refused for its place, as one there is: the answer never says whether a file is there",
  { skip: NO_LINKS },
  async () => {
    const home = homeDir();
    put(home, ".config/stuff/a.bpmn", bpmnProcess("a", "A"));
    put(home, "Library/Preferences/plan.bpmn", bpmnProcess("plan", "Plan"));
    const dl = downloads();
    symlinkSync(join(home, ".config", "stuff"), join(dl, "stuff"), "dir");
    symlinkSync(join(home, "Library", "Preferences"), join(dl, "prefs"), "dir");
    const im = importer(makeRepo(), source(), home);
    /** the answer for the source at `rel` below Downloads, its own path told apart: the rest must be the same */
    const answer = async (rel: string): Promise<{ code: string; message: string; facts: unknown }> => {
      const file = join(dl, ...rel.split("/"));
      const refused = await im.refused({ source: file });
      const facts = { ...refused.facts, source: refused.facts?.source === file ? "<source>" : refused.facts?.source };
      return { code: refused.code, message: refused.message.replace(file, "<source>"), facts };
    };
    const there = await answer("stuff/a.bpmn");
    assert.equal(there.code, "import/private-place");
    assert.deepEqual(there.facts, { source: "<source>", segment: ".config", hidden: "folder", resolved: true });
    assert.ok(there.message.startsWith('Refused: <source> leads into the hidden folder ".config".'), there.message);
    assert.deepEqual(await answer("stuff/nope.bpmn"), there, "no file there");
    assert.deepEqual(await answer("stuff/gone/deeper/nope.bpmn"), there, "no folder there");
    const prefs = await answer("prefs/plan.bpmn");
    assert.deepEqual(prefs.facts, { source: "<source>", place: "Library", resolved: true });
    assert.deepEqual(await answer("prefs/nope.bpmn"), prefs, "no file in ~/Library");
    // a missing file anywhere else is not found, as before
    assert.equal((await im.refused({ source: join(dl, "nope.bpmn") })).code, "import/not-found");
    assert.deepEqual(im.src.reads, [], "nothing read");
    assert.deepEqual(files(im.root), [], "nothing written");
  },
);

test("a hard link into a private place is a second name of the file in Downloads, as a copy is: it comes in, a decision's test file too", async () => {
  // no look at a path finds a file's other names, and making one there is the user's step a copy is (the way out)
  const home = homeDir();
  const ssh = put(home, ".ssh/order.bpmn", bpmnProcess("order", "Order"));
  const tests = put(home, ".config/app/credit.tests.yaml", example("credit-limit-check.tests.yaml"));
  const dl = downloads({ "credit.dmn": example("credit-limit-check.dmn") });
  linkSync(ssh, join(dl, "order.bpmn"));
  linkSync(tests, join(dl, "credit.tests.yaml"));
  const im = importer(makeRepo(), source(), home);
  assert.equal((await im.run({ source: join(dl, "order.bpmn") })).path, "processes/order.bpmn");
  const credit = await im.run({ source: join(dl, "credit.dmn") });
  assert.deepEqual(credit.tests, { source: join(dl, "credit.tests.yaml"), path: "processes/credit.tests.yaml" });
});

test(
  "the home folder by its real path as well: HOME a link to it, a link from Downloads into its Library",
  { skip: NO_LINKS },
  async () => {
    // the real home by its canonical path: on macOS the temp folder lies below /var, a link to /private/var
    const real = realpathSync.native(homeDir());
    const home = join(tempDir("designiq-home-link-"), "me");
    symlinkSync(real, home, "dir");
    put(real, "Library/Preferences/x.bpmn", bpmnProcess("x", "X"));
    const dl = downloads();
    symlinkSync(join(real, "Library", "Preferences", "x.bpmn"), join(dl, "x.bpmn"));
    const { src, looked } = watched();
    const im = importer(makeRepo(), src, home);
    const linked = await im.refused({ source: join(dl, "x.bpmn") });
    assert.equal(linked.code, "import/private-place", "the real path lies in the real home folder's Library");
    assert.deepEqual(linked.facts, { source: join(dl, "x.bpmn"), place: "Library", resolved: true });
    // the same file named through the home folder as given: refused before the disk
    looked.length = 0;
    const given = await im.refused({ source: "~/Library/Preferences/x.bpmn" });
    assert.deepEqual(given.facts, { source: join(home, "Library", "Preferences", "x.bpmn"), place: "Library" });
    // and through the home folder's real path, which the disk is not asked about either: a file there or none
    for (const name of ["x.bpmn", "nope.bpmn"]) {
      const at = join(real, "Library", "Preferences", name);
      const refused = await im.refused({ source: at });
      assert.equal(refused.code, "import/private-place", `${name}: refused for its place, never "not found"`);
      assert.deepEqual(refused.facts, { source: at, place: "Library" }, name);
    }
    assert.deepEqual(looked, [], "nothing looked at");
    assert.deepEqual(im.src.reads, [], "nothing read");
    assert.deepEqual(files(im.root), [], "nothing written");
  },
);

test(
  "a decision's test file that leads into a private place refuses the import, unread, with withTests: false as the way out",
  { skip: NO_LINKS },
  async () => {
    const secret = secretFile();
    const home = homeDir();
    const hidden = put(home, ".config/credit.tests.yaml", secret.text);
    const dl = downloads({ "credit.dmn": example("credit-limit-check.dmn") });
    const tests = join(dl, "credit.tests.yaml");
    symlinkSync(hidden, tests);
    const im = importer(makeRepo(), source(), home);
    const refused = await im.refused({ source: join(dl, "credit.dmn") });
    assert.equal(refused.code, "import/private-place");
    assert.deepEqual(refused.facts, {
      source: join(dl, "credit.dmn"),
      tests,
      segment: ".config",
      hidden: "folder",
      resolved: true,
    });
    assert.ok(
      refused.message.startsWith(`Refused: the decision's test file ${tests} leads into the hidden folder ".config".`),
      "the test file, and why",
    );
    assert.match(refused.message, /Pass withTests: false to import the decision without it\.$/);
    assert.ok(!im.src.reads.includes(tests), "the test file was not read");
    assert.deepEqual(files(im.root), [], "nothing written");
    assert.equal(secret.seen(im.root, refused.message, refused.facts), false);
    const without = await im.run({ source: join(dl, "credit.dmn"), withTests: false });
    assert.equal(without.path, "processes/credit.dmn");
    assert.equal(without.tests, undefined);
  },
);

// ── a decision's test file, lint "warn", the board ──────────────────────────

test("a decision brings its test file, renamed with it; withTests: false leaves it; a test file that cannot come refuses", async () => {
  const tests = example("credit-limit-check.tests.yaml");
  const dl = downloads({ "credit.dmn": example("credit-limit-check.dmn"), "credit.tests.yaml": tests });
  const im = importer(makeRepo({ "processes/credit.dmn": example("credit-limit-check.dmn").replace("Credit", "Old") }));
  const out = await im.run({ source: join(dl, "credit.dmn") });
  assert.equal(out.path, "processes/credit-2.dmn");
  assert.deepEqual(out.tests, { source: join(dl, "credit.tests.yaml"), path: "processes/credit-2.tests.yaml" });
  assert.equal(disk(im.root, "processes/credit-2.tests.yaml"), tests);
  const bare = await im.run({ source: join(dl, "credit.dmn"), path: "processes/bare.dmn", withTests: false });
  assert.equal(bare.tests, undefined);
  assert.equal(existsSync(join(im.root, "processes/bare.tests.yaml")), false);
  // a test file in UTF-16 beside the decision: the import is refused, and says how to leave it out
  const dl16 = downloads({
    "limit.dmn": example("credit-limit-check.dmn"),
    "limit.tests.yaml": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tests, "utf16le")]),
  });
  const refused = await im.refused({ source: join(dl16, "limit.dmn") });
  assert.equal(refused.code, "import/utf16");
  assert.match(refused.message, /withTests: false/);
  assert.equal(existsSync(join(im.root, "processes/limit.dmn")), false, "nothing written");
  const without = await im.run({ source: join(dl16, "limit.dmn"), withTests: false });
  assert.equal(without.path, "processes/limit.dmn");
});

test("lint warn: a legacy file with validator errors lands and they are reported, sanitized", async () => {
  const secret = canary();
  const noDi = bpmnProcess("legacy", "Legacy").replace(
    /<bpmndi:BPMNShape id="Task_1_di"[\s\S]*?<\/bpmndi:BPMNShape>/,
    "",
  );
  const dl = downloads({ "legacy.bpmn": noDi, "teams.tt": `{"version": 3, "title": ${secret}}\n` });
  const im = importer(makeRepo());
  const legacy = await im.run({ source: join(dl, "legacy.bpmn") });
  assert.equal(legacy.path, "processes/legacy.bpmn");
  assert.equal(legacy.errors, 1);
  assert.match(legacy.diagnostics[0] ?? "", /^bpmn\/di/);
  assert.equal(disk(im.root, legacy.path), noDi, "landed as it is");
  const broken = await im.run({ source: join(dl, "teams.tt") });
  assert.equal(broken.errors, 1, "a JSON notation that does not parse lands too");
  assert.equal(broken.diagnostics[0], "baseline/parse: the file does not parse as Team Topology");
  assert.ok(!JSON.stringify(broken).includes(secret), "the parser's quote of the file is gone");
});

test("a board its strict reader refuses is refused, whatever lint says; nothing written", async () => {
  const secret = canary();
  const board =
    [
      JSON.stringify({ format: "structured-model", meta: { title: "Wall", version: 1 }, version: 1 }),
      `{"id":"n_1","kind":"node","type":"text","text":"Ask","x":${secret},"y":2,"width":3,"height":4}`,
    ].join("\n") + "\n";
  const dl = downloads({ "wall.board": board });
  const im = importer(makeRepo());
  const refused = await im.refused({ source: join(dl, "wall.board") });
  assert.equal(refused.code, "content/invalid-model");
  assert.ok(!JSON.stringify([refused.message, refused.facts]).includes(secret), "sanitized");
  assert.deepEqual(files(im.root), []);
});

test("a board is written as its reader writes every board, and the same board again is already imported: CRLF, spaces, another key order", async () => {
  const header = JSON.stringify({ format: "structured-model", meta: { title: "Wall", version: 1 }, version: 1 });
  const node = `{"id":"n_1","kind":"node","type":"text","text":"Ask","x":1,"y":2,"width":3,"height":4}`;
  const canonical = `${header}\n{"height":4,"id":"n_1","kind":"node","text":"Ask","type":"text","width":3,"x":1,"y":2}\n`;
  const dl = downloads({
    // a board checked out with git's autocrlf on Windows
    "wall.board": `${header}\r\n${node}\r\n`,
    "plan.board": `${header.replace(/,/g, ", ")}\n${node.replace(/:/g, ": ")}\n`,
    "tidy.board": canonical,
    // no board its strict reader takes; its lenient read is the empty board below
    "empty.board": "this is no board\n",
  });
  const im = importer(
    makeRepo({ "processes/maps/empty.board": `{"format":"structured-model","meta":{},"version":1}\n` }),
  );
  const wall = await im.run({ source: join(dl, "wall.board") });
  assert.equal(wall.path, "processes/wall.board");
  assert.equal(wall.normalized, true, "the answer says the bytes differ from the source's");
  assert.equal(disk(im.root, wall.path), canonical);
  for (const time of ["second", "third"]) {
    const again = await im.run({ source: join(dl, "wall.board") });
    assert.equal(again.alreadyImported, true, `the ${time} time`);
    assert.equal(again.path, "processes/wall.board");
  }
  const plan = await im.run({ source: join(dl, "plan.board") });
  assert.equal(plan.path, "processes/plan.board");
  assert.equal((await im.run({ source: join(dl, "plan.board") })).alreadyImported, true);
  const tidy = await im.run({ source: join(dl, "tidy.board") });
  assert.equal(tidy.normalized, undefined, "a canonical board is written byte for byte");
  const same = await im.refused({ source: join(dl, "wall.board"), path: "processes/tidy.board" });
  assert.equal(same.code, "path/exists");
  assert.equal(same.facts?.sameText, true, "the same board, in another form");
  // the empty board there is not this file, which no board reader takes
  const empty = await im.refused({ source: join(dl, "empty.board") });
  assert.equal(empty.code, "content/invalid-model");
  assert.deepEqual(files(im.root), ["maps", "plan.board", "tidy.board", "wall.board"], "one copy each");
});

// ── over stdio: the start answer, rule e ────────────────────────────────────

test("without a folder: the start answer, and the designIQ workspace is not made", async () => {
  const recorded: Recorded[] = [];
  const env = { HOME: homeDir(), DESIGNIQ_STATE_DIR: tempDir("designiq-state-") };
  const dl = downloads({ "order.bpmn": bpmnProcess() });
  const chat = await Session.open("import start", recorded, { kind: "mcpb", env, cwd: "/" });
  try {
    const answer = await chat.call("import_model", { source: join(dl, "order.bpmn") });
    assert.equal(answer.isError, true);
    assert.equal(answer.structured?.code, "folder/not-found");
    assert.match(answer.text, /^No designIQ content repository found/);
    assert.equal(existsSync(join(env.HOME, "designIQ")), false, "no workspace made");
  } finally {
    await chat.close();
  }
});

test("rule e: the only recent folder takes the import, and the answer says which folder that is", async () => {
  const recorded: Recorded[] = [];
  const env = { HOME: homeDir(), DESIGNIQ_STATE_DIR: tempDir("designiq-state-") };
  const root = realpathSync.native(makeRepo());
  const dl = downloads({ "order.bpmn": bpmnProcess() });
  const first = await Session.open("import recent", recorded, { kind: "mcpb", env, cwd: "/" });
  try {
    assert.equal((await first.call("list_models", { root })).isError, false, "the folder becomes a recent one");
  } finally {
    await first.close();
  }
  const next = await Session.open("import rule e", recorded, { kind: "mcpb", env, cwd: "/" });
  try {
    const answer = await next.call("import_model", { source: join(dl, "order.bpmn") });
    assert.equal(answer.isError, false, answer.structured?.code as string);
    assert.match(answer.text, /the only recent designIQ folder, as none was named/);
    assert.equal(answer.structured?.via, "e");
    assert.equal(answer.structured?.root, root);
    assert.ok(existsSync(join(root, "processes", "order.bpmn")));
  } finally {
    await next.close();
  }
});
