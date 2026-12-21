/**
 * A batch of Board operations on a board (docs/local-designiq-phase-2.md, 4.2):
 * each op in its order, placed as it goes (place.ts), so that a later op finds
 * the nodes an earlier one placed or grouped. Every op reports in lines of ids
 * (cut as the outline cuts them), kind words, names and key names; every element
 * it changes is declared for the gate's safety net. An id never changes: a model
 * node shown another file keeps its id, a group keeps its id when it grows.
 *
 * A model node's file is a model of the repository (files.ts, EngineContext.refs).
 * A group holds its members' boxes relative to its own; grouping, ungrouping and
 * removing a group keep every member where it is on the board. A move into the
 * place a node has already changes nothing and gets no line. Groups do not
 * nest, as on the canvas (board-renderer's actions never put a group into a
 * group): no op puts a group into one or a new group around one or around nodes
 * that lie in one; a board written by hand that nests them is read, changed and
 * laid out as it is. Elements the outline does not show (a kind the board does
 * not know, an arrow without its ends) are never named, changed or removed; their
 * ids stay taken, and so do the ids an element names (a parent, an arrow's ends)
 * that no element has.
 */
import { EngineRefusal, isEngineRefusal, type ModelRefs, type ToolWords } from "../core/contract.ts";
import { type AddressSpace, type Named, resolve } from "../kit/address.ts";
import type { Rect, Size } from "../kit/geometry.ts";
import { NEAR, Rectangle } from "../kit/geometry.ts";
import { explicitIdProblem } from "../kit/ids.ts";
import type { ParsedOp } from "../kit/ops.ts";
import { cut, idList, joinWords, opAt, quoted, whole } from "../kit/report.ts";
import { type BoardDoc, firstLine, typeWord } from "./doc.ts";
import { type BoardFiles, modelFile } from "./files.ts";
import { arrowId, groupId, isReservedId, modelNodeId, noteId } from "./ids.ts";
import { ADD_HINTS, CATALOG, MOVE_HINTS, type NodeKind, type SideHint } from "./ops.ts";
import {
  type At,
  cellSlot,
  contentSlot,
  facing,
  hold,
  inBounds,
  maxOf,
  minOf,
  nextTo,
  outOfBounds,
  PAD,
  settle,
  SIDE_WORDS,
  sideSlot,
  SIZES,
} from "./place.ts";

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

/** `word` with "a" or "an" before it */
const withArticle = (word: string): string => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

/** the keys `set` takes per kind word, as a refusal names them */
const SET_KEYS: Readonly<Record<string, readonly string[]>> = {
  note: ["text", "color"],
  group: ["name"],
  arrow: ["label"],
  "model node": ["file"],
};

/** what `add` takes per kind: the key a kind requires, and the keys it takes besides the hints */
const ADD_KEYS: Readonly<
  Record<"model" | "note" | "group", { needs: string; takes: string; keys: readonly string[] }>
> = {
  model: { needs: "a model node names its file", takes: "file", keys: ["file"] },
  note: { needs: "a note names its text", takes: "text and set{color}", keys: ["text", "set"] },
  group: { needs: "a group names its name", takes: "name", keys: ["name"] },
};

/** the type a node of a kind is stored with */
const TYPE_OF: Readonly<Record<"model" | "note" | "group", "model" | "text" | "group">> = {
  model: "model",
  note: "text",
  group: "group",
};

/** the canvas's rule a refusal names: board-renderer's actions never put a group into a group */
const NO_NESTING = "groups do not nest on a board's canvas";

/** where an op places or moves a node */
type Where =
  { kind: "default" } | { kind: "in"; group: string } | { kind: "out" } | { kind: SideHint | "near"; anchor: string };

export class BoardBatch implements AddressSpace<Named> {
  readonly doc: BoardDoc;
  readonly aliases = new Map<string, string>();
  readonly what = "node or arrow";
  readonly newIds = CATALOG.ids;
  /** the arrows the batch made: the facing pass turns them without a line */
  readonly freshArrows = new Set<string>();
  readonly #files: BoardFiles;
  readonly #refs: ModelRefs | undefined;
  readonly #words: ToolWords;
  readonly #taken = new Set<string>();
  readonly out: BatchResult = {
    created: [],
    changed: [],
    removed: [],
    notes: [],
    format: [],
    aliases: {},
    ids: { created: [], changed: [], removed: [] },
  };

