/**
 * Which names of a FEEL context a text could read: what evaluateDrd (engine.ts) hands
 * each decision of a DRD instead of every InputData and every result so far.
 *
 * feelin pays for the context it is given on every evaluate: it copies it twice and
 * builds a set of every prefix of every name in it, so a decision evaluated against
 * all the names before it cost the square of the decisions (10,000 literal decisions
 * took 142 seconds per scenario). A decision's FEEL can only read a name it spells,
 * so a context cut to the names its text spells gives the same result.
 *
 * The rule is on PIECES: a name's pieces are what is left when it is split at white
 * space and at the symbols feelin's normalizeContextKey spaces out (`. / - ' + *`) and
 * at `^`. A name is kept for a text when each of its pieces occurs in the text and the
 * text is at least as long as the name's pieces together, each counted as often as the
 * name holds it. Every name feelin can match while it parses (`keys.has` in parseName)
 * or looks up (getFromContext: as written, normalized, or by a scan of every key
 * normalized) is a join of tokens it read from the text, one after the other, and the
 * pieces of a name are those of its normalized form. So a name whose pieces are not all
 * in the text, or do not fit in it side by side, is never read, and keeping the order
 * the context holds the kept names in keeps the scan's first match.
 *
 * Dropping a name changes something else in two places only, so they are kept here
 * whatever the text holds:
 *
 * - `?`: feelin's PositiveUnaryTest reads it inside an ordinary expression without the
 *   text spelling it (`x in (true)` compares with the `?` of the context when there is one).
 * - A name that starts with `date and time` (`date and time x`): while the words read so
 *   far are a prefix of a name, parseName reads on and skips its check for the literal
 *   `date and time`, so such a name changes how `date and time(...)` parses after a name
 *   `date`. It is kept wherever the text holds `date`, `and` and `time`.
 *
 * A name without pieces is kept where the text holds each of its other characters, and a
 * name of white space only for every text. The search is one Aho-Corasick automaton over
 * the distinct pieces, so a text costs its length plus the names it keeps, and building
 * the index costs the length of the names it holds. A name longer than every text the index
 * will be asked about (its pieces together, `longest`) is left out of it: no such text can
 * spell it (an InputData of 1,000,000 characters that no scenario gives and no decision
 * reads cost 2 seconds for each case). Pure: no Node builtins (`pnpm arch`).
 */

