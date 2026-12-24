/**
 * A batch of Context Map operations on a map (docs/local-designiq-phase-2.md,
 * 4.1): the model ops in their order, then the placement pass (place.ts), then
 * the schema model's rules around the whole batch (rules.ts). Every op reports
 * in lines of ids (cut as the outline cuts them), kind words, names and key
 * names; every element it touches is declared, whole, for the gate's safety net. An id never changes: a rename is a name,
 * a reverse swaps a relationship's ends and keeps its id.
 */
import {
  isSymmetricPattern,
  type RelationshipPattern,
  reservedIdProblem,
  type SemanticFinding,
} from "@miragon/context-maps-schema-model";
import {
  type AddressSpace,
  cut,
  EngineRefusal,
  explicitIdProblem,
  isEngineRefusal,
  joinWords,
  type Named,
  opAt,
  type ParsedOp,
  quoted,
  resolve,
} from "@miragon/modeler-operations";

import type { BoundedContext, CmDocument, Relationship } from "./draft.ts";
import { ContextWords, FieldEdit, type MapElement, RelationshipWords } from "./elements.ts";
import { NewIds } from "./ids.ts";
import { CATALOG, type ContextKind, type Hint, HINTS } from "./ops.ts";
import { CONTEXT_SIZE, Placement, type PlaceRequest } from "./place.ts";
import type { Attribution, MapRules } from "./rules.ts";

/** what a batch did, in lines, and the ids it declares */
export interface BatchResult {
  readonly created: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  readonly notes: readonly string[];
  readonly format: readonly string[];
  readonly warnings: readonly string[];
  readonly aliases: Readonly<Record<string, string>>;
  readonly ids: {
    readonly created: readonly string[];
    readonly changed: readonly string[];
    readonly removed: readonly string[];
  };
}

/** the rules the schema model files as errors on a relationship's id, pair or ends: its connect's doing */
const MADE_RULES: ReadonlySet<string> = new Set([
  "unique-ids",
  "one-relationship-per-pair",
  "endpoints-on-map",
  "no-self-relationship",
]);

