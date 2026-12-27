/**
 * A batch of Board operations on a board (docs/local-designiq-phase-2.md, 4.2):
 * each op in its order, placed as it goes (place.ts), so that a later op finds
 * the nodes an earlier one placed or grouped. Every op reports in lines of ids
 * (cut as the outline cuts them), kind words, names and key names; every element
 * it changes is declared for the gate's safety net (report.ts). An id never
 * changes: a model node shown another file keeps its id, a group keeps its id
 * when it grows.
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
import { facingSides, GROUP_PADDING, NEW_NODE } from "@miragon/board-schema-model";
import {
  cut,
  explicitIdProblem,
  idList,
  isEngineRefusal,
  joinWords,
  type ParsedOp,
  quoted,
  type Rect,
  Rectangle,
  type ToolWords,
} from "@miragon/modeler-operations";

import { BatchOp } from "./batch-op.ts";
import { Bounds, Extent } from "./bounds.ts";
import type { BoardDoc, Regroup } from "./doc.ts";
import { ElementWords } from "./elements.ts";
import { FieldEdit } from "./fields.ts";
import type { NodeFile, ShowableModels } from "./files.ts";
import { NewIds } from "./ids.ts";
import { ADD_HINTS, MOVE_HINTS, type NodeKind } from "./ops.ts";
import { type Place, Placement, type Where } from "./place.ts";
import { BoardRefs } from "./refs.ts";
import { BatchReport, type BatchResult } from "./report.ts";
import { Settling } from "./settle.ts";
import { ZOrder } from "./z-order.ts";

/**
 * what `add` takes per kind: the type its node is stored with, the keys it takes
 * besides the hints, the first of which it requires, and both in a refusal's words
 */
const ADDS = {
  model: { type: "model", keys: ["file"], needs: "a model node names its file", takes: "file" },
  note: { type: "text", keys: ["text", "set"], needs: "a note names its text", takes: "text and set{color}" },
  group: { type: "group", keys: ["name"], needs: "a group names its name", takes: "name" },
} as const;

/** the canvas's rule a refusal names: board-renderer's actions never put a group into a group */
const NO_NESTING = "groups do not nest on a board's canvas";

/** how many ids a refusal names of what lies where a group goes, in its words and in its details */
const FEW_WORDS = 5;
const FEW_IDS = 10;

export class BoardBatch {
  readonly #doc: BoardDoc;
  readonly #models: ShowableModels;
  readonly #words: ToolWords;
  readonly #ids: NewIds;
  readonly #report = new BatchReport();
  readonly #refs: BoardRefs;
  /** the arrows the batch made: the facing pass turns them without a line */
  readonly #freshArrows = new Set<string>();

  constructor(doc: BoardDoc, models: ShowableModels, words: ToolWords) {
    this.#doc = doc;
    this.#models = models;
    this.#words = words;
    this.#ids = new NewIds(doc.elements);
    this.#refs = new BoardRefs(doc, this.#report);
  }

  get result(): BatchResult {
    return this.#report.result;
  }

  get freshArrows(): ReadonlySet<string> {
    return this.#freshArrows;
  }

  apply(ops: readonly ParsedOp[]): void {
    for (const parsed of ops) {
      const op = new BatchOp(parsed);
      switch (parsed.verb) {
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
          this.#group(op);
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

  // ── new elements ──

  #add(op: BatchOp): void {
    const v = op.value;
    const kind = v.kind as NodeKind;
    if (kind === "image") {
      const what = `an image is not added with ${this.#words.edit}; an image on the board can be moved, grouped and removed`;
      throw op.refusal("unsupported", what, "usage");
    }
    const { type } = ADDS[kind];
    const own = BoardBatch.#ownValue(op, kind);
    const where = this.#refs.where(op, ADD_HINTS) ?? { kind: "default" };
    if (kind === "group") this.#staysOnBoard(op, where);
    const file = kind === "model" ? this.#shown(own, op) : undefined;
    const id = this.#explicitId(op) ?? this.#newNodeId(own, file, type);
    const size = NEW_NODE[type];
    const place = new Placement(this.#doc, { op, where, size, skeleton: op.without(ADD_HINTS) }).find();
    this.#insideBounds(op, id, place);
    const color = (v.set as { color?: string } | undefined)?.color;
    const z = new ZOrder(this.#doc.elements);
    const { x, y } = place.rect;
    this.#doc.add(id, {
      kind: "node",
      type,
      x,
      y,
      ...size,
      z: type === "group" ? z.behind() : z.onTop(),
      ...(place.parent !== undefined ? { parent: place.parent } : {}),
      ...(file ? { file: file.path } : { text: own }),
      ...(color !== undefined && color !== "plain" ? { color } : {}),
    });
    this.#refs.alias(id, op);
    const name = file ? file.path : kind === "note" ? (ElementWords.firstLine(own) ?? "") : own;
    this.#report.created(id, `${this.#doc.words(id).noun} ${cut(id)} ${quoted(name)}`);
    this.#report.drew(`placed ${cut(id)} ${place.words}`);
    this.#settle(op, id);
  }

  /** the value of the key an `add` of `kind` requires; one with a key of another kind is refused */
  static #ownValue(op: BatchOp, kind: keyof typeof ADDS): string {
    const { type, needs, takes } = ADDS[kind];
    const keys: readonly string[] = ADDS[kind].keys;
    const own = op.value[keys[0]!];
    if (typeof own !== "string") throw op.usage(needs);
    const foreign = ["file", "text", "name", "set"].filter((k) => op.value[k] !== undefined && !keys.includes(k));
    if (foreign.length > 0) {
      const { aNoun } = new ElementWords({ kind: "node", type });
      throw op.usage(`${aNoun} takes ${takes}, not ${joinWords(foreign)}`);
    }
    return own;
  }

  /** an id an op names: one a later op can name, free, and not the one the board's format refuses */
  #explicitId(op: BatchOp): string | undefined {
    const { id } = op.value;
    if (typeof id !== "string") return undefined;
    const problem = explicitIdProblem(id);
    if (problem !== undefined) throw op.usage(problem);
    if (NewIds.isReserved(id)) throw op.usage(`the id ${cut(id)} is reserved by the board's format`);
    if (!this.#ids.claim(id)) {
      throw op.refusal("exists", `${cut(id)} is taken; name another id or none`, "usage", { ids: [id] });
    }
    return id;
  }

