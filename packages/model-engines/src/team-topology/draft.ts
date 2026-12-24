/**
 * The topology a batch changes in place: the document readTopology parsed for
 * that batch alone, so no one else holds it. The schema model's types are
 * read-only (a caller builds a new document); a batch writes its own copy, so
 * here they are writable, all the way down.
 */
import type * as Schema from "@miragon/team-topologies-schema-model";

type Writable<T> = T extends readonly (infer Item)[]
  ? Writable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Writable<T[Key]> }
    : T;

export type TtDocument = Writable<Schema.TtDocument>;
export type TeamNode = Writable<Schema.TeamNode>;
export type InteractionShape = Writable<Schema.InteractionShape>;
export type FlowShape = Writable<Schema.FlowShape>;
export type TextAnnotation = Writable<Schema.TextAnnotation>;
