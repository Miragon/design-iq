/**
 * Markdown (`.md`): every text parses; a document's diagrams are its ```mermaid fences, and one
 * whose first line names no diagram type draws nothing.
 */
import { markdownFences } from "@designiq/notations/markdown";
import { mermaidHeader, mermaidHeaderWord } from "@designiq/notations/mermaid";

import type { Finding, NotationCheck } from "../finding.ts";

/** the Mermaid types the header message names: the common ones, not every one */
const COMMON_MERMAID_TYPES =
  "flowchart, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt, pie, mindmap";

/**
 * Mermaid's own first step (its type detection, @designiq/notations/mermaid
 * mirrors it) for a ```mermaid fence opening on document line `line`: after
 * the front matter, directives and comments, the diagram's first line must
 * start with a diagram type. Light on purpose: the grammar itself needs
 * mermaid and a DOM, which the validator never loads; the Markdown view
 * shows those errors live. The message names the document's line (a Finding
 * has no line of its own).
 */
function mermaidFenceProblem(content: string, line: number): string | undefined {
  const header = mermaidHeader(content);
  if (!header) {
    return `line ${line}: empty Mermaid diagram: the first line must name a diagram type (${COMMON_MERMAID_TYPES}, …)`;
  }
  if (header.diagramType) return undefined;
  return `line ${line + header.line}: '${mermaidHeaderWord(header.text)}' is not a Mermaid diagram type (${COMMON_MERMAID_TYPES}, …)`;
}

/**
 * A Markdown document's findings: a WARN `mermaid/diagram-type` for each ```mermaid fence whose
 * first line names no diagram type, never an ERROR: a fence may be a deliberate snippet (a syntax
 * example, a zenuml diagram mermaid does not bundle), and must neither fail a repo's CI nor make a
 * save refuse the document.
 */
export const checkMarkdown: NotationCheck = (raw, file) => {
  const findings: Finding[] = [];
  for (const fence of markdownFences(raw)) {
    const problem = fence.lang === "mermaid" ? mermaidFenceProblem(fence.content, fence.line) : undefined;
    if (problem) findings.push({ severity: "WARN", ruleId: "mermaid/diagram-type", file, message: problem });
  }
  return findings;
};
