/**
 * The MCP tool-result codec — ONE definition of the wire convention the two
 * designIQ MCP servers emit and the widget client decodes. It existed as three
 * copies before ("packages/mcp/tools.ts house style" said one of them out
 * loud): packages/mcp, the Live Host's /mcp, and the widget bridge's decoder.
 *
 * Browser-safe on purpose (it imports only ./json-bytes.ts, which imports
 * nothing): the widget bundles value-import this entry. The node-only transport
 * mount lives behind ./mount. The instruction text both servers send lives here
 * too (DIAGRAMS_IN_DOCUMENTS, below).
 */
import { jsonBytes } from "./json-bytes.ts";

export type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

/** what a result takes in its message besides its text: `{"content":[{"type":"text","text":""}]}` */
const RESULT_FRAME_BYTES = jsonBytes({ content: [{ type: "text", text: "" }] });

/**
 * A successful tool result: strings pass through, everything else is
 * pretty-printed JSON in the first text block. With `maxBytes`, a result that
 * would take more in its JSON-RPC message (its text escaped once more, the
 * envelope aside) is refused in words instead, counted before the text is
 * built (jsonBytes), and no further than past the limit: building an answer
 * of several hundred megabytes killed the Live Host's process (issue #576, 6).
 */
export const ok = (value: unknown, { maxBytes }: { maxBytes?: number } = {}): ToolResult => {
  if (maxBytes !== undefined) {
    const limit = maxBytes - RESULT_FRAME_BYTES;
    // a text as its JSON string holds it, its two quotes aside (the frame has them): counted to past the limit and
    // its quotes, so a count that stopped there stays past the limit once they are taken off
    const bytes =
      typeof value === "string"
        ? jsonBytes(value, { limit: limit + 2 }) - 2
        : jsonBytes(value, { indent: 2, escaped: true, limit });
    if (bytes > limit) {
      return fail(
        `The answer is too large to send in one message (more than ${(maxBytes / 1_000_000).toFixed(2)} MB), so ` +
          "it is left out. Whatever the call changed stays changed.",
      );
    }
  }
  return {
    content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  };
};

/** an errored tool result — `message` must be agent-actionable text */
export const fail = (message: string): ToolResult => ({
  content: [{ type: "text" as const, text: message }],
  isError: true,
});

/**
 * Wrap a tool handler: thrown errors become `fail(...)` results. The prefix is
 * a deliberate per-server policy, not an accident of the old copies: the Live
 * Host passes none (its AppErrors carry actionable, agent-readable messages —
 * validation findings, conflict guidance, authz denials), the read-only server
 * marks everything unexpected.
 */
export const safe =
  // eslint-safe any: the SDK validates args against the zod shape before the handler runs
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (fn: (args: any) => unknown, opts: { prefix?: string } = {}) =>
    async (args: unknown): Promise<ToolResult> => {
      try {
        return (await fn(args ?? {})) as ToolResult;
      } catch (err) {
        return fail(`${opts.prefix ?? ""}${(err as Error).message}`);
      }
    };

/** tool annotations: repo-local read */
export const READ = { readOnlyHint: true, openWorldHint: false } as const;
/** tool annotations: repo-local write */
export const WRITE = { readOnlyHint: false, openWorldHint: false } as const;

/**
 * Client-side inverse of `ok()`: first text block, parsed as JSON; a tool
 * `isError` becomes a throw carrying the server's message verbatim.
 *
 * JSON-only BY CONTRACT: the Live Host always returns JSON, but the read-only
 * server deliberately answers some empty results with prose — results from
 * THOSE tools must not go through this.
 */
export function unwrapToolResult<T>(
  result: { content?: Array<{ type: string; text?: string }>; isError?: boolean },
  name: string,
): T {
  const text = result.content?.find((c): c is { type: "text"; text: string } => c.type === "text")?.text ?? "";
  if (result.isError) throw new Error(text || `${name} failed`);
  return JSON.parse(text) as T;
}

/**
 * One answer of a read that may come in parts: designIQ local answers a model
 * near the size cap in parts (get_model_content, LocalContentWire), each well
 * inside what an MCP client's stdio reader takes in one message. `content` is
 * the part's text, `next` where the next part starts (UTF-16 code units into
 * the text), absent on the last part. A server that answers the whole text at
 * once (the Live Host) never sets `next`.
 */
export interface TextPart {
  content: string;
  baseVersion: string;
  next?: number;
}

/** how often a read in parts starts over when the text changed between two of its parts, before it gives up */
export const PART_READ_RESTARTS = 3;

/**
 * The whole text of a read that may come in parts. `read(undefined, undefined)`
 * asks for the first part, `read(from, first)` for the part that starts at
 * `from` of the text whose first part was `first` (its repo names the folder for
 * the rest). An answer without `next` is returned as it came. A part of another
 * version than the first's means the text changed in between: the read starts
 * over, at most PART_READ_RESTARTS times, and then throws. A `next` that does
 * not move past the part's start is refused rather than asked for again.
 */
export async function readInParts<T extends TextPart>(
  read: (from: number | undefined, first: T | undefined) => Promise<T>,
): Promise<Omit<T, "next">> {
  for (let attempt = 0; attempt <= PART_READ_RESTARTS; attempt++) {
    const first = await read(undefined, undefined);
    if (first.next === undefined) return first;
    const parts = [first.content];
    let from = 0;
    let next: number | undefined = first.next;
    let changed = false;
    while (next !== undefined) {
      if (!Number.isInteger(next) || next <= from)
        throw new Error("The model's text came in a part that does not move on.");
      from = next;
      const part = await read(from, first);
      if (part.baseVersion !== first.baseVersion) {
        changed = true;
        break;
      }
      parts.push(part.content);
      next = part.next;
    }
    if (changed) continue;
    const { next: _last, ...whole } = first;
    return { ...whole, content: parts.join("") };
  }
  throw new Error("The model kept changing while it loaded. Open it again.");
}

/** "capability absent on this host" (hide the UI) vs a real tool error (show
 *  it). There is no tools/list over the MCP-App bridge, so absence is detected
 *  on the first call — by the host's not-found message naming the tool. */
export const isMissingTool = (err: unknown, tool: string): boolean => {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes(tool) && /not found/i.test(message);
};

/**
 * Where a diagram goes: ONE text in both servers' instructions (the Live
 * Host's and the read-only server's), so the two never steer an assistant two
 * ways. A Mermaid diagram is a fence in a Markdown document; a process, a
 * decision or a model of any other notation is a model of its own (the
 * instructions list the notations just before this). It names no tool, so it
 * holds in every mode the instructions' drift tests run.
 */
export const DIAGRAMS_IN_DOCUMENTS =
  "A Mermaid diagram (a diagram as code) goes into a Markdown document as a ```mermaid fence, next to the " +
  "prose that explains it, never into a file of its own. A process, a decision, a Wardley Map or a model in " +
  "any other notation above is a model of its own: link it from the document when the repository holds it " +
  "(a relative link such as [Order to cash](order-to-cash.bpmn)), create it as a model when it does not, " +
  "and never redraw it in Mermaid.";
