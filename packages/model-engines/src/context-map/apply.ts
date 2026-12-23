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
  type ValidationReport,
} from "@miragon/context-maps-schema-model";

import { EngineRefusal, isEngineRefusal } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import { explicitIdProblem } from "../kit/ids.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, joinWords, opAt, quoted } from "../kit/report.ts";
import type { BoundedContext, CmDocument, Relationship } from "./draft.ts";
import { contextId, relationshipId } from "./ids.ts";
import { CATALOG, CONTEXT_KEYS, type ContextKind, type Hint, HINTS, RELATIONSHIP_KEYS } from "./ops.ts";
import { CONTEXT_SIZE, placeAll, type PlaceRequest } from "./place.ts";
import { type Attribution, ruleOutcome } from "./rules.ts";

type Element =
  { kind: "context"; id: string; c: BoundedContext } | { kind: "relationship"; id: string; r: Relationship };

/** what a batch did, in lines, and the ids it declares */
export interface BatchResult {
  created: string[];
  changed: string[];
  removed: string[];
  notes: string[];
  format: string[];
  warnings: string[];
  aliases: Record<string, string>;
  ids: { created: string[]; changed: string[]; removed: string[] };
}

const kindOf = (c: BoundedContext): ContextKind => c.subdomainType ?? "context";
/** "generic context" or "context" */
const contextWords = (c: BoundedContext): string => (c.subdomainType ? `${c.subdomainType} context` : "context");
const roles = (list: readonly string[] | undefined): string => (list?.length ? ` (${list.join(", ")})` : "");

/** a relationship's ends in words: `a upstream (OHS), b downstream (ACL)` or `between a and b` */
export const endsWords = (r: Relationship): string =>
  isSymmetricPattern(r.pattern)
    ? `between ${cut(r.from)} and ${cut(r.to)}`
    : `${cut(r.from)} upstream${roles(r.upstreamRoles)}, ${cut(r.to)} downstream${roles(r.downstreamRoles)}`;

/** the roles a pattern does not allow, as the modeler's setPattern drops them */
function sanitize(r: Relationship, pattern: RelationshipPattern): string[] {
  const keep = (list: string[] | undefined, drop: (role: string) => boolean): [string[] | undefined, string[]] => {
    const gone = (list ?? []).filter(drop);
    const kept = (list ?? []).filter((role) => !drop(role));
    return [kept.length > 0 ? kept : undefined, gone];
  };
  const symmetric = isSymmetricPattern(pattern);
  const supplier = pattern === "customer-supplier";
  const [up, upGone] = keep(r.upstreamRoles, (role) => symmetric || (supplier && role === "OHS"));
  const [down, downGone] = keep(r.downstreamRoles, (role) => symmetric || (supplier && role === "CF"));
  setOptional(r, "upstreamRoles", up as Relationship["upstreamRoles"]);
  setOptional(r, "downstreamRoles", down as Relationship["downstreamRoles"]);
  return [...upGone, ...downGone];
}

/** `key` of `target` set to `value`, or removed when it is undefined */
function setOptional<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value === undefined) delete target[key];
  else target[key] = value;
}

const unique = <T>(list: readonly T[]): T[] => [...new Set(list)];

/** the rules the schema model files as errors on a relationship's id, pair or ends: its connect's doing */
const MADE_RULES: ReadonlySet<string> = new Set([
  "unique-ids",
  "one-relationship-per-pair",
  "endpoints-on-map",
  "no-self-relationship",
]);

/** a context's or a relationship's field, by the op's key ("technology" is the file's implementationTechnology) */
const FIELD: Readonly<Record<string, string>> = { name: "label", technology: "implementationTechnology" };
const fieldOf = (key: string): string => FIELD[key] ?? key;

