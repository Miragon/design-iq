/**
 * A Wardley map's outline: the elements the canvas addresses (from
 * extractModelGraph, so the ids are the canvas's) with evolution and
 * visibility spelled `evo 0.62 vis 0.40`, never with the DSL's brackets, plus
 * links, pipelines, annotations and notes. What the ModelGraph leaves out
 * (annotations, notes, evolve targets, decorators, pipeline blocks) comes from
 * a small reader of the lines: domain/ may import no npm parser (pnpm arch,
 * domain-is-pure), and @designiq/notations reads only the addressable part.
 * View element adds the element's own DSL lines, the one place coordinates
 * may appear.
 */
import type { ModelGraph } from "@designiq/notations/extract";

import { cut, ELEMENT_TEXT_CAP } from "./budget.ts";
import { dslLine, keywordOf, type SourceLine, wardleyLines } from "./dsl.ts";
import type { DslLine, GraphModel, Item, Link } from "./graph.ts";

const COORDS = /\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/;
const COMPONENT_KEYWORDS = ["component", "market", "ecosystem", "build", "buy", "outsource"];
const METHODS = new Set(["build", "buy", "outsource"]);
const FAMILY: Readonly<Record<string, readonly string[]>> = {
  component: COMPONENT_KEYWORDS,
  anchor: ["anchor"],
  pipeline: ["pipeline"],
  submap: ["submap"],
  accelerator: ["accelerator", "deaccelerator"],
};

/** a name or text as the DSL writes it: a line break as a literal \n */
const written = (label: string): string => label.replace(/\r?\n/g, "\\n");
const readBreaks = (text: string): string => text.replace(/\\n/g, "\n");
const slug = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_/, "")
    .replace(/_$/, "") || "x";
const num = (value: unknown): string => (typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : "?");

