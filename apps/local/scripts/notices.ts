/**
 * The licence notices of the npm packages the server bundles (build-mcpb.ts), so that the
 * .mcpb and the plugin zip, which ships the same server files, carry them.
 *
 * esbuild keeps a legal comment (one that starts with /*!) of the code it bundles, at the
 * end of each file (legalComments "eof"), but most packages keep their licence in a file
 * beside their code (LICENSE, NOTICE), not in it, and so no notice of theirs reached the
 * bundle. noticePlugin prepends to each module esbuild loads from a package below
 * node_modules one legal comment: the package's name, version and licence (its
 * package.json), then the text of each of its licence files, its LICENSE (LICENCE, COPYING)
 * first and its NOTICE after it. esbuild moves the legal comments of packages out of the
 * code into one comment at the end of the file ("Bundled license information"): each
 * comment once, indented, its delimiters written (*! and *), below the modules it came
 * with. So a server file carries each notice once, and its code is the code it has without
 * the plugin, byte for byte.
 *
 * missingNotices reads the build's metafile: every package a server file bundles has its
 * notice in that file (its lines, as esbuild indents them), or ships no licence file and is
 * named in WITHOUT_LICENCE_FILE. A package added without a licence file stops the build until
 * it is named there; a name there that is no longer bundled or now ships one is stale, which
 * the build warns about and does not stop for (its notice comes along by itself).
 *
 * Code a package's own build inlined from other packages is not an input of the metafile,
 * so its notice is the package's business: @modelcontextprotocol/server's dist inlines ajv,
 * ajv-formats, fast-deep-equal, fast-uri, json-schema-traverse and content-type, and of
 * those only content-type's /*! comment comes along.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Metafile, Plugin } from "esbuild";

/**
 * The bundled packages whose npm package ships no licence file, so no licence text of theirs
 * can reach the bundle: each with the licence its package.json names and whose it is.
 */
export const WITHOUT_LICENCE_FILE: ReadonlyMap<string, string> = new Map([
  ["@emaarco/dmn-js-simulation", "MIT; its README links the LICENSE of its repository (Marco Schäck)"],
  ["@miragon/board-operations", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/board-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/context-maps-operations", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/context-maps-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/event-storming-dsl", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/event-storming-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/team-topologies-operations", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/team-topologies-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/value-chain-operations", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/value-chain-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/wardley-dsl", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@miragon/wardley-schema-model", "MIT; Miragon's, from Miragon/modeler-suite"],
  ["@nodable/entities", "MIT; its README says so (Amit Gupta)"],
]);

/** a package's licence files: LICENSE, LICENCE, COPYING and NOTICE, with or without an extension or suffix */
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;
/** the modules noticePlugin prepends a notice to: JavaScript esbuild loads from below node_modules */
const PACKAGE_MODULE = /[\\/]node_modules[\\/].*\.[cm]?js$/;

/** a bundled package's notice: the legal comment noticePlugin prepends to its modules */
export interface Notice {
  readonly name: string;
  readonly version: string;
  /** the licence files it carries, in their order */
  readonly files: readonly string[];
  readonly comment: string;
}

/**
 * The package folder a module lies in: the folder below its last node_modules (two for a
 * scoped name), with the path's own separators; undefined for a path outside node_modules.
 */
export function packageRootOf(path: string): string | undefined {
  return /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(path)?.[1];
}

/** the licence a package.json names: `license`, or the legacy `licenses` list */
function licenceOf(pkg: { license?: unknown; licenses?: unknown }): string {
  const named = (l: unknown): string => (typeof l === "string" ? l : String((l as { type?: unknown })?.type ?? "?"));
  if (pkg.license !== undefined) return named(pkg.license);
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map(named).join(" OR ");
  return "no licence named in its package.json";
}

/** a legal comment of `lines`, each as it is but for trailing blanks, a closing star-slash in them broken */
export function legalComment(lines: readonly string[]): string {
  const body = lines.map((l) => {
    const line = l.trimEnd().replaceAll("*/", "*\\/");
    return line === "" ? " *" : ` * ${line}`;
  });
  return `/*!\n${body.join("\n")}\n */`;
}

const notices = new Map<string, Notice | undefined>();

