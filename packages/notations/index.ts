/**
 * @designiq/notations — the ONE place that knows what a modeling notation is.
 *
 * The descriptor here is pure DATA (extensions, media kind, noun, doc shape,
 * graph hints) — this module is imported EAGERLY by the web SPA and must stay
 * zero-dep and browser-safe (CI: notations-index-and-derive-stay-browser-safe).
 * BEHAVIOR attaches per capability in sibling modules keyed by descriptor id,
 * statically composed:
 *   - ./extract    raw file text → generic ModelGraph (extractModelGraph)
 *   - ./elements   the element ids a todo anchors to (modelElements) and the
 *                  closest ones to an id a model does not have (closestElements)
 *   - ./derive     ModelGraph → derived views (deriveView + the rich per-
 *                  notation views deriveProcess/deriveDecision)
 *   - ./templates  blank-model file content (templateFor)
 *   - ./refs       the typed cross-model references a model emits (refsOf):
 *                  calls, decides, and the models a board shows
 *   - ./graph      flow analyses over a ModelGraph per graphHints (flowEdgeKinds,
 *                  enumeratePaths, findCycles): the path and cycle tools of the
 *                  stdio servers
 *   - ./retarget   the write side of ./refs: a rename (retargetRefs) and a
 *                  move (retargetMovedPaths) rewrite the models that point at it
 *   - ./codecs     the canonical at-rest text of a STRUCTURED notation's live
 *                  document (docCodecFor): encode, a total decode and a strict
 *                  check; the board's comes from @miragon/board-schema-model
 *   - ./counts     a repo's model-count line (repoCountsLine) — web cards + VS Code picker
 *   - ./content    content-repo discovery over any checkout (Node-only)
 *   - ./markdown   the fenced code blocks of a Markdown document, as
 *                  CommonMark reads them (the validator's fence check)
 *   - ./mermaid    how Mermaid reads a diagram (its diagram types, the code
 *                  its parser sees): the check of a ```mermaid fence and the
 *                  web renderer's error lines. A diagram is no notation of
 *                  its own: it lives as a fence in a Markdown document
 *   - @miragon/design-iq-validator  checkModel — the platform check per notation (the
 *                  checkers stay OUT of this package: the published
 *                  designiq-validate binary owns them)
 *
 * Adding a notation = one descriptor here + one entry per capability it
 * offers. A descriptor with no capabilities still gets everything generic:
 * live room, Monaco editing, discovery, listing, release, history. A
 * structured one needs its codec (./codecs) as well; its source in Monaco is
 * read-only.
 */

export type MediaKind = "xml" | "json" | "dsl" | "markdown";

/** the CRDT strategy of a notation's live document — "text" is one shared
 *  Y.Text; "structured" (element-wise Y.Map, epic #118 step 8) is a canvas
 *  whose elements merge one by one, the board's. A structured notation needs
 *  a codec in ./codecs (DOC_CODECS): its at-rest text is the codec's, and
 *  without one the Live Host would open its files as text */
export type DocShape = "text" | "structured";

export interface NotationDescriptor {
  /** stable id, used as key in tooling and per-capability registries */
  id: string;
  label: string;
  /** how listings/tools name ONE artifact of this notation — drives tool COPY
   *  (error messages, capability listings). Deliberately NOT tool names: the
   *  existing *_process/*_decision names are wire-pinned and the noun scheme
   *  would mint new parallel names (#123, recorded on the ticket). */
  noun: { singular: string; plural: string };
  /** file suffixes, compound suffixes allowed (".vc.json") — longest wins */
  extensions: string[];
  mediaKind: MediaKind;
  docShape: DocShape;
  /** Monaco language id for the text view of this notation (a structured
   *  notation's is read-only: the canonical text of its codec) */
  monacoLanguage: string;
  /** what "flow" means in this notation's ModelGraph — lets generic graph
   *  analyses (path enumeration, cycles) work per notation instead of
   *  hard-coding BPMN vocabulary (consumed by ./graph) */
  graphHints?: { flowEdgeKinds: string[]; entryNodeTypes: string[] };
  /** todos are filed on its models: work items in the repo's own issue
   *  tracker, anchored to one model and optionally to elements of it. Absent
   *  = not offered (a decision has no todos yet) */
  todos?: true;
}

