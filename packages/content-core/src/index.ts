/**
 * The content write rules both designIQ servers share (ADR 0010): the Live
 * Host's REST/MCP save path (apps/live-host/src/application/content.ts) and the
 * file-backed save of designIQ local run the same version token, the same content
 * checks of the save gate in the same order, and replace a file through the same
 * temporary file and rename (./replace; designIQ local adds fsync and a second
 * hash before the rename as options in phase 1).
 *
 * The save gate's order is wire-visible (which refusal a caller gets when a text
 * fails several checks), so it is pinned here:
 *   1. the size cap (sizeRefusal), before anything else
 *   2. the server's own checks of the target (content repo, the model file's
 *      path, that the file exists), which stay with each server
 *   3. a structured notation's strict read, whatever `lint` says (contentGate)
 *   4. the platform validator, whose ERRORs refuse unless `lint` is "warn"
 *      (contentGate, through modelFindings)
 *
 * Node-only: the validator reads node:fs at load. No git, no Yjs, no HTTP and no
 * logging: stdout is the protocol of the stdio server. A refusal comes back as
 * data (SaveRefusal), never as a thrown error; each server answers it its own way,
 * the Live Host with the AppError of the same code, message and status.
 */
import { createHash } from "node:crypto";

import type { ContentConflictWire, PutContentResultWire } from "@designiq/contracts/live-host";
import { byExtension } from "@designiq/notations";
import type { DocCodec } from "@designiq/notations/codecs";
import { hasRefs } from "@designiq/notations/refs";
import { type CheckContext, checkModel, type Finding } from "@miragon/design-iq-validator";

export type PutOutcome =
  | {
      ok: true;
      result: PutContentResultWire;
      /** the document text the save replaced — with `next`, the input of the
       *  element diff the agent presence publishes (never on the wire) */
      previous: string;
      /** the canonical text the document holds after the save */
      next: string;
    }
  | { ok: false; conflict: ContentConflictWire };

/** opaque optimistic-concurrency token (see the header of the Live Host's
 *  application/content.ts) — clients never parse it.
 *  Content-derived, so it survives doc unload/reseed cycles between read and save. */
export function baseVersionOf(content: string): string {
  return createHash("sha256").update(content).digest("base64url");
}

/** what a save of a text would do, without saving (checkContent): the
 *  findings it would report, or the refusal it would throw */
export type SaveCheck =
  { ok: true; warnings: string[]; errors?: string[] } | { ok: false; code: string; status: number; message: string };

/** a refusal of the save gate: its code, its HTTP status and its message, which
 *  reach the caller verbatim */
export type SaveRefusal = Extract<SaveCheck, { ok: false }>;

/** the repo context of checkModel's reference checks, as the CLI passes it:
 *  the listed models and the models folder */
export type RefContext = Pick<CheckContext, "models" | "modelsFolder">;

/** the size cap of a save (step 1 of the gate): undefined when `text` fits in
 *  `maxBytes` UTF-8 bytes, else the refusal (413 content/too-large) */
export function sizeRefusal(text: string, maxBytes: number): SaveRefusal | undefined {
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return {
      ok: false,
      code: "content/too-large",
      status: 413,
      message: `content exceeds the ${maxBytes}-byte document cap`,
    };
  }
  return undefined;
}

/** the platform validator for whatever notation this path is — checkModel is
 *  THE one dispatch the CLI also runs, so a live save and `pnpm validate`
 *  always agree; `undefined` when the path is no registered notation (the
 *  file still saves). The repo-wide model scan feeds only the reference
 *  checks, so only saves of a notation WITH a refs emitter pay for it: `refs`
 *  is called for those alone. */
export async function modelFindings(
  text: string,
  { path, refs }: { path: string; refs?: () => Promise<RefContext | undefined> },
): Promise<Finding[] | undefined> {
  const context = hasRefs(byExtension(path)?.id ?? "") ? await refs?.() : undefined;
  return checkModel(text, { path, ...context });
}

/** what contentGate lets through: the findings the save reports and the text
 *  the document holds after it */
export interface GatePassed {
  ok: true;
  /** the text the save writes: a structured notation's canonical encoding of
   *  the decoded text, any other text as it is */
  canonical: string;
  /** the validator's WARN messages */
  warnings: string[];
  /** the validator's ERROR messages, which refuse unless `lint` is "warn" */
  errors: string[];
  /** every finding, structured ([] when the path is no registered notation) */
  findings: Finding[];
}

/**
 * The content checks of the save gate (steps 3 and 4 of the header), in their
 * order: `text` passes, or comes back with the refusal of the first check it
 * fails (422 content/invalid-model for both). `codec` is the path's doc codec
 * (docCodecForPath: undefined for a text notation); `refs` the repo context of
 * the reference checks, called only for a notation that has references.
 */
export async function contentGate(
  text: string,
  {
    path,
    lint,
    codec,
    refs,
  }: {
    path: string;
    lint?: "block" | "warn";
    codec: DocCodec | undefined;
    refs?: () => Promise<RefContext | undefined>;
  },
): Promise<GatePassed | (SaveRefusal & { findings?: Finding[] })> {
  // a STRUCTURED document holds only what its codec writes back: a text its
  // strict reader refuses (a line that is no JSON, a repeated id) would lose
  // exactly that in the live document, so no lint mode saves it: "warn"
  // keeps what the validator flags, and this text cannot be kept as it is.
  // The validator's ERROR for it says the same (`<notation>/parse`)
  const refused = codec?.check?.(text);
  if (refused !== undefined) {
    const noun = byExtension(path)?.noun.singular ?? "model";
    return {
      ok: false,
      code: "content/invalid-model",
      status: 422,
      message:
        `validation failed:\n- ${refused}\nA ${noun} text its reader refuses is never saved, whatever \`lint\` says: ` +
        `the live ${noun} could not hold what the reader skips.`,
    };
  }

  // full platform validation per notation — checkModel, the one dispatch the
  // CLI runs too (BPMN structure + BPMNDI coverage + links, DMN table/DMNDI/
  // requirement integrity, the schema model of the Miragon JSON notations, so
  // nothing their canvas refuses to open lands, the baseline parse of every
  // other notation; the FEEL semantics live in the analyze_decision tool, not
  // on the write path).
  // A path that is no registered notation (a YAML sidecar) passes unvalidated.
  // lint:"warn" reports ERRORs on the result instead of refusing — the modeler
  // widget's autosave path; the ws rooms have never gated live edits, so this
  // is the same trust level, not a new one. Default stays "block" (REST + agents).
  let warnings: string[] = [];
  let lintErrors: string[] = [];
  const findings = await modelFindings(text, { path, refs });
  if (findings) {
    const errors = findings.filter((f) => f.severity === "ERROR");
    if (errors.length > 0 && lint !== "warn") {
      return {
        ok: false,
        code: "content/invalid-model",
        status: 422,
        message: `validation failed:\n- ${errors.map((f) => f.message).join("\n- ")}`,
        findings,
      };
    }
    lintErrors = errors.map((f) => f.message);
    warnings = findings.filter((f) => f.severity === "WARN").map((f) => f.message);
  }
  // a structured save normalizes: the doc's state after the write is the
  // canonical encoding of the DECODED payload — the returned token must match
  const canonical = codec ? codec.encode(codec.decode(text)) : text;
  return { ok: true, canonical, warnings, errors: lintErrors, findings: findings ?? [] };
}
