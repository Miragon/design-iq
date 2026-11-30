/**
 * The git subprocess seam — the ONE place that is allowed to shell out
 * (enforced by .dependency-cruiser.mjs, child-process-only-in-designated-adapters).
 *
 * Credentials travel in `opts.env` (GIT_CONFIG_* → http.extraHeader), never in
 * argv — so a token never appears in a process listing or an error's command
 * line. `scrub()` is the matching defence in depth for error MESSAGES.
 */
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * How long a git command that talks to a remote may run at most. A remote that
 * accepts the connection and then stalls held a fetch for good, and every room,
 * save and release of that repository waited on it until a restart (review H10,
 * H12). A transfer that slows below 1 KB/s for a minute ends sooner
 * (GIT_HTTP_LOW_SPEED_*), so a large clone that moves is never cut off by the
 * stall rule, only by its generous wall clock. Local commands (they write the
 * index) never get a limit: killed mid-write, they would leave index.lock behind.
 */
export const NETWORK_LIMIT_MS: Readonly<Record<string, number>> = {
  clone: 15 * 60_000,
  fetch: 5 * 60_000,
  pull: 5 * 60_000,
  push: 5 * 60_000,
  "ls-remote": 60_000,
};

/** below this many bytes a second for LOW_SPEED_TIME seconds, a transfer ends */
const LOW_SPEED_LIMIT = "1000";
const LOW_SPEED_TIME = "60";

/** the git subcommand of `args`, past the global options (-C dir, -c key=value, --flags) */
export function gitSubcommand(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-C" || arg === "-c") {
      i++;
      continue;
    }
    if (!arg.startsWith("-")) return arg;
  }
  return undefined;
}

/** after SIGTERM, how long a git process group may take to go before SIGKILL */
const KILL_GRACE_MS = 5000;

/** `input`: written to git's stdin, which is then closed (hash-object --stdin) */
export function runGit(
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv; maxBuffer?: number; timeoutMs?: number; input?: string },
): Promise<{ stdout: string; stderr: string }> {
  const { timeoutMs, input, ...rest } = opts ?? {};
  const limit = timeoutMs ?? NETWORK_LIMIT_MS[gitSubcommand(args) ?? ""];
  if (limit === undefined) {
    const run = exec("git", args, rest);
    if (input !== undefined) {
      // a git that exits before it read everything (EPIPE) fails through its exit
      // code; an unhandled stream error would take the whole host down
      run.child.stdin?.on("error", () => undefined);
      run.child.stdin?.end(input);
    }
    return run;
  }
  return runLimited(args, {
    ...rest,
    ...(input !== undefined ? { input } : {}),
    env: {
      ...(rest.env ?? process.env),
      GIT_HTTP_LOW_SPEED_LIMIT: LOW_SPEED_LIMIT,
      GIT_HTTP_LOW_SPEED_TIME: LOW_SPEED_TIME,
    },
    limit,
  });
}

/**
 * A git command with a wall clock, in a process group of its own: at the limit the
 * whole group gets SIGTERM (git removes its lock files on it), then SIGKILL. execFile's
 * own timeout signals only the `git` it started, and its remote helpers (remote-http,
 * send-pack, index-pack) went on: a push past its limit still landed after it was
 * reported failed, and each helper ended as a zombie under the image's node (review
 * of H10). Fails like execFile: "Command failed: git …" with stderr, `killed` set.
 */
function runLimited(
  args: string[],
  opts: { cwd?: string; env: NodeJS.ProcessEnv; maxBuffer?: number; limit: number; input?: string },
): Promise<{ stdout: string; stderr: string }> {
  const maxBuffer = opts.maxBuffer ?? 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd: opts.cwd,
      env: opts.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    // stdin: the input, or closed at once (git reads nothing from a terminal here)
    child.stdin.on("error", () => undefined);
    child.stdin.end(opts.input);
    let stdout = "";
    let stderr = "";
    let killed = false;
    const killGroup = (signal: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, signal);
      } catch {
        /* the group is gone already */
      }
    };
    const stop = () => {
      killed = true;
      killGroup("SIGTERM");
      setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS).unref();
    };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, opts.limit);
    const collect = (append: (chunk: string) => void) => (chunk: Buffer) => {
      append(chunk.toString("utf8"));
      if (stdout.length + stderr.length > maxBuffer && !killed) stop();
    };
    child.stdout.on(
      "data",
      collect((c) => (stdout += c)),
    );
    child.stderr.on(
      "data",
      collect((c) => (stderr += c)),
    );
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && !killed) return resolve({ stdout, stderr });
      reject(
        Object.assign(new Error(`Command failed: git ${args.join(" ")}\n${stderr}`), {
          code,
          signal,
          killed,
          // the wall clock ended it (gitReason says so), not a full buffer
          ...(timedOut ? { timedOutMs: opts.limit } : {}),
          stdout,
          stderr,
        }),
      );
    });
  });
}

/**
 * A local git command whose output is read as it comes, one NUL-ended record at a
 * time (`-z` output): nothing of it is kept but what `onRecord` keeps, so a listing
 * of a monorepo's whole index needs no buffer of its size (review L41). No time limit,
 * like every local command. Fails like runGit, with the first throw of `onRecord`.
 */
