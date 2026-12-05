/**
 * The flow analyses over a ModelGraph, per the descriptor's graphHints: what
 * "flow" means in a notation (flowEdgeKinds), every start→end path through it
 * (enumeratePaths) and its loops (findCycles). Notation-agnostic where
 * possible, so a notation with graphHints is analyzable without a line of
 * notation-specific code. Consumers: the read-only MCP server's
 * enumerate_paths and find_cycles tools (packages/mcp) and designIQ local.
 *
 * Pure + browser-safe: operates on the already-parsed ModelGraph, no fs, no
 * XML, the same discipline as ./derive (CI:
 * notations-index-and-derive-stay-browser-safe). It logs nothing: stdout is
 * the protocol of the stdio servers that import it.
 */
import type { ModelGraph } from "./extract.ts";
import { byId } from "./index.ts";

/** what "flow" means in this graph's notation — undefined = no flow semantics */
export function flowEdgeKinds(graph: ModelGraph): string[] | undefined {
  const kinds = byId(graph.notation)?.graphHints?.flowEdgeKinds;
  return kinds && kinds.length > 0 ? kinds : undefined;
}

/** node -> outgoing flow-edge targets, per the notation's graphHints */
export function flowTargets(graph: ModelGraph, kinds: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!kinds.includes(e.kind)) continue;
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e.to);
  }
  return out;
}

/** how many steps a path or cycle search may take: a model of many branches has
 *  exponentially many paths, and the search runs synchronously on the caller's thread */
export const SEARCH_STEPS = 200_000;
/** at most this many cycles are listed */
export const MAX_CYCLES = 100;

/** the outcome of enumeratePaths: the paths found (node labels), and whether
 *  the cap or the step budget ended the search early */
export interface PathSearch {
  paths: string[][];
  truncated: boolean;
}

/** all simple start→end paths through the notation's flow edges, cycle-cut, capped
 *  at `max` paths and SEARCH_STEPS steps (then `truncated`) */
export function enumeratePaths(graph: ModelGraph, kinds: readonly string[], max: number): PathSearch {
  const out = flowTargets(graph, kinds);
  const label = new Map(graph.nodes.map((n) => [n.id, n.name ? `${n.name} (${n.type})` : `${n.id} (${n.type})`]));
  // entry nodes per the notation's hints (BPMN: top-level startEvents); a
  // notation without entry types falls back to nodes nothing flows into
  const entryTypes = byId(graph.notation)?.graphHints?.entryNodeTypes ?? [];
  const hasIncoming = new Set([...out.values()].flat());
  const starts =
    entryTypes.length > 0
      ? graph.nodes.filter((n) => entryTypes.includes(n.type) && !n.extra?.parent)
      : graph.nodes.filter((n) => !hasIncoming.has(n.id) && (out.get(n.id)?.length ?? 0) > 0);
  const paths: string[][] = [];
  let truncated = false;
  let steps = 0;
  // depth-first without recursion (a long chain must not overflow the stack): the
  // path's nodes, each with the index of its next target to try
  /** a node is about to be entered: false (truncated) once the cap or the budget is reached */
  const mayEnter = (): boolean => {
    if (paths.length < max && ++steps <= SEARCH_STEPS) return true;
    truncated = true;
    return false;
  };
  for (const s of starts) {
    if (!mayEnter()) break;
    const path: Array<{ node: string; next: number }> = [{ node: s.id, next: 0 }];
    const seen = new Set([s.id]);
    let entered = true;
    while (path.length > 0) {
      const top = path.at(-1)!;
      const targets = out.get(top.node) ?? [];
      if (entered && targets.length === 0) paths.push(path.map((p) => label.get(p.node) ?? p.node));
      entered = false;
      // the next target not on the path (a cycle is cut)
      while (top.next < targets.length && seen.has(targets[top.next]!)) top.next++;
      if (top.next < targets.length) {
        if (!mayEnter()) return { paths, truncated };
        const target = targets[top.next++]!;
        seen.add(target);
        path.push({ node: target, next: 0 });
        entered = true;
        continue;
      }
      seen.delete(top.node);
      path.pop();
    }
  }
  return { paths, truncated };
}

/** cycles over the notation's flow edges: one per back edge of a depth-first
 *  search (every loop has one), linear in nodes and edges, at most MAX_CYCLES */
export function findCycles(graph: ModelGraph, kinds: readonly string[]): string[][] {
  const out = flowTargets(graph, kinds);
  const label = new Map(graph.nodes.map((n) => [n.id, n.name ?? n.id]));
  const cycles: string[][] = [];
  const seenCycles = new Set<string>();
  /** 1: on the current path, 2: done */
  const state = new Map<string, 1 | 2>();
  for (const root of graph.nodes) {
    if (state.has(root.id)) continue;
    const path: Array<{ node: string; next: number }> = [{ node: root.id, next: 0 }];
    state.set(root.id, 1);
    while (path.length > 0) {
      const top = path.at(-1)!;
      const targets = out.get(top.node) ?? [];
      if (top.next < targets.length) {
        const target = targets[top.next++]!;
        const at = state.get(target);
        if (at === undefined) {
          state.set(target, 1);
          path.push({ node: target, next: 0 });
        } else if (at === 1 && cycles.length < MAX_CYCLES) {
          // a back edge: the path from the target to here, and back to it
          const cycle = path.slice(path.findIndex((p) => p.node === target)).map((p) => p.node);
          const key = [...cycle].sort().join("|");
          if (!seenCycles.has(key)) {
            seenCycles.add(key);
            cycles.push([...cycle, target].map((id) => label.get(id) ?? id));
          }
        }
        continue;
      }
      state.set(top.node, 2);
      path.pop();
    }
  }
  return cycles;
}
