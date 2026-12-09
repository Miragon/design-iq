/**
 * Which build a designIQ local server is, for whereami: two test builds of one version
 * differ only in the commit they were made from. The .mcpb build writes that commit into
 * the bundle as a stamp (apps/local/scripts/build-files.ts buildStamp, defined as
 * DESIGNIQ_BUILD_COMMIT by scripts/build-mcpb.ts, read in src/server.ts), and the plugin
 * zip ships the same bundle: seven hex digits of the commit, "-dirty" after them when a
 * tracked file differed from it, or "unknown" when the build found no git checkout of
 * designIQ (a tarball, no git, git refusing the folder or answering for another repository).
 * Run from source (node src/server.ts, the npm package) there is no stamp, and nothing
 * here runs git: the server runs on the user's content folder, where git is no requirement.
 */

/** what whereami says of the build, as data */
export type BuildFacts =
  /** run from source: no build, so no commit */
  | { readonly from: "source"; readonly commit: null }
  /** a bundle built with no git checkout of designIQ (a tarball): its commit is unknown */
  | { readonly from: "bundle"; readonly commit: null }
  /** a bundle: the commit it was built from; dirty when a tracked file differed from it */
  | { readonly from: "bundle"; readonly commit: string; readonly dirty: boolean };

const STAMP = /^([0-9a-f]{7})(-dirty)?$/;

/** why a bundle names no commit, in whereami and in the build's report (scripts/build-mcpb.ts): whatever kept git
 *  from naming it, a tarball, no git, or git refusing the folder or answering for another repository */
export const NO_COMMIT_WHY = "no git checkout of designIQ at build time";

/** the build a stamp names; undefined (no stamp) is a run from source, a stamp that names no commit an unknown one */
export function buildFacts(stamp: string | undefined): BuildFacts {
  if (stamp === undefined) return { from: "source", commit: null };
  const m = STAMP.exec(stamp);
  return m ? { from: "bundle", commit: m[1]!, dirty: m[2] !== undefined } : { from: "bundle", commit: null };
}

/** whereami's words for the build */
export function buildWords(build: BuildFacts): string {
  if (build.from === "source") return "from source (no build commit)";
  if (build.commit === null) return `commit unknown (${NO_COMMIT_WHY})`;
  return `commit ${build.commit}${build.dirty ? ", with uncommitted changes to tracked files" : ""}`;
}
