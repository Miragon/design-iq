/**
 * The ids of a text's model graph (@designiq/notations extractModelGraph): its
 * notation and its nodes' and its edges' ids, in the graph's order. A host keeps
 * exactly such ids in a finding it sanitizes (designIQ local's outline ids are
 * made of them, its own rule picks which), so it reads them for every text a
 * change starts from or saves. Near the size cap that read is the longest step
 * left on a host's thread (0.15 to 0.9 s for a board, a decision or a process,
 * docs/local-designiq-phase-2.md G9), so the change worker reads them too
 * (WorkerRunner.graphIds of ./node) and answers as this function does. Plain
 * data: it crosses the thread as it is.
 */
import { extractModelGraph } from "@designiq/notations/extract";

/** a text's model graph by its ids alone */
export interface GraphIds {
  /** the graph's notation (its descriptor id) */
  readonly notation: string;
  readonly nodes: readonly string[];
  readonly edges: readonly string[];
}

/**
 * The graph ids of `text` read as the notation of `notationOrPath` (an id or a path), or undefined for a text
 * its notation's extractor does not read or throws on and for a notation without one
 */
export function graphIdsOf(notationOrPath: string, text: string): GraphIds | undefined {
  try {
    const graph = extractModelGraph(notationOrPath, text);
    return (
      graph && {
        notation: graph.notation,
        nodes: graph.nodes.map((n) => n.id),
        edges: graph.edges.map((e) => e.id),
      }
    );
  } catch {
    return undefined;
  }
}
