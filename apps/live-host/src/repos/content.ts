/**
 * The content-repo contract (designiq.yml) lives in @designiq/notations/content — the
 * ONE definition shared by the Live Host, the MCP server and the validator.
 * Re-exported here so the existing live-host import paths stay stable.
 *
 * The library writes nothing (stdout is the MCP server's protocol): what a
 * scan leaves out of the listing, a models folder that is a link out of the
 * checkout or a second file with a model's id, is said here, once per
 * checkout and file, on the host's log.
 */
import { type ContentConfig, type DiscoveredModel, type ModelScan, scanModels } from "@designiq/notations/content";

export {
  buildRepoIndex,
  CONTENT_CONFIG_FILE,
  CONTENT_CONFIG_FILES,
  CONTENT_CONFIG_NAMES,
  type ContentConfig,
  type ContentConfigConflict,
  contentConfigConflict,
  discoverDecisions,
  type DiscoveredDecision,
  type DiscoveredModel,
  type DiscoveredProcess,
  discoverProcesses,
  type DuplicateModel,
  hasContentConfig,
  legacyContentConfigFile,
  loadContentConfig,
  type ModelScan,
  modelsFolderRefusal,
  notAContentRepoReason,
  type RepoIndex,
  resolveContentConfigFile,
  type ResolvedReference,
  scanModels,
  walkTree,
} from "@designiq/notations/content";

/** what has been logged: a listing runs often */
const logged = new Set<string>();
const once = (key: string, line: string): void => {
  if (logged.has(key)) return;
  logged.add(key);
  console.log(line);
};

/** say on the log, once each, what `scan` of the checkout at `root` left out */
export function logLeftOut(root: string, cfg: ContentConfig, scan: ModelScan): ModelScan {
  if (scan.refused) {
    once(
      `${root}\0${cfg.models}`,
      `content: the models folder '${cfg.models}' ${scan.refused}; no models listed (${root})`,
    );
  }
  for (const d of scan.duplicates) {
    once(
      `${root}\0${d.path}`,
      `content: ${d.path} has the same ${d.notation} id '${d.id}' as ${d.kept}: only ${d.kept} is listed (${root})`,
    );
  }
  return scan;
}

/** the checkout's models (scanModels), with what the scan left out logged */
export async function discoverModels(root: string, cfg: ContentConfig): Promise<DiscoveredModel[]> {
  return logLeftOut(root, cfg, await scanModels(root, cfg)).models;
}
