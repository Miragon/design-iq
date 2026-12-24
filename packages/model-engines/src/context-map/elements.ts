/**
 * The elements of a Context Map as an op names and reports them: a context's kind,
 * a relationship's ends, and the fields a `set` changes.
 */
import { isSymmetricPattern, type RelationshipPattern } from "@miragon/context-maps-schema-model";
import { cut, quoted } from "@miragon/modeler-operations";

import type { BoundedContext, Relationship } from "./draft.ts";
import { CONTEXT_KEYS, type ContextKind, RELATIONSHIP_KEYS } from "./ops.ts";

export type MapElement =
  | { readonly kind: "context"; readonly id: string; readonly c: BoundedContext }
  | { readonly kind: "relationship"; readonly id: string; readonly r: Relationship };

/** a context in the words of a report */
export class ContextWords {
  readonly #c: BoundedContext;

  constructor(c: BoundedContext) {
    this.#c = c;
  }

  get kind(): ContextKind {
    return this.#c.subdomainType ?? "context";
  }

  /** "generic context" or "context" */
  get noun(): string {
    return this.#c.subdomainType ? `${this.#c.subdomainType} context` : "context";
  }
}

/** a relationship in the words of a report */
export class RelationshipWords {
  readonly #r: Relationship;

  constructor(r: Relationship) {
    this.#r = r;
  }

  /** its ends: `a upstream (OHS), b downstream (ACL)` or `between a and b` */
  get ends(): string {
    const { from, to, pattern, upstreamRoles, downstreamRoles } = this.#r;
    return isSymmetricPattern(pattern)
      ? `between ${cut(from)} and ${cut(to)}`
      : `${cut(from)} upstream${RelationshipWords.#roles(upstreamRoles)}, ` +
          `${cut(to)} downstream${RelationshipWords.#roles(downstreamRoles)}`;
  }

  static #roles(list: readonly string[] | undefined): string {
    return list?.length ? ` (${list.join(", ")})` : "";
  }
}

/** a context's or a relationship's field, by the op's key ("technology" is the file's implementationTechnology) */
const FIELD: Readonly<Record<string, string>> = { name: "label", technology: "implementationTechnology" };

/** the fields of an element that one op sets and removes, and what it changed */
export class FieldEdit {
  readonly #element: MapElement;
  readonly #target: Record<string, unknown>;
  /** the changes a line shows with their value, the keys it only names, and the ones the op removed */
  readonly #shown: string[] = [];
  readonly #set: string[] = [];
  readonly #removed: string[] = [];
  #roled = false;

  constructor(element: MapElement) {
    this.#element = element;
    this.#target = (element.kind === "context" ? element.c : element.r) as unknown as Record<string, unknown>;
  }

  /** the keys the element takes */
  get keys(): readonly string[] {
    return this.#element.kind === "context" ? CONTEXT_KEYS : RELATIONSHIP_KEYS;
  }

  /** whether the op changed the relationship's pattern or roles, the fields its role rules look at */
  get roled(): boolean {
    return this.#roled;
  }

  /** the changes in words, none where the element holds every value already */
  get parts(): string[] {
    return [
      ...this.#shown,
      ...(this.#set.length > 0 ? [`set ${this.#set.join(", ")}`] : []),
      ...(this.#removed.length > 0 ? [`removed ${this.#removed.join(", ")}`] : []),
    ];
  }

  /** the pattern first: it drops the roles it does not allow before the op's own roles come in */
  set(values: Readonly<Record<string, unknown>>): void {
    if (this.#element.kind === "relationship" && typeof values.pattern === "string") {
      this.#setPattern(this.#element.r, values.pattern as RelationshipPattern);
    }
    for (const [key, value] of Object.entries(values)) {
      if (key === "pattern" || value === undefined) continue;
      if (key === "upstreamRoles" || key === "downstreamRoles") this.#setRoles(key, value as string[]);
      else this.#setValue(key, value);
    }
  }

  unset(keys: readonly string[]): void {
    for (const key of keys) {
      if (this.#remove(key) && (key === "upstreamRoles" || key === "downstreamRoles")) this.#roled = true;
    }
  }

  #setPattern(r: Relationship, pattern: RelationshipPattern): void {
    const was = r.pattern;
    if (pattern === was) return;
    this.#roled = true;
    r.pattern = pattern;
    const dropped = FieldEdit.#dropRoles(r);
    this.#shown.push(`pattern ${was} -> ${pattern}${dropped.length > 0 ? ` (dropped ${dropped.join(", ")})` : ""}`);
  }

  #setRoles(key: "upstreamRoles" | "downstreamRoles", roles: readonly string[]): void {
    const list = [...new Set(roles)];
    if (JSON.stringify(this.#target[key] ?? []) === JSON.stringify(list)) return;
    if (list.length === 0) delete this.#target[key];
    else this.#target[key] = list;
    this.#roled = true;
    this.#shown.push(`${key === "upstreamRoles" ? "upstream" : "downstream"} roles ${list.join(", ") || "none"}`);
  }

  #setValue(key: string, value: unknown): void {
    if (value === "") {
      this.#remove(key);
      return;
    }
    const field = FIELD[key] ?? key;
    if (this.#target[field] === value) return;
    this.#target[field] = value;
    if (key === "name" || key === "label") this.#shown.push(`${key} ${quoted(value as string)}`);
    else this.#set.push(key);
  }

  /** whether the element held the key */
  #remove(key: string): boolean {
    const field = FIELD[key] ?? key;
    if (this.#target[field] === undefined) return false;
    delete this.#target[field];
    this.#removed.push(key);
    return true;
  }

  /** drops the roles the relationship's pattern does not allow, as the modeler's setPattern does, and names them */
  static #dropRoles(r: Relationship): string[] {
    const symmetric = isSymmetricPattern(r.pattern);
    const supplier = r.pattern === "customer-supplier";
    const up = (r.upstreamRoles ?? []).filter((role) => !symmetric && !(supplier && role === "OHS"));
    const down = (r.downstreamRoles ?? []).filter((role) => !symmetric && !(supplier && role === "CF"));
    const dropped = [
      ...(r.upstreamRoles ?? []).filter((role) => !up.includes(role)),
      ...(r.downstreamRoles ?? []).filter((role) => !down.includes(role)),
    ];
    if (up.length > 0) r.upstreamRoles = up;
    else delete r.upstreamRoles;
    if (down.length > 0) r.downstreamRoles = down;
    else delete r.downstreamRoles;
    return dropped;
  }
}