export class MapBatch implements AddressSpace<Named> {
  readonly what = "context or relationship";
  readonly newIds = CATALOG.ids;
  readonly #doc: CmDocument;
  readonly #aliases = new Map<string, string>();
  readonly #elements = new Map<string, MapElement>();
  readonly #ids = new NewIds((id) => this.#elements.has(id));
  readonly #fresh = new Set<string>();
  readonly #requests: PlaceRequest[] = [];
  /** the last op that changed a context: a finding on a relationship no op made or changed is that op's doing */
  readonly #touched = new Map<string, number>();
  /** the op that made a relationship (its connect): a finding on its pair or its ends is that op's doing */
  readonly #made = new Map<string, number>();
  /** the last op that set a relationship's pattern or roles (its connect included): a role finding is its doing */
  readonly #roled = new Map<string, number>();
  readonly #verbs: string[] = [];
  readonly #out = {
    created: [] as string[],
    changed: [] as string[],
    removed: [] as string[],
    notes: [] as string[],
    format: [] as string[],
    warnings: [] as string[],
    aliases: {} as Record<string, string>,
    ids: { created: [] as string[], changed: [] as string[], removed: [] as string[] },
  };

  constructor(doc: CmDocument) {
    this.#doc = doc;
    for (const c of doc.contexts) this.#elements.set(c.id, { kind: "context", id: c.id, c });
    for (const r of doc.relationships) {
      if (!this.#elements.has(r.id)) this.#elements.set(r.id, { kind: "relationship", id: r.id, r });
    }
  }

  get aliases(): ReadonlyMap<string, string> {
    return this.#aliases;
  }

  get result(): BatchResult {
    return this.#out;
  }

  byId(id: string): Named | undefined {
    const e = this.#elements.get(id);
    return e === undefined ? undefined : MapBatch.#named(e);
  }

  *all(): Iterable<Named> {
    for (const e of this.#elements.values()) yield MapBatch.#named(e);
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.#out.ids.removed.includes(id);
  }

  apply(ops: readonly ParsedOp[]): void {
    for (const op of ops) {
      this.#verbs[op.index] = op.verb;
      switch (op.verb) {
        case "add":
          this.#add(op);
          break;
        case "connect":
          this.#connect(op);
          break;
        case "set":
          this.#set(op);
          break;
        case "retype":
          this.#retype(op);
          break;
        case "reverse":
          this.#reverse(op);
          break;
        case "move":
          this.#move(op);
          break;
        case "remove":
          this.#remove(op);
          break;
        case "title":
          this.#title(op);
          break;
      }
    }
  }

  /** the placement pass: where every new or moved context goes */
  place(): void {
    const requests = this.#requests.filter((r) => this.#elements.has(r.id));
    this.#out.format.push(...new Placement(this.#doc, { requests, fresh: this.#fresh }).run());
  }

  /**
   * The rules around the batch: the warning lines it adds, or its rule refusal,
   * which names the op that caused the finding: a finding on a relationship's
   * pair, ends or id is its connect's doing, a role finding the last op that set
   * its pattern or roles (a label, a description or a reverse changes none of
   * what the rules look at); a relationship no op made or changed points to the
   * last op on one of its contexts, a finding without one to the batch's last op.
   */
  rules(before: MapRules, passes?: Attribution["passes"]): void {
    const attribution: Attribution = {
      op: (f) => this.#causeOf(f) ?? Math.max(0, this.#verbs.length - 1),
      verb: (op) => this.#verbs[op] ?? "batch",
      ...(passes ? { passes } : {}),
    };
    this.#out.warnings.push(...before.outcome(this.#doc, attribution));
  }

  #causeOf(f: SemanticFinding): number | undefined {
    const id = f.relationshipId;
    if (id === undefined) return undefined;
    const made = this.#made.get(id);
    const roled = this.#roled.get(id);
    const cause = MADE_RULES.has(f.rule) ? (made ?? roled) : (roled ?? made);
    if (cause !== undefined) return cause;
    const r = this.#doc.relationships.find((x) => x.id === id);
    return r && (this.#touched.get(r.to) ?? this.#touched.get(r.from));
  }

  static #named(e: MapElement): Named {
    return { id: e.id, name: e.kind === "context" ? e.c.label : e.r.label };
  }

  static #usage(op: ParsedOp, what: string, about?: string): EngineRefusal {
    return new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${what}`, "usage", {
      op: op.index,
      ...(about === undefined ? {} : { ids: [cut(about)] }),
    });
  }

  /** the element `ref` names */
  #resolve(ref: string, op: ParsedOp): MapElement {
    const { element, note } = resolve(ref, { op: op.index, verb: op.verb }, this);
    if (note !== undefined) this.#out.notes.push(note);
    return this.#elements.get(element.id)!;
  }

  #context(ref: string, op: ParsedOp, does: string): BoundedContext {
    const e = this.#resolve(ref, op);
    if (e.kind !== "context") throw MapBatch.#usage(op, `${cut(e.id)} is a relationship; ${does}`, e.id);
    return e.c;
  }

  #relationship(ref: string, op: ParsedOp, does: string): Relationship {
    const e = this.#resolve(ref, op);
    if (e.kind !== "relationship") throw MapBatch.#usage(op, `${cut(e.id)} is a context; ${does}`, e.id);
    return e.r;
  }

  #touch(op: ParsedOp, id: string): void {
    this.#touched.set(id, op.index);
  }

  #alias(op: ParsedOp, id: string): void {
    const as = op.value.as;
    if (typeof as !== "string") return;
    this.#aliases.set(as, id);
    this.#out.aliases[as] = cut(id);
  }

  /** an explicit id: one a later op can name, free and not reserved by the canvas */
  #explicitId(op: ParsedOp, id: string): string {
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw MapBatch.#usage(op, problem);
    if (reservedIdProblem(id) !== undefined) {
      throw MapBatch.#usage(op, `the id ${cut(id)} is reserved by the modeler`);
    }
    if (this.#elements.has(id)) {
      const where = opAt(op.index, op.verb);
      throw new EngineRefusal("exists", `${where}: ${cut(id)} is taken; name another id or none`, "usage", {
        op: op.index,
        ids: [cut(id)],
      });
    }
    return id;
  }

  /** the one placement hint of an op, if any */
  #hint(op: ParsedOp): { kind: Hint; anchor: BoundedContext } | undefined {
    const given = HINTS.filter((h) => typeof op.value[h] === "string");
    if (given.length > 1) {
      throw MapBatch.#usage(op, `one placement hint at most (${joinWords(HINTS, "or")})`);
    }
    const kind = given[0];
    if (kind === undefined) return undefined;
    return { kind, anchor: this.#context(op.value[kind] as string, op, "a context is placed next to a context") };
  }

  #add(op: ParsedOp): void {
    const v = op.value;
    const name = v.name as string;
    const kind = v.kind as ContextKind;
    const hint = this.#hint(op);
    const id = typeof v.id === "string" ? this.#explicitId(op, v.id) : this.#ids.context(name);
    const set = (v.set ?? {}) as Record<string, string | undefined>;
    const c: BoundedContext = {
      id,
      label: name,
      position: { x: 0, y: 0 },
      size: { ...CONTEXT_SIZE },
      ...(kind === "context" ? {} : { subdomainType: kind }),
    };
    for (const key of ["team", "description", "fill", "stroke"] as const) {
      if (set[key]) c[key] = set[key];
    }
    this.#doc.contexts.push(c);
    this.#elements.set(id, { kind: "context", id, c });
    this.#fresh.add(id);
    this.#touch(op, id);
    this.#alias(op, id);
    const skeleton = Object.fromEntries(Object.entries(v).filter(([k]) => !(HINTS as readonly string[]).includes(k)));
    this.#requests.push({
      id,
      op: op.index,
      verb: "add",
      ...(hint ? { hint: { kind: hint.kind, anchor: hint.anchor.id } } : {}),
      skeleton,
    });
    this.#out.created.push(`${new ContextWords(c).noun} ${cut(id)} ${quoted(name)}`);
    this.#out.ids.created.push(id);
  }

  #connect(op: ParsedOp): void {
    const v = op.value;
    const pattern = v.pattern as RelationshipPattern;
    const ends = MapBatch.#ends(op, pattern);
    const does = "connect relates contexts";
    const from = this.#context(ends[0], op, does);
    const to = this.#context(ends[1], op, does);
    if (v.ifAbsent === true) {
      const existing = this.#doc.relationships.find(
        (r) => (r.from === from.id && r.to === to.id) || (r.from === to.id && r.to === from.id),
      );
      if (existing !== undefined) {
        this.#alias(op, existing.id);
        this.#out.notes.push(
          `${cut(existing.id)} already relates ${cut(from.id)} and ${cut(to.id)}; connect added none (ifAbsent)`,
        );
        return;
      }
    }
    const id = typeof v.id === "string" ? this.#explicitId(op, v.id) : this.#ids.relationship(from.id, to.id);
    const r: Relationship = { id, from: from.id, to: to.id, pattern };
    const e: MapElement = { kind: "relationship", id, r };
    new FieldEdit(e).set(MapBatch.#inWritingOrder((v.set ?? {}) as Record<string, unknown>));
    this.#doc.relationships.push(r);
    this.#elements.set(id, e);
    this.#made.set(id, op.index);
    this.#roled.set(id, op.index);
    this.#alias(op, id);
    this.#out.created.push(`${pattern} relationship ${cut(id)}: ${new RelationshipWords(r).ends}`);
    this.#out.ids.created.push(id);
  }

  /** a connect's two ends, by the names its pattern has for them */
  static #ends(op: ParsedOp, pattern: RelationshipPattern): [string, string] {
    const { upstream, downstream, between } = op.value;
    if (isSymmetricPattern(pattern)) {
      if (upstream !== undefined || downstream !== undefined || between === undefined) {
        throw MapBatch.#usage(
          op,
          `a ${pattern} relationship names its two contexts in between, not upstream and downstream`,
        );
      }
      return between as [string, string];
    }
    if (between !== undefined || upstream === undefined || downstream === undefined) {
      throw MapBatch.#usage(op, `a ${pattern} relationship names upstream and downstream, not between`);
    }
    return [upstream as string, downstream as string];
  }

  /** a new relationship's fields in the order they are written in, whatever order the op names them in */
  static #inWritingOrder(set: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const keys = ["upstreamRoles", "downstreamRoles", "label", "description", "technology"];
    return Object.fromEntries(keys.map((key) => [key, set[key]]));
  }

  #set(op: ParsedOp): void {
    const v = op.value;
    const e = this.#resolve(v.id as string, op);
    const set = (v.set ?? {}) as Record<string, unknown>;
    const unset = (v.unset ?? []) as string[];
    const edit = new FieldEdit(e);
    if ([...Object.keys(set), ...unset].some((k) => !edit.keys.includes(k))) {
      const all = e.kind === "context" ? "name" : "pattern";
      const takes = `set takes ${joinWords([...edit.keys])} for it (unset all but ${all})`;
      throw MapBatch.#usage(op, `${cut(e.id)} is a ${e.kind}; ${takes}`, e.id);
    }
    edit.set(set);
    edit.unset(unset);
    const parts = edit.parts;
    if (parts.length === 0) return;
    if (e.kind === "context") this.#touch(op, e.id);
    else if (edit.roled) this.#roled.set(e.id, op.index);
    const noun = e.kind === "context" ? "context" : `${e.r.pattern} relationship`;
    this.#out.changed.push(`${noun} ${cut(e.id)}: ${parts.join("; ")}`);
    this.#out.ids.changed.push(e.id);
  }

  #retype(op: ParsedOp): void {
    const c = this.#context(op.value.id as string, op, "retype takes a context");
    const kind = op.value.kind as ContextKind;
    const was = new ContextWords(c).kind;
    if (was === kind) return;
    if (kind === "context") delete c.subdomainType;
    else c.subdomainType = kind;
    this.#touch(op, c.id);
    this.#out.changed.push(`context ${cut(c.id)}: ${was} -> ${kind}`);
    this.#out.ids.changed.push(c.id);
  }

  #reverse(op: ParsedOp): void {
    const r = this.#relationship(op.value.id as string, op, "reverse takes a relationship");
    if (r.from === r.to) return;
    // the ends swap, the roles stay: no rule the schema model files as an error looks at which end is which
    [r.from, r.to] = [r.to, r.from];
    const roles = isSymmetricPattern(r.pattern) ? "" : ", roles as stored";
    this.#out.changed.push(
      `${r.pattern} relationship ${cut(r.id)}: ${new RelationshipWords(r).ends} (ends swapped${roles})`,
    );
    this.#out.ids.changed.push(r.id);
  }

  #move(op: ParsedOp): void {
    const hint = this.#hint(op);
    if (hint === undefined) {
      throw MapBatch.#usage(op, `move names where, with one of ${joinWords(HINTS, "or")}`);
    }
    const contexts = (op.value.ids as string[]).map((ref) =>
      this.#context(ref, op, "a relationship has no position of its own"),
    );
    if (contexts.some((c) => c.id === hint.anchor.id)) {
      throw MapBatch.#usage(op, `${cut(hint.anchor.id)} is not placed next to itself`);
    }
    // the contexts line up on a side: the first next to the neighbour, each next one next to the one before
    const movers = [...new Set(contexts.map((c) => c.id))];
    for (const [i, id] of movers.entries()) {
      const anchor = i === 0 || hint.kind === "near" ? hint.anchor.id : movers[i - 1]!;
      this.#requests.push({
        id,
        op: op.index,
        verb: "move",
        hint: { kind: hint.kind, anchor },
        // another side for this context alone is the op to send instead only where the op moves it alone
        ...(movers.length === 1 ? { skeleton: { op: "move", ids: [id] } } : {}),
      });
    }
  }

  #remove(op: ParsedOp): void {
    for (const ref of op.value.ids as string[]) {
      let e: MapElement;
      try {
        e = this.#resolve(ref, op);
      } catch (err) {
        if (isEngineRefusal(err) && err.code === "not-found" && op.value.ifExists === true) continue;
        throw err;
      }
      if (e.kind === "context") this.#removeContext(e.c);
      else this.#removeRelationship(e.r);
      this.#touch(op, e.id);
    }
  }

  /** a context goes with its relationships, by id */
  #removeContext(c: BoundedContext): void {
    this.#doc.contexts = this.#doc.contexts.filter((x) => x !== c);
    this.#elements.delete(c.id);
    this.#fresh.delete(c.id);
    this.#out.removed.push(`${new ContextWords(c).noun} ${cut(c.id)} ${quoted(c.label)}`);
    this.#out.ids.removed.push(c.id);
    const taken = this.#doc.relationships
      .filter((r) => r.from === c.id || r.to === c.id)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.#doc.relationships = this.#doc.relationships.filter((r) => r.from !== c.id && r.to !== c.id);
    for (const r of taken) this.#dropped(r, `relationship ${cut(r.id)}, with ${cut(c.id)}`);
  }

  #removeRelationship(r: Relationship): void {
    this.#doc.relationships = this.#doc.relationships.filter((x) => x !== r);
    this.#dropped(r, `${r.pattern} relationship ${cut(r.id)}`);
  }

  /** a relationship that is off the map */
  #dropped(r: Relationship, line: string): void {
    this.#elements.delete(r.id);
    this.#out.removed.push(line);
    this.#out.ids.removed.push(r.id);
  }

  #title(op: ParsedOp): void {
    const name = op.value.name as string;
    if (this.#doc.title === name) return;
    this.#doc.title = name;
    this.#out.changed.push(`title ${quoted(name)}`);
  }
}
