/**
 * The Value Chain engine (docs/local-designiq-phase-2.md, 4.3), its first half
 * (PR 7a): the layout modes on a `.vc.json` text, with the schema model the
 * canvas reads and writes it with and the renderer's own layouter ported
 * (layout.ts). `tidy` and `repair` (place.ts); no `redraw`. Its operations come
 * with PR 7b: until then a batch with an operation is `usage`, and an empty one
 * only normalizes the file. Registered in tests only: ./engines does not hold it
 * until PR 7b.
 *
 * Pure and synchronous inside (the contract's promise only wraps it): the text it
 * answers is the serializer's canonical form, read back before it is answered
 * (read.ts), and a file that was not in it is normalized with a note.
 */
import type { EngineContext, EngineOutput, ModelEngine, ModelLayoutMode, OpCatalog } from "../core/contract.ts";
import { EngineRefusal } from "../core/contract.ts";
import { canonicalNote, isCanonical } from "../kit/canonical.ts";
import { opAt } from "../kit/report.ts";
import { type Pass, repair, rounded, tidy } from "./place.ts";
import { type Chain, chainOf, readChain, writeChain, writeChanged, writeLaidOut } from "./read.ts";

const LABEL = "Value Chain";

const LAYOUT_MODES: readonly ModelLayoutMode[] = ["tidy", "repair"];

const CATALOG: OpCatalog = {
  ops: [],
  kinds: { element: ["step", "orgUnit"], connection: ["sequence", "hierarchy", "assignment"] },
  placement: [],
  ids: [],
  examples: [],
  refusals: ["usage", "parse", "no-room"],
};

/**
 * A text's value chain after a pass: the canonical text, read back, with the
 * pass's lines and the rounding's. A pass that named nothing changed nothing but
 * the rounding: its text is the canonical text of what was read.
 */
function written(text: string, run: (chain: Chain) => Pass): EngineOutput {
  const doc = readChain(text);
  const chain = chainOf(doc);
  const pass = run(chain);
  const format = [...pass.format, ...rounded(doc, pass.named)];
  const out = pass.named.size === 0 ? writeChanged(doc) : writeLaidOut(chain);
  const canonical = isCanonical(text, pass.named.size === 0 ? out : writeChain(doc));
  return {
    text: out,
    unchanged: out === text,
    report: {
      created: [],
      changed: [],
      removed: [],
      notes: canonical ? [] : [canonicalNote(LABEL)],
      ...(format.length > 0 ? { format } : {}),
    },
    ids: { created: [], changed: [], removed: [] },
  };
}

function apply(text: string, ops: readonly unknown[], ctx: EngineContext): EngineOutput {
  if (ops.length > 0) {
    const first = ops[0];
    const verb =
      first !== null && typeof first === "object" && typeof (first as { op?: unknown }).op === "string"
        ? (first as { op: string }).op
        : undefined;
    throw new EngineRefusal(
      "usage",
      `${verb === undefined ? "op 0" : opAt(0, verb)}: the ${LABEL} engine takes no operations yet; ` +
        `${ctx.words.layout} lays a value chain out`,
      "usage",
      { op: 0 },
    );
  }
  return written(text, () => ({ format: [], named: new Set() }));
}

function layout(text: string, mode: ModelLayoutMode, ctx: EngineContext): EngineOutput {
  if (mode === "tidy") return written(text, (chain) => tidy(chain, ctx.words));
  if (mode === "repair") return written(text, (chain) => repair(chain, ctx.words));
  throw new EngineRefusal(
    "usage",
    `the ${LABEL} has no layout mode ${mode}; its modes: ${LAYOUT_MODES.join(", ")}`,
    "usage",
  );
}

export const valueChainEngine: ModelEngine = {
  notation: "value-chain",
  catalog: CATALOG,
  layoutModes: LAYOUT_MODES,
  apply: async (text, ops, ctx) => apply(text, ops, ctx),
  layout: async (text, mode, ctx) => layout(text, mode, ctx),
};
