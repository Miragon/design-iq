/**
 * A batch of Team Topology operations on a topology (docs/local-designiq-phase-2.md,
 * 4.4): the model ops in their order, then the placement pass (place.ts), which
 * places what the batch added, moves what it moved and seats what it connected,
 * and keeps every pair. Every op reports in lines of ids (cut as the outline cuts
 * them), kind words, names and key names; every element whose name, kind or
 * pair it changes is declared, whole, for the gate's safety net. An id never
 * changes: a rename is a label, a retype a team's type (its size stays).
 *
 * The connect rules hold for every op that could break them, not only for
 * connect: a `set` of an interaction's mode to x-as-a-service on two teams side
 * by side is `not-facing`, one with a platform above `direction`; a `retype` that
 * makes the upper team of an x-as-a-service a platform is `direction`; a
 * `remove` that would leave an interaction on teams it did not connect (one that
 * overlapped the removed team as a third) is `pair-broken`, put on that remove.
 * Interactions, flows and annotations keep their own size too.
 */
import type { InteractionEnds } from "@designiq/notations/team-topology";
import {
  associationId,
  type FlowShape,
  type InteractionMode,
  type InteractionShape,
  type TeamNode,
  type TeamType,
  type TextAnnotation,
  type TtDocument,
} from "@miragon/team-topologies-schema-model";

import { EngineRefusal, isEngineRefusal } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import type { Side } from "../kit/geometry.ts";
import { explicitIdProblem } from "../kit/ids.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, joinWords, opAt, quoted } from "../kit/report.ts";
import { endsOf, interactionSize, pairKey, sameEnds } from "./arrange.ts";
import { annotationId, connectorOf, flowId, interactionId, reservedId, teamId } from "./ids.ts";
import { type AddKind, CATALOG, type Hint, HINTS, SET_KEYS, UNSET_KEYS } from "./ops.ts";
import { freshAnnotation, freshFlow, freshInteraction, freshTeam, placeAll, type PlaceRequest } from "./place.ts";

type Element =
  | { kind: "team"; id: string; t: TeamNode }
  | { kind: "interaction"; id: string; i: InteractionShape }
  | { kind: "flow"; id: string; f: FlowShape }
  | { kind: "annotation"; id: string; a: TextAnnotation };

type ElementKind = Element["kind"];

/** what a batch did, in lines, and the ids it declares */
export interface BatchResult {
  created: string[];
  changed: string[];
  removed: string[];
  notes: string[];
  format: string[];
  aliases: Record<string, string>;
  ids: { created: string[]; changed: string[]; removed: string[] };
}

/** a kind of element in words, with its article */
const WHAT: Readonly<Record<ElementKind, string>> = {
  team: "a team",
  interaction: "an interaction",
  flow: "a flow",
  annotation: "an annotation",
};

/** the modeler, where a person does what the engine does not (resize or place a team by hand) */
const MODELER = "the Team Topology modeler";

/**
 * What one remove op looks up for each element it drops, read once per op, so
 * a remove of many elements costs once, not once per element: the first
 * request that places next to each element, the annotations on each element
 * (in the topology's order), and the interactions the batch connected on each
 * team.
 */
interface Removal {
  readonly anchored: ReadonlyMap<string, PlaceRequest>;
  readonly notes: ReadonlyMap<string, readonly TextAnnotation[]>;
  readonly made: ReadonlyMap<string, readonly string[]>;
}

/** `value` appended to the list of `key` in `map` */
function listed<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

const byIdOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** an element's name, the one a reference may use: a team's, an interaction's or a flow's label, an annotation's text */
function nameOf(e: Element): string | undefined {
  switch (e.kind) {
    case "team":
      return e.t.label;
    case "interaction":
      return e.i.label;
    case "flow":
      return e.f.label;
    case "annotation":
      return e.a.text;
  }
}

/** the words of an element in a changed or removed line: "team", "x-as-a-service interaction", ... */
function wordsOf(e: Element): string {
  return e.kind === "interaction" ? `${e.i.mode} interaction` : e.kind;
}

/** an interaction's ends in words: `a provides to b` for an x-as-a-service, else `between a and b` */
const endsWords = (mode: InteractionMode, a: string, b: string): string =>
  mode === "x-as-a-service" ? `${cut(a)} provides to ${cut(b)}` : `between ${cut(a)} and ${cut(b)}`;

