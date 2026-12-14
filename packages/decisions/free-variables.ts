/**
 * The variables a FEEL expression reads, from feelin's parse tree: the text is
 * parsed, never evaluated (freeVariablesOf, model.ts). Every name the text
 * reads (a `VariableName`) counts where nothing in the text binds it and it is
 * none of the engine's built-in functions, in the order the text reads it,
 * each once.
 *
 * A name is bound where the engine binds it: by `for`, `some` and `every` in
 * the iteration contexts after its own and in the body (a `for` also binds
 * `partial` there), by a function's parameters in its body, by a context's
 * keys in the entries after them, and by a filter's `item` in a test
 * (`orders[item.amount > 100]`), which an `if` of tests and arithmetic of
 * tests are too, as the engine types them. Nothing binds `__proto__`: the
 * engine sets each binding by assignment, which sets no key of that name.
 * Names are compared as the engine compares them with a context's keys
 * (lezer-feel's normalizeContextKey), and a name is reported as the engine
 * writes it: its words joined by one space. A name with an apostrophe is left
 * out, as the old reading of the engine's warning left it out.
 *
 * A function a context's entry holds (its value, an element of a list or a
 * branch of an `if` there) reads the context as it is when the function is
 * called, its own key included: a key written after the function is bound in
 * its body where no call can come before the key is written. A call can come
 * from the first entry that reads the function's key outside the functions of
 * the context's entries, or from wherever a function that reads it is called
 * (`{netto: function(b) b / (1 + satz), satz: 0.19, r: netto(Betrag)}.r` reads
 * `Betrag`, `{f: function() g, r: f(), g: 1}.r` reads `g`).
 *
 * The analysis asked the engine before: it evaluated the text against an
 * empty context and read the names the engine warned it could not find. A
 * loop or a recursion in a literal expression ran without bound there:
 * `count(for a in 1..8000, b in 1..8000 return 0)` ran 64 million iterations
 * and the validator's decision gate out of memory after a minute, and every
 * caller of the analysis (the validator, both MCP servers, the Live Host's
 * release check, the Checks panel in the browser) ran it on whatever text a
 * file held. Now it costs feelin's parse, which the evaluation took too, and
 * one pass over the tree, in which each call reads its function's parameters
 * once and each name a body reads of them counts once.
 *
 * It names what the evaluation named wherever the evaluation reads every name
 * of the text. Where the evaluation reads a part only, the walk names more:
 * the branch an `if` does not take with every variable null (`if a then b
 * else c` read `a` and `c`), the body of a loop over a list that is null, the
 * arguments of a call of a name that is no function, the body of a function
 * no one calls, the value `between` compares when a bound is null, the names
 * of an element a filter's test reads (`[{a: 1}][a > 0]`), a type `instance
 * of` names after its first name, which the engine looks up in that name's
 * value, and every name of a text the engine failed on while it ran. So does
 * a key written after a function that reads it, where the function's key is
 * read before the key is written (`{f: function() g, h: f, g: 1, r: h()}.r`
 * reads `g`), or the function is held otherwise (passed to a call). Such a
 * name comes where the walk meets it first, so it may come before a name the
 * evaluation read first, and so may a name a function's body reads, as the
 * walk reads the body where the function is written, not where it is called.
 * It does not read a filter's test where the value filtered is a name nothing
 * binds, as the evaluation did not (`orders[amount > 100]` reads `orders`),
 * unless that filter is in another filter's test, where a key of the element
 * tested may bind the name, or a context writes the name later; nor a type
 * that `instance of` names and the engine checks itself (`number`,
 * `list<string>`).
 *
 * A parameter a call leaves out is null in the function's body whatever a
 * scenario holds under its name, and the engine warned about it all the same:
 * the walk names it too where the function is written in the call or is held
 * by a context's entry (not in a list) and called by its key (`{f: function(a,
 * b) b, r: f(1)}.r` reads `b`), written before the call or after it. A function called
 * through another name, a path or a list is not followed, so a parameter such
 * a call leaves out is the one name the evaluation named and the walk does
 * not. A key that more than MAX_CONTEXTS contexts around a read write after
 * it, or one context more than MAX_WRITES times, is not followed either: the
 * walk then counts every such read as made where nothing writes the key, and
 * every parameter of a function an entry holds as left out.
 *
 * Isomorphic: feelin's parser, no Node API.
 */
import { parseExpression } from "feelin";

import type { ContextNames } from "./context-names.ts";
import { type FeelBudget, feelTokens, feelWeight, isTooLarge } from "./feel-size.ts";

