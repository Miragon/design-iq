/**
 * The agent as a modeler sees it (docs/local-designiq-design.md#agent-records), over stdio:
 * what the server writes while an MCP client calls its tools, read back through the contract
 * every modeler copies (api/design-iq-agents.ts), with the real paths of the disk. Which
 * calls count, what a dry run, its withdrawal and a save mark, that a person's calls in a
 * modeler never show as the agent's, and that no record outlives its process.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { agentPaths, agentPeers, type AgentRecord, agentsFolder, type AgentView } from "../api/design-iq-agents.ts";
import { exampleCopy, homeDir, type Recorded, Session, type SessionOptions } from "./mcp-session.ts";
import { tempDir } from "./temp-dir.ts";

const BPMN = "processes/order-to-cash.bpmn";
const SUB = "processes/subprocesses/invoice-handling.bpmn";
const DMN = "processes/credit-limit-check.dmn";
const STORM = "processes/order-to-cash.storm";
const RENAME = [{ op: "set", id: "Task_fulfill_order", set: { name: "Ship order" } }];
const POSIX = process.platform !== "win32";

const recorded: Recorded[] = [];
const sessions: Session[] = [];

interface Watched {
  readonly s: Session;
  readonly root: string;
  readonly dir: string;
}

/** a session on a copy of the example, with the folder its record goes to */
async function open(label: string, opts: SessionOptions = {}): Promise<Watched> {
  const root = realpathSync.native(exampleCopy("content"));
  const state = tempDir("designiq-state-");
  const env = { DESIGNIQ_ROOT: root, DESIGNIQ_STATE_DIR: state, ...opts.env };
  const s = await Session.open(label, recorded, { kind: "plugin", clientName: "claude-code", ...opts, env });
  sessions.push(s);
  return { s, root, dir: join(state, "agents") };
}

const recordsIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir) : []);

/** what a modeler with `path` open shows, read as the contract tells it: undefined without the agent */
function shown({ dir, root }: Watched, path: string): { name: string; ids: string[] } | undefined {
  const document = { scheme: "file", path: join(root, ...path.split("/")) };
  const files: Record<string, string> = {};
  for (const name of recordsIn(dir)) if (name.endsWith(".json")) files[name] = readFileSync(join(dir, name), "utf8");
  const view: AgentView = {
    files,
    realPaths: { [document.path]: realpathSync.native(document.path) },
    now: Date.now(),
    document,
  };
  const real = Object.fromEntries(agentPaths(view).map((p) => [p, realpathSync.native(p)]));
  const [peer] = agentPeers({ ...view, realPaths: { ...real, ...view.realPaths } });
  return peer && { name: peer.user.name, ids: peer.canvas?.selection ?? [] };
}

/** waits for what the server writes beside its answers: at most five seconds */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 250; i++) {
    if (done()) return;
    await sleep(20);
  }
  assert.fail(`never: ${what}`);
}

/** the marks on `path` once they are `ids` */
const marks = (w: Watched, path: string, ids: readonly string[], what: string): Promise<void> =>
  until(() => JSON.stringify(shown(w, path)?.ids) === JSON.stringify(ids), what);

let w: Watched;

before(async () => {
  w = await open("agent");
});

after(async () => {
  await Promise.all(sessions.map((s) => s.close()));
});

test("calls on no named model show nothing: a listing, a check of the folder, whereami", async () => {
  const start = (await w.s.call("whereami")).structured?.agentRecords;
  assert.deepEqual(start, { dir: w.dir, lastWrite: "none yet" });
  await w.s.call("list_models");
  await w.s.call("validate");
  await w.s.call("get_outline", { path: "processes/gone.bpmn" });
  await sleep(100);
  assert.deepEqual(recordsIn(w.dir), []);
});

test("a read shows the agent by its client's name on that model alone, and whereami says the record is written", async () => {
  await w.s.call("get_outline", { path: BPMN });
  await marks(w, BPMN, [], "the agent on the model");
  assert.equal(shown(w, BPMN)?.name, "AI · Claude Code");
  assert.equal(shown(w, SUB), undefined);
  const where = await w.s.call("whereami");
  assert.deepEqual(where.structured?.agentRecords, { dir: w.dir, lastWrite: "ok" });
});