  /** a new node's id, from its file, its text or its name */
  #newNodeId(own: string, file: NodeFile | undefined, type: "model" | "text" | "group"): string {
    if (file !== undefined) return this.#ids.modelNode(file.model);
    return type === "text" ? this.#ids.note(own) : this.#ids.group(own);
  }

  #connect(op: BatchOp): void {
    const v = op.value;
    const does = "an arrow connects two nodes";
    const source = this.#refs.drawn(v.source as string, op, does);
    const target = this.#refs.drawn(v.target as string, op, does);
    if (source === target) throw op.usage("an arrow connects two different nodes", source);
    if (v.ifAbsent === true) {
      const existing = this.#arrowBetween(source, target);
      if (existing !== undefined) {
        this.#refs.alias(existing, op);
        const ends = `${cut(source)} to ${cut(target)}`;
        this.#report.note(`${cut(existing)} already connects ${ends}; connect added none (ifAbsent)`);
        return;
      }
    }
    const id = this.#explicitId(op) ?? this.#ids.arrow(source, target);
    const label = typeof v.label === "string" && v.label !== "" ? v.label : undefined;
    this.#doc.add(id, {
      kind: "edge",
      source,
      target,
      ...facingSides(this.#doc.abs(source), this.#doc.abs(target)),
      ...(label !== undefined ? { label } : {}),
    });
    this.#freshArrows.add(id);
    this.#refs.alias(id, op);
    const line = `arrow ${cut(id)}: ${cut(source)} -> ${cut(target)}${label ? ` ${quoted(label)}` : ""}`;
    this.#report.created(id, line);
  }

  /** the first arrow from `source` to `target` */
  #arrowBetween(source: string, target: string): string | undefined {
    for (const [id, a] of this.#doc.elements) {
      if (a.source === source && a.target === target && this.#doc.isArrow(id)) return id;
    }
    return undefined;
  }

  // ── what elements hold ──

  #set(op: BatchOp): void {
    const id = this.#refs.element(op.value.id as string, op);
    const words = this.#doc.words(id);
    const set = op.value.set as Record<string, string | undefined>;
    const edit = new FieldEdit(this.#doc, id);
    if (Object.keys(set).some((k) => set[k] !== undefined && !edit.keys.includes(k))) {
      const takes =
        edit.keys.length > 0
          ? `set takes ${joinWords(edit.keys)} for it`
          : "set takes no key for it (move, group or remove it)";
      throw op.usage(`${cut(id)} is ${words.aNoun}; ${takes}`, id);
    }
    edit.set(set.file === undefined ? set : { ...set, file: this.#shown(set.file, op).path });
    if (edit.parts.length === 0) return;
    this.#report.changed(id, `${words.noun} ${cut(id)}: ${edit.parts.join("; ")}`);
  }

  /** the file a model node is to show; a backslash path's gets a note */
  #shown(file: string, op: BatchOp): NodeFile {
    const shown = this.#models.named(file, op);
    if (shown.note !== undefined) this.#report.note(shown.note);
    return shown;
  }

  #title(op: BatchOp): void {
    const name = (op.value.name as string).replace(/\s+/g, " ").trim();
    if (name === "") throw op.usage("name is not blank");
    if (this.#doc.setTitle(name)) this.#report.changedBoard(`title ${quoted(name)}`);
  }

  // ── groups ──

  #group(op: BatchOp): void {
    const refs = op.value.ids as string[];
    const members = [...new Set(refs.map((ref) => this.#refs.drawn(ref, op, "a group holds nodes")))];
    this.#groupable(op, members);
    const rect = this.#frameAround(op, members);
    const name = op.value.name as string;
    const id = this.#ids.group(name);
    this.#insideBounds(op, id, { rect, parent: undefined });
    const z = new ZOrder(this.#doc.elements).behind();
    this.#doc.add(id, { kind: "node", type: "group", text: name, ...rect, z });
    this.#doc.reparent(members.map((m) => this.#shifted(m, id, { x: -rect.x, y: -rect.y })));
    this.#refs.alias(id, op);
    const around = `${members.length} ${members.length === 1 ? "node" : "nodes"}`;
    this.#report.created(id, `group ${cut(id)} ${quoted(name)} around ${around}`);
    for (const m of members) this.#report.drew(`put ${cut(m)} into ${cut(id)}, where it was`);
    this.#settle(op, id);
  }

  /** as on the canvas, a new group lies on the board, around nodes on the board, and holds no group */
  #groupable(op: BatchOp, members: readonly string[]): void {
    const inner = members.find((m) => this.#doc.isGroup(m));
    if (inner !== undefined) throw op.usage(`${cut(inner)} is a group, and ${NO_NESTING}`, inner);
    const inGroup = members.find((m) => this.#doc.parentOf(m) !== undefined);
    if (inGroup === undefined) return;
    const holder = this.#doc.parentOf(inGroup)!;
    throw op.usage(
      `${cut(inGroup)} lies in ${cut(holder)}, and ${NO_NESTING}; take the nodes out of it first (move with out)`,
      inGroup,
      holder,
    );
  }

  /** the box of a new group around nodes on the board, with the canvas's padding, where no other node lies */
  #frameAround(op: BatchOp, members: readonly string[]): Rect {
    const around = new Extent(members.map((m) => this.#doc.rect(m)));
    const [x, y] = [around.left - GROUP_PADDING.side, around.top - GROUP_PADDING.top];
    const width = around.right + GROUP_PADDING.side - x;
    const height = around.bottom + GROUP_PADDING.side - y;
    const frame = new Rectangle({ x, y, width, height });
    const held = new Set(members);
    const inTheWay = this.#doc
      .childrenOf(undefined)
      .filter((s) => !held.has(s) && frame.overlaps(this.#doc.rect(s)))
      .sort();
    if (inTheWay.length > 0) {
      const what = `where the group goes lie ${idList(inTheWay, FEW_WORDS)}; name them in ids too, or move them first`;
      throw op.refusal("no-room", what, "model", { ids: inTheWay.slice(0, FEW_IDS) });
    }
    return { x, y, width, height };
  }

  #ungroup(op: BatchOp): void {
    this.#removeNode(op, this.#refs.group(op.value.id as string, op, "ungroup takes a group"));
  }

  /** a node into another group (undefined: onto the top level), its box `by` further */
  #shifted(id: string, parent: string | undefined, by: { readonly x: number; readonly y: number }): Regroup {
    const r = this.#doc.rect(id);
    return { id, parent, x: r.x + by.x, y: r.y + by.y };
  }

  /**
   * A group placed by `where` stays on the board: `in` a group, or beside a node
   * that lies in one, would nest it, which the canvas never does. `moved`: the
   * group of a move (its name in the refusal), undefined for a new one.
   */
  #staysOnBoard(op: BatchOp, where: Where, moved?: string): void {
    if (where.kind === "in") {
      if (moved !== undefined)
        throw op.usage(`${cut(moved)} is a group, and ${NO_NESTING}; move it beside a node on the board`, moved);
      throw op.usage(`a group goes on the board, not into ${cut(where.group)}, and ${NO_NESTING}`, where.group);
    }
    if (where.kind === "default" || where.kind === "out") return;
    const { anchor } = where;
    const parent = this.#doc.parentOf(anchor);
    if (parent === undefined) return;
    const what = `${cut(anchor)} lies in ${cut(parent)}, and ${NO_NESTING}; name a neighbour on the board`;
    throw op.usage(what, anchor, parent);
  }

  // ── moves ──

  #move(op: BatchOp): void {
    const hint = this.#refs.where(op, MOVE_HINTS);
    if (hint === undefined) throw op.usage(`move names where, with one of ${joinWords(MOVE_HINTS, "or")}`);
    const refs = op.value.ids as string[];
    /** the node moved before this one: the nodes line up on a side, each next to the one before */
    let previous: string | undefined;
    const moved = new Set<string>();
    for (const ref of refs) {
      const id = this.#refs.drawn(ref, op, "an arrow has no place of its own (connect or remove it)");
      // a node named twice moves once
      if (moved.has(id)) continue;
      moved.add(id);
      if ("anchor" in hint && hint.anchor === id) throw op.usage(`${cut(id)} is not placed next to itself`, id);
      const lined = previous !== undefined && "anchor" in hint && hint.kind !== "near";
      const where: Where = lined ? { kind: hint.kind, anchor: previous! } : hint;
      previous = id;
      this.#movable(op, id, where);
      // another side for this node alone is the op to send instead only where the op moves it alone
      this.#moveTo(op, id, where, refs.length === 1);
    }
  }

  /** whether a node may go there: not into itself, not out of no group, and a group into none */
  #movable(op: BatchOp, id: string, where: Where): void {
    const target = "group" in where ? where.group : "anchor" in where ? where.anchor : undefined;
    if (target !== undefined && (target === id || this.#doc.ancestorsOf(target).includes(id))) {
      const lies = target === id ? "" : `${cut(target)} lies in ${cut(id)}; `;
      const what = `${lies}a group cannot go into itself or into a group it holds`;
      throw op.refusal("group-cycle", what, "model", { ids: [id, target] });
    }
    if (where.kind === "out" && this.#doc.parentOf(id) === undefined) {
      throw op.usage(`${cut(id)} lies in no group; out takes a node out of its group`, id);
    }
    if (this.#doc.isGroup(id)) this.#staysOnBoard(op, where, id);
  }

  #moveTo(op: BatchOp, id: string, where: Where, alone: boolean): void {
    const before = this.#doc.rect(id);
    const from = this.#doc.parentOf(id);
    const size = { width: before.width, height: before.height };
    const skeleton = alone ? { op: "move", ids: [id] } : undefined;
    const place = new Placement(this.#doc, { op, id, size, where, skeleton }).find();
    const { x, y } = place.rect;
    const stays = place.parent === from;
    // a node that stands there already: nothing changes, and nothing is said
    if (stays && x === before.x && y === before.y) return;
    this.#insideBounds(op, id, place);
    if (!stays) this.#doc.setParent(id, place.parent);
    this.#doc.moveTo(id, x, y);
    this.#report.drew(`moved ${cut(id)} ${place.words}`);
    this.#settle(op, id, stays ? before : undefined);
  }

  /** refuses a place past the board's bounds */
  #insideBounds(op: BatchOp, id: string, { rect, parent }: Pick<Place, "rect" | "parent">): void {
    if (!new Bounds(this.#doc, parent).hold(rect)) throw Bounds.noRoom(op.at, `for ${cut(id)}`, id);
  }

  /** makes room for a node that got its place; `before`: its box in the group it stayed in */
  #settle(op: BatchOp, id: string, before?: Rect): void {
    this.#report.drew(...new Settling(this.#doc, op).settle(new Map([[id, before]])));
  }

  // ── removals ──

  #remove(op: BatchOp): void {
    for (const ref of op.value.ids as string[]) {
      let id: string;
      try {
        id = this.#refs.element(ref, op);
      } catch (err) {
        if (isEngineRefusal(err) && err.code === "not-found" && op.value.ifExists === true) continue;
        throw err;
      }
      if (this.#doc.isArrow(id)) this.#removeArrow(id, `arrow ${cut(id)}`);
      else this.#removeNode(op, id);
    }
  }

  #removeArrow(id: string, line: string): void {
    this.#doc.remove(id);
    this.#freshArrows.delete(id);
    this.#report.removed(id, line);
  }

  /**
   * A node removed with its arrows; its members (a group's) to its own group, in
   * one change, where they are on the board: nothing is pushed for them, and the
   * group they join grows to hold them if it must.
   */
  #removeNode(op: BatchOp, id: string): void {
    const { noun, name } = this.#doc.words(id);
    const isDrawn = this.#doc.isDrawn(id);
    const parent = isDrawn ? this.#doc.parentOf(id) : undefined;
    const corner = isDrawn ? this.#doc.rect(id) : { x: 0, y: 0 };
    const members = isDrawn ? [...this.#doc.childrenOf(id)].sort() : [];
    const arrows = this.#doc.arrowsAt(id);
    this.#doc.reparent(members.map((m) => this.#shifted(m, parent, corner)));
    this.#doc.remove(id);
    this.#report.removed(id, `${noun} ${cut(id)}${name !== undefined ? ` ${quoted(name)}` : ""}`);
    for (const e of arrows) this.#removeArrow(e, `arrow ${cut(e)}, with ${cut(id)}`);
    for (const m of members) this.#report.drew(`took ${cut(m)} out of ${cut(id)}, where it was`);
    this.#report.drew(...new Settling(this.#doc, op).hold(parent, members));
  }
}