/** a link line: a `->` or a flow (`+>`, `+<`, `+<>`, `+'value'>`) and no coordinates before its `;` */
function isLink(code: string): boolean {
  const semi = code.indexOf(";");
  const core = semi >= 0 ? code.slice(0, semi) : code;
  return !COORDS.test(core) && (/->/.test(core) || /\+('[^']*')?(<>|>|<)/.test(core));
}

/** the statements the parser reads as such though they hold an arrow (`evolve Tea->Leaf Tea 0.7` renames) */
const LINK_LIKE_STATEMENTS = new Set([
  "title",
  "style",
  "size",
  "evolution",
  "y-axis",
  "annotations",
  "annotation",
  "evolve",
  "line",
]);

/**
 * A link line as the parser reads it: one that begins with a statement keyword
 * is a link only when the names on both sides of its `->` are declared
 * (`evolve Tea -> Leaf Tea 0.7` evolves Tea, unless "evolve Tea" and
 * "Leaf Tea 0.7" are both elements)
 */
function readsAsLink(code: string, keyword: string, names: ReadonlySet<string>): boolean {
  if (!isLink(code)) return false;
  if (!LINK_LIKE_STATEMENTS.has(keyword)) return true;
  const semi = code.indexOf(";");
  const core = semi >= 0 ? code.slice(0, semi) : code;
  const arrow = /->/.exec(core) ?? /\+('[^']*')?(<>|>|<)/.exec(core);
  return (
    arrow !== null &&
    names.has(core.slice(0, arrow.index).trim()) &&
    names.has(core.slice(arrow.index + arrow[0].length).trim())
  );
}

/** the name a declaration line gives: the text after the keyword up to the coordinates (or a block's brace) */
function declaredName(code: string, keyword: string): string {
  const rest = code.slice(keyword.length);
  const at = rest.indexOf("[");
  let name = (at >= 0 ? rest.slice(0, at) : rest).trim();
  if (keyword === "pipeline") name = name.replace(/\{\s*$/, "").trim();
  return name;
}

/** the end of a bracket group starting at `from` (nested lists included), or -1 */
function bracketEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

interface Annotation {
  readonly number: number;
  readonly text: string;
  readonly line: number;
}

interface Reading {
  readonly annotations: Annotation[];
  readonly notes: Array<{ text: string; line: number }>;
  /** source name → evolve target and new name, the last evolve of that name (the parser keeps it) */
  readonly evolve: Map<string, { target: number; to?: string }>;
  /** source name → decorators the lines give it */
  readonly decorators: Map<string, Set<string>>;
  /** names declared with `deaccelerator` */
  readonly deaccelerators: Set<string>;
  /** component name → the pipeline whose block holds it */
  readonly blockChildren: Map<string, string>;
  attitudes: number;
  drawings: number;
}

function read(lines: readonly SourceLine[], names: ReadonlySet<string>): Reading {
  const reading: Reading = {
    annotations: [],
    notes: [],
    evolve: new Map(),
    decorators: new Map(),
    deaccelerators: new Set(),
    blockChildren: new Map(),
    attitudes: 0,
    drawings: 0,
  };
  const decorate = (name: string, decorator: string): void => {
    const set = reading.decorators.get(name) ?? new Set();
    set.add(decorator);
    reading.decorators.set(name, set);
  };
  let lastPipeline: string | undefined;
  let block: string | undefined;
  for (const { code: raw, line } of lines) {
    let code = raw;
    if (code.startsWith("{") && lastPipeline !== undefined) {
      block = lastPipeline;
      code = code.slice(1).trim();
    }
    if (code === "}" || (block !== undefined && code.startsWith("}"))) {
      block = undefined;
      code = code.slice(1).trim();
    }
    if (!code) continue;
    const closes = block !== undefined && code.endsWith("}");
    if (closes) code = code.slice(0, -1).trim();
    const keyword = keywordOf(code);
    const rest = code.slice(keyword.length).trim();
    if (block !== undefined && keyword === "component") {
      const name = declaredName(code, keyword);
      if (name && !reading.blockChildren.has(name)) reading.blockChildren.set(name, block);
      if (closes) block = undefined;
      continue;
    }
    lastPipeline = undefined;
    if (closes) block = undefined;
    if (readsAsLink(code, keyword, names)) continue;
    if (keyword === "annotation") {
      const number = /^(\d+)/.exec(rest);
      const after = rest.replace(/^\d+\s*/, "");
      const at = after.indexOf("[");
      const end = at >= 0 ? bracketEnd(after, at) : -1;
      if (end < 0) continue;
      const text = after
        .slice(end + 1)
        .replace(/^\s*\(\s*color\s+[^()]*\)\s*/i, "")
        .trim();
      reading.annotations.push({
        number: number ? Number(number[1]) : reading.annotations.length + 1,
        text: readBreaks(text),
        line,
      });
    } else if (keyword === "note") {
      const at = COORDS.exec(rest);
      if (at) reading.notes.push({ text: readBreaks(rest.slice(0, at.index).trim()), line });
    } else if (keyword === "evolve") {
      // a repeated evolve replaces the one before, as the parser reads it ("Repeated evolve for ...")
      const evolve = evolveOf(rest);
      if (evolve) {
        reading.evolve.set(evolve.from, { target: evolve.target, ...(evolve.to ? { to: readBreaks(evolve.to) } : {}) });
      }
    } else if (COMPONENT_KEYWORDS.includes(keyword)) {
      const at = COORDS.exec(rest);
      if (!at) {
        if (METHODS.has(keyword) && rest) decorate(rest, keyword);
        continue;
      }
      const name = rest.slice(0, at.index).trim();
      if (keyword !== "component") decorate(name, keyword);
      const suffix = rest.slice(at.index + at[0].length);
      for (const group of suffix.matchAll(/\(([^()]*)\)/g)) {
        for (const word of group[1]!.split(",").map((w) => w.trim().toLowerCase())) {
          if (word === "market" || word === "ecosystem" || METHODS.has(word)) decorate(name, word);
        }
      }
      if (/\binertia\b/i.test(suffix)) decorate(name, "inertia");
    } else if (keyword === "pipeline") {
      const name = declaredName(code, keyword);
      if (code.endsWith("{")) block = name;
      else lastPipeline = name;
    } else if (keyword === "deaccelerator") {
      reading.deaccelerators.add(declaredName(code, keyword));
    } else if (keyword === "pioneers" || keyword === "settlers" || keyword === "townplanners") {
      if (code.includes("[")) reading.attitudes++;
    } else if (keyword === "line") {
      if (/\[\s*\[/.test(rest)) reading.drawings++;
    }
  }
  return reading;
}

/** ids as the DSL allocates them: `<prefix>_<slug>`, `_2` on a repeat */
function allocator(): (prefix: string, label: string) => string {
  const used = new Set<string>();
  return (prefix, label) => {
    const base = `${prefix}_${slug(label)}`;
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    return id;
  };
}

export interface WardleyOutline {
  readonly model: GraphModel;
  readonly counts: Record<string, number>;
}

export function wardleyModel(graph: ModelGraph, text: string): WardleyOutline {
  const lines = wardleyLines(text);
  const names: ReadonlySet<string> = new Set(graph.nodes.map((n) => written(n.name ?? "")));
  const reading = read(lines, names);
  const pipelineIds = new Map(
    graph.nodes.filter((n) => n.type === "pipeline").map((n) => [written(n.name ?? ""), n.id] as const),
  );
  const items: Item[] = [];
  const lineOfItem = new Map<string, () => DslLine[]>();

  for (const node of graph.nodes) {
    const name = node.name ?? "";
    const source = written(name);
    const extra = node.extra ?? {};
    const facts: string[] = [];
    let type = node.type;
    if (node.type === "pipeline") {
      facts.push(`evo ${num(extra.evolutionStart)} to ${num(extra.evolutionEnd)} vis ${num(extra.visibility)}`);
    } else {
      facts.push(`evo ${num(extra.evolution)} vis ${num(extra.visibility)}`);
      if (typeof extra.stage === "string") facts[0] += ` (${extra.stage})`;
    }
    if (node.type === "component") {
      const evolve = reading.evolve.get(source);
      if (evolve) facts.push(`evolves to ${num(evolve.target)}${evolve.to ? ` as "${cut(evolve.to)}"` : ""}`);
      const decorators = reading.decorators.get(source);
      if (decorators)
        facts.push(...["market", "ecosystem", "inertia", "build", "buy", "outsource"].filter((d) => decorators.has(d)));
    }
    if (node.type === "accelerator" && reading.deaccelerators.has(source)) type = "deaccelerator";
    const pipeline = node.type === "component" ? reading.blockChildren.get(source) : undefined;
    const container = pipeline !== undefined ? pipelineIds.get(pipeline) : undefined;
    items.push({
      id: node.id,
      type,
      block: `${node.type}s`,
      ...(name ? { name } : {}),
      detail: facts.join(" · "),
      ...(container ? { in: container } : {}),
    });
    lineOfItem.set(node.id, () => declarationLines(lines, node.type, name, names));
  }

  const alloc = allocator();
  for (const annotation of reading.annotations) {
    const id = alloc("anno", String(annotation.number));
    items.push({
      id,
      type: "annotation",
      block: "annotations",
      detail: `#${annotation.number}`,
      text: annotation.text,
    });
    lineOfItem.set(id, () => ownLines(lines, [annotation.line]));
  }
  for (const note of reading.notes) {
    const id = alloc("note", note.text || "note");
    items.push({ id, type: "note", block: "notes", ...(note.text ? { text: note.text } : {}) });
    lineOfItem.set(id, () => ownLines(lines, [note.line]));
  }

  const links: Link[] = graph.edges.map((edge) => ({
    from: edge.from,
    to: edge.to,
    ...(edge.name ? { label: edge.name } : {}),
    ...(edge.kind === "flow" ? { detail: "flow" } : {}),
  }));
  const count = (type: string): number => graph.nodes.filter((n) => n.type === type).length;
  const counts: Record<string, number> = {
    components: count("component"),
    anchors: count("anchor"),
    pipelines: count("pipeline"),
    submaps: count("submap"),
    accelerators: count("accelerator"),
    links: links.length,
    annotations: reading.annotations.length,
    notes: reading.notes.length,
    attitudes: reading.attitudes,
    drawings: reading.drawings,
  };
  const title = graph.meta?.title;
  return {
    counts,
    model: {
      title: typeof title === "string" ? title : null,
      blocks: [
        { key: "anchors", title: "anchors" },
        { key: "components", title: "components" },
        { key: "pipelines", title: "pipelines" },
        { key: "submaps", title: "submaps" },
        { key: "accelerators", title: "accelerators" },
        { key: "annotations", title: "annotations" },
        { key: "notes", title: "notes" },
      ],
      items,
      links,
      linkNoun: ["link", "links"],
      dslLines: (item) => lineOfItem.get(item.id)?.() ?? [],
    },
  };
}

/**
 * An evolve line after its keyword (`<from>[->]<to> <target> (decorators) label [..]`):
 * the name it evolves, the new name and the target; undefined when it does not read
 */
function evolveOf(rest: string): { from: string; to?: string; target: number } | undefined {
  const core = rest
    .replace(/\blabel\s*\[[^\]]*\]\s*$/i, "")
    .replace(/(\s*\([^()]*\))+\s*$/, "")
    .trim();
  const match = /^(.*\S)\s+(-?\d*\.?\d+)$/.exec(core);
  if (!match) return undefined;
  const [from, to] = match[1]!.split("->").map((part) => part.trim());
  return from ? { from, ...(to ? { to } : {}), target: Number(match[2]) } : undefined;
}

/** the DSL lines with these 1-based numbers, as view element shows them */
const ownLines = (lines: readonly SourceLine[], numbers: readonly number[]): DslLine[] =>
  numbers.flatMap((line) => dslLine(lines[line - 1], ELEMENT_TEXT_CAP) ?? []);

/**
 * An element's own lines: its declaration (a duplicate the DSL renamed "X 2"
 * is the second "X"), and for a component its evolve and method lines.
 */
function declarationLines(
  lines: readonly SourceLine[],
  type: string,
  label: string,
  names: ReadonlySet<string>,
): DslLine[] {
  const family = FAMILY[type] ?? [type];
  const name = written(label);
  const declaring = (wanted: string): SourceLine[] =>
    lines.filter(({ code }) => {
      const keyword = keywordOf(code);
      return (
        family.includes(keyword) &&
        !isLink(code) &&
        (code.includes("[") || keyword === "pipeline") &&
        declaredName(code, keyword) === wanted
      );
    });
  let found = declaring(name);
  if (found.length === 0) {
    const repeat = /^(.*) (\d+)$/.exec(name);
    const nth = repeat ? declaring(repeat[1]!)[Number(repeat[2]) - 1] : undefined;
    found = nth ? [nth] : [];
  }
  const own = found.slice(0, 1);
  if (type === "component") {
    for (const source of lines) {
      const keyword = keywordOf(source.code);
      const rest = source.code.slice(keyword.length).trim();
      // the name the line evolves, read as read() reads it: "evolve Tea Cup 0.8" is no line of Tea's
      if (keyword === "evolve" && evolveOf(rest)?.from === name && !readsAsLink(source.code, keyword, names))
        own.push(source);
      else if (METHODS.has(keyword) && !source.code.includes("[") && rest === name) own.push(source);
    }
  }
  return ownLines(
    lines,
    own.map((source) => source.line).sort((a, b) => a - b),
  );
}