test("a dry run marks what it would change and says how to withdraw it; the withdrawal takes the marks away", async () => {
  const before = readFileSync(join(w.root, BPMN), "utf8");
  const dry = await w.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  assert.ok(!dry.isError);
  // Claude Code hands the model the structured content instead of the text
  assert.match(String(dry.structured?.ifDropped), /call withdraw_dry_run with the same path/);
  assert.ok(dry.text.includes(String(dry.structured?.ifDropped)));
  await marks(w, BPMN, ["Task_fulfill_order"], "the dry run's marks");
  await w.s.call("get_outline", { path: BPMN });
  const refused = await w.s.call("edit_model", { path: BPMN, ops: [{ op: "set", id: "Gone", set: { name: "x" } }] });
  assert.ok(refused.isError);
  await sleep(100);
  assert.deepEqual(shown(w, BPMN)?.ids, ["Task_fulfill_order"], "a read and a refused change keep them");
  const withdrawn = await w.s.call("withdraw_dry_run", { path: BPMN });
  assert.equal(withdrawn.structured?.withdrawn, true);
  await marks(w, BPMN, [], "no marks");
  const again = await w.s.call("withdraw_dry_run", { path: BPMN });
  assert.ok(!again.isError && again.structured?.withdrawn === false);
  assert.match(again.text, /^No dry run on .* is open in this folder/);
  assert.equal(readFileSync(join(w.root, BPMN), "utf8"), before, "the file never changed");
});

test("a path that names no model is refused, not answered as nothing to withdraw", async () => {
  await w.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  await marks(w, BPMN, ["Task_fulfill_order"], "the dry run's marks");
  for (const path of [`./${BPMN}`, join(w.root, BPMN), "processes/order-to-cash", "processes/gone.bpmn"]) {
    const answer = await w.s.call("withdraw_dry_run", { path });
    assert.ok(answer.isError && String(answer.structured?.code).startsWith("path/"), path);
  }
  assert.deepEqual(shown(w, BPMN)?.ids, ["Task_fulfill_order"]);
});

test("a dry run on a file that is gone meanwhile is withdrawn all the same", async () => {
  const at = await open("a file that goes");
  await at.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  rmSync(join(at.root, ...BPMN.split("/")));
  assert.equal((await at.s.call("withdraw_dry_run", { path: BPMN })).structured?.withdrawn, true);
});

test("a saved change marks its elements and asks for no withdrawal; one that changes nothing keeps them", async () => {
  await w.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  const saved = await w.s.call("edit_model", { path: BPMN, ops: RENAME });
  assert.ok(!saved.isError && !("ifDropped" in (saved.structured ?? {})));
  await marks(w, BPMN, ["Task_fulfill_order"], "the saved change's marks");
  assert.equal((await w.s.call("withdraw_dry_run", { path: BPMN })).structured?.withdrawn, false, "it was saved");
  const same = await w.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  assert.ok(same.structured?.unchanged === true && !("ifDropped" in same.structured));
  await sleep(100);
  assert.deepEqual(shown(w, BPMN)?.ids, ["Task_fulfill_order"]);
});

test("a dry run the save gate would refuse is no proposal", async () => {
  // a step without a flow: the validator's error
  const ops = [{ op: "remove", ids: ["Task_check_credit"], bridge: "none" }];
  const dry = await w.s.call("edit_model", { path: BPMN, ops, dryRun: true });
  assert.ok(dry.isError || dry.structured?.wouldSave === false, "refused");
  assert.ok(!("ifDropped" in (dry.structured ?? {})));
  assert.equal((await w.s.call("withdraw_dry_run", { path: BPMN })).structured?.withdrawn, false);
});

test("a new drawing, a new text and a decision's calls show the agent on their model", async () => {
  const laid = await w.s.call("layout_model", { path: SUB, mode: "redraw", dryRun: true });
  assert.ok(!laid.isError);
  assert.notEqual(laid.structured?.unchanged, true, "the example is not drawn as a redraw draws it");
  await until(() => (shown(w, SUB)?.ids.length ?? 0) > 0, "what the redraw would move");
  await w.s.call("analyze_decision", { path: DMN });
  await marks(w, DMN, [], "the decision");
  await w.s.call("validate", { path: STORM });
  await marks(w, STORM, [], "the board that was checked");
  const created = await w.s.call("create_model", { path: "processes/new.bpmn", title: "New" });
  assert.ok(!created.isError);
  await marks(w, "processes/new.bpmn", [], "the new model");
  const source = join(tempDir("designiq-source-"), "notes.md");
  writeFileSync(source, "# Notes\n\nAsk the team.\n");
  assert.ok(!(await w.s.call("import_model", { source })).isError);
  await marks(w, "processes/notes.md", [], "the imported document");
  const edit = { path: "processes/notes.md", find: "Ask the team.", replace: "Ask the whole team." };
  assert.ok(!(await w.s.call("edit_text", edit)).isError);
  await marks(w, "processes/notes.md", [], "the edited document");
});

