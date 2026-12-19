/**
 * The graph a notation's reading turns a model text into (ADR 0011, S1: the reading kit, which
 * Miragon/modeler-suite takes into @miragon/modeler-operations beside the engine kit): the model's
 * elements as nodes and edges with their notation-level types, and what is not graph-shaped in
 * `meta`. @designiq/notations/extract re-exports it. Types only, imports nothing.
 */
export interface ModelNode {
  id: string;
  /** notation-level element type, namespace prefix stripped (e.g. "userTask", "decision", "component") */
  type: string;
  name?: string;
  extra?: Record<string, unknown>;
}

export interface ModelEdge {
  id: string;
  from: string;
  to: string;
  /** e.g. "sequenceFlow", "messageFlow", "informationRequirement", "dependency", "connection" */
  kind: string;
  name?: string;
  /**
   * notation-level edge detail that is not identity/direction (integration
   *  roles on a context-map relationship, …); absent for most notations
   */
  extra?: Record<string, unknown>;
}

export interface ModelGraph {
  notation: string;
  nodes: ModelNode[];
  edges: ModelEdge[];
  /** notation-specific context that is not graph-shaped (lanes, pools, hit policies …) */
  meta?: Record<string, unknown>;
}