export function eachGitRecord(
  args: string[],
  onRecord: (record: string) => void,
  opts?: { env?: NodeJS.ProcessEnv },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { ...(opts?.env ? { env: opts.env } : {}), stdio: ["ignore", "pipe", "pipe"] });
    let rest = Buffer.alloc(0);
    let stderr = "";
    let failed: unknown;
    const emit = (record: Buffer) => {
      try {
        onRecord(record.toString("utf8"));
      } catch (e) {
        failed ??= e;
      }
    };
    child.stdout.on("data", (chunk: Buffer) => {
      // split on bytes, never on decoded text: a chunk may end inside a character
      let buffer = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
      for (let end = buffer.indexOf(0); end !== -1; end = buffer.indexOf(0)) {
        emit(buffer.subarray(0, end));
        buffer = buffer.subarray(end + 1);
      }
      rest = Buffer.from(buffer);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0 && rest.length > 0) emit(rest);
      if (failed !== undefined) return reject(failed);
      if (code === 0) return resolve();
      reject(Object.assign(new Error(`Command failed: git ${args.join(" ")}\n${stderr}`), { code, signal, stderr }));
    });
  });
}

/**
 * What git said, as a person can read it: its last `fatal:` or `error:` line (the
 * reason), never the "Command failed: git -C <checkout> …" line an execFile error
 * starts with, which names the host's paths; a command its time limit ended says
 * so. `token` is redacted.
 */
export function gitReason(e: unknown, token?: string): string {
  const limit = (e as { timedOutMs?: unknown } | null)?.timedOutMs;
  if (typeof limit === "number") return `timed out after ${Math.max(1, Math.round(limit / 1000))} s`;
  const message = e instanceof Error ? e.message : String(e);
  const lines = message.split("\n").map((l) => l.trim());
  const said = lines.filter((l) => /^(?:fatal|error):/i.test(l));
  const last = said.at(-1)?.replace(/^(?:fatal|error):\s*/i, "");
  const fallback = lines.find((l) => l !== "" && !l.startsWith("Command failed:")) ?? "git failed";
  const reason = last ?? fallback;
  return (token ? reason.split(token).join("«redacted»") : reason).slice(0, 300);
}

/** the git host refused the credential a fetch or push sent (an expired or revoked token):
 *  git asks for a user name then, and has no terminal to ask on */
export function gitCredentialRefused(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return /could not read Username|Authentication failed for|HTTP Basic: Access denied|returned error: 401/.test(
    message,
  );
}

/**
 * The git host's own refusal of a push, as a person can read it, or undefined: the
 * lines its pre-receive hook sent back (`remote: GitLab: You are not allowed to create
 * protected branches on this project.`, GitHub's rule violations), else the ref's
 * `! [remote rejected] … (reason)` when the hook said nothing. A push that failed for
 * any other reason (no answer, a dropped connection) has none. `token` is redacted.
 */
export function gitRemoteRefusal(e: unknown, token?: string): string | undefined {
  const message = e instanceof Error ? e.message : String(e);
  const lines = message.split("\n").map((l) => l.trim());
  const said = lines
    .filter((l) => l.startsWith("remote:"))
    .map((l) => l.slice("remote:".length).trim())
    // GitLab's own lines name it; GitHub's rule violations follow an "error:" line
    .filter(
      (l) => l !== "" && !/^(?:-+|To [a-z]+:\/\/|Resolving deltas|Counting objects|Compressing objects)/i.test(l),
    );
  const rejected = lines.find((l) => l.startsWith("! [remote rejected]"));
  if (!rejected && said.length === 0) return undefined;
  const fromHost = said.filter((l) => /^GitLab:|^error:|rule|protected|not allowed|denied|declined/i.test(l));
  const reason =
    fromHost.length > 0
      ? fromHost.map((l) => l.replace(/^GitLab:\s*/, "").replace(/^error:\s*/i, "")).join(" ")
      : rejected
        ? rejected.endsWith(")") && rejected.lastIndexOf("(") !== -1
          ? rejected.slice(rejected.lastIndexOf("(") + 1, -1)
          : "refused"
        : undefined;
  if (reason === undefined) return undefined;
  return (token ? reason.split(token).join("«redacted»") : reason).slice(0, 300);
}

/**
 * Whether a git host's refusal of a push (gitRemoteRefusal) passes on its own: GitLab's
 * pre-receive check sends these with the same `GitLab:` prefix as a protected branch,
 * while it moves or transfers the repository ("The repository is temporarily read-only.
 * Please try again later."), restarts, or cannot reach its own internal API. A
 * repository read-only for good (archived, a storage limit) says no "temporarily".
 */
export function transientRefusal(reason: string): boolean {
  return /temporarily|try again|internal API|API is not accessible|unable to handle this request|timed out/i.test(
    reason,
  );
}

/** a git command that failed on a lock another git holds in the checkout (index.lock, a
 *  ref's lock): no fault of the command, it passes once that git is done */
export function gitLocked(e: unknown): boolean {
  return /\.lock'?: File exists|Unable to create '[^']*\.lock'/.test(String(e));
}

/** git env carrying the token as an auth header — not in argv, not in config
 *  files. Also kills interactive credential prompts: an anonymous fetch of a
 *  private HTTPS repo must fail with a readable error, not hang on a username
 *  read ("could not read Username … No such device or address"). */
export function gitEnv(token: string | undefined): NodeJS.ProcessEnv {
  if (!token) return { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraHeader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: Basic ${basic}`,
  };
}

/** defence in depth: strip any Basic-auth header value that slipped into a message */
export function scrub(message: string): string {
  return message.replace(/AUTHORIZATION: Basic [A-Za-z0-9+/=]+/gi, "AUTHORIZATION: Basic «redacted»");
}
