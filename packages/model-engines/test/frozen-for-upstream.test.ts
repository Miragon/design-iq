/**
 * The frozen-for-upstream test (ADR 0011, "Keeping the copies from drifting"):
 * from the day a pull request of Miragon/modeler-suite opens that copies files
 * of designIQ, until designIQ swaps them for the suite's package, those files
 * stay as they were when it copied them, so the copy and its original cannot
 * drift apart. Each entry of FROZEN names that pull request, the designIQ commit
 * it copies from and the files or folders it copies (repo-relative), and its
 * digests sit in test/fixtures/frozen/modeler-suite-<n>.sha256, in the format of
 * sha256sum, so `sha256sum -c` checks them from the repository's root. A file
 * changed, added under a root or removed fails with "fix it in modeler-suite": a
 * fix that cannot wait lands in both repositories the same day, linked, and
 * DESIGNIQ_FROZEN=write refreshes the digests in the same pull request. An entry
 * is added by a small designIQ pull request on the day the suite's pull request
 * opens, and the swap's pull request removes it. The digests are of the bytes
 * as committed, with LF line ends, like the engine goldens (CI checks out with
 * core.autocrlf false). The self-test below shows the check works on a tree of
 * its own, whatever the list holds.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** a suite pull request that copies designIQ's files, the commit it copies from and what it copies */
type Frozen = {
  upstream: `Miragon/modeler-suite#${number}`;
  /** the designIQ commit the suite's pull request copies from, its full hash */
  from: string;
  /** the files and folders it copies, repo-relative */
  roots: readonly string[];
};

const FROZEN: readonly Frozen[] = [
  {
    // @miragon/team-topologies-schema-model/interactions, the ends of a Team Topology's interactions (ADR 0011, S1)
    upstream: "Miragon/modeler-suite#817",
    from: "e9e2f7173a77906de09f91fada9cba0ac4161147",
    roots: ["packages/notations/team-topology.ts"],
  },
  {
    // @miragon/team-topologies-operations, Team Topology's engine and reading (ADR 0011, S1)
    upstream: "Miragon/modeler-suite#818",
    from: "b7da05eb37ec419fe8c0497707ee6a5db84b89b7",
    roots: [
      "packages/model-engines/src/team-topology",
      "packages/model-engines/test/engine-team-topology-fixtures.ts",
      "packages/model-engines/test/engine-team-topology-grouping.test.ts",
      "packages/model-engines/test/engine-team-topology-held.test.ts",
      "packages/model-engines/test/engine-team-topology-inputs.ts",
      "packages/model-engines/test/engine-team-topology-layout.test.ts",
      "packages/model-engines/test/engine-team-topology-place-fixtures.ts",
      "packages/model-engines/test/engine-team-topology-place.test.ts",
      "packages/model-engines/test/engine-team-topology.test.ts",
      "packages/model-engines/test/fixtures/engine-held/team-topology",
      "packages/model-engines/test/fixtures/engine-in/team-topology",
      "packages/model-engines/test/fixtures/engine-out/team-topology",
      "packages/notations/reading/team-topology",
      "packages/notations/test/fixtures/reading-out/team-topology",
      "packages/notations/test/fixtures/sample.tt",
      "packages/notations/test/fixtures/team-topology.corridor.tt",
      "packages/notations/test/reading-team-topology-inputs.ts",
      "packages/notations/test/reading-team-topology.test.ts",
    ],
  },
];

/** the repository's root */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/** the digests' folder, repo-relative */
const DIGESTS = "packages/model-engines/test/fixtures/frozen";

/** what the test reads of a tree of files: the repository, or a tree in memory for the self-test */
type Tree = {
  /** the files at or below a repo-relative root, sorted; none when the root is not there */
  filesBelow(root: string): string[];
  read(path: string): Buffer;
};

const REPOSITORY: Tree = {
  filesBelow(root) {
    const out: string[] = [];
    const walk = (path: string): void => {
      if (statSync(join(REPO, path)).isFile()) out.push(path);
      else for (const name of readdirSync(join(REPO, path))) if (name !== "node_modules") walk(`${path}/${name}`);
    };
    if (existsSync(join(REPO, root))) walk(root);
    return out.sort();
  },
  read: (path) => readFileSync(join(REPO, path)),
};

