/**
 * The git subprocess seam — the ONE place that is allowed to shell out
 * (enforced by .dependency-cruiser.mjs, child-process-only-in-designated-adapters).
 *
 * Credentials travel in `opts.env` (GIT_CONFIG_* → http.extraHeader), never in
 * argv — so a token never appears in a process listing or an error's command
 * line. `scrub()` is the matching defence in depth for error MESSAGES.
 */
import { execFile } from "node:child_process";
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

/** `input`: written to git's stdin, which is then closed (hash-object --stdin) */
export function runGit(
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv; maxBuffer?: number; timeoutMs?: number; input?: string },
): Promise<{ stdout: string; stderr: string }> {
  const { timeoutMs, input, ...rest } = opts ?? {};
  const limit = timeoutMs ?? NETWORK_LIMIT_MS[gitSubcommand(args) ?? ""];
  const run =
    limit === undefined
      ? exec("git", args, rest)
      : exec("git", args, {
          ...rest,
          env: {
            ...(rest.env ?? process.env),
            GIT_HTTP_LOW_SPEED_LIMIT: LOW_SPEED_LIMIT,
            GIT_HTTP_LOW_SPEED_TIME: LOW_SPEED_TIME,
          },
          // git removes its lock files on SIGTERM
          timeout: limit,
          killSignal: "SIGTERM",
        });
  if (input !== undefined) {
    // a git that exits before it read everything (EPIPE) fails through its exit
    // code; an unhandled stream error would take the whole host down
    run.child.stdin?.on("error", () => undefined);
    run.child.stdin?.end(input);
  }
  return run;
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