export class MapBatch implements AddressSpace<Named> {
  readonly doc: CmDocument;
  readonly aliases = new Map<string, string>();
  readonly what = "context or relationship";
  readonly newIds = CATALOG.ids;
  readonly #elements = new Map<string, Element>();
  readonly #fresh = new Set<string>();
  readonly #requests: PlaceRequest[] = [];
  /** the last op that changed a context: a finding on a relationship no op made or changed is that op's doing */
  readonly #touched = new Map<string, number>();
  /** the op that made a relationship (its connect): a finding on its pair or its ends is that op's doing */
  readonly #made = new Map<string, number>();
  /** the last op that set a relationship's pattern or roles (its connect included): a role finding is its doing */
  readonly #roled = new Map<string, number>();
  readonly #verbs: string[] = [];
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    notes: [],
    format: [],
    warnings: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };

  constructor(doc: CmDocument) {
    this.doc = doc;
    for (const c of doc.contexts) this.#elements.set(c.id, { kind: "context", id: c.id, c });
    for (const r of doc.relationships) {
      if (!this.#elements.has(r.id)) this.#elements.set(r.id, { kind: "relationship", id: r.id, r });
    }
  }

  byId(id: string): Named | undefined {
    const e = this.#elements.get(id);
    return e === undefined ? undefined : { id: e.id, name: e.kind === "context" ? e.c.label : e.r.label };
  }

  *all(): Iterable<Named> {
    for (const e of this.#elements.values()) yield { id: e.id, name: e.kind === "context" ? e.c.label : e.r.label };
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.out.ids.removed.includes(id);
  }

  /** the element `ref` names */
  #resolve(ref: string, op: ParsedOp): Element {
    const { element, note } = resolve(ref, { op: op.index, verb: op.verb }, this);
    if (note !== undefined) this.out.notes.push(note);
    return this.#elements.get(element.id)!;
  }

  #context(ref: string, op: ParsedOp, does: string): BoundedContext {
    const e = this.#resolve(ref, op);
    if (e.kind !== "context") {
      throw new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${cut(e.id)} is a relationship; ${does}`, "usage", {
        op: op.index,
        ids: [cut(e.id)],
      });
    }
    return e.c;
  }

  #relationship(ref: string, op: ParsedOp, does: string): Relationship {
    const e = this.#resolve(ref, op);
    if (e.kind !== "relationship") {
      throw new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${cut(e.id)} is a context; ${does}`, "usage", {
        op: op.index,
        ids: [cut(e.id)],
      });
    }
    return e.r;
  }

  #touch(op: ParsedOp, ...ids: string[]): void {
    for (const id of ids) this.#touched.set(id, op.index);
  }

  #alias(op: ParsedOp, id: string): void {
    const as = op.value.as;
    if (typeof as !== "string") return;
    this.aliases.set(as, id);
    this.out.aliases[as] = cut(id);
  }

  /** an explicit id: one a later op can name, free and not reserved by the canvas */
  #explicitId(op: ParsedOp, id: string): string {
    const problem = explicitIdProblem(id);
    if (problem !== undefined) {
      throw new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${problem}`, "usage", { op: op.index });
    }
    if (reservedIdProblem(id) !== undefined) {
      throw new EngineRefusal(
        "usage",
        `${opAt(op.index, op.verb)}: the id ${cut(id)} is reserved by the modeler`,
        "usage",
        {
          op: op.index,
        },
      );
    }
    if (this.#elements.has(id)) {
      throw new EngineRefusal(
        "exists",
        `${opAt(op.index, op.verb)}: ${cut(id)} is taken; name another id or none`,
        "usage",
        {
          op: op.index,
          ids: [cut(id)],
        },
      );
    }
    return id;
  }

  /** the one placement hint of an op, if any */
  #hint(op: ParsedOp): { kind: Hint; anchor: BoundedContext } | undefined {
    const given = HINTS.filter((h) => typeof op.value[h] === "string");
    if (given.length > 1) {
      throw new EngineRefusal(
        "usage",
        `${opAt(op.index, op.verb)}: one placement hint at most (${joinWords(HINTS, "or")})`,
        "usage",
        { op: op.index },
      );
    }
    const kind = given[0];
    if (kind === undefined) return undefined;
    return { kind, anchor: this.#context(op.value[kind] as string, op, "a context is placed next to a context") };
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

  #add(op: ParsedOp): void {
    const v = op.value;
    const name = v.name as string;
    const kind = v.kind as ContextKind;
    const hint = this.#hint(op);
    const id = typeof v.id === "string" ? this.#explicitId(op, v.id) : contextId(name, (x) => this.#elements.has(x));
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
    this.doc.contexts.push(c);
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
    this.out.created.push(`${contextWords(c)} ${cut(id)} ${quoted(name)}`);
    this.out.ids.created.push(id);
  }

  #connect(op: ParsedOp): void {
    const v = op.value;
    const pattern = v.pattern as RelationshipPattern;
    const where = opAt(op.index, op.verb);
    const usage = (what: string): EngineRefusal =>
      new EngineRefusal("usage", `${where}: ${what}`, "usage", { op: op.index });
    let ends: [string, string];
    if (isSymmetricPattern(pattern)) {
      if (v.upstream !== undefined || v.downstream !== undefined || v.between === undefined) {
        throw usage(`a ${pattern} relationship names its two contexts in between, not upstream and downstream`);
      }
      ends = v.between as [string, string];
    } else {
      if (v.between !== undefined || v.upstream === undefined || v.downstream === undefined) {
        throw usage(`a ${pattern} relationship names upstream and downstream, not between`);
      }
      ends = [v.upstream as string, v.downstream as string];
    }
    const does = "connect relates contexts";
    const from = this.#context(ends[0], op, does);
    const to = this.#context(ends[1], op, does);
    if (v.ifAbsent === true) {
      const existing = this.doc.relationships.find(
        (r) => (r.from === from.id && r.to === to.id) || (r.from === to.id && r.to === from.id),
      );
      if (existing !== undefined) {
        this.#alias(op, existing.id);
        this.out.notes.push(
          `${cut(existing.id)} already relates ${cut(from.id)} and ${cut(to.id)}; connect added none (ifAbsent)`,
        );
        return;
      }
    }
    const id =
      typeof v.id === "string"
        ? this.#explicitId(op, v.id)
        : relationshipId(from.id, to.id, (x) => this.#elements.has(x));
    const set = (v.set ?? {}) as Record<string, unknown>;
    const r: Relationship = { id, from: from.id, to: to.id, pattern };
    const up = unique((set.upstreamRoles ?? []) as Relationship["upstreamRoles"] & string[]);
    const down = unique((set.downstreamRoles ?? []) as Relationship["downstreamRoles"] & string[]);
    if (up.length > 0) r.upstreamRoles = up as Relationship["upstreamRoles"];
    if (down.length > 0) r.downstreamRoles = down as Relationship["downstreamRoles"];
    for (const key of ["label", "description", "technology"] as const) {
      const value = set[key];
      if (typeof value === "string" && value !== "") (r as unknown as Record<string, unknown>)[fieldOf(key)] = value;
    }
    this.doc.relationships.push(r);
    this.#elements.set(id, { kind: "relationship", id, r });
    this.#made.set(id, op.index);
    this.#roled.set(id, op.index);
    this.#alias(op, id);
    this.out.created.push(`${pattern} relationship ${cut(id)}: ${endsWords(r)}`);
    this.out.ids.created.push(id);
  }

  #set(op: ParsedOp): void {
    const v = op.value;
    const e = this.#resolve(v.id as string, op);
    const set = (v.set ?? {}) as Record<string, unknown>;
    const unset = (v.unset ?? []) as string[];
    const allowed: readonly string[] = e.kind === "context" ? CONTEXT_KEYS : RELATIONSHIP_KEYS;
    const wrong = [...Object.keys(set), ...unset].filter((k) => !allowed.includes(k));
    if (wrong.length > 0) {
      throw new EngineRefusal(
        "usage",
        `${opAt(op.index, op.verb)}: ${cut(e.id)} is a ${e.kind}; set takes ${joinWords([...allowed])} for it` +
          `${e.kind === "context" ? " (unset all but name)" : " (unset all but pattern)"}`,
        "usage",
        { op: op.index, ids: [cut(e.id)] },
      );
    }
    const target = (e.kind === "context" ? e.c : e.r) as unknown as Record<string, unknown>;
    const parts: string[] = [];
    const setKeys: string[] = [];
    const removed: string[] = [];
    /** whether the op changed the relationship's pattern or roles, the fields its role rules look at */
    let roled = false;
    if (e.kind === "relationship" && typeof set.pattern === "string" && set.pattern !== e.r.pattern) {
      roled = true;
      const was = e.r.pattern;
      e.r.pattern = set.pattern as RelationshipPattern;
      const dropped = sanitize(e.r, e.r.pattern);
      parts.push(`pattern ${was} -> ${e.r.pattern}${dropped.length > 0 ? ` (dropped ${dropped.join(", ")})` : ""}`);
    }
    for (const [key, value] of Object.entries(set)) {
      if (key === "pattern" || value === undefined) continue;
      const field = fieldOf(key);
      if (key === "upstreamRoles" || key === "downstreamRoles") {
        const list = unique(value as string[]);
        const before = JSON.stringify(target[field] ?? []);
        if (before === JSON.stringify(list)) continue;
        if (list.length === 0) delete target[field];
        else target[field] = list;
        roled = true;
        parts.push(`${key === "upstreamRoles" ? "upstream" : "downstream"} roles ${list.join(", ") || "none"}`);
        continue;
      }
      if (value === "") {
        if (target[field] !== undefined) {
          delete target[field];
          removed.push(key);
        }
        continue;
      }
      if (target[field] === value) continue;
      target[field] = value;
      if (key === "name" || key === "label") parts.push(`${key} ${quoted(value as string)}`);
      else setKeys.push(key);
    }
    for (const key of unset) {
      const field = fieldOf(key);
      if (target[field] === undefined) continue;
      delete target[field];
      removed.push(key);
      if (key === "upstreamRoles" || key === "downstreamRoles") roled = true;
    }
    if (setKeys.length > 0) parts.push(`set ${setKeys.join(", ")}`);
    if (removed.length > 0) parts.push(`removed ${removed.join(", ")}`);
    if (parts.length === 0) return;
    if (e.kind === "context") this.#touch(op, e.id);
    else if (roled) this.#roled.set(e.id, op.index);
    this.out.changed.push(
      `${e.kind === "context" ? "context" : `${e.r.pattern} relationship`} ${cut(e.id)}: ${parts.join("; ")}`,
    );
    this.out.ids.changed.push(e.id);
  }

  #retype(op: ParsedOp): void {
    const c = this.#context(op.value.id as string, op, "retype takes a context");
    const kind = op.value.kind as ContextKind;
    const was = kindOf(c);
    if (was === kind) return;
    setOptional(c, "subdomainType", kind === "context" ? undefined : kind);
    this.#touch(op, c.id);
    this.out.changed.push(`context ${cut(c.id)}: ${was} -> ${kind}`);
    this.out.ids.changed.push(c.id);
  }

  #reverse(op: ParsedOp): void {
    const r = this.#relationship(op.value.id as string, op, "reverse takes a relationship");
    if (r.from === r.to) return;
    // the ends swap, the roles stay: no rule the schema model files as an error looks at which end is which
    [r.from, r.to] = [r.to, r.from];
    this.out.changed.push(
      `${r.pattern} relationship ${cut(r.id)}: ${endsWords(r)} (ends swapped${isSymmetricPattern(r.pattern) ? "" : ", roles as stored"})`,
    );
    this.out.ids.changed.push(r.id);
  }

  #move(op: ParsedOp): void {
    const hint = this.#hint(op);
    if (hint === undefined) {
      throw new EngineRefusal(
        "usage",
        `${opAt(op.index, op.verb)}: move names where, with one of ${joinWords(HINTS, "or")}`,
        "usage",
        { op: op.index },
      );
    }
    const contexts = (op.value.ids as string[]).map((ref) =>
      this.#context(ref, op, "a relationship has no position of its own"),
    );
    for (const c of contexts) {
      if (c.id === hint.anchor.id) {
        throw new EngineRefusal(
          "usage",
          `${opAt(op.index, op.verb)}: ${cut(c.id)} is not placed next to itself`,
          "usage",
          {
            op: op.index,
          },
        );
      }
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
      let e: Element;
      try {
        e = this.#resolve(ref, op);
      } catch (err) {
        if (isEngineRefusal(err) && err.code === "not-found" && op.value.ifExists === true) continue;
        throw err;
      }
      if (e.kind === "context") {
        const c = e.c;
        this.doc.contexts = this.doc.contexts.filter((x) => x !== c);
        this.#elements.delete(c.id);
        this.#fresh.delete(c.id);
        this.out.removed.push(`${contextWords(c)} ${cut(c.id)} ${quoted(c.label)}`);
        this.out.ids.removed.push(c.id);
        const taken = this.doc.relationships
          .filter((r) => r.from === c.id || r.to === c.id)
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        this.doc.relationships = this.doc.relationships.filter((r) => r.from !== c.id && r.to !== c.id);
        for (const r of taken) {
          this.#elements.delete(r.id);
          this.out.removed.push(`relationship ${cut(r.id)}, with ${cut(c.id)}`);
          this.out.ids.removed.push(r.id);
        }
      } else {
        const r = e.r;
        this.doc.relationships = this.doc.relationships.filter((x) => x !== r);
        this.#elements.delete(r.id);
        this.out.removed.push(`${r.pattern} relationship ${cut(r.id)}`);
        this.out.ids.removed.push(r.id);
      }
      this.#touch(op, e.id);
    }
  }

  #title(op: ParsedOp): void {
    const name = op.value.name as string;
    if (this.doc.title === name) return;
    this.doc.title = name;
    this.out.changed.push(`title ${quoted(name)}`);
  }

  /** the placement pass: where every new or moved context goes */
  place(): void {
    const requests = this.#requests.filter((r) => this.#elements.has(r.id));
    this.out.format.push(...placeAll(this.doc, requests, this.#fresh));
  }

  /**
   * The rules around the batch: the warning lines it adds, or its rule refusal,
   * which names the op that caused the finding: a finding on a relationship's
   * pair, ends or id is its connect's doing, a role finding the last op that set
   * its pattern or roles (a label, a description or a reverse changes none of
   * what the rules look at); a relationship no op made or changed points to the
   * last op on one of its contexts, a finding without one to the batch's last op.
   */
  rules(before: ValidationReport, passes?: Attribution["passes"]): void {
    const last = Math.max(0, this.#verbs.length - 1);
    const attribution: Attribution = {
      op: (f: SemanticFinding) => {
        const id = f.relationshipId;
        if (id === undefined) return last;
        const made = this.#made.get(id);
        const roled = this.#roled.get(id);
        const cause = MADE_RULES.has(f.rule) ? (made ?? roled) : (roled ?? made);
        if (cause !== undefined) return cause;
        const r = this.doc.relationships.find((x) => x.id === id);
        return (r && (this.#touched.get(r.to) ?? this.#touched.get(r.from))) ?? last;
      },
      verb: (op) => this.#verbs[op] ?? "batch",
      ...(passes ? { passes } : {}),
    };
    this.out.warnings.push(...ruleOutcome(before, this.doc, attribution));
  }
}
