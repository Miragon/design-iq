/**
 * The result shapes of designIQ local's tools
 * (docs/local-designiq-design.md#structured-content).
 *
 * Model-visible: one text block plus `structuredContent` that repeats what the text
 * says and nothing more, because Claude Code hands `structuredContent` to the model
 * instead of the text. Neither ever holds a model file's text: outlines, counts,
 * ids, names, paths and sanitized diagnostics only.
 *
 * App-only (the widget, key required): the payload as JSON in the one text block,
 * which is what the widgets read (unwrapToolResult of @designiq/mcp-kit), and no
 * `structuredContent`: Desktop is reported to strip it on the way to a view, and a
 * copy of a file's text there would only double what crosses the wire. A text in
 * that JSON is escaped twice on the wire (domain/content-parts.ts), and no app-only
 * answer may take more than APP_ANSWER_MAX_BYTES (mcp/app-tools.ts), nor the
 * answers of the decision tools the decision modeler calls too (mcp/decision-tools.ts):
 * past an MCP client's stdio reader (10 MiB) the whole connection would close, so a
 * read's answer that would not fit is refused in words (`tooLarge`).
 */
import type { CallToolResult } from "@modelcontextprotocol/server";

import { APP_ANSWER_MAX_BYTES } from "../domain/content-parts.ts";
import { Refusal } from "../domain/refusal.ts";

export type ToolResult = CallToolResult;

/** a model-visible answer: `text` for people and the model, `structured` repeating it */
export function modelResult(
  text: string,
  structured: Record<string, unknown>,
  meta?: Record<string, unknown>,
): ToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
    ...(meta ? { _meta: meta } : {}),
  };
}

/** a model-visible refusal: the server's own words plus the caller's path, its stable code and
 *  what the refusal counts or names (`extra`, e.g. edit_text's count and ids, which the text says too) */
export function refusalResult(code: string, message: string, extra: Record<string, unknown> = {}): ToolResult {
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { ok: false, code, message, ...extra },
    isError: true,
  };
}

/** an app-only answer: the wire payload as JSON in the one text block */
export function appResult(payload: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

/** the bytes a result takes in its JSON-RPC message, without the envelope: what an MCP client's stdio reader counts */
export function answerBytes(result: ToolResult): number {
  return Buffer.byteLength(JSON.stringify(result));
}

/** "8.39 MB" */
export const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(2)} MB`;

/**
 * The refusal of a read's answer of `bytes` that would not fit one message of the
 * connection (more than APP_ANSWER_MAX_BYTES): sizes and the tool's name only.
 */
export function tooLarge(tool: string, bytes: number): Refusal {
  return new Refusal(
    "answer/too-large",
    `${tool}: the answer is too large for one message of this connection (${megabytes(bytes)}, at most ` +
      `${megabytes(APP_ANSWER_MAX_BYTES)}).`,
  );
}

/** an app-only failure: the text the widget shows its user */
export function appFailure(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** "1 model", "2 models" */
export function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}
