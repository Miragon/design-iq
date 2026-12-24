/**
 * The map a batch changes in place: the document MapText.read parsed for that batch
 * alone, so no one else holds it. The schema model's types are read-only (a
 * caller builds a new document); a batch writes its own copy, so here they are
 * writable, all the way down.
 */
import type * as Schema from "@miragon/context-maps-schema-model";

type Writable<T> = T extends readonly (infer Item)[]
  ? Writable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Writable<T[Key]> }
    : T;

export type CmDocument = Writable<Schema.CmDocument>;
export type BoundedContext = Writable<Schema.BoundedContext>;
export type Relationship = Writable<Schema.Relationship>;
