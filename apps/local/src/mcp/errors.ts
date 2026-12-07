/**
 * The error policy of designIQ local's tools
 * (docs/local-designiq-design.md#server-guarantees):
 *
 * - An expected refusal (a Refusal, domain/refusal.ts) is answered as data in the
 *   server's own words plus the caller's path: a model-visible tool returns its
 *   message and code; an app-only tool returns the text its widget shows the user,
 *   which for a save gate refusal is the validator's own message (widgetMessage).
 * - Anything else is unexpected: the caller gets "<tool> failed (<errno or code>).
 *   See the server log." and stderr gets ONE prefixed line naming the tool, the
 *   error's class, its code, and for a system error its syscall and path. Never its
 *   message (parsers quote their input) and never a stack, unless the developer
 *   started the server with DESIGNIQ_DEBUG, which adds the stack.
 *
 * Schema errors never reach this: the SDK answers them before the handler runs,
 * with zod's messages, which name the field and the expected type, never the value.
 *
 * An error class of a later use-case whose message is model-safe (the BPMN engine's
 * tool words, say) is added to expectedAnswer; until then it is "unexpected" and
 * its code still tells the caller what happened.
 */
import { isRefusal } from "../domain/refusal.ts";
import { appFailure, refusalResult, type ToolResult } from "./results.ts";

export type Log = (line: string) => void;

export interface GuardOptions {
  /** an app-only tool: a refusal answers with the widget's text, without structuredContent */
  readonly app?: boolean;
  /** DESIGNIQ_DEBUG: the stack of an unexpected error goes to stderr too */
  readonly debug?: boolean;
}

/** the model-safe answer to an expected error, undefined for anything else */
export function expectedAnswer(
  e: unknown,
  app: boolean,
): { code: string; message: string; facts?: Readonly<Record<string, unknown>> } | undefined {
  if (isRefusal(e)) {
    return {
      code: e.code,
      message: app ? (e.widgetMessage ?? e.message) : e.message,
      ...(e.facts !== undefined ? { facts: e.facts } : {}),
    };
  }
  return undefined;
}

/** an error's errno or code, for the caller; "internal error" when it has none */
export function errorCode(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[\w/.-]{1,64}$/.test(code) ? code : "internal error";
}

/** the one log line of an unexpected error: class, code, syscall and path, never its message */
export function unexpectedLine(tool: string, e: unknown): string {
  const err = e as { name?: unknown; code?: unknown; syscall?: unknown; path?: unknown } | null;
  const name = typeof err?.name === "string" && /^\w{1,64}$/.test(err.name) ? err.name : typeof e;
  const code = errorCode(e);
  const syscall = typeof err?.syscall === "string" ? ` ${err.syscall}` : "";
  const path = typeof err?.path === "string" ? ` ${err.path}` : "";
  return `${tool} failed: ${name}${code !== "internal error" ? ` ${code}` : ""}${syscall}${path}`;
}

/** a tool handler with the error policy around it */
export function guarded<A>(
  tool: string,
  log: Log,
  handler: (args: A) => Promise<ToolResult>,
  options: GuardOptions = {},
): (args: A) => Promise<ToolResult> {
  return async (args: A) => {
    try {
      return await handler(args);
    } catch (e) {
      const expected = expectedAnswer(e, options.app === true);
      if (expected !== undefined) {
        return options.app
          ? appFailure(expected.message)
          : refusalResult(expected.code, expected.message, expected.facts);
      }
      log(unexpectedLine(tool, e));
      if (options.debug && e instanceof Error && e.stack) {
        for (const line of e.stack.split("\n")) log(`  ${line}`);
      }
      const message = `${tool} failed (${errorCode(e)}). See the server log.`;
      return options.app ? appFailure(message) : refusalResult(errorCode(e), message);
    }
  };
}