/** a FEEL identifier read as a plain variable without a parse */
const SIMPLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** a name as the engine compares it with a context's keys: lezer-feel's normalizeContextKey */
const keyOf = (name: string): string =>
  name
    .replace(/\s*([./\-'+]|\*\*?)\s*/g, " $1 ")
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * The names of the engine's built-in functions (the keys of feelin 8.2.2's `builtins`): a name nothing in the text
 * binds that is one of these reads the function. free-variables.test.ts holds the list to the engine's own.
 */
export const BUILTIN_NAMES: readonly string[] = [
  ...["number", "string", "date", "date and time", "time", "duration", "years and months duration", "@", "now"],
  ...["today", "not", "substring", "string length", "upper case", "lower case", "substring before"],
  ...["substring after", "replace", "contains", "matches", "starts with", "ends with", "split", "string join"],
  ...["list contains", "list replace", "count", "min", "max", "sum", "mean", "all", "any", "sublist", "append"],
  ...["concatenate", "insert before", "remove", "reverse", "index of", "union", "distinct values", "flatten"],
  ...["product", "median", "stddev", "mode", "decimal", "floor", "ceiling", "abs", "round up", "round down"],
  ...["round half up", "round half down", "modulo", "sqrt", "log", "exp", "odd", "even", "is", "before", "after"],
  ...["meets", "met by", "overlaps", "overlaps before", "overlaps after", "finishes", "finished by", "includes"],
  ...["during", "starts", "started by", "coincides", "day of year", "day of week", "month of year", "week of year"],
  ...["sort", "get value", "get entries", "context", "context merge", "context put"],
];
const BUILTINS: ReadonlySet<string> = new Set(BUILTIN_NAMES.map(keyOf));

/** the types `instance of` checks itself, without reading a name (feelin's NAMED_TYPE_CHECKS) */
const CHECKED_TYPES: ReadonlySet<string> = new Set([
  ...["Any", "Null", "number", "string", "boolean", "date", "time", "date and time", "duration"],
  ...["days and time duration", "years and months duration", "context", "list", "range", "function"],
]);

/** the expressions feelin types "test" by themselves */
const TESTS: ReadonlySet<string> = new Set([
  ...["Comparison", "Disjunction", "Conjunction", "InstanceOfExpression", "QuantifiedExpression"],
  ...["SimplePositiveUnaryTest", "Interval"],
]);

/**
 * The contexts around a read the walk asks, innermost first, whether they write the name read after the entry it is
 * read in, and the entries of one context it follows that write it then. Past either, the walk gives up following
 * those writes: every such read counts as made where nothing writes the key, and every parameter of a function an
 * entry holds as left out, which only adds names.
 */
const MAX_CONTEXTS = 8;
const MAX_WRITES = 8;

/** a node of feelin's parse tree, as far as the walk reads it */
interface FeelNode {
  readonly name: string;
  readonly type: { readonly isError: boolean; readonly isSkipped: boolean };
  readonly from: number;
  readonly to: number;
  readonly firstChild: FeelNode | null;
  readonly nextSibling: FeelNode | null;
}

/** a node's children, without the comments between them */
function childrenOf(node: FeelNode): FeelNode[] {
  const children: FeelNode[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (!child.type.isSkipped) children.push(child);
  }
  return children;
}

/** the node in the parentheses around it: `((x))` is `x` */
function inner(node: FeelNode): FeelNode {
  let at = node;
  for (;;) {
    const within = at.name === "ParenthesizedExpression" ? childrenOf(at)[1] : undefined;
    if (within === undefined) return at;
    at = within;
  }
}

/**
 * whether feelin types `node` "test", so that a filter tests each element with it and binds `item` and the element's
 * keys in it: a test's own expression, an `if` both of whose branches are tests, or arithmetic of tests (feelin's
 * coalecenseTypes)
 */
function isTest(node: FeelNode): boolean {
  const open = [node];
  while (open.length > 0) {
    const at = inner(open.pop()!);
    if (TESTS.has(at.name)) continue;
    const children = childrenOf(at);
    if (at.name === "IfExpression" && children[3] !== undefined) {
      open.push(children[3]);
      if (children[5] !== undefined) open.push(children[5]);
    } else if (at.name === "ArithmeticExpression" && children.length === 3) open.push(children[0]!, children[2]!);
    else if (at.name === "ArithmeticExpression" && children.length === 2) open.push(children[1]!);
    else return false;
  }
  return true;
}

/**
 * the functions a context's entry holds in its value, which the engine reads no sooner than it calls one: the value
 * itself, an element of a list or a branch of an `if` there, in parentheses or not. Each reads the context the
 * engine is filling, as it is when the function is called. The ones no list holds are the value the entry's key
 * calls.
 */
function heldFunctions(value: FeelNode): { held: FeelNode[]; called: FeelNode[] } {
  const held: FeelNode[] = [];
  const called: FeelNode[] = [];
  const open: Array<{ node: FeelNode; listed: boolean }> = [{ node: value, listed: false }];
  while (open.length > 0) {
    const { node, listed } = open.pop()!;
    const at = inner(node);
    const children = childrenOf(at);
    if (at.name === "FunctionDefinition") {
      held.push(at);
      if (!listed) called.push(at);
    } else if (at.name === "List") {
      for (let n = children.length - 1; n >= 0; n--) open.push({ node: children[n]!, listed: true });
    } else if (at.name === "IfExpression") {
      if (children[5] !== undefined) open.push({ node: children[5], listed });
      if (children[3] !== undefined) open.push({ node: children[3], listed });
    }
  }
  return { held, called };
}

/** a string literal's value as the engine reads it (feelin's parseString): a context's key written as a string */
function stringValue(literal: string): string {
  const text = literal.slice(literal.startsWith('"') ? 1 : 0, literal.endsWith('"') ? -1 : undefined);
  return text.replace(
    /(\\")|(\\\\)|(\\n)|(\\r)|(\\t)|(\\u[a-fA-F0-9]{5,6})|((?:\\u[a-fA-F0-9]{1,4})+)/gi,
    (all: string, quote?: string, backslash?: string, newline?: string, ret?: string, tab?: string, point?: string) => {
      if (quote) return '"';
      if (newline) return "\n";
      if (ret) return "\r";
      if (tab) return "\t";
      if (backslash) return "\\";
      if (point) return String.fromCodePoint(Number.parseInt(point.slice(2), 16));
      return String.fromCharCode(...[...all.matchAll(/\\u([a-fA-F0-9]+)/gi)].map((m) => Number.parseInt(m[1]!, 16)));
    },
  );
}

/**
 * A context the walk is in: each key with the entries that write it, in order, the entries that hold functions, the
 * bindings and the functions the walk was in when it entered the context, the entry the walk is at, and the functions
 * of that entry the walk is in the body of, if the entry holds them.
 */
interface Frame {
  readonly keys: ReadonlyMap<string, readonly Write[]>;
  readonly holders: Holder[];
  /** the number of its entries */
  readonly size: number;
  seq: number;
  depth: number;
  entry: number;
  inside: Holder | undefined;
}

/**
 * an entry that writes a key: its place, the functions it holds, the ones a call of its key calls, and whether its
 * value is a function, bound to the key while it is read
 */
interface Write {
  readonly at: number;
  readonly holder: Holder | undefined;
  readonly called: readonly FeelNode[];
  readonly direct: boolean;
}

/** a binding where the walk is, numbered in the order the walk made them, and the context it is a key of */
interface Bound {
  readonly binding: Binding;
  readonly seq: number;
  readonly frame: Frame | undefined;
}

/**
 * a context around a read that writes the name read after the entry the walk is at, where the read is in a function
 * of that entry: the entries that write it then, and the functions the entry holds whose body the read is in, if any
 */
interface Rewrite {
  readonly frame: Frame;
  readonly inside: Holder | undefined;
  readonly writes: readonly Write[];
}

/**
 * An entry of a context that holds functions (heldFunctions), and when one of them may be called: no sooner than the
 * entry during which its key is first read outside them, or, where it is read in the functions another entry holds,
 * the first one of those may be called. Its key is read nowhere else before the context is complete (the size of its
 * frame then). A key written before that entry is the context's in every call.
 */
interface Holder {
  readonly frame: Frame;
  /** the first entry its key is read in, outside the functions of any entry */
  read: number;
  /** the holders whose keys its functions read */
  readonly reads: Holder[];
  /** the first entry one of its functions may be called in: worked out when the walk leaves its context */
  call: number;
}

/**
 * What binds a name where the walk is: a name of its own (an iteration variable, `partial`, `item`, a context's key,
 * with the functions its entry holds), a context's key whose value is a function, a function's parameter, or a
 * parameter its call leaves out, which reads as a name nothing binds
 */
type Binding =
  | { readonly kind: "name"; readonly holder?: Holder }
  | { readonly kind: "function"; readonly called: readonly FeelNode[]; readonly holder: Holder }
  | { readonly kind: "parameter"; readonly definition: FeelNode }
  | { readonly kind: "left out" };

const NAME: Binding = { kind: "name" };
const LEFT_OUT: Binding = { kind: "left out" };

/**
 * a function's parameters, read once: their names as a call names them, their keys, the last place of each key (of
 * parameters of one name, the last one counts) and the names each key has
 */
interface Parameters {
  readonly names: readonly string[];
  readonly keys: readonly string[];
  readonly named: ReadonlySet<string>;
  readonly lastAt: ReadonlyMap<string, number>;
  readonly namesOf: ReadonlyMap<string, readonly string[]>;
}

/**
 * a call of a function a context's entry holds, by where the function starts, that leaves parameters out: each from
 * place `given` on, or each a call by name does not name
 */
type Call =
  | { readonly definition: number; readonly given: number }
  | { readonly definition: number; readonly named: ReadonlySet<string> };

/**
 * a name nothing binds where it is read, that contexts around write after the read, each in an entry whose functions
 * the read is in: the name is that context's key where one of those functions is called only after the key is written
 */
interface Pending {
  readonly pending: string;
  readonly alternatives: ReadonlyArray<{ readonly holder: Holder; readonly at: number }>;
}

/**
 * a step of the walk: a node to read (a function, with the parameters its call leaves out), names to bind or let go,
 * a type of an `instance of` to read, a call that leaves parameters out, a filter's elements whose keys bind names in
 * it from here (1) or no more (-1), a function's body the walk is in from here (1) or no more (-1), a context to
 * enter, an entry of it to read, the functions of that entry the walk is in the body of (or none), or a context to
 * leave
 */
type Step =
  | { readonly read: FeelNode; readonly leftOut?: ReadonlySet<string> }
  | { readonly bind: readonly string[]; readonly as: readonly Binding[]; readonly frame?: Frame }
  | { readonly free: readonly string[] }
  | { readonly type: FeelNode }
  | { readonly call: Call }
  | { readonly elements: 1 | -1 }
  | { readonly functions: 1 | -1 }
  | { readonly enter: Frame }
  | { readonly entry: Frame; readonly at: number }
  | { readonly inside: Frame; readonly holder: Holder | undefined }
  | { readonly leave: Frame };

/**
 * The first entry one of each holder's functions may be called in (Holder): each from the entries its key is read in,
 * then the least of those of the holders whose functions read it, in the order of the entries, so each holder and
 * each read of its key counts once.
 */
function settleCalls(frame: Frame): void {
  const byEntry: Holder[][] = [];
  const done = new Set<Holder>();
  for (const holder of frame.holders) {
    holder.call = Math.min(holder.read, frame.size);
    (byEntry[holder.call] ??= []).push(holder);
  }
  for (let entry = 0; entry <= frame.size; entry++) {
    const holders = byEntry[entry];
    if (holders === undefined) continue;
    for (let n = 0; n < holders.length; n++) {
      const holder = holders[n]!;
      if (holder.call !== entry || done.has(holder)) continue;
      done.add(holder);
      for (const read of holder.reads) {
        if (read.call > entry) {
          read.call = entry;
          holders.push(read);
        }
      }
    }
  }
}

/**
 * How freeVariablesOf reads a text besides its parse: the steps of FEEL an analysis shares, and the names a text it
 * does not hand feelin is read for.
 */
export interface FeelReading {
  /** the analysis' steps of FEEL (FeelBudget): a text past them is not parsed, and a broken one is charged its recovery */
  readonly budget?: FeelBudget;
  /** the names the file states, which a text not parsed reads wherever it could spell them (ContextNames), built once */
  readonly stated?: () => ContextNames;
  /**
   * The caller's read of an expression, where it reads the same texts (the analysis, whose syntax check reads an input
   * expression and a literal expression too): its parse, run once, and whether it is broken, its recovery charged once;
   * undefined where the text is not handed feelin (too large, or past the steps). Without it, a text is weighed against
   * `budget` and parsed here.
   */
  readonly read?: (
    text: string,
  ) => { readonly parse: () => ReturnType<typeof parseExpression>; readonly broken: () => boolean } | undefined;
}

/**
 * The variables `expression` reads (the module's header): a plain name as it is, none where the text does not parse
 * (the analysis reports the syntax itself).
 *
 * A text too large for feelin (isTooLarge of feel-size.ts) is never parsed, nor one past the steps of the caller's
 * budget: it reads each name of `stated` it could spell, as the engine's walk hands a decision the names of its
 * context (ContextNames), which is never fewer of them than the parse reads (it may read more: a name in a string,
 * one a text binds itself). A name no InputData states that only such a text reads is not found.
 */
export function freeVariablesOf(expression: string, reading: FeelReading = {}): string[] {
  const text = expression.trim();
  if (text === "") return [];
  if (SIMPLE_NAME.test(text)) return [text];
  let tree: ReturnType<typeof parseExpression>;
  if (reading.read !== undefined) {
    const read = reading.read(text);
    if (read === undefined) return reading.stated?.().in(text) ?? [];
    if (read.broken()) return [];
    tree = read.parse();
  } else {
    const size = feelTokens(text);
    if (isTooLarge(size) || (reading.budget !== undefined && !reading.budget.take(size))) {
      return reading.stated?.().in(text) ?? [];
    }
    try {
      tree = parseExpression(text, {}, undefined);
    } catch {
      return [];
    }
    let broken = false;
    tree.iterate({
      enter(node) {
        if (node.type.isError) broken = true;
        return !broken;
      },
    });
    if (broken) {
      reading.budget?.broken(feelWeight(size));
      return [];
    }
  }

  const source = (node: FeelNode): string => text.slice(node.from, node.to);
  /** a binder's name as the engine keys it: whitespace runs as one space, a string key as its value */
  const binderName = (node: FeelNode): string =>
    node.name === "StringLiteral" ? stringValue(source(node)) : source(node).replace(/\s{2,}/g, " ");
  /** the key a binder binds, none for `__proto__`: the engine sets it by assignment, which binds nothing */
  const binderKey = (name: string): string | undefined => (name === "__proto__" ? undefined : keyOf(name));
  /** the name a VariableName reads, its parts joined by one space as the engine joins them */
  const nameOf = (node: FeelNode): string =>
    childrenOf(node)
      .map((part) => {
        if (part.name === "Identifier") return source(part);
        if (part.name === "Name") return source(part).replace(/\s{2,}/g, " ");
        if (part.name === "BacktickIdentifier") return source(part).replace(/`/g, "");
        return part.name;
      })
      .join(" ");
  /** a parameter's name as a call by name names it */
  const parameterName = (node: FeelNode): string =>
    childrenOf(node)
      .map((part) => (part.name === "Name" ? source(part).replace(/\s{2,}/g, " ") : source(part)))
      .join(" ");

  // what binds each name where the walk is, by keyOf, the innermost binder last
  const bound = new Map<string, Bound[]>();
  let seq = 0;
  const isBuiltin = (name: string): boolean => BUILTINS.has(keyOf(name));
  // the contexts the walk is in, by each key they write, the innermost last
  const contextsOf = new Map<string, Frame[]>();
  // the context and the entry that hold each function an entry's value holds, by where the function starts
  const heldBy = new Map<number, { readonly frame: Frame; readonly holder: Holder }>();
  // the functions that are the values of contexts' entries, which a call by key reaches
  const entryFunctions: FeelNode[] = [];
  // the functions whose body the walk is in
  let functionDepth = 0;
  // whether the walk gave up following a key that contexts around a read write after it (MAX_CONTEXTS, MAX_WRITES)
  let gaveUp = false;
  /**
   * The contexts around the walk that write `key` after the entry the walk is at (Rewrite), innermost first, where the
   * walk is in a function of that entry: such a function may run once the key is written, and then reads the value
   * written. A binding `top` of `key` made within such a context hides it and those around it, unless it is that
   * context's own key. Undefined where the walk gives up.
   */
  const rewrites = (key: string, top: Bound | undefined): Rewrite[] | undefined => {
    const found: Rewrite[] = [];
    const frames = contextsOf.get(key) ?? [];
    for (let n = frames.length - 1; n >= 0; n--) {
      const frame = frames[n]!;
      if (top !== undefined && top.frame !== frame && top.seq > frame.seq) break;
      if (frames.length - n > MAX_CONTEXTS) return undefined;
      if (functionDepth <= frame.depth) continue;
      const writes = frame.keys.get(key)!;
      let low = 0;
      let high = writes.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (writes[middle]!.at < frame.entry) low = middle + 1;
        else high = middle;
      }
      // a function that is an entry's value is bound to the entry's key while it is read
      if (low < writes.length && writes[low]!.at === frame.entry && writes[low]!.direct) low++;
      if (low === writes.length) continue;
      if (writes.length - low > MAX_WRITES) return undefined;
      found.push({ frame, inside: frame.inside, writes: writes.slice(low) });
    }
    return found;
  };
  /** a read of a key whose entry holds functions: when one of them may be called */
  const readHolder = (holder: Holder): void => {
    const inside = holder.frame.inside;
    if (inside === holder) return;
    if (inside !== undefined) inside.reads.push(holder);
    else holder.read = Math.min(holder.read, holder.frame.entry);
  };

  // the names read, in order, a name a context may write after the read (Pending), and where a function called by a
  // context's key leaves parameters out, that call: the names its body reads of them, which the walk may meet only
  // after the call (a function calls itself)
  const order: Array<string | Call | Pending> = [];
  // each function's parameters, by where the function starts
  const parameterLists = new Map<number, Parameters>();
  const parametersOf = (definition: FeelNode): Parameters => {
    const known = parameterLists.get(definition.from);
    if (known !== undefined) return known;
    const formal = childrenOf(definition).find((child) => child.name === "FormalParameters");
    const names = (formal ? childrenOf(formal) : []).map((parameter) => parameterName(childrenOf(parameter)[0]!));
    const keys = names.map(keyOf);
    const lastAt = new Map<string, number>();
    const namesOf = new Map<string, string[]>();
    keys.forEach((key, n) => {
      lastAt.set(key, n);
      const known = namesOf.get(key);
      if (known) known.push(names[n]!);
      else namesOf.set(key, [names[n]!]);
    });
    const parameters: Parameters = { names, keys, named: new Set(names), lastAt, namesOf };
    parameterLists.set(definition.from, parameters);
    return parameters;
  };
  /** the call `call` of `definition` where it leaves parameters out; none where it gives all, or the engine refuses it */
  const callOf = (definition: FeelNode, call: FeelNode): Call | undefined => {
    const given = childrenOf(call).find((c) => c.name === "PositionalParameters" || c.name === "NamedParameters");
    if (given === undefined) return undefined;
    const values = childrenOf(given);
    const parameters = parametersOf(definition);
    // more values than parameters: the engine calls nothing; as many: none is left out
    if (given.name === "PositionalParameters") {
      return values.length < parameters.names.length
        ? { definition: definition.from, given: values.length }
        : undefined;
    }
    const named = new Set<string>();
    for (const value of values) {
      const name = parameterName(childrenOf(value)[0]!);
      // a name no parameter has: the engine calls nothing
      if (!parameters.named.has(name)) return undefined;
      named.add(name);
    }
    return named.size < parameters.named.size ? { definition: definition.from, named } : undefined;
  };
  /** whether `call` leaves the parameter key `key` out */
  const leavesOut = (call: Call, key: string): boolean => {
    const parameters = parameterLists.get(call.definition)!;
    if ("given" in call) return parameters.lastAt.get(key)! >= call.given;
    return parameters.namesOf.get(key)!.some((name) => !call.named.has(name));
  };
  // the names each function's body reads of its parameters, by where the function starts, then by key: each name
  // once, numbered in the order the walk reads them
  const parameterReads = new Map<number, Map<string, { readonly names: Set<string>; readonly read: number[] }>>();
  const readNames: string[] = [];
  const readName = (name: string, scoped: boolean): void => {
    if (!scoped) {
      order.push(name);
      return;
    }
    const key = keyOf(name);
    const top = bound.get(key)?.at(-1);
    const binding = top?.binding;
    if (binding?.kind === "parameter") {
      const byKey = parameterReads.get(binding.definition.from) ?? new Map();
      parameterReads.set(binding.definition.from, byKey);
      const reads = byKey.get(key) ?? { names: new Set<string>(), read: [] };
      byKey.set(key, reads);
      if (!reads.names.has(name)) {
        reads.names.add(name);
        reads.read.push(readNames.push(name) - 1);
      }
    }
    // a key a context around writes after the read: a function that reads it may run after it is written
    const later = rewrites(key, top);
    if (later === undefined) gaveUp = true;
    for (const { frame, inside, writes } of later ?? []) {
      for (const { holder } of writes) {
        if (holder === undefined) continue;
        if (inside !== undefined) inside.reads.push(holder);
        else holder.read = Math.min(holder.read, frame.entry);
      }
    }
    if (binding !== undefined && binding.kind !== "left out") {
      if ((binding.kind === "name" || binding.kind === "function") && binding.holder) readHolder(binding.holder);
      return;
    }
    // nothing binds it here: it is a context's key where a function of an entry is called after the key is written
    const alternatives = (later ?? []).flatMap(({ inside, writes }) =>
      inside === undefined ? [] : [{ holder: inside, at: writes[0]!.at }],
    );
    if (alternatives.length > 0) order.push({ pending: name, alternatives });
    else order.push(name);
  };
  // how many filters the walk is in: there the keys of the element tested bind names the walk cannot know
  let elements = 0;
  /**
   * whether `node` is null whatever the values given: `null`, a name nothing binds outside a filter, a path or a
   * filter of one. A key a context writes later is a value where a function the context holds reads it.
   */
  const isNull = (node: FeelNode): boolean => {
    let at = inner(node);
    while (at.name === "PathExpression" || at.name === "FilterExpression") at = inner(childrenOf(at)[0]!);
    if (at.name === "null") return true;
    if (at.name !== "VariableName" || elements > 0) return false;
    const name = nameOf(at);
    const key = keyOf(name);
    const top = bound.get(key)?.at(-1);
    if ((top !== undefined && top.binding.kind !== "left out") || isBuiltin(name)) return false;
    return rewrites(key, top)?.length === 0;
  };

  const steps: Step[] = [{ read: tree.topNode as unknown as FeelNode }];
  while (steps.length > 0) {
    const step = steps.pop()!;
    if ("bind" in step) {
      step.bind.forEach((key, n) => {
        const entry: Bound = { binding: step.as[n]!, seq: seq++, frame: step.frame };
        const stack = bound.get(key);
        if (stack) stack.push(entry);
        else bound.set(key, [entry]);
      });
      continue;
    }
    if ("free" in step) {
      for (const key of step.free) {
        const stack = bound.get(key)!;
        stack.pop();
        if (stack.length === 0) bound.delete(key);
      }
      continue;
    }
    if ("call" in step) {
      order.push(step.call);
      continue;
    }
    if ("elements" in step) {
      elements += step.elements;
      continue;
    }
    if ("functions" in step) {
      functionDepth += step.functions;
      continue;
    }
    if ("enter" in step) {
      step.enter.seq = seq;
      step.enter.depth = functionDepth;
      for (const key of step.enter.keys.keys()) {
        const stack = contextsOf.get(key);
        if (stack) stack.push(step.enter);
        else contextsOf.set(key, [step.enter]);
      }
      continue;
    }
    if ("entry" in step) {
      step.entry.entry = step.at;
      step.entry.inside = undefined;
      continue;
    }
    if ("inside" in step) {
      step.inside.inside = step.holder;
      continue;
    }
    if ("leave" in step) {
      for (const key of step.leave.keys.keys()) {
        const stack = contextsOf.get(key)!;
        stack.pop();
        if (stack.length === 0) contextsOf.delete(key);
      }
      settleCalls(step.leave);
      continue;
    }
    const next: Step[] = [];
    /** binds each key of `keys` by the binding at its place in `as`, by a name of its own where `as` has none */
    const bind = (keys: readonly string[], as: readonly Binding[] = [], frame?: Frame): void => {
      next.push({ bind: keys, as: keys.map((_, n) => as[n] ?? NAME), frame });
    };
    if ("type" in step) {
      // a type after `instance of`: one the engine checks reads nothing, another is looked up as its names' path
      const node = step.type;
      if (node.name === "QualifiedName") {
        if (CHECKED_TYPES.has(source(node).replace(/\s+/g, " ").trim())) continue;
        childrenOf(node)
          .filter((part) => part.name === "VariableName")
          .forEach((part, n) => readName(nameOf(part), n === 0));
        continue;
      }
      if (node.name !== "FunctionType") for (const child of childrenOf(node)) next.push({ type: child });
    } else {
      const node = step.read;
      const children = childrenOf(node);
      switch (node.name) {
        case "VariableName":
          readName(nameOf(node), true);
          continue;
        case "ForExpression":
        case "QuantifiedExpression": {
          // each iteration context sees the variables before it, the body all of them
          const keys: string[] = [];
          const contexts = children.find((child) => child.name === "InExpressions");
          for (const context of contexts ? childrenOf(contexts) : []) {
            const [name, ...rest] = childrenOf(context);
            for (const part of rest) next.push({ read: part });
            const key = binderKey(binderName(name!));
            if (key === undefined) continue;
            keys.push(key);
            bind([key]);
          }
          if (node.name === "ForExpression") {
            keys.push("partial");
            bind(["partial"]);
          }
          next.push({ read: children.at(-1)! }, { free: keys });
          break;
        }
        case "FunctionDefinition": {
          // an external function's body is no FEEL the engine reads
          if (children.some((child) => child.name === "external")) continue;
          const formal = children.find((child) => child.name === "FormalParameters");
          const keys = (formal ? childrenOf(formal) : []).flatMap((parameter) => {
            const key = binderKey(childrenOf(childrenOf(parameter)[0]!).map(binderName).join(" "));
            return key === undefined ? [] : [key];
          });
          const parameter: Binding = { kind: "parameter", definition: node };
          bind(
            keys,
            keys.map((key) => (step.leftOut?.has(key) ? LEFT_OUT : parameter)),
          );
          // a function a context's entry holds reads that context as it is when the function is called
          const held = heldBy.get(node.from);
          next.push({ functions: 1 });
          if (held !== undefined) next.push({ inside: held.frame, holder: held.holder });
          next.push({ read: children.at(-1)! });
          if (held !== undefined) next.push({ inside: held.frame, holder: undefined });
          next.push({ functions: -1 }, { free: keys });
          break;
        }
        case "Context": {
          // each entry sees the keys before it; a function an entry holds also its own key, and the keys written
          // before it is called
          const entries = children
            .filter((entry) => entry.name === "ContextEntry")
            .map((entry) => {
              const [key, value] = childrenOf(entry);
              return { key: binderKey(binderName(childrenOf(key!)[0]!)), value };
            });
          const keys = new Map<string, Write[]>();
          const frame: Frame = {
            keys,
            holders: [],
            size: entries.length,
            seq: 0,
            depth: 0,
            entry: 0,
            inside: undefined,
          };
          const bindings = entries.map(({ key, value }, at) => {
            const { held, called } = value ? heldFunctions(value) : { held: [], called: [] };
            const holder: Holder | undefined =
              held.length > 0 ? { frame, read: Infinity, reads: [], call: Infinity } : undefined;
            if (holder !== undefined) frame.holders.push(holder);
            for (const definition of held) heldBy.set(definition.from, { frame, holder: holder! });
            for (const definition of called) entryFunctions.push(definition);
            const direct = value !== undefined && inner(value).name === "FunctionDefinition";
            if (key !== undefined) {
              const writes = keys.get(key);
              const write: Write = { at, holder, called, direct };
              if (writes) writes.push(write);
              else keys.set(key, [write]);
            }
            const binding: Binding =
              called.length > 0
                ? { kind: "function", called, holder: holder! }
                : holder !== undefined
                  ? { kind: "name", holder }
                  : NAME;
            return { binding, direct };
          });
          next.push({ enter: frame });
          const written: string[] = [];
          entries.forEach(({ key, value }, at) => {
            const { binding, direct } = bindings[at]!;
            next.push({ entry: frame, at });
            if (direct && key !== undefined) {
              bind([key], [binding], frame);
              next.push({ read: value! }, { free: [key] });
            } else if (value) next.push({ read: value });
            if (key === undefined) return;
            written.push(key);
            bind([key], [binding], frame);
          });
          next.push({ leave: frame }, { free: written });
          break;
        }
        case "FilterExpression": {
          // a filter of a value that is null is never read; a test binds `item`, and the element's keys, unknown here
          const [target, , filter] = children;
          next.push({ read: target! });
          if (filter === undefined || isNull(target!)) break;
          next.push({ elements: 1 });
          if (isTest(filter)) {
            bind(["item"]);
            next.push({ read: filter }, { free: ["item"] });
          } else next.push({ read: filter });
          next.push({ elements: -1 });
          break;
        }
        case "Comparison":
          // `x between a and b` reads the bounds first
          if (children[1]?.name === "between") {
            next.push({ read: children[2]! }, { read: children[4]! }, { read: children[0]! });
          } else for (const child of children) next.push({ read: child });
          break;
        case "FunctionInvocation": {
          // the engine reads what it calls, then the arguments, then the body of the function: a function written
          // there is read after the arguments, with the parameters the call leaves out bound to nothing
          const callee = inner(children[0]!);
          if (callee.name === "FunctionDefinition") {
            for (const child of children.slice(1)) next.push({ read: child });
            const call = callOf(callee, node);
            const leftOut = new Set<string>();
            if (call !== undefined)
              for (const key of parametersOf(callee).keys) if (leavesOut(call, key)) leftOut.add(key);
            next.push({ read: callee, leftOut });
            break;
          }
          for (const child of children) next.push({ read: child });
          if (callee.name !== "VariableName") break;
          // a function that is a context's entry, called by its key: the one bound here, and those a context around
          // writes after the entry the call is in, where a function of that entry may run after the write
          const key = keyOf(nameOf(callee));
          const top = bound.get(key)?.at(-1);
          const definitions: FeelNode[] = [];
          if (top?.binding.kind === "function")
            for (const definition of top.binding.called) definitions.push(definition);
          const later = rewrites(key, top);
          if (later === undefined) gaveUp = true;
          for (const { writes } of later ?? [])
            for (const definition of writes.flatMap((w) => w.called)) definitions.push(definition);
          for (const definition of definitions) {
            const call = callOf(definition, node);
            if (call !== undefined) next.push({ call });
          }
          break;
        }
        case "PathExpression":
          // `a.b` reads `a`; `b` is a key of its value
          next.push({ read: children[0]! });
          break;
        case "InstanceOfExpression":
          next.push({ read: children[0]! }, { type: children.at(-1)! });
          break;
        default:
          for (const child of children) next.push({ read: child });
      }
    }
    for (let n = next.length - 1; n >= 0; n--) steps.push(next[n]!);
  }

  const names = new Set<string>();
  const add = (name: string): void => {
    if (name !== "" && !name.includes("'") && !isBuiltin(name)) names.add(name);
  };
  /** the names `definition`'s body reads of the parameter keys `keys`, in the order the walk read them */
  const addReads = (definition: number, keys: Iterable<string>): void => {
    const byKey = parameterReads.get(definition);
    const read: number[] = [];
    for (const key of keys) for (const n of byKey?.get(key)?.read ?? []) read.push(n);
    read.sort((a, b) => a - b);
    for (const n of read) add(readNames[n]!);
  };
  // each function's parameter keys no call has left out yet: a call adds the names its body reads of the keys it is
  // the first to leave out, in the order the walk read them, so each key and each read counts once per function
  const notLeftOut = new Map<number, Set<string>>();
  for (const entry of order) {
    if (typeof entry === "string") add(entry);
    else if ("pending" in entry) {
      // read where no function of a context around is called after the context writes the key
      if (gaveUp || entry.alternatives.every(({ holder, at }) => at >= holder.call)) add(entry.pending);
    } else {
      const open = notLeftOut.get(entry.definition) ?? new Set(parameterLists.get(entry.definition)!.keys);
      notLeftOut.set(entry.definition, open);
      const now: string[] = [];
      for (const key of open) if (leavesOut(entry, key)) now.push(key);
      for (const key of now) open.delete(key);
      addReads(entry.definition, now);
    }
  }
  // given up: every parameter of a function an entry holds counts as left out by a call the walk did not follow
  if (gaveUp) for (const definition of entryFunctions) addReads(definition.from, parametersOf(definition).keys);
  return [...names];
}
