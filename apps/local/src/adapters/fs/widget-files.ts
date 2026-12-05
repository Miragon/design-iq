/**
 * The seven MCP-App widgets on disk (docs/local-designiq-design.md#widget-changes):
 * the single-file HTML bundles apps/web builds (WIDGET_FILES of
 * @designiq/mcp-kit/widgets), read once when the mcpb kind starts. In the monorepo
 * they are apps/web/dist; the .mcpb carries them next to its bundle. The first
 * candidate folder that holds at least one of the files is used.
 */
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export interface WidgetFiles {
  /** the folder the files came from; undefined when no candidate held any */
  readonly dir: string | undefined;
  /** file name → its HTML, for the files found */
  readonly html: ReadonlyMap<string, string>;
  /** the files the folder lacks */
  readonly missing: readonly string[];
  /** the folders looked at, in order */
  readonly searched: readonly string[];
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export function loadWidgetFiles(candidates: readonly string[], files: readonly string[]): WidgetFiles {
  const searched = [...new Set(candidates.map((c) => resolve(c)))];
  const dir = searched.find((d) => files.some((f) => isFile(join(d, f))));
  if (dir === undefined) return { dir, html: new Map(), missing: [...files], searched };
  const html = new Map<string, string>();
  const missing: string[] = [];
  for (const f of files) {
    try {
      html.set(f, readFileSync(join(dir, f), "utf8"));
    } catch {
      missing.push(f);
    }
  }
  return { dir, html, missing, searched };
}