const UPSTREAM = /^Miragon\/modeler-suite#([1-9]\d*)$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** an entry's digest file, by the number of its pull request */
const digestFileOf = (entry: Frozen): string => `modeler-suite-${UPSTREAM.exec(entry.upstream)?.[1]}.sha256`;

/** the digest of every file at or below the roots, by its path */
function snapshot(roots: readonly string[], tree: Tree): Map<string, string> {
  const out = new Map<string, string>();
  for (const root of roots)
    for (const path of tree.filesBelow(root)) out.set(path, createHash("sha256").update(tree.read(path)).digest("hex"));
  return out;
}

/** a snapshot in the format of sha256sum, by path */
const digestsOf = (snap: ReadonlyMap<string, string>): string =>
  [...snap]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, digest]) => `${digest}  ${path}\n`)
    .join("");

/** a digest file's lines, by path */
const parsed = (digests: string): Map<string, string> =>
  new Map(
    digests
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [, digest, path] = /^([0-9a-f]{64}) {2}(.+)$/.exec(line) ?? [];
        return [path ?? line, digest ?? ""];
      }),
  );

/** what changed between two snapshots: each path with what happened to it */
function drift(expected: ReadonlyMap<string, string>, actual: ReadonlyMap<string, string>): string[] {
  const paths = [...new Set([...expected.keys(), ...actual.keys()])].sort();
  return paths.flatMap((path) => {
    const was = expected.get(path);
    const is = actual.get(path);
    if (was === is) return [];
    return [`${path} ${was === undefined ? "was added" : is === undefined ? "was removed" : "changed"}`];
  });
}

/** an entry's drift on a tree against its digest file's text, in the words of the failure */
const frozenDrift = (entry: Frozen, tree: Tree, digests: string): string[] =>
  drift(parsed(digests), snapshot(entry.roots, tree)).map(
    (what) =>
      `${what} while ${entry.upstream} copies it (from ${entry.from}): fix it in modeler-suite, land it here the ` +
      "same day, linked, and refresh with DESIGNIQ_FROZEN=write",
  );

/** what is wrong with the list itself, given the digest files there are */
function listProblems(frozen: readonly Frozen[], tree: Tree, digestFiles: readonly string[]): string[] {
  const problems: string[] = [];
  for (const entry of frozen) {
    if (!UPSTREAM.test(entry.upstream)) problems.push(`${entry.upstream}: not of the form Miragon/modeler-suite#<n>`);
    else if (!digestFiles.includes(digestFileOf(entry)))
      problems.push(`${entry.upstream}: no ${DIGESTS}/${digestFileOf(entry)} (DESIGNIQ_FROZEN=write writes it)`);
    if (!COMMIT.test(entry.from)) problems.push(`${entry.upstream}: from is not a commit's full hash: ${entry.from}`);
    if (entry.roots.length === 0) problems.push(`${entry.upstream}: copies nothing`);
    for (const root of entry.roots)
      if (tree.filesBelow(root).length === 0) problems.push(`${entry.upstream}: ${root} holds no file`);
  }
  const named = new Set(frozen.map(digestFileOf));
  for (const file of digestFiles)
    if (!named.has(file)) problems.push(`${DIGESTS}/${file}: no entry of FROZEN names it; the swap removes both`);
  return problems.sort();
}

const digestFilesIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

if (process.env.DESIGNIQ_FROZEN === "write") {
  for (const entry of FROZEN) {
    mkdirSync(join(REPO, DIGESTS), { recursive: true });
    writeFileSync(join(REPO, DIGESTS, digestFileOf(entry)), digestsOf(snapshot(entry.roots, REPOSITORY)));
  }
}

test("each entry names a suite pull request, a commit and roots that are there, with its digest file, no other", () => {
  assert.deepEqual(listProblems(FROZEN, REPOSITORY, digestFilesIn(join(REPO, DIGESTS))), []);
});

for (const entry of FROZEN) {
  test(`${entry.upstream}: what it copies is as it was at ${entry.from}`, () => {
    const file = join(REPO, DIGESTS, digestFileOf(entry));
    assert.ok(existsSync(file), `no ${DIGESTS}/${digestFileOf(entry)} (DESIGNIQ_FROZEN=write writes it)`);
    assert.deepEqual(frozenDrift(entry, REPOSITORY, readFileSync(file, "utf8")), []);
  });
}

