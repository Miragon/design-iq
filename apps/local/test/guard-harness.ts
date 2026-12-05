/**
 * Runs the plugin's guard hook (plugin/hooks/guard.mjs) as Claude Code does: a fresh
 * Node process per call, the PreToolUse input as JSON on stdin, the decision read
 * from the exit code (2 denies, its stderr the reason) and from the JSON on stdout
 * (hookSpecificOutput.permissionDecision). Shared by the guard*.test.ts files; the
 * fixtures live in temp dirs (tempDir), and their canaries are random strings that a
 * failure never prints.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { tempDir } from "./temp-dir.ts";

export const GUARD = fileURLToPath(new URL("../plugin/hooks/guard.mjs", import.meta.url));
/** the Node that runs the guard: this one, or DESIGNIQ_GUARD_NODE (a Node 20 for the compatibility run) */
export const GUARD_NODE = process.env.DESIGNIQ_GUARD_NODE || process.execPath;

export interface GuardRun {
  code: number | null;
  /** exit 2, or a JSON deny on stdout */
  denied: boolean;
  /** the deny reason Claude would see, "" when not denied */
  reason: string;
  stdout: string;
  stderr: string;
}

/** the environment Claude Code hands the hook, without the runner's own project folder or switches */
export function guardEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.DESIGNIQ_GUARD_FORCE_ERROR;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

/** a PreToolUse hook input in the shape Claude Code sends */
export function hookInput(
  tool: string,
  toolInput: Record<string, unknown>,
  cwd: string,
  extra: Record<string, unknown> = {},
) {
  return {
    session_id: "guard-test",
    transcript_path: "/dev/null",
    cwd,
    permission_mode: "default",
    hook_event_name: "PreToolUse",
    tool_name: tool,
    tool_input: toolInput,
    tool_use_id: "toolu_guard_test",
    ...extra,
  };
}

/** one guard run: `input` is sent as JSON, or as is when it is a string */
export function runGuard(
  input: unknown,
  opts: { env?: Record<string, string | undefined>; cwd?: string } = {},
): GuardRun {
  // Claude Code starts the hook in the session's folder, the input's cwd
  const sessionCwd = (input as { cwd?: unknown } | null)?.cwd;
  const r = spawnSync(GUARD_NODE, [GUARD], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: guardEnv(opts.env),
    cwd: opts.cwd ?? (typeof sessionCwd === "string" ? sessionCwd : undefined),
    encoding: "utf8",
    timeout: 20_000,
  });
  return guardDecision(r.status, r.stdout ?? "", r.stderr ?? "");
}

/** the decision Claude Code reads from a finished PreToolUse hook: its exit code and its stdout */
export function guardDecision(status: number | null, stdout: string, stderr: string): GuardRun {
  if (status === 2) return { code: 2, denied: true, reason: stderr, stdout, stderr };
  let reason = "";
  if (status === 0 && stdout.trim() !== "") {
    const out = JSON.parse(stdout) as {
      hookSpecificOutput?: { hookEventName?: string; permissionDecision?: string; permissionDecisionReason?: string };
    };
    if (
      out.hookSpecificOutput?.hookEventName === "PreToolUse" &&
      out.hookSpecificOutput.permissionDecision === "deny"
    ) {
      reason = out.hookSpecificOutput.permissionDecisionReason ?? "";
    }
  }
  return { code: status, denied: reason !== "", reason, stdout, stderr };
}

/** a random marker written into a fixture: it must never show in a reason */
export const canary = (): string => `diq${randomBytes(12).toString("hex")}`;

export interface Fixture {
  root: string;
  /** every canary written into the fixture's files */
  canaries: string[];
}

/**
 * Writes `files` (repo-relative path → content; "{canary}" becomes a fresh canary)
 * below a new temp dir.
 */
export function fixture(prefix: string, files: Record<string, string>): Fixture {
  const root = tempDir(prefix);
  const canaries: string[] = [];
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, ...path.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      content.replaceAll("{canary}", () => {
        const c = canary();
        canaries.push(c);
        return c;
      }),
    );
  }
  return { root, canaries };
}

/** the model files of the standard content repository, one per notation plus a decision's tests */
export const MODEL_FILES = [
  "processes/order.bpmn",
  "processes/pricing.dmn",
  "processes/pricing.tests.yaml",
  "processes/landscape.owm",
  "processes/landscape2.wmap",
  "processes/teams.tt",
  "processes/teams2.ttm.json",
  "processes/order-to-cash.storm",
  "processes/domains.cm.json",
  "processes/chain.vc.json",
  "processes/wall.board",
  "processes/sub/nested.bpmn",
] as const;

/** a content repository (models: processes) with a model file of every notation and files that are none */
export function contentRepo(prefix = "designiq-guard-"): Fixture {
  const big = `# Big\n\n{canary}\n\n${"x".repeat(17 * 1024)}\n`;
  return fixture(prefix, {
    "designiq.yml": "# the content contract\nmodels: processes # where the models live\n",
    "processes/order.bpmn": '<?xml version="1.0"?>\n<!-- {canary} -->\n<bpmn:definitions/>\n',
    "processes/pricing.dmn": "<dmn:definitions><!-- {canary} --></dmn:definitions>\n",
    "processes/pricing.tests.yaml": "cases:\n  - name: {canary}\n",
    "processes/landscape.owm": "title Tea\n// {canary}\ncomponent Tea [0.63, 0.81]\n",
    "processes/landscape2.wmap": "title Map\n// {canary}\n",
    "processes/teams.tt": '{"teams": [], "note": "{canary}"}\n',
    "processes/teams2.ttm.json": '{"teams": [], "note": "{canary}"}\n',
    "processes/order-to-cash.storm": "event Order Placed [620, 300]\n# {canary}\n",
    "processes/domains.cm.json": '{"contexts": [], "note": "{canary}"}\n',
    "processes/chain.vc.json": '{"activities": [], "note": "{canary}"}\n',
    "processes/wall.board": '{"kind":"board","note":"{canary}"}\n',
    "processes/sub/nested.bpmn": "<bpmn:definitions><!-- {canary} --></bpmn:definitions>\n",
    "processes/notes.md": "# Notes\n\n{canary}\n",
    "processes/big.md": big,
    "processes/orphan.tests.yaml": "cases: []\n",
    "processes/README.txt": "Not a model.\n",
    "processes/.drafts/hidden.bpmn": "<bpmn:definitions/>\n",
    "processes/node_modules/dep/readme.md": "# dep\n",
    "README.md": "# Repository\n",
    "order.bpmn": "<bpmn:definitions/>\n",
    "src/app.ts": "export const app = 1;\n",
    "docs/guide.md": "# Guide\n",
  });
}