/** `key` of `target` set to `value`, or removed when it is undefined or "" */
function setOptional(target: object, key: string, value: string | undefined): void {
  const t = target as Record<string, unknown>;
  if (value === undefined || value === "") delete t[key];
  else t[key] = value;
}

export class TopologyBatch implements AddressSpace<Named> {
  readonly doc: TtDocument;
  readonly aliases = new Map<string, string>();
  readonly what = "team, interaction, flow or annotation";
  readonly newIds = CATALOG.ids;
  readonly #elements = new Map<string, Element>();
  readonly #fresh = new Set<string>();
  readonly #requests: PlaceRequest[] = [];
  /** the interactions the batch connected, by id: their ends as the connect named them */
  readonly #made = new Map<string, readonly [string, string]>();
  /** the teams the batch removed, by id: the op that removed each */
  readonly #removedTeams = new Map<string, number>();
  /** the interactions' ends before the batch removed a team (read once, when first needed) */
  #before: Map<string, InteractionEnds> | undefined;
  /** the interactions the topology had on each team, by those ends (read once, when a team is first removed) */
  #onTeam: Map<string, string[]> | undefined;
  /** the elements the batch dropped that the document still lists: out of its lists at once (#flush) */
  readonly #gone = new Set<object>();
  /** the ids of out.ids.changed, for a look-up that does not walk the list */
  readonly #changedIds = new Set<string>();
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    notes: [],
    format: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };

  constructor(doc: TtDocument) {
    this.doc = doc;
    for (const t of doc.nodes) this.#elements.set(t.id, { kind: "team", id: t.id, t });
    for (const i of doc.interactions) this.#elements.set(i.id, { kind: "interaction", id: i.id, i });
    for (const f of doc.flows) this.#elements.set(f.id, { kind: "flow", id: f.id, f });
    for (const a of doc.annotations) this.#elements.set(a.id, { kind: "annotation", id: a.id, a });
  }

  byId(id: string): Named | undefined {
    const e = this.#elements.get(id);
    return e === undefined ? undefined : { id: e.id, name: nameOf(e) };
  }

  *all(): Iterable<Named> {
    for (const e of this.#elements.values()) yield { id: e.id, name: nameOf(e) };
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.out.ids.removed.includes(id);
  }

  /**
   * the interactions' ends as the topology had them, without what the batch
   * added: read when first needed, which is before the batch removes a team
   * (#remove reads them first), so a removal never changes them
   */
  #ends(): Map<string, InteractionEnds> {
    if (this.#before === undefined) {
      this.#flush();
      this.#before = endsOf(this.doc, this.#fresh);
    }
    return this.#before;
  }

  /** the interactions the topology had on each team, by their ends before the batch */
  #interactionsOnTeams(): Map<string, string[]> {
    if (this.#onTeam === undefined) {
      this.#onTeam = new Map();
      for (const [id, ends] of this.#ends()) for (const team of ends.between ?? []) listed(this.#onTeam, team, id);
    }
    return this.#onTeam;
  }

  /** the dropped elements out of the document's lists, each list walked once */
  #flush(): void {
    if (this.#gone.size === 0) return;
    const gone = this.#gone;
    this.doc.nodes = this.doc.nodes.filter((x) => !gone.has(x));
    this.doc.interactions = this.doc.interactions.filter((x) => !gone.has(x));
    this.doc.flows = this.doc.flows.filter((x) => !gone.has(x));
    this.doc.annotations = this.doc.annotations.filter((x) => !gone.has(x));
    gone.clear();
  }

  #usage(op: ParsedOp, what: string, ids: readonly string[] = []): EngineRefusal {
    return new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${what}`, "usage", {
      op: op.index,
      ...(ids.length > 0 ? { ids: ids.map((id) => cut(id)) } : {}),
    });
  }

  /** the element `ref` names */
  #resolve(ref: string, op: ParsedOp): Element {
    const { element, note } = resolve(ref, { op: op.index, verb: op.verb }, this);
    if (note !== undefined) this.out.notes.push(note);
    return this.#elements.get(element.id)!;
  }

  #team(ref: string, op: ParsedOp, does: string): TeamNode {
    const e = this.#resolve(ref, op);
    if (e.kind !== "team") throw this.#usage(op, `${cut(e.id)} is ${WHAT[e.kind]}; ${does}`, [e.id]);
    return e.t;
  }

  #alias(op: ParsedOp, id: string): void {
    const as = op.value.as;
    if (typeof as !== "string") return;
    this.aliases.set(as, id);
    this.out.aliases[as] = cut(id);
  }

  /** an explicit id: one a later op can name, free, not reserved by the canvas, and no annotation connector's (nor its own connector's taken) */
  #explicitId(op: ParsedOp, id: string, annotation: boolean): string {
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw this.#usage(op, problem);
    if (reservedId(id)) throw this.#usage(op, `the id ${cut(id)} is reserved by the modeler`);
    const connector = connectorOf(id, (x) => this.#elements.get(x)?.kind === "annotation");
    if (connector !== undefined) {
      throw this.#usage(op, `the id ${cut(id)} is the modeler's for the connector of ${cut(connector)}`, [connector]);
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
    if (annotation && this.#elements.has(associationId(id))) {
      throw this.#usage(
        op,
        `the modeler would give the connector of ${cut(id)} the id ${cut(associationId(id))}, which is taken; ` +
          "name another id or none",
      );
    }
    return id;
  }

  /** the one placement hint of an op, if any */
  #hint(op: ParsedOp): { side: Side; anchor: string } | undefined {
    const given = HINTS.filter((h) => typeof op.value[h] === "string");
    if (given.length > 1) throw this.#usage(op, `one placement hint at most (${joinWords(HINTS, "or")})`);
    const side: Hint | undefined = given[0];
    if (side === undefined) return undefined;
    return { side, anchor: this.#resolve(op.value[side] as string, op).id };
  }

  #register(e: Element): void {
    this.#elements.set(e.id, e);
  }

  apply(ops: readonly ParsedOp[]): void {
    for (const op of ops) {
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
    this.#flush();
  }

  #add(op: ParsedOp): void {
    const v = op.value;
    const kind = v.kind as AddKind;
    if (kind === "annotation") {
      if (v.name !== undefined || typeof v.text !== "string" || typeof v.on !== "string") {
        throw this.#usage(op, "an annotation takes text and on (the team, interaction or flow it notes), no name");
      }
      if (v.set !== undefined) throw this.#usage(op, "set is a team's; an annotation takes text and on");
    } else {
      const what = kind === "flow" ? "a flow" : "a team";
      if (v.text !== undefined || v.on !== undefined) {
        throw this.#usage(op, `text and on are an annotation's; ${what} takes a name`);
      }
      if (typeof v.name !== "string") throw this.#usage(op, `${what} takes a name`);
      if (kind === "flow" && v.set !== undefined) throw this.#usage(op, "set is a team's; a flow takes a name");
    }
    const hint = this.#hint(op);
    const taken = (x: string): boolean => this.#elements.has(x);
    let created: Element;
    let line: string;
    if (kind === "annotation") {
      const target = this.#resolve(v.on as string, op);
      if (target.kind === "annotation") {
        throw this.#usage(
          op,
          `${cut(target.id)} is an annotation; an annotation notes a team, an interaction or a flow`,
          [target.id],
        );
      }
      const id = typeof v.id === "string" ? this.#explicitId(op, v.id, true) : annotationId(target.id, taken);
      const a = freshAnnotation(id, v.text as string, target.id);
      this.doc.annotations.push(a);
      created = { kind: "annotation", id, a };
      line = `annotation ${cut(id)} ${quoted(a.text)} on ${cut(target.id)}`;
    } else if (kind === "flow") {
      const name = v.name as string;
      const id = typeof v.id === "string" ? this.#explicitId(op, v.id, false) : flowId(name, taken);
      const f = freshFlow(id, name);
      this.doc.flows.push(f);
      created = { kind: "flow", id, f };
      line = `flow ${cut(id)} ${quoted(name)}`;
    } else {
      const name = v.name as string;
      const id = typeof v.id === "string" ? this.#explicitId(op, v.id, false) : teamId(name, taken);
      const t = freshTeam(id, kind as TeamType, name);
      const set = (v.set ?? {}) as Record<string, string | undefined>;
      for (const key of ["description", "fill", "stroke"] as const) setOptional(t, key, set[key]);
      this.doc.nodes.push(t);
      created = { kind: "team", id, t };
      line = `${kind} team ${cut(id)} ${quoted(name)}`;
    }
    this.#register(created);
    this.#fresh.add(created.id);
    this.#alias(op, created.id);
    // the op without its hint: a no-room refusal offers it with another side to send instead
    const skeleton = Object.fromEntries(Object.entries(v).filter(([k]) => !(HINTS as readonly string[]).includes(k)));
    this.#requests.push({ kind: "add", id: created.id, op: op.index, ...(hint ? { hint } : {}), skeleton });
    this.out.created.push(line);
    this.out.ids.created.push(created.id);
  }

  #connect(op: ParsedOp): void {
    const v = op.value;
    const mode = v.mode as InteractionMode;
    let refs: [string, string];
    if (mode === "x-as-a-service") {
      if (v.between !== undefined || typeof v.provider !== "string" || typeof v.consumer !== "string") {
        throw this.#usage(op, "an x-as-a-service names provider and consumer, not between");
      }
      refs = [v.provider, v.consumer];
    } else {
      if (v.provider !== undefined || v.consumer !== undefined || !Array.isArray(v.between)) {
        throw this.#usage(op, `a ${mode} interaction names its two teams in between, not provider and consumer`);
      }
      refs = v.between as [string, string];
    }
    const does = "an interaction connects two teams";
    const a = this.#team(refs[0], op, does);
    const b = this.#team(refs[1], op, does);
    if (a.id === b.id) throw this.#usage(op, `an interaction connects two teams; it names ${cut(a.id)} twice`, [a.id]);
    if (v.ifAbsent === true) {
      const existing = this.#interactionOn(a.id, b.id);
      if (existing !== undefined) {
        this.#alias(op, existing.id);
        this.out.notes.push(
          `${cut(existing.id)} already connects ${cut(existing.pair[0])} and ${cut(existing.pair[1])}; ` +
            "connect added none (ifAbsent)",
        );
        return;
      }
    }
    const id =
      typeof v.id === "string"
        ? this.#explicitId(op, v.id, false)
        : interactionId(a.id, b.id, (x) => this.#elements.has(x));
    const i = freshInteraction(id, mode);
    setOptional(i, "label", (v.set as { label?: string } | undefined)?.label);
    this.doc.interactions.push(i);
    this.#register({ kind: "interaction", id, i });
    this.#fresh.add(id);
    this.#made.set(id, [a.id, b.id]);
    this.#alias(op, id);
    this.#requests.push({ kind: "connect", id, op: op.index, ends: [a.id, b.id] });
    this.out.created.push(`${mode} interaction ${cut(id)}: ${endsWords(mode, a.id, b.id)}`);
    this.out.ids.created.push(id);
  }

  /** the interaction on the pair of `a` and `b`, if any: one the topology had (its ends in reading order), or one the batch connected */
  #interactionOn(a: string, b: string): { id: string; pair: readonly [string, string] } | undefined {
    const key = pairKey(a, b);
    let found: { id: string; pair: readonly [string, string] } | undefined;
    for (const [id, e] of this.#ends()) {
      if (!this.#elements.has(id) || e.between === undefined || pairKey(...e.between) !== key) continue;
      if (found === undefined || byIdOrder(id, found.id) < 0) found = { id, pair: e.between };
    }
    if (found !== undefined) return found;
    for (const [id, pair] of this.#made) if (this.#elements.has(id) && pairKey(...pair) === key) return { id, pair };
    return undefined;
  }

  #set(op: ParsedOp): void {
    const v = op.value;
    const e = this.#resolve(v.id as string, op);
    const set = (v.set ?? {}) as Record<string, string | undefined>;
    const unset = (v.unset ?? []) as string[];
    const allowed: readonly string[] = SET_KEYS[e.kind];
    const unsettable: readonly string[] = UNSET_KEYS[e.kind];
    const wrong = [
      ...Object.keys(set).filter((k) => set[k] !== undefined && !allowed.includes(k)),
      ...unset.filter((k) => !unsettable.includes(k)),
    ];
    if (wrong.length > 0) {
      throw this.#usage(
        op,
        `${cut(e.id)} is ${WHAT[e.kind]}; set takes ${joinWords(allowed)} for it` +
          (unsettable.length > 0 ? ` (unset ${joinWords(unsettable, "or")})` : ""),
        [e.id],
      );
    }
    const parts: string[] = [];
    const setKeys: string[] = [];
    const removed: string[] = [];
    /** a plain field: "" removes it, another value sets it */
    const field = (target: object, key: string, value: string | undefined): void => {
      const t = target as Record<string, unknown>;
      if (value === undefined) return;
      if (value === "") {
        if (t[key] !== undefined) {
          delete t[key];
          removed.push(key);
        }
        return;
      }
      if (t[key] === value) return;
      t[key] = value;
      setKeys.push(key);
    };
    const named = (target: { label?: string }, key: "name" | "label", value: string | undefined): void => {
      if (value === undefined || target.label === value) return;
      if (value === "") {
        if (target.label !== undefined) {
          delete target.label;
          removed.push(key);
        }
        return;
      }
      target.label = value;
      parts.push(`${key} ${quoted(value)}`);
    };
    switch (e.kind) {
      case "team":
        named(e.t, "name", set.name);
        for (const key of ["description", "fill", "stroke"]) field(e.t, key, set[key]);
        break;
      case "interaction": {
        const mode = set.mode as InteractionMode | undefined;
        if (mode !== undefined && mode !== e.i.mode) {
          this.#modeRule(op, e.i, mode);
          parts.push(`mode ${e.i.mode} -> ${mode}`);
          e.i.mode = mode;
          // one the batch connected takes the new mode's size, as a connect in it would; one the topology had keeps its own
          if (this.#fresh.has(e.id)) e.i.size = interactionSize(mode);
        }
        named(e.i, "label", set.label);
        for (const key of ["fill", "stroke"]) field(e.i, key, set[key]);
        break;
      }
      case "flow":
        named(e.f, "name", set.name);
        break;
      case "annotation":
        if (set.text !== undefined && set.text !== e.a.text) {
          e.a.text = set.text;
          parts.push(`text ${quoted(set.text)}`);
        }
        if (set.on !== undefined) {
          const target = this.#resolve(set.on, op);
          if (target.kind === "annotation") {
            throw this.#usage(
              op,
              `${cut(target.id)} is an annotation; an annotation notes a team, an interaction or a flow`,
              [target.id],
            );
          }
          if (e.a.attachedTo !== target.id) {
            e.a.attachedTo = target.id;
            parts.push(`on ${cut(target.id)}`);
          }
        }
        break;
    }
    for (const key of unset) {
      const target = (e.kind === "team"
        ? e.t
        : e.kind === "interaction"
          ? e.i
          : e.kind === "flow"
            ? e.f
            : e.a) as unknown as Record<string, unknown>;
      const stored = key === "on" ? "attachedTo" : key;
      if (target[stored] === undefined) continue;
      delete target[stored];
      if (key === "on") parts.push("detached");
      else removed.push(key);
    }
    if (setKeys.length > 0) parts.push(`set ${setKeys.join(", ")}`);
    if (removed.length > 0) parts.push(`removed ${removed.join(", ")}`);
    if (parts.length === 0) return;
    this.#changed(`${wordsOf(e)} ${cut(e.id)}: ${parts.join("; ")}`, e.id);
  }

  #changed(line: string, id: string): void {
    this.out.changed.push(line);
    if (this.#changedIds.has(id)) return;
    this.#changedIds.add(id);
    this.out.ids.changed.push(id);
  }

  /**
   * The connect rules for a new mode of an interaction the topology had: an
   * x-as-a-service needs its provider below the team it serves (`not-facing`
   * for two teams side by side) and no platform above (`direction`). One the
   * batch connected is the placement pass's to check, as is one on no pair.
   */
  #modeRule(op: ParsedOp, i: InteractionShape, mode: InteractionMode): void {
    if (mode !== "x-as-a-service" || this.#fresh.has(i.id)) return;
    const e = this.#ends().get(i.id);
    if (e?.between === undefined) return;
    const [upper, lower] = e.between;
    const where = opAt(op.index, op.verb);
    const ids = [i.id, upper, lower].map((id) => cut(id));
    if (e.arrangement !== "stacked") {
      throw new EngineRefusal(
        "not-facing",
        `${where}: ${cut(i.id)} sits between ${cut(upper)} and ${cut(lower)} side by side, and an x-as-a-service ` +
          `needs its provider below the team it serves; a person moves one of them in ${MODELER}`,
        "model",
        { op: op.index, ids },
      );
    }
    const top = this.#elements.get(upper);
    if (top?.kind === "team" && top.t.type === "platform") {
      throw new EngineRefusal(
        "direction",
        `${where}: the platform ${cut(upper)} sits above ${cut(lower)}, so ${cut(i.id)} as an x-as-a-service would ` +
          `read as ${cut(lower)} providing to a platform; a platform provides from below the team it serves, so a ` +
          `person moves the two in ${MODELER}`,
        "model",
        { op: op.index, ids },
      );
    }
  }

  #retype(op: ParsedOp): void {
    const e = this.#resolve(op.value.id as string, op);
    if (e.kind !== "team") {
      throw this.#usage(
        op,
        `${cut(e.id)} is ${WHAT[e.kind]}; retype takes a team${e.kind === "interaction" ? " (set changes an interaction's mode)" : ""}`,
        [e.id],
      );
    }
    const t = e.t;
    const kind = op.value.kind as TeamType;
    const was = t.type;
    if (was === kind) return;
    if (kind === "platform") {
      // the upper team of an x-as-a-service the topology had: as a platform the picture reads upside down
      for (const [id, ends] of [...this.#ends()].sort(([a], [b]) => byIdOrder(a, b))) {
        const i = this.#elements.get(id);
        if (i?.kind !== "interaction" || i.i.mode !== "x-as-a-service") continue;
        if (ends.arrangement !== "stacked" || ends.between?.[0] !== t.id) continue;
        const lower = ends.between[1];
        throw new EngineRefusal(
          "direction",
          `${opAt(op.index, op.verb)}: ${cut(t.id)} sits above ${cut(lower)}, which provides to it as an ` +
            `x-as-a-service (${cut(id)}); a platform provides from below the team it serves, so a person moves the ` +
            `two in ${MODELER}, or set ${cut(id)} to another mode first`,
          "model",
          { op: op.index, ids: [t.id, lower, id].map((x) => cut(x)) },
        );
      }
    }
    t.type = kind;
    this.#changed(`team ${cut(t.id)}: ${was} -> ${kind}`, t.id);
  }

  #move(op: ParsedOp): void {
    const hint = this.#hint(op);
    if (hint === undefined) throw this.#usage(op, `move names where, with one of ${joinWords(HINTS, "or")}`);
    const ids = (op.value.ids as string[]).map((ref) => this.#resolve(ref, op).id);
    this.#requests.push({ kind: "move", ids, op: op.index, hint });
  }

  #remove(op: ParsedOp): void {
    let removal: Removal | undefined;
    for (const ref of op.value.ids as string[]) {
      let e: Element;
      try {
        e = this.#resolve(ref, op);
      } catch (err) {
        if (isEngineRefusal(err) && err.code === "not-found" && op.value.ifExists === true) continue;
        throw err;
      }
      removal ??= this.#removal();
      if (e.kind === "team") {
        // the ends before the batch, read before the team goes
        const goes = new Set<string>();
        for (const id of this.#interactionsOnTeams().get(e.id) ?? []) if (this.#elements.has(id)) goes.add(id);
        for (const id of removal.made.get(e.id) ?? []) if (this.#elements.has(id)) goes.add(id);
        this.#drop(op, e, removal);
        this.out.removed.push(`${e.t.type} team ${cut(e.id)} ${quoted(e.t.label)}`);
        this.#removedTeams.set(e.id, op.index);
        for (const id of [...goes].sort(byIdOrder)) {
          const i = this.#elements.get(id) as Element & { kind: "interaction" };
          this.#drop(op, i, removal);
          this.out.removed.push(`${i.i.mode} interaction ${cut(id)}, with ${cut(e.id)}`);
        }
      } else {
        this.#drop(op, e, removal);
        const name = nameOf(e);
        this.out.removed.push(
          `${wordsOf(e)} ${cut(e.id)}${name !== undefined && e.kind !== "interaction" ? ` ${quoted(name)}` : ""}`,
        );
      }
    }
  }

  /** what a remove op looks up for each element it drops (Removal), read once */
  #removal(): Removal {
    const anchored = new Map<string, PlaceRequest>();
    for (const r of this.#requests) {
      if (r.kind !== "connect" && r.hint !== undefined && !anchored.has(r.hint.anchor)) anchored.set(r.hint.anchor, r);
    }
    const notes = new Map<string, TextAnnotation[]>();
    for (const a of this.doc.annotations)
      if (a.attachedTo !== undefined && this.#listed(a)) listed(notes, a.attachedTo, a);
    const made = new Map<string, string[]>();
    for (const [id, pair] of this.#made) for (const team of pair) listed(made, team, id);
    return { anchored, notes, made };
  }

  /** whether `a` is an annotation of the batch, not one it dropped (that the document may still list) */
  #listed(a: TextAnnotation): boolean {
    const e = this.#elements.get(a.id);
    return e?.kind === "annotation" && e.a === a;
  }

  /** `e` out of the topology and the batch; the annotations on it detached, each a changed line */
  #drop(op: ParsedOp, e: Element, removal: Removal): void {
    const r = removal.anchored.get(e.id);
    if (r !== undefined) {
      throw this.#usage(
        op,
        `op ${r.op} (${r.kind}) places next to ${cut(e.id)}; name another neighbour there, or remove ${cut(e.id)} ` +
          "in an op before it",
        [e.id],
      );
    }
    this.#gone.add(e.kind === "team" ? e.t : e.kind === "interaction" ? e.i : e.kind === "flow" ? e.f : e.a);
    if (e.kind === "interaction") this.#made.delete(e.id);
    this.#elements.delete(e.id);
    this.#fresh.delete(e.id);
    this.out.ids.removed.push(e.id);
    if (e.kind === "annotation") return;
    for (const a of removal.notes.get(e.id) ?? []) {
      if (a.attachedTo !== e.id || !this.#listed(a)) continue;
      delete a.attachedTo;
      this.#changed(`annotation ${cut(a.id)}: detached, ${cut(e.id)} removed`, a.id);
    }
  }

  #title(op: ParsedOp): void {
    const name = op.value.name as string;
    if (this.doc.title === name) return;
    this.doc.title = name;
    this.out.changed.push(`title ${quoted(name)}`);
  }

  /**
   * A team the batch removed must leave every other interaction on the teams it
   * connected: one that overlapped it as a third team, or lay in a gap it
   * closed, would connect a pair it did not. Put on the remove of that team.
   */
  #checkRemovals(): void {
    if (this.#removedTeams.size === 0) return;
    const before = this.#ends();
    const now = endsOf(this.doc, this.#fresh);
    for (const [id, was] of [...before].sort(([a], [b]) => byIdOrder(a, b))) {
      if (!this.#elements.has(id)) continue;
      const is = now.get(id);
      if (sameEnds(was, is)) continue;
      const team =
        [...was.overlaps, ...(was.between ?? [])].find((t) => this.#removedTeams.has(t)) ??
        [...this.#removedTeams.keys()].at(-1)!;
      const op = this.#removedTeams.get(team)!;
      const would = is?.between
        ? `connect ${cut(is.between[0])} and ${cut(is.between[1])}`
        : "connect no pair of teams";
      const had = was.between
        ? `, not ${cut(was.between[0])} and ${cut(was.between[1])}`
        : ", which it did not connect";
      throw new EngineRefusal(
        "pair-broken",
        `${opAt(op, "remove")}: without ${cut(team)}, ${cut(id)} would ${would}${had}; remove ${cut(id)} too, or a ` +
          `person places it in ${MODELER}`,
        "model",
        { op, ids: [id, team, ...(is?.between ?? [])].map((x) => cut(x)) },
      );
    }
  }

  /** the placement pass: where every new or moved element goes, every new interaction is seated */
  place(): void {
    this.#checkRemovals();
    const requests = this.#requests.flatMap((r): PlaceRequest[] => {
      if (r.kind !== "move") return this.#elements.has(r.id) ? [r] : [];
      const ids = r.ids.filter((id) => this.#elements.has(id));
      return ids.length > 0 ? [{ ...r, ids }] : [];
    });
    if (requests.length === 0 && this.#fresh.size === 0) return;
    this.out.format.push(...placeAll(this.doc, requests, { fresh: this.#fresh, before: this.#ends() }));
  }
}
