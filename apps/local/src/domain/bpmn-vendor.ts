/**
 * A BPMN element's vendor attributes and extension elements in get_outline
 * (ADR 0010, docs/local-designiq-design.md#ci-tests, the canary sweep): by name
 * only, never their values or bodies. bpmn-cli's outline spells both with their
 * values (`[x:note=V, ext: x:prop]` on a node line, `attrs: x:note=V` and
 * `ext 0: x:prop value="V" body="B"` in the element view, `[x:note=V]` on a find
 * hit); they are slots the outline is not meant to show, so a value there would
 * reach the model as the file has it.
 *
 * What to rewrite comes from the engine's own view data (the `view` of bpmn-cli's
 * show, the hits of its find), never from parsing the text: every vendor entry is
 * rendered the way the engine renders it and replaced by its name. A line that
 * still names a vendor attribute with a value after that (an engine whose words
 * changed) is left out whole, so a change upstream fails closed.
 *
 * A name is a file's text too: a vendor attribute's qualified name, an
 * extension element's type and the names of its attributes and children are
 * cut at ITEM_TEXT_CAP characters in every view (`vendorName`), and the result
 * says when it cut one, so the outline ends in a cut note that sends to no view
 * (NO_MORE_CUT_NOTE).
 *
 * The engine's own properties of an element (the lane, its trigger, Camunda's
 * job type, called element or form: `props`; BPMN's own attributes in the
 * element view, isExecutable or messageRef) are its outline and stay.
 *
 * Pure: no I/O.
 */
import { cut as cutText, CUT_MARK, ITEM_TEXT_CAP } from "./outline/index.ts";

/** an element's vendor attributes (prefixed names) and the types of its extension elements */
interface VendorFacts {
  readonly attrs?: Readonly<Record<string, string>> | undefined;
  readonly extensionElements?: readonly string[] | undefined;
}

interface FlowFacts extends VendorFacts {
  readonly id: string;
}

interface NodeFacts extends VendorFacts {
  readonly id: string;
  /** the engine's own properties on the node's line (a job type, a script): bpmn-names.ts cuts a long one */
  readonly props?: Readonly<Record<string, unknown>> | undefined;
  /** the around view's vendor attributes and extension elements (grouped, or one item with its values) */
  readonly impl?:
    | { readonly attrs?: Readonly<Record<string, string>> | undefined; readonly ext?: readonly string[] | undefined }
    | undefined;
  readonly outgoing?: readonly FlowFacts[] | undefined;
  readonly boundary?: readonly NodeFacts[] | undefined;
  readonly children?: readonly NodeFacts[] | undefined;
}

/** an extension element as the element view has it */
export interface ExtensionFacts {
  readonly type: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly body?: string | undefined;
  readonly children?: readonly ExtensionFacts[] | undefined;
  readonly index?: number | undefined;
  readonly slot?: string | undefined;
}

/** bpmn-cli show's view data, as far as vendor values go */
export type EngineView =
  | {
      readonly kind: "model";
      readonly processes: ReadonlyArray<
        VendorFacts & { readonly name?: string | undefined; readonly nodes: readonly NodeFacts[] }
      >;
    }
  | {
      readonly kind: "element";
      readonly attrs: Readonly<Record<string, unknown>>;
      readonly extensions: readonly ExtensionFacts[];
    };

/** what the engine saw for an outline: show's view or find's hits */
export type EngineSeen =
  | { readonly view: EngineView }
  | { readonly hits: ReadonlyArray<{ readonly name?: string | undefined; readonly match?: string | undefined }> };

/** the line that takes the place of one that would still show a vendor value */
export const VENDOR_LINE_LEFT_OUT =
  "(a line left out: it would show the value of a vendor attribute or extension element)";