test("what a person does in a modeler never shows as the agent's work", async () => {
  const desk = await open("modeler", { kind: "mcpb", ui: true, clientName: "claude-ai" });
  const model = await desk.s.app<{ repo: string; content: string; baseVersion: string }>("get_model_content", {
    path: BPMN,
  });
  const content = model.content.replace('name="Fulfill order"', 'name="Ship order"');
  assert.notEqual(content, model.content);
  await desk.s.app("save_model_content", { repo: model.repo, path: BPMN, content, baseVersion: model.baseVersion });
  await desk.s.app("get_decision_tests", { repo: model.repo, path: DMN });
  await desk.s.app("widget_list_models", { repo: model.repo });
  // the decision modeler calls these two as well, which the agent has too
  await desk.s.app("analyze_decision", { repo: model.repo, path: DMN });
  await desk.s.app("run_decision_tests", { repo: model.repo, path: DMN });
  await desk.s.app("widget_create_model", { repo: model.repo, notation: "bpmn", path: "processes/new.bpmn" });
  await sleep(150);
  assert.deepEqual(recordsIn(desk.dir), []);
  await desk.s.call("open_modeler", { path: BPMN });
  await marks(desk, BPMN, [], "the agent, once it opens the model");
  assert.equal(shown(desk, BPMN)?.name, "AI · Claude");
});

test("without DESIGNIQ_STATE_DIR the record lies in .designiq in the home folder, on every system", async () => {
  const home = homeDir();
  const at = await open("home", { env: { HOME: home, USERPROFILE: home, DESIGNIQ_STATE_DIR: "" } });
  const dir = agentsFolder({ platform: process.platform, env: {}, home })!;
  assert.equal(dir, join(home, ".designiq", "agents"));
  await at.s.call("get_outline", { path: BPMN });
  await marks({ ...at, dir }, BPMN, [], "the record in the home folder");
});

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("a record goes with its session, also when the terminal closes", async () => {
  const ends: Record<string, (s: Session, pid: number) => unknown> = { close: (s) => s.close() };
  // Windows ends a process without a handler on either; a closed terminal sends SIGHUP twice, almost at once
  if (POSIX) {
    ends.SIGTERM = (_, pid) => process.kill(pid, "SIGTERM");
    ends.SIGHUP = async (_, pid) => {
      process.kill(pid, "SIGHUP");
      await sleep(1);
      if (alive(pid)) process.kill(pid, "SIGHUP");
    };
  }
  await Promise.all(
    Object.entries(ends).map(async ([how, end]) => {
      const at = await open(`ended by ${how}`);
      await at.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
      await marks(at, BPMN, ["Task_fulfill_order"], `${how}: the marks`);
      const { pid } = (await at.s.call("whereami")).structured?.server as { pid: number };
      await end(at.s, pid);
      await until(() => recordsIn(at.dir).length === 0, `${how}: the record is gone`);
    }),
  );
});

test("a killed server's record says itself that it ends within 60 s, its open dry run too", async () => {
  const at = await open("killed");
  await at.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  await marks(at, BPMN, ["Task_fulfill_order"], "the marks");
  const { pid } = (await at.s.call("whereami")).structured?.server as { pid: number };
  process.kill(pid, "SIGKILL");
  await sleep(100);
  const [name] = recordsIn(at.dir);
  const record = JSON.parse(readFileSync(join(at.dir, name!), "utf8")) as AgentRecord;
  assert.ok(record.files.every((f) => Date.parse(f.expiresAt) <= Date.now() + 60_000));
});

test("a record holds paths, ids, times and the client's name, never a model's text", async () => {
  await w.s.call("edit_model", { path: BPMN, ops: RENAME, dryRun: true });
  await w.s.call("get_outline", { path: SUB });
  await until(() => recordsIn(w.dir).length === 1, "the record");
  const [name] = recordsIn(w.dir);
  const record = JSON.parse(readFileSync(join(w.dir, name!), "utf8")) as AgentRecord;
  assert.deepEqual(Object.keys(record), ["version", "id", "user", "files"]);
  assert.deepEqual(Object.keys(record.user), ["name", "color", "colorSlot", "kind"]);
  assert.ok(record.files.length > 1);
  for (const file of record.files) {
    assert.deepEqual(Object.keys(file), ["root", "path", "selection", "expiresAt"]);
    const text = readFileSync(join(file.root, file.path), "utf8");
    assert.ok(file.selection.every((id) => text.includes(`"${id}"`)));
  }
});