/** where a name is split into pieces: white space, the symbols normalizeContextKey spaces out, and `^` */
const SEPARATORS = /[\s./\-'+*^]+/;

/** the pieces of a name, in order, each as often as the name holds it */
const piecesOf = (name: string): string[] => name.split(SEPARATORS).filter((piece) => piece !== "");

/** the pieces a name that starts with `date and time` is kept for (see the module comment) */
const DATE_AND_TIME = ["date", "and", "time"];

/**
 * Which of a fixed set of pieces a text holds, in time linear in the text: an
 * Aho-Corasick automaton in typed arrays sized once for the units of its pieces. A
 * node's first edge is in the arrays of the node, its others in one map keyed by
 * node * 65,536 + the UTF-16 code unit, so a long piece is a chain of first edges at
 * about 32 bytes a unit (a map entry and an array of edges for each unit took 370).
 */
class PieceAutomaton {
  readonly #ids = new Map<string, number>();
  /** per node: the node above it and the unit of the edge from there */
  readonly #parent: Int32Array;
  readonly #unit: Uint16Array;
  /** per node: its first edge, the unit and the node it leads to (0: none, as no edge leads to the root) */
  readonly #firstUnit: Uint16Array;
  readonly #firstChild: Int32Array;
  /** every other edge, by node * 65,536 + unit */
  readonly #more = new Map<number, number>();
  /** per node: its depth, for the breadth-first build */
  readonly #depth: Int32Array;
  /** per node: the node of its longest proper suffix that is a prefix of a piece */
  readonly #fail: Int32Array;
  /** per node: the piece that ends there, or -1 */
  readonly #out: Int32Array;
  /** per node: the nearest node on its fail chain that ends a piece, or -1 */
  readonly #dict: Int32Array;
  #nodes = 1;
  /** per piece: the scan that saw it last */
  #seenAt = new Int32Array(0);
  #scan = 0;

  /** `units`: the units of the distinct pieces it will be given, which bound its nodes besides the root */
  constructor(units: number) {
    const size = units + 1;
    this.#parent = new Int32Array(size);
    this.#unit = new Uint16Array(size);
    this.#firstUnit = new Uint16Array(size);
    this.#firstChild = new Int32Array(size);
    this.#depth = new Int32Array(size);
    this.#fail = new Int32Array(size);
    this.#out = new Int32Array(size).fill(-1);
    this.#dict = new Int32Array(size).fill(-1);
  }

  /** the node the edge `unit` of `node` leads to, or -1 */
  #child(node: number, unit: number): number {
    const first = this.#firstChild[node]!;
    if (first === 0) return -1;
    if (this.#firstUnit[node] === unit) return first;
    return this.#more.get(node * 65_536 + unit) ?? -1;
  }

  /** the id of `piece`, added when it is new; the automaton is built (build) after the last one */
  add(piece: string): number {
    const known = this.#ids.get(piece);
    if (known !== undefined) return known;
    let node = 0;
    for (let i = 0; i < piece.length; i++) {
      const unit = piece.charCodeAt(i);
      let to = this.#child(node, unit);
      if (to < 0) {
        to = this.#nodes++;
        this.#parent[to] = node;
        this.#unit[to] = unit;
        this.#depth[to] = this.#depth[node]! + 1;
        if (this.#firstChild[node] === 0) {
          this.#firstChild[node] = to;
          this.#firstUnit[node] = unit;
        } else this.#more.set(node * 65_536 + unit, to);
      }
      node = to;
    }
    const id = this.#ids.size;
    this.#ids.set(piece, id);
    this.#out[node] = id;
    return id;
  }

  #step(node: number, unit: number): number {
    for (;;) {
      const to = this.#child(node, unit);
      if (to >= 0) return to;
      if (node === 0) return 0;
      node = this.#fail[node]!;
    }
  }

  build(): void {
    // the nodes by depth (a counting sort): a node's fail is found from the nodes above it
    const nodes = this.#nodes;
    let deepest = 0;
    for (let n = 0; n < nodes; n++) deepest = Math.max(deepest, this.#depth[n]!);
    const first = new Int32Array(deepest + 2);
    for (let n = 0; n < nodes; n++) first[this.#depth[n]! + 1] = first[this.#depth[n]! + 1]! + 1;
    for (let d = 1; d < first.length; d++) first[d] = first[d]! + first[d - 1]!;
    const order = new Int32Array(nodes);
    for (let n = 0; n < nodes; n++) {
      const depth = this.#depth[n]!;
      order[first[depth]!] = n;
      first[depth] = first[depth]! + 1;
    }
    // order[0] is the root, the one node of depth 0
    for (let i = 1; i < nodes; i++) {
      const node = order[i]!;
      const parent = this.#parent[node]!;
      const fail = parent === 0 ? 0 : this.#step(this.#fail[parent]!, this.#unit[node]!);
      this.#fail[node] = fail;
      this.#dict[node] = this.#out[fail]! >= 0 ? fail : this.#dict[fail]!;
    }
    this.#seenAt = new Int32Array(this.#ids.size);
  }

  /** the ids of the pieces `text` holds, each once, into `found`; `has` answers for them until the next scan */
  scan(text: string, found: number[]): void {
    const scan = ++this.#scan;
    let node = 0;
    for (let i = 0; i < text.length; i++) {
      node = this.#step(node, text.charCodeAt(i));
      for (let at = this.#out[node]! >= 0 ? node : this.#dict[node]!; at >= 0; at = this.#dict[at]!) {
        const id = this.#out[at]!;
        // seen in this scan: the pieces on its chain were reported with it
        if (this.#seenAt[id] === scan) break;
        this.#seenAt[id] = scan;
        found.push(id);
      }
    }
  }

  has(id: number): boolean {
    return this.#seenAt[id] === this.#scan;
  }
}

/** The names of a context, indexed once, and for a text the ones it could read. */
export class ContextNames {
  readonly #automaton: PieceAutomaton;
  /** each name with the ids of its pieces and the characters a text needs to spell it (0: no such bound) */
  readonly #names: Array<{ name: string; pieces: number[]; spelled: number }> = [];
  /** per piece id: the names anchored at it, each at its rarest piece */
  readonly #anchored = new Map<number, number[]>();
  /** the names kept for every text */
  readonly #always: string[] = [];

  /** `longest`: the length of the longest text `in` will be asked about; a name no such text can spell is left out */
  constructor(names: Iterable<string>, longest = Infinity) {
    const parsed: Array<{ name: string; pieces: string[]; spelled: number }> = [];
    const count = new Map<string, number>();
    for (const name of new Set(names)) {
      if (name === "?") {
        this.#always.push(name);
        continue;
      }
      const all = piecesOf(name);
      let pieces = [...new Set(all)];
      // its pieces side by side, each as often as the name holds it
      let spelled = 0;
      for (const piece of all) spelled += piece.length;
      if (pieces[0] === "date" && pieces[1] === "and" && pieces[2]?.startsWith("time")) {
        pieces = DATE_AND_TIME;
        spelled = 0;
      }
      // a name of symbols only: its characters
      if (pieces.length === 0) pieces = [...new Set(name.replace(/\s+/g, ""))];
      if (pieces.length === 0) {
        this.#always.push(name);
        continue;
      }
      if (spelled > longest) continue;
      parsed.push({ name, pieces, spelled });
      for (const piece of pieces) count.set(piece, (count.get(piece) ?? 0) + 1);
    }
    let units = 0;
    for (const piece of count.keys()) units += piece.length;
    this.#automaton = new PieceAutomaton(units);
    for (const { name, pieces, spelled } of parsed) {
      const ids = pieces.map((piece) => this.#automaton.add(piece));
      // at its rarest piece, so a piece many names share does not list them all
      let anchor = 0;
      for (let i = 1; i < pieces.length; i++) if (count.get(pieces[i]!)! < count.get(pieces[anchor]!)!) anchor = i;
      const index = this.#names.push({ name, pieces: ids, spelled }) - 1;
      const list = this.#anchored.get(ids[anchor]!);
      if (list) list.push(index);
      else this.#anchored.set(ids[anchor]!, [index]);
    }
    this.#automaton.build();
  }

  /** every name each of whose pieces `text` holds where they fit in it, and the names kept for every text, in no
   *  particular order */
  in(text: string): string[] {
    const found: number[] = [];
    this.#automaton.scan(text, found);
    const names = [...this.#always];
    for (const id of found) {
      for (const index of this.#anchored.get(id) ?? []) {
        const { name, pieces, spelled } = this.#names[index]!;
        if (spelled <= text.length && pieces.every((piece) => this.#automaton.has(piece))) names.push(name);
      }
    }
    return names;
  }
}
