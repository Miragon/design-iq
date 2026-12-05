/**
 * An expected refusal of designIQ local (docs/local-designiq-design.md#server-guarantees):
 * a stable code and the server's own words plus the caller's path, never file text.
 * The tools answer it as it is; anything else that is thrown is an unexpected error,
 * which the tools answer with "<tool> failed (<errno>). See the server log." and one
 * line on stderr.
 *
 * `widgetMessage` is the one exception to "never file text": the raw message of a
 * save gate refusal (the validator's own words, which may quote the file), for the
 * app-only results a widget shows its user. A model-visible result uses `message`.
 *
 * `facts` are what the message states as data (paths, rule names, outcomes), which a
 * model-visible refusal adds to its structuredContent beside code and message.
 */
export class Refusal extends Error {
  readonly code: string;
  readonly widgetMessage: string | undefined;
  readonly facts: Readonly<Record<string, unknown>> | undefined;

  constructor(code: string, message: string, widgetMessage?: string, facts?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "Refusal";
    this.code = code;
    this.widgetMessage = widgetMessage;
    this.facts = facts;
  }
}

export const isRefusal = (e: unknown): e is Refusal => e instanceof Refusal;
