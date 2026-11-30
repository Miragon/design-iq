/**
 * The reference half of a release PR: which models point at what this release
 * ships — the notation-agnostic sibling of decision-impact.ts (which stays
 * the rich, semantic DMN commentary). Derived from the repo-wide reference
 * index (@designiq/notations/content) over the WORKSPACE state, so a reviewer
 * sees the blast radius of a change — including references that a shipped
 * DELETE leaves dangling.
 *
 * Degrades quietly: no config, no refs, unreadable files → empty string. A
 * release must never fail because its commentary could not be produced. A path,
 * an element id and a model's id are a person's text in the PR: code spans
 * (domain/inert-markdown.ts).
 */
import { type ModelReferencesWire, moveSources } from "@designiq/contracts/live-host";
import { byExtension, modelStem } from "@designiq/notations";

import { codeSpan } from "../domain/inert-markdown.ts";
import { buildRepoIndex, loadContentConfig } from "../repos/content.ts";

/**
 * Who points at each of `paths` (GET …/references) — the incoming half of the
 * repo index over the workspace tree: what a rename rewrites (#208) and what
 * a delete leaves dangling (#210). A path that is no model has no referrers.
 */
export async function referencesTo(workspace: string, paths: string[]): Promise<ModelReferencesWire[]> {
  const cfg = loadContentConfig(workspace);
  const index = cfg ? await buildRepoIndex(workspace, cfg) : undefined;
  return paths.map((path) => ({
    path,
    referencedBy: (index?.incoming(path) ?? []).map((r) => ({
      path: r.from.path,
      ...(r.from.element ? { element: r.from.element } : {}),
      rel: r.rel,
    })),
  }));
}

export async function referenceImpact(workspace: string, files: string[]): Promise<string> {
  try {
    const cfg = loadContentConfig(workspace);
    if (!cfg) return "";
    const index = await buildRepoIndex(workspace, cfg);
    const lines: string[] = [];
    for (const path of [...files].sort()) {
      const notation = byExtension(path)?.id;
      if (!notation) continue;
      const stem = modelStem(path);
      // resolved refs INTO this file, plus — for a path under the models root
      // that is NO artifact anymore, i.e. a shipped DELETE — unresolved refs
      // that NAME it (its referrers are left dangling). The artifact/root
      // gates keep an added file with a coincidental stem from being flagged.
      const isDeletedModel =
        (cfg.models === "." || path.startsWith(`${cfg.models}/`)) && !index.artifacts.some((a) => a.path === path);
      const incoming = index.refs.filter((r) =>
        r.resolved
          ? r.resolved.path === path
          : isDeletedModel && r.to.id === stem && (!r.to.notation || r.to.notation === notation),
      );
      if (incoming.length === 0) continue;
      const dangling = incoming.every((r) => !r.resolved);
      const by = incoming
        .map((r) => `${codeSpan(r.from.path)} (${r.from.element ? `${codeSpan(r.from.element)} ` : ""}${r.rel})`)
        .join(", ");
      lines.push(`- ${codeSpan(path)} is referenced by ${by}${dangling ? " — **left dangling by this release**" : ""}`);
    }
    if (lines.length === 0) return "";
    return `\n\n### Referenced by\n\nModels that point at what this release ships — review them for impact:\n\n${lines.join("\n")}`;
  } catch {
    return "";
  }
}

/** a model a release leaves naming what it removes from the default branch (strandedReferences) */
export interface StrandedReference {
  /** the model that still names the old one there */
  caller: string;
  /** what it names: the old id (a rename) or path (a move) */
  old: string;
  /** the model's id or path in the release */
  now: string;
  branch: string;
}

/** a stranded reference as one English line: the release's result says it as is,
 *  its PR body with each name a code span (strandedSection) */
export function strandedLine(s: StrandedReference, name: (text: string) => string = (text) => text): string {
  return (
    `${name(s.caller)} still names ${name(s.old)} on ${name(s.branch)}: its change to ${name(s.now)} is not in ` +
    `this release, so once it merges, that reference points nowhere. Release ${name(s.caller)} with it.`
  );
}

/**
 * The models a release leaves pointing at nothing on the default branch (review
 * L14): a rename or move this release ships rewrote their reference to the model's
 * new id or path in the workspace, but that change of theirs is not in the release.
 * On `branch` they still name the old one, which the release removes. A rename
 * breaks a reference by id (calledElement, decisionRef, a board's node), a move only
 * one by path (a board's node). Read from what `onMain` gives for the caller on the
 * default branch: a caller that never named the old model there is left alone.
 * One per caller, for the release's result and its PR body (strandedLine).
 */
export async function strandedReferences(
  workspace: string,
  pool: ReadonlyArray<{ path: string; status: "modified" | "added" | "deleted"; renamedFrom?: string }>,
  shipped: readonly string[],
  onMain: (path: string) => Promise<string | null>,
  branch: string,
): Promise<StrandedReference[]> {
  try {
    const cfg = loadContentConfig(workspace);
    if (!cfg) return [];
    const ships = new Set(shipped);
    const changed = new Set(pool.map((c) => c.path));
    const moves = [...moveSources(pool)].filter(([to, from]) => ships.has(to) && ships.has(from));
    if (moves.length === 0) return [];
    const index = await buildRepoIndex(workspace, cfg);
    const stranded: StrandedReference[] = [];
    for (const [to, from] of moves) {
      const renamed = modelStem(to) !== modelStem(from);
      const old = renamed ? modelStem(from) : from;
      const callers = [...new Set(index.incoming(to).map((r) => r.from.path))].filter(
        (caller) => caller !== to && changed.has(caller) && !ships.has(caller),
      );
      for (const caller of callers.sort()) {
        const main = await onMain(caller);
        if (main === null || !main.includes(old)) continue;
        stranded.push({ caller, old, now: renamed ? modelStem(to) : to, branch });
      }
    }
    return stranded;
  } catch {
    return [];
  }
}

/** the PR body's section for strandedReferences, empty without any */
export function strandedSection(stranded: readonly StrandedReference[]): string {
  if (stranded.length === 0) return "";
  return `\n\n### Not in this release\n\n${stranded.map((s) => `- ${strandedLine(s, codeSpan)}`).join("\n")}`;
}
