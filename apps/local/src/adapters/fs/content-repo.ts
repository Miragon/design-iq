/**
 * Open a content repository: the contract file (designiq.yml, legacy bpmiq.yml)
 * read by the platform's own loadContentConfig, the models folder it names kept
 * inside the repository (modelsFolderRefusal). A contract file that Windows tools
 * wrote as UTF-16LE with a byte order mark is read too
 * (docs/local-designiq-design.md#path-gate): the platform's reader takes UTF-8
 * only (a UTF-8 byte order mark included), so that one encoding is decoded here
 * and held to the same folder rules.
 */
import { readFileSync, realpathSync } from "node:fs";
import { join, posix } from "node:path";

import {
  type ContentConfig,
  loadContentConfig,
  modelsFolderRefusal,
  resolveContentConfigFile,
} from "@designiq/notations/content";
import { parse as parseYaml } from "yaml";

import { Refusal } from "../../domain/refusal.ts";
import type { ContentRepo } from "../../ports/content-store.ts";

export function openContentRepo(root: string): ContentRepo {
  let canonical: string;
  try {
    canonical = realpathSync.native(root);
  } catch {
    throw new Refusal("repo/not-found", `The folder ${root} does not exist.`);
  }
  const configFile = resolveContentConfigFile(canonical);
  if (configFile === undefined) {
    throw new Refusal("repo/not-a-content-repo", `${canonical} has no designiq.yml (or legacy bpmiq.yml).`);
  }
  const config = loadContentConfig(canonical) ?? utf16Config(canonical, configFile);
  if (config === undefined) {
    throw new Refusal(
      "repo/no-models-folder",
      `${configFile} in ${canonical} names no usable models folder (expected a line like "models: processes").`,
    );
  }
  // the native realpath, as the path gate's: on Windows the JS one keeps a junction's spelling (".GIT")
  const refused = modelsFolderRefusal(canonical, config.models, { realpath: (p) => realpathSync.native(p) });
  if (refused !== undefined) {
    throw new Refusal(
      "repo/models-folder",
      `The models folder "${config.models}" of ${canonical} ${refused}; it is not read.`,
    );
  }
  return { root: canonical, models: config.models, configFile };
}

/** a contract file in UTF-16 with a byte order mark, held to loadContentConfig's folder rules */
function utf16Config(root: string, name: string): ContentConfig | undefined {
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(root, name));
  } catch {
    return undefined;
  }
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = bytes.subarray(2).toString("utf16le");
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  else return undefined;
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch {
    return undefined;
  }
  const raw = parsed as { models?: unknown; processes?: unknown } | null;
  const folder = raw?.models ?? raw?.processes;
  if (typeof folder !== "string" || folder.trim() === "") return undefined;
  // the rules of @designiq/notations/content readContentFolder: one spelling, inside the repository
  const normalized = posix.normalize(folder.trim()).replace(/\/+$/, "");
  if (normalized === "" || normalized === ".") return { models: ".", processes: "." };
  if (normalized.startsWith("/") || normalized.split("/").includes("..")) return undefined;
  return { models: normalized, processes: normalized };
}