export const NOTATIONS: readonly NotationDescriptor[] = [
  {
    id: "bpmn",
    label: "BPMN 2.0",
    noun: { singular: "process", plural: "processes" },
    extensions: [".bpmn"],
    mediaKind: "xml",
    docShape: "text",
    monacoLanguage: "xml",
    todos: true,
    graphHints: { flowEdgeKinds: ["sequenceFlow"], entryNodeTypes: ["startEvent"] },
  },
  {
    id: "dmn",
    label: "DMN",
    noun: { singular: "decision", plural: "decisions" },
    extensions: [".dmn"],
    mediaKind: "xml",
    docShape: "text",
    monacoLanguage: "xml",
    graphHints: { flowEdgeKinds: ["informationRequirement"], entryNodeTypes: [] },
  },
  {
    id: "wardley",
    label: "Wardley Map",
    noun: { singular: "Wardley Map", plural: "Wardley Maps" },
    extensions: [".owm", ".wmap"],
    mediaKind: "dsl",
    docShape: "text",
    monacoLanguage: "plaintext",
    todos: true,
    graphHints: { flowEdgeKinds: ["dependency"], entryNodeTypes: [] },
  },
  {
    id: "team-topology",
    label: "Team Topology",
    noun: { singular: "Team Topology", plural: "Team Topologies" },
    extensions: [".tt", ".ttm.json"],
    mediaKind: "json",
    docShape: "text",
    monacoLanguage: "json",
    todos: true,
  },
  {
    id: "event-storming",
    label: "Event Storming",
    noun: { singular: "Event Storming board", plural: "Event Storming boards" },
    extensions: [".storm"],
    mediaKind: "dsl",
    docShape: "text",
    monacoLanguage: "plaintext",
    todos: true,
    graphHints: { flowEdgeKinds: ["arrow"], entryNodeTypes: [] },
  },
  {
    id: "context-map",
    label: "Context Map",
    noun: { singular: "Context Map", plural: "Context Maps" },
    extensions: [".cm.json"],
    mediaKind: "json",
    docShape: "text",
    monacoLanguage: "json",
    todos: true,
    // every relationship pattern is an edge kind; the asymmetric ones point
    // upstream → downstream, the symmetric ones simply from → to
    graphHints: {
      flowEdgeKinds: ["partnership", "shared-kernel", "customer-supplier", "upstream-downstream", "separate-ways"],
      entryNodeTypes: [],
    },
  },
  {
    id: "value-chain",
    label: "Value Chain",
    noun: { singular: "Value Chain", plural: "Value Chains" },
    extensions: [".vc.json"],
    mediaKind: "json",
    docShape: "text",
    monacoLanguage: "json",
    todos: true,
  },
  {
    // a document, and the home of every diagram-as-code: a ```mermaid fence
    // next to the prose that explains it, never a file of its own
    id: "markdown",
    label: "Markdown",
    noun: { singular: "document", plural: "documents" },
    extensions: [".md"],
    mediaKind: "markdown",
    docShape: "text",
    monacoLanguage: "markdown",
    todos: true,
  },
  {
    // a canvas of the repository's own files: its models (each edited in
    // place by its own editor and saved in its own file), notes, images,
    // groups and arrows. It stores where a file sits, never what is in it.
    // STRUCTURED: an element-wise live document, one JSON line per element at
    // rest (./codecs, @miragon/board-schema-model). "jsonl" is a small Monarch
    // language the web shell registers: JSON lines are no single JSON value,
    // so "json" would mark every line after the first as an error
    id: "board",
    label: "Board",
    noun: { singular: "board", plural: "boards" },
    extensions: [".board"],
    mediaKind: "json",
    docShape: "structured",
    monacoLanguage: "jsonl",
  },
];

export function byId(id: string): NotationDescriptor | undefined {
  return NOTATIONS.find((n) => n.id === id);
}

/** whether todos are filed on models of this notation (descriptor `todos`) */
export function hasTodos(notationId: string | undefined): boolean {
  return notationId !== undefined && byId(notationId)?.todos === true;
}

/** longest-suffix winner across every registered extension, so ".vc.json"
 *  beats a hypothetical ".json" — shared by byExtension and modelStem */
function longestMatch(path: string): { notation: NotationDescriptor; ext: string } | undefined {
  let best: { notation: NotationDescriptor; ext: string } | undefined;
  for (const n of NOTATIONS) {
    for (const ext of n.extensions) {
      if (path.endsWith(ext) && ext.length > (best?.ext.length ?? 0)) {
        best = { notation: n, ext };
      }
    }
  }
  return best;
}

export function byExtension(path: string): NotationDescriptor | undefined {
  return longestMatch(path)?.notation;
}

/**
 * The file stem that IS a model's id (the content contract: a process is its
 * .bpmn file, a decision its .dmn file). Strips the FULL registered extension,
 * so compound suffixes resolve correctly ("a.vc.json" → "a", never "a.vc");
 * unknown extensions fall back to stripping the final dot-suffix.
 */
export function modelStem(path: string): string {
  const base = path.split("/").pop() ?? path;
  const ext = longestMatch(base)?.ext;
  return ext ? base.slice(0, -ext.length) : base.replace(/\.[^.]+$/, "");
}

/**
 * Where the model a path names went: a move keeps the file stem (the model's
 * id) and stems are unique per notation, so the one listed model with the
 * path's notation and stem is that model, now in another folder. Undefined
 * while the path itself is listed, for a path of no notation, and when no
 * single model matches (a deleted or renamed one — a rename changes the id).
 */
export function movedModelPath(
  path: string,
  models: ReadonlyArray<{ path: string; notation: string; id: string }>,
): string | undefined {
  const notation = byExtension(path)?.id;
  if (!notation || models.some((m) => m.path === path)) return undefined;
  const id = modelStem(path);
  const matches = models.filter((m) => m.notation === notation && m.id === id);
  return matches.length === 1 ? matches[0]?.path : undefined;
}

/**
 * Derive a process id (= file stem, kebab-case) from a human title — the ONE
 * slug rule the create-process backend and the web client's live preview
 * share. "" means the title contains nothing usable (caller rejects).
 */
export function processIdFromName(name: string): string {
  return name
    .normalize("NFKD") // decompose accents (\u00e4 -> a + combining mark), stripped next
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00df/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const NOTATION_EXTENSIONS: readonly string[] = NOTATIONS.flatMap((n) => n.extensions);

/**
 * Everything the Live Host serves as a collaborative document: all notation
 * files plus the text artifacts that live next to them.
 */
export const EDITABLE_EXTENSIONS: readonly string[] = [...NOTATION_EXTENSIONS, ".yaml", ".yml"];