/** the notice of the package in `root`; undefined when it ships no licence file */
export function noticeOf(root: string): Notice | undefined {
  if (notices.has(root)) return notices.get(root);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    name?: string;
    version?: string;
    license?: unknown;
    licenses?: unknown;
  };
  const rank = (f: string): number => (/^notice/i.test(f) ? 1 : 0);
  const files = readdirSync(root)
    .filter((f) => LICENCE_FILE.test(f) && statSync(join(root, f)).isFile())
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  let notice: Notice | undefined;
  if (files.length > 0) {
    const name = pkg.name ?? root;
    const version = pkg.version ?? "?";
    const lines = [`${name} ${version} (${licenceOf(pkg)})`];
    for (const f of files) {
      const text = readFileSync(join(root, f), "utf8").replace(/\r\n?/g, "\n").trimEnd();
      lines.push("", `${f}:`, "", ...text.split("\n"));
    }
    notice = { name, version, files, comment: legalComment(lines) };
  }
  notices.set(root, notice);
  return notice;
}

/** the lines of a text without their indentation: a legal comment as esbuild prints it, and as written */
const unindented = (text: string): string =>
  text
    .split("\n")
    .map((l) => l.trimStart())
    .join("\n");

/** the lines of a notice's comment without its delimiters, which esbuild rewrites */
const bodyOf = (comment: string): string => unindented(comment.split("\n").slice(1, -1).join("\n"));

/** `source` with `comment` before its code: after a hashbang line, a byte order mark dropped as esbuild drops it */
export function withNotice(source: string, comment: string): string {
  const text = source.startsWith("\uFEFF") ? source.slice(1) : source;
  const hashbang = text.startsWith("#!") ? text.slice(0, text.indexOf("\n") + 1 || text.length) : "";
  return `${hashbang}${comment}\n${text.slice(hashbang.length)}`;
}

/** prepends its package's notice to every module esbuild loads from below node_modules; a package without licence files loads as it is */
export const noticePlugin: Plugin = {
  name: "designiq-licence-notices",
  setup(build) {
    build.onLoad({ filter: PACKAGE_MODULE, namespace: "file" }, async ({ path }) => {
      const root = packageRootOf(path);
      const notice = root === undefined ? undefined : noticeOf(root);
      if (notice === undefined) return undefined;
      return { contents: withNotice(await readFile(path, "utf8"), notice.comment), loader: "js" };
    });
  },
};

/** what missingNotices found: the problems, the stale names of the list, and the packages the server files bundle */
export interface NoticeCheck {
  readonly problems: readonly string[];
  /** the exempt names no output bundles or that ship a licence file now */
  readonly stale: readonly string[];
  /** with a notice, by name and version */
  readonly carried: readonly string[];
  /** without a licence file, by name and version */
  readonly without: readonly string[];
}

/**
 * Every package an output of `metafile` bundles (an input below node_modules) against that
 * output's text (`read`, by the output's path as the metafile names it; an input's path
 * resolves with `resolve`): its notice in the text, or no licence file and its name in
 * `exempt`. An exempt name no output bundles, or one that ships a licence file, is stale.
 */
export function missingNotices(
  metafile: Metafile,
  read: (output: string) => string,
  resolve: (input: string) => string,
  exempt: ReadonlyMap<string, string> = WITHOUT_LICENCE_FILE,
): NoticeCheck {
  const problems: string[] = [];
  const carried = new Set<string>();
  const without = new Map<string, string>();
  for (const [output, { inputs }] of Object.entries(metafile.outputs)) {
    const roots = new Set(
      Object.keys(inputs)
        .map((input) => packageRootOf(resolve(input)))
        .filter((root) => root !== undefined),
    );
    if (roots.size === 0) continue;
    const text = unindented(read(output));
    for (const root of roots) {
      const notice = noticeOf(root);
      if (notice !== undefined) {
        carried.add(`${notice.name} ${notice.version}`);
        if (!text.includes(bodyOf(notice.comment))) {
          problems.push(
            `${output} bundles ${notice.name} ${notice.version} without its ${notice.files.join(" and ")} (noticePlugin)`,
          );
        }
        continue;
      }
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string; version?: string };
      const name = pkg.name ?? root;
      without.set(`${name} ${pkg.version ?? "?"}`, name);
      if (!exempt.has(name)) {
        problems.push(
          `${output} bundles ${name}, whose package ships no licence file: name it in WITHOUT_LICENCE_FILE ` +
            "(scripts/notices.ts) or keep it out",
        );
      }
    }
  }
  const unlicensed = new Set(without.values());
  const stale = [...exempt.keys()]
    .filter((name) => !unlicensed.has(name))
    .map((name) =>
      [...carried].some((p) => p.startsWith(`${name} `))
        ? `${name} ships a licence file now: take it out of WITHOUT_LICENCE_FILE (scripts/notices.ts)`
        : `no server file bundles ${name}: take it out of WITHOUT_LICENCE_FILE (scripts/notices.ts)`,
    );
  return {
    problems: [...new Set(problems)],
    stale,
    carried: [...carried].sort(),
    without: [...without.keys()].sort(),
  };
}