/** a tree in memory: its files by repo-relative path */
const memoryTree = (files: Readonly<Record<string, string>>): Tree => ({
  filesBelow: (root) =>
    Object.keys(files)
      .filter((path) => path === root || path.startsWith(`${root}/`))
      .sort(),
  read: (path) => Buffer.from(files[path]!, "utf8"),
});

test("the freeze finds what it looks for: a changed byte, a new file, a removed file, CRLF; a refresh clears it", () => {
  const entry: Frozen = {
    upstream: "Miragon/modeler-suite#1",
    from: "0123456789abcdef0123456789abcdef01234567",
    roots: ["packages/x/src/kit", "packages/x/test/kit-toy.ts"],
  };
  const before: Record<string, string> = {
    "packages/x/src/kit/a.ts": "a\n",
    "packages/x/src/kit/deep/b.ts": "b\n",
    "packages/x/test/kit-toy.ts": "toy\n",
    "packages/x/src/engine.ts": "outside the roots\n",
  };
  const digests = digestsOf(snapshot(entry.roots, memoryTree(before)));
  assert.equal(digests.split("\n").length, 4, "one line per file at or below a root, and a final newline");
  assert.match(digests, /^[0-9a-f]{64} {2}packages\/x\/src\/kit\/a\.ts\n/, "the format of sha256sum");
  assert.deepEqual(frozenDrift(entry, memoryTree(before), digests), [], "nothing changed");
  const outside = { ...before, "packages/x/src/engine.ts": "changed\n" };
  assert.deepEqual(frozenDrift(entry, memoryTree(outside), digests), [], "a file outside the roots changed");

  const removed = Object.fromEntries(
    Object.entries(before).filter(([path]) => path !== "packages/x/src/kit/deep/b.ts"),
  );
  const cases: [what: string, files: Record<string, string>, drift: string][] = [
    ["a changed byte", { ...before, "packages/x/src/kit/a.ts": "A\n" }, "packages/x/src/kit/a.ts changed"],
    ["a new file", { ...before, "packages/x/src/kit/c.ts": "c\n" }, "packages/x/src/kit/c.ts was added"],
    ["a removed file", removed, "packages/x/src/kit/deep/b.ts was removed"],
    ["CRLF", { ...before, "packages/x/test/kit-toy.ts": "toy\r\n" }, "packages/x/test/kit-toy.ts changed"],
  ];
  for (const [what, files, line] of cases) {
    assert.deepEqual(
      frozenDrift(entry, memoryTree(files), digests),
      [
        `${line} while Miragon/modeler-suite#1 copies it (from 0123456789abcdef0123456789abcdef01234567): fix it ` +
          "in modeler-suite, land it here the same day, linked, and refresh with DESIGNIQ_FROZEN=write",
      ],
      what,
    );
    const refreshed = digestsOf(snapshot(entry.roots, memoryTree(files)));
    assert.deepEqual(frozenDrift(entry, memoryTree(files), refreshed), [], `${what}: DESIGNIQ_FROZEN=write's digests`);
  }

  const tree = memoryTree(before);
  assert.deepEqual(listProblems([entry], tree, ["modeler-suite-1.sha256"]), [], "a well-formed entry");
  assert.deepEqual(
    listProblems(
      [
        { upstream: "Miragon/modeler-suite#01" as Frozen["upstream"], from: "abc", roots: ["packages/x/src/gone"] },
        { ...entry, roots: [] },
      ],
      tree,
      ["modeler-suite-1.sha256", "modeler-suite-2.sha256"],
    ),
    [
      "Miragon/modeler-suite#01: from is not a commit's full hash: abc",
      "Miragon/modeler-suite#01: not of the form Miragon/modeler-suite#<n>",
      "Miragon/modeler-suite#01: packages/x/src/gone holds no file",
      "Miragon/modeler-suite#1: copies nothing",
      "packages/model-engines/test/fixtures/frozen/modeler-suite-2.sha256: no entry of FROZEN names it; the swap " +
        "removes both",
    ],
    "a bad upstream, a short commit, a root that is not there, no roots, a stray digest file",
  );
});
