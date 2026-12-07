/**
 * The user's yes before designIQ writes what the model alone may not decide: a
 * designiq.yml (init_content_repo) and a write outside the client's roots
 * (docs/local-designiq-design.md#confirmation-forms).
 *
 * designIQ asks through a confirmation form (MCP form elicitation) where the
 * client declares one. Several clients declare forms and never show them: the
 * Desktop Code tab and the VS Code extension answer "decline" within 7 to 500 ms
 * (anthropics/claude-code#105334, #98256), Cowork answers "cancel" in about 50 ms
 * or never (anthropics/claude-ai-mcp#1085). A person who reads the form takes
 * seconds. So an answer counts as a person's only when it can be one:
 *
 *   accept with the box ticked                       yes, whenever it comes
 *   any other answer, FORM_UNSEEN_UNDER_MS or later  no: a person saw the form and did not agree
 *   any other answer, faster                         unseen: nobody could have read the form
 *   no answer within the bound (FORM_TIMEOUT_MS)     unseen; the caller withdraws the form
 *   an error answer                                  unseen
 *
 * Where the form was unseen, or the client declares no forms, the caller falls back
 * to the yes the user gave in the chat (init_content_repo's `confirmed: true`, a
 * write's explicit `root`), under the same rules as for a client without forms. A
 * person's no in the form is never overridden by it, in the same call or a later
 * one: the caller keeps the no per question until a yes in the form, and a form on
 * that question that goes unseen then refuses (mcp/context.ts declinedBefore).
 *
 * Pure: the caller sends the form and measures the time.
 */

/** how long designIQ waits for an answer to its form: below the 60 s some hosts give a whole tool call */
export const FORM_TIMEOUT_MS = 30_000;
/** any answer but a ticked accept that comes faster than this was a host's, not a person's */
export const FORM_UNSEEN_UNDER_MS = 1_500;

export type FormAction = "accept" | "decline" | "cancel";

/** what came back from one confirmation form, and after how long */
export type FormReply =
  | { readonly kind: "answer"; readonly action: FormAction; readonly ticked: boolean; readonly ms: number }
  | { readonly kind: "timeout"; readonly ms: number }
  | { readonly kind: "error"; readonly code: string; readonly ms: number };

/** what the user said, as far as designIQ can tell; JSON as it is, for structuredContent */
export type Confirmation =
  /** the user ticked the box and accepted */
  | { readonly outcome: "yes"; readonly ms: number }
  /** a person saw the form and answered anything but a ticked accept */
  | { readonly outcome: "no"; readonly action: FormAction; readonly ms: number }
  /** nobody saw the form; `why` completes "designIQ could not ask the user itself: …" */
  | { readonly outcome: "unseen"; readonly why: string };

export interface FormBounds {
  readonly timeoutMs: number;
  readonly unseenUnderMs?: number;
}

/** "8 ms", "4.2 s", "30 s" */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

/** the client declares no form elicitation */
export const NO_FORMS: Confirmation = { outcome: "unseen", why: "this client shows no confirmation forms" };

/** an earlier form of this process went unseen: designIQ sends this client no other */
export const UNSEEN_BEFORE: Confirmation = {
  outcome: "unseen",
  why: "this client did not show designIQ's last confirmation form, so designIQ did not send another",
};

/** the sentence a refusal or a result gives Claude when nobody saw the form */
export function unseenWords(c: Extract<Confirmation, { outcome: "unseen" }>): string {
  return `designIQ could not ask the user itself: ${c.why}.`;
}

/**
 * What the user did with the form, as the start of a refusal: "The user declined
 * designIQ's confirmation form <about> (after 4.2 s)". `about` names what the form
 * asked ("for writing to /x", or nothing), `label` its box: an accept with the box
 * unticked is said as that, never as a decline.
 */
export function noWords(c: Extract<Confirmation, { outcome: "no" }>, form: { about?: string; label: string }): string {
  const about = form.about !== undefined ? ` ${form.about}` : "";
  const after = `(after ${duration(c.ms)})`;
  switch (c.action) {
    case "decline":
      return `The user declined designIQ's confirmation form${about} ${after}`;
    case "cancel":
      return `The user closed designIQ's confirmation form${about} without agreeing ${after}`;
    case "accept":
      return `The user submitted designIQ's confirmation form${about} with "${form.label}" left unticked ${after}`;
  }
}

/** the rule above */
export function judgeForm(reply: FormReply, bounds: FormBounds): Confirmation {
  const unseenUnder = bounds.unseenUnderMs ?? FORM_UNSEEN_UNDER_MS;
  const ms = Math.round(reply.ms);
  switch (reply.kind) {
    case "answer":
      if (reply.action === "accept" && reply.ticked) return { outcome: "yes", ms };
      if (ms >= unseenUnder) return { outcome: "no", action: reply.action, ms };
      return {
        outcome: "unseen",
        why:
          `the client did not show designIQ's confirmation form: it answered "${reply.action}" after ` +
          `${duration(ms)}, too fast for a person to have read it`,
      };
    case "timeout":
      return {
        outcome: "unseen",
        why:
          `no answer within ${duration(bounds.timeoutMs)} to designIQ's confirmation form; this client may not ` +
          "show such forms",
      };
    case "error":
      return { outcome: "unseen", why: `the client could not show designIQ's confirmation form (error ${reply.code})` };
  }
}