// bpmn-cli's Phrase, which words a value in a flag list
const FLAG_MAX = 60;
const IMPLEMENTATION_VALUE_MAX = 120;
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();
const quoted = (text: string): string => `"${flat(text).replace(/"/g, '\\"')}"`;
const cut = (text: string, max: number): string => {
  const f = flat(text);
  return f.length > max ? `${f.slice(0, max - 3)}...` : f;
};
const flag = (text: string, max = FLAG_MAX): string =>
  /^[^\s,[\]"]+$/.test(text) && text.length <= max ? text : quoted(cut(text, max));

/** a vendor attribute's or an extension element's name as the outline shows it: cut at ITEM_TEXT_CAP */
const vendorName = (name: string): string => cutText(name, ITEM_TEXT_CAP);

/** `type xN` per type, in the order they first appear, each as `name` shows it */
function counted(types: readonly string[], name: (type: string) => string = (type) => type): string {
  const counts = new Map<string, number>();
  for (const type of types) counts.set(type, (counts.get(type) ?? 0) + 1);
  return [...counts].map(([type, n]) => (n > 1 ? `${name(type)} x${n}` : name(type))).join(", ");
}

/**
 * an around view's extension item by name: `x:prop x2` stays, `x:prop value=V body=B` is `x:prop`, `io: in a; out b`
 * is `io`, each name cut at ITEM_TEXT_CAP
 */
function itemName(item: string): string {
  const grouped = /^([^\s:]+(?::[^\s:]+)?) (x\d+)$/.exec(item);
  if (grouped) return `${vendorName(grouped[1]!)} ${grouped[2]!}`;
  return vendorName(/^[^\s:]*(?::[^\s:]+)?/.exec(item)![0] || "extension");
}

/** one rewrite: the vendor entries of an element's flag list as the engine words them, and by name */
interface Rewrite {
  readonly from: string;
  readonly to: string;
}

/**
 * a flag list's vendor entries (ElementLine.vendorFlags): `key=value` per attribute, then `ext: types`; by name, each
 * name cut, also when the element has extension elements only
 */
function vendorFlags({ attrs, extensionElements }: VendorFacts): Rewrite | undefined {
  const entries = Object.entries(attrs ?? {});
  const types = extensionElements ?? [];
  if (entries.length === 0 && types.every((type) => vendorName(type) === type)) return undefined;
  const ext = (name?: (type: string) => string): string[] => (types.length > 0 ? [`ext: ${counted(types, name)}`] : []);
  return {
    from: [...entries.map(([k, v]) => `${k}=${flag(v)}`), ...ext()].join(", "),
    to: [...entries.map(([k]) => vendorName(k)), ...ext(vendorName)].join(", "),
  };
}

/** the around view's vendor entries (NeighbourhoodViewText.flags): attributes, then the extension items */
function implFlags(impl: NodeFacts["impl"]): Rewrite | undefined {
  const entries = Object.entries(impl?.attrs ?? {});
  const ext = impl?.ext ?? [];
  if (entries.length === 0 && ext.every((item) => itemName(item) === item)) return undefined;
  return {
    from: [...entries.map(([k, v]) => `${k}=${flag(v, IMPLEMENTATION_VALUE_MAX)}`), ...ext].join(", "),
    to: [...entries.map(([k]) => vendorName(k)), ...ext.map(itemName)].join(", "),
  };
}

function* nodesOf(nodes: readonly NodeFacts[]): Generator<NodeFacts> {
  for (const node of nodes) {
    yield node;
    yield* nodesOf(node.boundary ?? []);
    yield* nodesOf(node.children ?? []);
  }
}

/** the model view's rewrites, and the vendor attribute names no line may still give a value */
function modelRewrites(view: Extract<EngineView, { kind: "model" }>): { rewrites: Rewrite[]; keys: Set<string> } {
  const rewrites: Rewrite[] = [];
  const keys = new Set<string>();
  const add = (facts: VendorFacts): void => {
    for (const key of Object.keys(facts.attrs ?? {})) keys.add(key);
    const rewrite = vendorFlags(facts);
    if (rewrite) rewrites.push(rewrite);
  };
  for (const process of view.processes) {
    add(process);
    for (const node of nodesOf(process.nodes)) {
      add(node);
      for (const key of Object.keys(node.impl?.attrs ?? {})) keys.add(key);
      const impl = implFlags(node.impl);
      if (impl) rewrites.push(impl);
      for (const flow of node.outgoing ?? []) add(flow);
    }
  }
  return { rewrites, keys };
}

/** an extension element by name: its type, its attributes' names, whether it has a body, its children's types */
function extensionLine(ext: ExtensionFacts): string {
  const keys = Object.keys(ext.attrs);
  const parts = [
    ...(keys.length > 0 ? [`attributes ${keys.map(vendorName).join(", ")}`] : []),
    ...(ext.body?.trim() ? ["a body"] : []),
    ...(ext.children?.length
      ? [
          `children ${counted(
            ext.children.map((c) => c.type),
            vendorName,
          )}`,
        ]
      : []),
  ];
  return `${vendorName(ext.type)}${parts.length > 0 ? ` (${parts.join("; ")})` : ""}`;
}

/**
 * A vendor attribute's name, as bpmn-cli tells one (ElementText.vendorAttributes):
 * a prefixed name that is no namespace declaration, also behind a slot
 * (`definition.x:note`). The rest of the element view's attributes are BPMN's own
 * (isExecutable, calledElement, messageRef) and keep their values.
 */
const isVendorKey = (key: string): boolean => key.includes(":") && !/(?:^|\.)(?:xmlns|xsi:|xml:)/.test(key);

/** an element view attribute as bpmn-cli words it (ElementDetailText.attr) */
function attribute(key: string, value: unknown): string {
  const text =
    typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : Array.isArray(value) && value.every((v) => typeof v === "string")
          ? value.join(", ")
          : JSON.stringify(value);
  return `${key}=${/\s/.test(text) ? quoted(text) : text}`;
}

/** the element view: its attributes with a vendor attribute by name, the extension lines (up to the state line) by type */
function elementLines(lines: readonly string[], view: Extract<EngineView, { kind: "element" }>): string[] {
  const out = [...lines];
  const entries = Object.entries(view.attrs);
  const state = out.findIndex((l) => l.startsWith("state: "));
  const end = state === -1 ? out.length : state;
  let after = 0;
  if (entries.length > 0) {
    const at = out.slice(0, end).findLastIndex((l) => l.startsWith("attrs: "));
    if (at !== -1) {
      out[at] = `attrs: ${entries.map(([k, v]) => (isVendorKey(k) ? vendorName(k) : attribute(k, v))).join(" ")}`;
      after = at + 1;
    }
  }
  if (view.extensions.length > 0) {
    const first = out.slice(after, end).findIndex((l) => /^ext \S+: /.test(l));
    const start = first === -1 ? end : after + first;
    const named = view.extensions.map(
      (ext, i) => `ext ${ext.slot ? `${ext.slot}.` : ""}${ext.index ?? i}: ${extensionLine(ext)}`,
    );
    out.splice(start, end - start, ...named);
  }
  return out;
}

/**
 * A find hit's match by name: `x:note=V` (a vendor attribute) is `x:note`, and an
 * extension element's attribute or body (`x:prop value=V`, `x:prop <body>`) is its
 * type, `x:prop`: an attribute and a body that starts with `word=` read the same.
 * Each name cut at ITEM_TEXT_CAP.
 */
function matchName(match: string): string {
  const key = /^[^\s=]+(?==)/.exec(match)?.[0];
  if (key === undefined) return vendorName(match.split(" ")[0]!);
  // `calledDecision=<decision id>`: BPMN's own link, which the outline shows anyway
  return isVendorKey(key) ? vendorName(key) : match;
}

/** every vendor name `seen` holds: attribute keys, extension element types and their attributes' and children's */
function vendorNamesIn(seen: EngineSeen): string[] {
  if ("hits" in seen) return seen.hits.flatMap((h) => (h.match ? [h.match.split(/[=\s]/)[0]!] : []));
  const { view } = seen;
  if (view.kind === "element") {
    const extension = (ext: ExtensionFacts): string[] => [
      ext.type,
      ...Object.keys(ext.attrs),
      ...(ext.children ?? []).flatMap(extension),
    ];
    return [...Object.keys(view.attrs).filter(isVendorKey), ...view.extensions.flatMap(extension)];
  }
  const names: string[] = [];
  const add = (facts: VendorFacts): void => {
    names.push(...Object.keys(facts.attrs ?? {}), ...(facts.extensionElements ?? []));
  };
  for (const process of view.processes) {
    add(process);
    for (const node of nodesOf(process.nodes)) {
      add(node);
      names.push(...Object.keys(node.impl?.attrs ?? {}), ...(node.impl?.ext ?? []).map((item) => item.split(" ")[0]!));
      for (const flow of node.outgoing ?? []) add(flow);
    }
  }
  return names;
}

/**
 * The engine's outline text with every vendor attribute and extension element
 * by name only, each name cut at ITEM_TEXT_CAP: what the engine saw (`seen`) says
 * which entries those are. `cut` says whether the text shows a cut name.
 */
export function withoutVendorValues(outline: string, seen: EngineSeen | undefined): { text: string; cut: boolean } {
  if (seen === undefined) return { text: outline, cut: false };
  const text = namedOnly(outline, seen);
  const cuts = vendorNamesIn(seen)
    .map(vendorName)
    .filter((name) => name.endsWith(CUT_MARK));
  return { text, cut: cuts.some((name) => text.includes(name)) };
}

function namedOnly(outline: string, seen: EngineSeen): string {
  if ("hits" in seen) {
    let text = outline;
    const matches = seen.hits.flatMap((h) => (h.match ? [h.match] : []));
    for (const match of matches) text = text.split(` [${match}]`).join(` [${matchName(match)}]`);
    return text
      .split("\n")
      .map((l) => (matches.some((m) => matchName(m) !== m && l.includes(`[${m}]`)) ? VENDOR_LINE_LEFT_OUT : l))
      .join("\n");
  }
  const { view } = seen;
  if (view.kind === "element") {
    const keys = Object.keys(view.attrs).filter(isVendorKey);
    return leftOut(elementLines(outline.split("\n"), view), keys).join("\n");
  }
  const { rewrites, keys } = modelRewrites(view);
  let text = outline;
  // the longest first: one element's entries can hold another's
  for (const { from, to } of rewrites.sort((a, b) => b.from.length - a.from.length)) {
    if (from !== to) text = text.split(from).join(to);
  }
  return leftOut(text.split("\n"), [...keys]).join("\n");
}

/** each line that still gives a vendor attribute a value, left out */
function leftOut(lines: readonly string[], keys: readonly string[]): string[] {
  return lines.map((l) => (keys.some((k) => l.includes(`${k}=`)) ? VENDOR_LINE_LEFT_OUT : l));
}