  constructor(doc: BoardDoc, files: BoardFiles, refs: ModelRefs | undefined, words: ToolWords) {
    this.doc = doc;
    this.#files = files;
    this.#refs = refs;
    this.#words = words;
    for (const [id, a] of doc.elements) {
      this.#taken.add(id);
      for (const key of ["parent", "source", "target"]) if (typeof a[key] === "string") this.#taken.add(a[key]);
    }
  }

  byId(id: string): Named | undefined {
    if (!this.doc.isNode(id) && !this.doc.isArrow(id)) return undefined;
    return { id, name: this.doc.nameOf(id) };
  }

  *all(): Iterable<Named> {
    for (const id of this.doc.elements.keys()) {
      if (this.doc.isNode(id) || this.doc.isArrow(id)) yield { id, name: this.doc.nameOf(id) };
    }
  }

  /** an id an earlier op of the batch removed: it was in the file, never a dry run's answer (AddressSpace.held) */
  held(id: string): boolean {
    return this.out.ids.removed.includes(id);
  }

  #usage(op: ParsedOp, what: string, ids?: string[]): EngineRefusal {
    return new EngineRefusal("usage", `${opAt(op.index, op.verb)}: ${what}`, "usage", {
      op: op.index,
      ...(ids ? { ids: ids.map((id) => cut(id)) } : {}),
    });
  }

  /** the element `ref` names */
  #resolve(ref: string, op: ParsedOp): string {
    const { element, note } = resolve(ref, { op: op.index, verb: op.verb }, this);
    if (note !== undefined) this.out.notes.push(note);
    return element.id;
  }

  /** a node `ref` names, not an arrow */
  #node(ref: string, op: ParsedOp, does: string): string {
    const id = this.#resolve(ref, op);
    if (this.doc.isArrow(id)) throw this.#usage(op, `${cut(id)} is an arrow; ${does}`, [id]);
    return id;
  }

  /** a node `ref` names that the canvas draws: one with a place */
  #drawn(ref: string, op: ParsedOp, does: string): string {
    const id = this.#node(ref, op, does);
    if (!this.doc.isDrawn(id)) {
      throw this.#usage(op, `${cut(id)} is not on the canvas (its kind or its place does not read); set or remove it`, [
        id,
      ]);
    }
    return id;
  }

  /** a group `ref` names */
  #group(ref: string, op: ParsedOp, does: string): string {
    const id = this.#node(ref, op, does);
    if (!this.doc.isGroup(id))
      throw this.#usage(op, `${cut(id)} is ${withArticle(this.doc.kindWord(id))}; ${does}`, [id]);
    return id;
  }

  /**
   * A group placed by `where` stays on the board: `in` a group, or beside a node
   * that lies in one, would nest it, which the canvas never does. `moved`: the
   * group of a move (its name in the refusal), undefined for a new one.
   */
  #notNested(op: ParsedOp, where: Where, moved?: string): void {
    if (where.kind === "in") {
      throw this.#usage(
        op,
        moved === undefined
          ? `a group goes on the board, not into ${cut(where.group)}, and ${NO_NESTING}`
          : `${cut(moved)} is a group, and ${NO_NESTING}; move it beside a node on the board`,
        moved === undefined ? [where.group] : [moved],
      );
    }
    if (where.kind === "default" || where.kind === "out") return;
    const parent = this.doc.parentOf(where.anchor);
    if (parent !== undefined) {
      throw this.#usage(
        op,
        `${cut(where.anchor)} lies in ${cut(parent)}, and ${NO_NESTING}; name a neighbour on the board`,
        [where.anchor, parent],
      );
    }
  }

  #alias(op: ParsedOp, id: string): void {
    const as = op.value.as;
    if (typeof as !== "string") return;
    this.aliases.set(as, id);
    this.out.aliases[as] = cut(id);
  }

  #take(id: string): string {
    this.#taken.add(id);
    return id;
  }

  readonly #isTaken = (id: string): boolean => this.#taken.has(id);

  /** an explicit id: one a later op can name, free, and not the one the board's format refuses */
  #explicitId(op: ParsedOp, id: string): string {
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw this.#usage(op, problem);
    if (isReservedId(id)) throw this.#usage(op, `the id ${cut(id)} is reserved by the board's format`);
    if (this.#taken.has(id)) {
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
    return this.#take(id);
  }

  /** the one placement hint of an op among `hints`, resolved; undefined without one */
  #where(op: ParsedOp, hints: readonly string[]): Where | undefined {
    const given = hints.filter((h) => op.value[h] !== undefined);
    if (given.length > 1) throw this.#usage(op, `one placement hint at most (${joinWords(hints, "or")})`);
    const hint = given[0];
    if (hint === undefined) return undefined;
    if (hint === "out") return { kind: "out" };
    const ref = op.value[hint] as string;
    if (hint === "in") return { kind: "in", group: this.#group(ref, op, "in names a group") };
    return {
      kind: hint as SideHint | "near",
      anchor: this.#drawn(ref, op, "a node is placed next to a node"),
    };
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
        case "group":
          this.#groupAround(op);
          break;
        case "ungroup":
          this.#ungroup(op);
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

  // ── placement ──

  /**
   * The box and the group a node of `size` goes to: by its hint, or right of the
   * board's content. `id`: the node, which a slot leaves out of the obstacles (a
   * move, whose slot next to a neighbour is never swept: nextTo); `skeleton`: the
   * op a no-room refusal offers with another side, none where no op would do.
   */
  #slot(
    op: ParsedOp,
    id: string | undefined,
    size: Size,
    where: Where,
    skeleton: Record<string, unknown> | undefined,
  ): { rect: Rect; parent: string | undefined; line: (id: string) => string } {
    const verb = op.verb === "add" ? "placed" : "moved";
    switch (where.kind) {
      case "default": {
        const { rect, empty } = contentSlot(this.doc, size, id);
        return {
          rect,
          parent: undefined,
          line: (n) => `${verb} ${cut(n)} ${empty ? "on the empty board" : "right of the board's content"}`,
        };
      }
      case "in":
        return {
          rect: cellSlot(this.doc, where.group, size, id),
          parent: where.group,
          line: (n) => `${verb} ${cut(n)} ${op.verb === "add" ? "in" : "into"} ${cut(where.group)}, in its next cell`,
        };
      case "out": {
        const group = this.doc.parentOf(id!)!;
        const found = sideSlot(this.doc, group, size, "rightOf", id);
        if (found === undefined) {
          throw new EngineRefusal(
            "no-room",
            `${opAt(op.index, op.verb)}: no room right of ${cut(group)}; move ${cut(id!)} next to a neighbour instead`,
            "model",
            { op: op.index, ids: [cut(group)] },
          );
        }
        return {
          rect: found.rect,
          parent: this.doc.parentOf(group),
          line: (n) =>
            `${verb} ${cut(n)} out of ${cut(group)}, right of it${found.swept ? ", further along where it was free" : ""}`,
        };
      }
      default: {
        const anchor = where.anchor;
        const swept = new Map<SideHint, ReturnType<typeof sideSlot>>();
        /** what lies next to the anchor on a side, where a move would go */
        const lying = new Map<SideHint, string[]>();
        /** the slot on a side: a new node's swept until free, a moved one's as it is (each side looked at once) */
        const on = (s: SideHint): ReturnType<typeof sideSlot> => {
          if (!swept.has(s)) {
            const taken: string[] = [];
            swept.set(
              s,
              id === undefined ? sideSlot(this.doc, anchor, size, s) : nextTo(this.doc, anchor, size, s, id, taken),
            );
            lying.set(s, taken);
          }
          return swept.get(s);
        };
        const side: SideHint | undefined =
          where.kind === "near"
            ? (NEAR.find((s) => on(s)?.swept === false) ?? NEAR.find((s) => on(s) !== undefined))
            : where.kind;
        const found = side === undefined ? undefined : on(side);
        if (side === undefined || found === undefined) {
          const other = side === undefined ? undefined : NEAR.find((s) => s !== side && on(s) !== undefined);
          // the op to send instead names the neighbour and the moved node: only ids a line shows whole
          const sendable = whole(anchor) && (id === undefined || whole(id));
          const send = other && sendable && skeleton ? { ...skeleton, [other]: anchor } : undefined;
          const taken = side === undefined ? [] : (lying.get(side) ?? []);
          if (side !== undefined && id !== undefined && taken.length > 0) {
            // a move: what lies next to the neighbour would still lie between the two past it
            const them = taken.length === 1 ? "it" : "them";
            throw new EngineRefusal(
              "no-room",
              `${opAt(op.index, op.verb)}: ${idList(taken, 3, "and")} ${taken.length === 1 ? "lies" : "lie"} ` +
                `${SIDE_WORDS[side]} ${cut(anchor)}, where ${cut(id)} would go; ` +
                (send ? `send instead ${JSON.stringify(send)}` : `name another neighbour, or move ${them} first`),
              "model",
              {
                op: op.index,
                ids: [id, anchor, ...taken.slice(0, 3)].map((n) => cut(n)),
                ...(send ? { send } : {}),
              },
            );
          }
          throw new EngineRefusal(
            "no-room",
            `${opAt(op.index, op.verb)}: no room ${side === undefined ? "near" : SIDE_WORDS[side]} ${cut(anchor)}; ` +
              (send ? `send instead ${JSON.stringify(send)}` : "move a neighbour first, or name another one"),
            "model",
            { op: op.index, ids: [cut(anchor)], ...(send ? { send } : {}) },
          );
        }
        const words =
          where.kind === "near" ? `near ${cut(anchor)}, ${SIDE_WORDS[side]} it` : `${SIDE_WORDS[side]} ${cut(anchor)}`;
        return {
          rect: found.rect,
          parent: this.doc.parentOf(anchor),
          line: (n) => `${verb} ${cut(n)} ${words}${found.swept ? ", further along where it was free" : ""}`,
        };
      }
    }
  }

  /** the op a placement's refusal names */
  #at(op: ParsedOp): At {
    return { op: op.index, verb: op.verb };
  }

  /** the op without its hints: the skeleton a no-room refusal completes with another side */
  #skeleton(op: ParsedOp, hints: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(Object.entries(op.value).filter(([k]) => !hints.includes(k)));
  }

  // ── the ops ──

  #add(op: ParsedOp): void {
    const v = op.value;
    const kind = v.kind as NodeKind;
    if (kind === "image") {
      throw new EngineRefusal(
        "unsupported",
        `${opAt(op.index, op.verb)}: an image is not added with ${this.#words.edit}; an image on the board can be ` +
          "moved, grouped and removed",
        "usage",
        { op: op.index },
      );
    }
    const keys = ADD_KEYS[kind];
    const own = { model: v.file, note: v.text, group: v.name }[kind];
    if (typeof own !== "string") throw this.#usage(op, keys.needs);
    const foreign = ["file", "text", "name", "set"].filter((k) => v[k] !== undefined && !keys.keys.includes(k));
    if (foreign.length > 0)
      throw this.#usage(op, `${withArticle(typeWord(TYPE_OF[kind]))} takes ${keys.takes}, not ${joinWords(foreign)}`);
    const where = this.#where(op, ADD_HINTS) ?? { kind: "default" };
    if (kind === "group") this.#notNested(op, where);
    const file =
      kind === "model" ? modelFile(own, this.#files, this.#refs, { op: op.index, verb: op.verb }) : undefined;
    if (file?.note !== undefined) this.out.notes.push(file.note);
    const id =
      typeof v.id === "string"
        ? this.#explicitId(op, v.id)
        : this.#take(
            kind === "model"
              ? modelNodeId(file!.path, this.#files, this.#isTaken)
              : kind === "note"
                ? noteId(own, this.#isTaken)
                : groupId(own, this.#isTaken),
          );
    const type = TYPE_OF[kind];
    const size = SIZES[type];
    const slot = this.#slot(op, undefined, size, where, this.#skeleton(op, ADD_HINTS));
    if (!inBounds(this.doc, slot.parent, slot.rect)) throw outOfBounds(this.#at(op), `for ${cut(id)}`, id);
    const color = (v.set as { color?: string } | undefined)?.color;
    this.doc.add(id, {
      kind: "node",
      type,
      x: slot.rect.x,
      y: slot.rect.y,
      width: size.width,
      height: size.height,
      z: type === "group" ? this.doc.zBehind() : this.doc.zOnTop(),
      ...(slot.parent !== undefined ? { parent: slot.parent } : {}),
      ...(file ? { file: file.path } : { text: own }),
      ...(color !== undefined && color !== "plain" ? { color } : {}),
    });
    this.#alias(op, id);
    const name = kind === "model" ? file!.path : kind === "note" ? (firstLine(own) ?? "") : own;
    this.out.created.push(`${this.doc.kindWord(id)} ${cut(id)} ${quoted(name)}`);
    this.out.ids.created.push(id);
    this.out.format.push(slot.line(id));
    settle(this.doc, new Map([[id, undefined]]), this.out.format, this.#at(op));
  }

  #connect(op: ParsedOp): void {
    const v = op.value;
    const does = "an arrow connects two nodes";
    const source = this.#drawn(v.source as string, op, does);
    const target = this.#drawn(v.target as string, op, does);
    if (source === target) throw this.#usage(op, "an arrow connects two different nodes", [source]);
    if (v.ifAbsent === true) {
      const existing = [...this.doc.elements].find(
        ([id, a]) => this.doc.isArrow(id) && a.source === source && a.target === target,
      )?.[0];
      if (existing !== undefined) {
        this.#alias(op, existing);
        this.out.notes.push(
          `${cut(existing)} already connects ${cut(source)} to ${cut(target)}; connect added none (ifAbsent)`,
        );
        return;
      }
    }
    const id =
      typeof v.id === "string" ? this.#explicitId(op, v.id) : this.#take(arrowId(source, target, this.#isTaken));
    const label = typeof v.label === "string" && v.label !== "" ? v.label : undefined;
    this.doc.add(id, {
      kind: "edge",
      source,
      target,
      ...facing(this.doc.abs(source), this.doc.abs(target)),
      ...(label !== undefined ? { label } : {}),
    });
    this.freshArrows.add(id);
    this.#alias(op, id);
    this.out.created.push(`arrow ${cut(id)}: ${cut(source)} -> ${cut(target)}${label ? ` ${quoted(label)}` : ""}`);
    this.out.ids.created.push(id);
  }

  #set(op: ParsedOp): void {
    const v = op.value;
    const id = this.#resolve(v.id as string, op);
    const word = this.doc.kindWord(id);
    const set = v.set as Record<string, string | undefined>;
    const allowed = SET_KEYS[word] ?? [];
    const wrong = Object.keys(set).filter((k) => set[k] !== undefined && !allowed.includes(k));
    if (wrong.length > 0) {
      throw this.#usage(
        op,
        `${cut(id)} is ${withArticle(word)}; ` +
          (allowed.length > 0
            ? `set takes ${joinWords([...allowed])} for it`
            : "set takes no key for it (move, group or remove it)"),
        [id],
      );
    }
    const a = this.doc.attrs(id);
    const parts: string[] = [];
    if (set.text !== undefined && a.text !== set.text) {
      a.text = set.text;
      parts.push(`text ${quoted(firstLine(set.text) ?? "")}`);
    }
    if (set.color !== undefined) {
      const color = set.color === "plain" ? undefined : set.color;
      if (a.color !== color) {
        if (color === undefined) delete a.color;
        else a.color = color;
        parts.push(`color ${set.color}`);
      }
    }
    if (set.name !== undefined && a.text !== set.name) {
      a.text = set.name;
      parts.push(`name ${quoted(set.name)}`);
    }
    if (set.label !== undefined) {
      if (set.label === "") {
        if (a.label !== undefined) {
          delete a.label;
          parts.push("removed label");
        }
      } else if (a.label !== set.label) {
        a.label = set.label;
        parts.push(`label ${quoted(set.label)}`);
      }
    }
    if (set.file !== undefined) {
      const file = modelFile(set.file, this.#files, this.#refs, { op: op.index, verb: op.verb });
      if (file.note !== undefined) this.out.notes.push(file.note);
      if (a.file !== file.path) {
        a.file = file.path;
        parts.push(`file ${quoted(file.path)}`);
      }
    }
    if (parts.length === 0) return;
    this.out.changed.push(`${word} ${cut(id)}: ${parts.join("; ")}`);
    this.out.ids.changed.push(id);
  }

  #groupAround(op: ParsedOp): void {
    const v = op.value;
    const members = [...new Set((v.ids as string[]).map((ref) => this.#drawn(ref, op, "a group holds nodes")))];
    // as on the canvas, a new group lies on the board, around nodes on the board, and holds no group
    const inner = members.find((m) => this.doc.isGroup(m));
    if (inner !== undefined) throw this.#usage(op, `${cut(inner)} is a group, and ${NO_NESTING}`, [inner]);
    const inGroup = members.find((m) => this.doc.parentOf(m) !== undefined);
    if (inGroup !== undefined) {
      const holder = this.doc.parentOf(inGroup)!;
      throw this.#usage(
        op,
        `${cut(inGroup)} lies in ${cut(holder)}, and ${NO_NESTING}; take the nodes out of it first (move with out)`,
        [inGroup, holder],
      );
    }
    const boxes = members.map((m) => this.doc.rect(m));
    const left = minOf(boxes.map((b) => b.x)) - PAD.side;
    const top = minOf(boxes.map((b) => b.y)) - PAD.top;
    const right = maxOf(boxes.map((b) => b.x + b.width)) + PAD.side;
    const bottom = maxOf(boxes.map((b) => b.y + b.height)) + PAD.side;
    const rect = { x: left, y: top, width: right - left, height: bottom - top };
    const held = new Set(members);
    const inTheWay = this.doc
      .childrenOf(undefined)
      .filter((s) => !held.has(s) && new Rectangle(rect).overlaps(this.doc.rect(s)))
      .sort();
    if (inTheWay.length > 0) {
      throw new EngineRefusal(
        "no-room",
        `${opAt(op.index, op.verb)}: where the group goes lie ${idList(inTheWay, 5)}; name them in ids too, or ` +
          "move them first",
        "model",
        { op: op.index, ids: inTheWay.slice(0, 10).map((id) => cut(id)) },
      );
    }
    const name = v.name as string;
    const id = this.#take(groupId(name, this.#isTaken));
    if (!inBounds(this.doc, undefined, rect)) throw outOfBounds(this.#at(op), `for ${cut(id)}`, id);
    this.doc.add(id, {
      kind: "node",
      type: "group",
      text: name,
      ...rect,
      z: this.doc.zBehind(),
    });
    this.doc.reparent(
      members.map((m) => {
        const r = this.doc.rect(m);
        return { id: m, parent: id, x: r.x - rect.x, y: r.y - rect.y };
      }),
    );
    this.#alias(op, id);
    this.out.created.push(
      `group ${cut(id)} ${quoted(name)} around ${members.length} ${members.length === 1 ? "node" : "nodes"}`,
    );
    this.out.ids.created.push(id);
    for (const m of members) this.out.format.push(`put ${cut(m)} into ${cut(id)}, where it was`);
    settle(this.doc, new Map([[id, undefined]]), this.out.format, this.#at(op));
  }

  #ungroup(op: ParsedOp): void {
    const id = this.#group(op.value.id as string, op, "ungroup takes a group");
    this.#removeNode(op, id);
  }

  #move(op: ParsedOp): void {
    const hint = this.#where(op, MOVE_HINTS);
    if (hint === undefined) throw this.#usage(op, `move names where, with one of ${joinWords(MOVE_HINTS, "or")}`);
    const refs = op.value.ids as string[];
    /** the node moved before this one: the nodes line up on a side, each next to the one before */
    let previous: string | undefined;
    const moved = new Set<string>();
    for (const ref of refs) {
      const id = this.#drawn(ref, op, "an arrow has no place of its own (connect or remove it)");
      // a node named twice moves once
      if (moved.has(id)) continue;
      moved.add(id);
      if ("anchor" in hint && hint.anchor === id)
        throw this.#usage(op, `${cut(id)} is not placed next to itself`, [id]);
      const where: Where =
        previous !== undefined && "anchor" in hint && hint.kind !== "near"
          ? { kind: hint.kind, anchor: previous }
          : hint;
      previous = id;
      const target = "group" in where ? where.group : "anchor" in where ? where.anchor : undefined;
      if (target !== undefined && (target === id || this.doc.ancestorsOf(target).includes(id))) {
        throw new EngineRefusal(
          "group-cycle",
          `${opAt(op.index, op.verb)}: ${target === id ? "" : `${cut(target)} lies in ${cut(id)}; `}a group cannot go ` +
            "into itself or into a group it holds",
          "model",
          { op: op.index, ids: [cut(id), cut(target)] },
        );
      }
      if (where.kind === "out" && this.doc.parentOf(id) === undefined) {
        throw this.#usage(op, `${cut(id)} lies in no group; out takes a node out of its group`, [id]);
      }
      if (this.doc.isGroup(id)) this.#notNested(op, where, id);
      const before = this.doc.rect(id);
      const from = this.doc.parentOf(id);
      const size = { width: before.width, height: before.height };
      // another side for this node alone is the op to send instead only where the op moves it alone
      const slot = this.#slot(op, id, size, where, refs.length === 1 ? { op: "move", ids: [id] } : undefined);
      // a node that stands there already: nothing changes, and nothing is said
      if (slot.parent === from && slot.rect.x === before.x && slot.rect.y === before.y) continue;
      if (!inBounds(this.doc, slot.parent, slot.rect)) throw outOfBounds(this.#at(op), `for ${cut(id)}`, id);
      if (slot.parent !== from) this.doc.setParent(id, slot.parent);
      this.doc.moveTo(id, slot.rect.x, slot.rect.y);
      this.out.format.push(slot.line(id));
      settle(this.doc, new Map([[id, slot.parent === from ? before : undefined]]), this.out.format, this.#at(op));
    }
  }

  #remove(op: ParsedOp): void {
    for (const ref of op.value.ids as string[]) {
      let id: string;
      try {
        id = this.#resolve(ref, op);
      } catch (err) {
        if (isEngineRefusal(err) && err.code === "not-found" && op.value.ifExists === true) continue;
        throw err;
      }
      if (this.doc.isArrow(id)) {
        this.doc.remove(id);
        this.freshArrows.delete(id);
        this.out.removed.push(`arrow ${cut(id)}`);
        this.out.ids.removed.push(id);
      } else {
        this.#removeNode(op, id);
      }
    }
  }

  /**
   * A node removed with its arrows; its members (a group's) to its own group, in
   * one change, where they are on the board: nothing is pushed for them, and the
   * group they join grows to hold them if it must.
   */
  #removeNode(op: ParsedOp, id: string): void {
    const word = this.doc.kindWord(id);
    const name = this.doc.nameOf(id);
    const parent = this.doc.isDrawn(id) ? this.doc.parentOf(id) : undefined;
    const at = this.doc.isDrawn(id) ? this.doc.rect(id) : { x: 0, y: 0 };
    const members = this.doc.isDrawn(id) ? [...this.doc.childrenOf(id)].sort() : [];
    const arrows = this.doc.arrowsAt(id);
    this.doc.reparent(
      members.map((m) => {
        const r = this.doc.rect(m);
        return { id: m, parent, x: r.x + at.x, y: r.y + at.y };
      }),
    );
    this.doc.remove(id);
    this.out.removed.push(`${word} ${cut(id)}${name !== undefined ? ` ${quoted(name)}` : ""}`);
    this.out.ids.removed.push(id);
    for (const e of arrows) {
      this.doc.remove(e);
      this.freshArrows.delete(e);
      this.out.removed.push(`arrow ${cut(e)}, with ${cut(id)}`);
      this.out.ids.removed.push(e);
    }
    for (const m of members) this.out.format.push(`took ${cut(m)} out of ${cut(id)}, where it was`);
    hold(this.doc, parent, members, this.out.format, this.#at(op));
  }

  #title(op: ParsedOp): void {
    const name = (op.value.name as string).replace(/\s+/g, " ").trim();
    if (name === "") throw this.#usage(op, "name is not blank");
    if (this.doc.board.meta.title === name) return;
    this.doc.board.meta.title = name;
    this.out.changed.push(`title ${quoted(name)}`);
  }
}
