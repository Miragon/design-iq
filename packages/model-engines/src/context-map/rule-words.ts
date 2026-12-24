/**
 * The schema model's strategic-DDD findings in the engine's own words
 * (docs/local-designiq-phase-2.md, 4.1, E9 (a)): the schema model's messages quote
 * labels and teams, so a line names the relationship's id and its ends' ids only.
 */
import type { CmDocument, Relationship, SemanticFinding } from "@miragon/context-maps-schema-model";
import { cut, whole } from "@miragon/modeler-operations";

/** an error in words, with the ids it names and the op that may pass instead, if there is one */
export interface Worded {
  readonly words: string;
  readonly ids: readonly string[];
  readonly send?: Record<string, unknown>;
}

/** the findings on a map, in words */
export class RuleWords {
  readonly #doc: CmDocument;

  constructor(doc: CmDocument) {
    this.#doc = doc;
  }

  error(f: SemanticFinding): Worded {
    const r = this.#relationshipOf(f);
    const id = cut(f.relationshipId ?? "");
    const ids = f.relationshipId === undefined ? [] : [id];
    switch (f.rule) {
      case "unique-ids":
        return { words: "two elements of the map share an id", ids };
      case "one-relationship-per-pair":
        if (r === undefined) return { words: `${id} relates a pair that already has a relationship`, ids };
        return this.#secondOfAPair(r);
      case "endpoints-on-map":
        return { words: `${id} names a context that is not on the map`, ids };
      case "no-self-relationship":
        return { words: `${id} relates ${cut(r?.from ?? "a context")} to itself`, ids };
      case "upstream-roles":
        return { words: `${id}: an upstream role is OHS or PL`, ids };
      case "downstream-roles":
        return { words: `${id}: a downstream role is ACL or CF`, ids };
      case "symmetric-integrity":
        return { words: `${id}: a ${r?.pattern ?? "symmetric"} relationship carries no OHS, PL, ACL or CF role`, ids };
      case "protect-or-conform":
        return { words: `${id}: ACL and CF together; choose one`, ids };
      case "customer-vs-conformist":
        return {
          words: `${id}: CF does not apply in a customer-supplier relationship; a customer can negotiate`,
          ids,
        };
      case "generic-vs-custom-service":
        return {
          words: `${id}: OHS does not apply in a customer-supplier relationship; an open host service serves all alike`,
          ids,
        };
      default:
        return { words: `${id || "the map"}: the Context Map's rules refuse it`, ids };
    }
  }

  warning(f: SemanticFinding): string {
    const r = this.#relationshipOf(f);
    const id = cut(f.relationshipId ?? "the map");
    switch (f.rule) {
      case "protect-or-cooperate":
        return `${id}: an ACL in a customer-supplier relationship may be unnecessary`;
      case "protect-the-core":
        return (
          `${id}: core domain ${cut(r?.to ?? "")} conforms (CF) to ${cut(r?.from ?? "")}; ` +
          "protect the core with an ACL instead"
        );
      case "shared-kernel-team-coupling":
        return (
          `${id}: a shared kernel across two teams couples them tightly; ` +
          "consider a partnership or an upstream-downstream relationship"
        );
      default:
        return `${id}: the Context Map's rules advise against it`;
    }
  }

  #relationshipOf(f: SemanticFinding): Relationship | undefined {
    const id = f.relationshipId;
    return id === undefined ? undefined : this.#doc.relationships.find((r) => r.id === id);
  }

  /** a second relationship of a pair: the ones it has, and the op that gives the first of them what `r` asks for */
  #secondOfAPair(r: Relationship): Worded {
    const others = this.#doc.relationships.filter(
      (o) => o !== r && ((o.from === r.from && o.to === r.to) || (o.from === r.to && o.to === r.from)),
    );
    const ids = others.map((o) => cut(o.id));
    const words = `${cut(r.from)} and ${cut(r.to)} already have ${ids.join(", ")}`;
    const other = others[0];
    // an op to send instead names the other relationship, so only one whose id a line shows whole
    if (other === undefined || !whole(other.id)) return { words, ids };
    const sameWay = other.from === r.from || other.pattern === r.pattern;
    if (!sameWay) return { words, ids };
    const set = {
      pattern: r.pattern,
      ...(r.upstreamRoles?.length ? { upstreamRoles: [...r.upstreamRoles] } : {}),
      ...(r.downstreamRoles?.length ? { downstreamRoles: [...r.downstreamRoles] } : {}),
    };
    return { words, ids, send: { op: "set", id: other.id, set } };
  }
}
