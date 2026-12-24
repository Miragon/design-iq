/**
 * The release chain of this image (release.yml) and the CI that holds a merge (validate.yml),
 * plus what every workflow of the repository owes it:
 *
 * - no job gets the repository's default token: each workflow grants nothing, each job what it
 *   needs; a checkout keeps no token in .git/config unless the job pushes with it; every action
 *   is pinned to a commit; no run step expands an expression into its script; an App token asks
 *   for the permissions it needs, not all the App has.
 * - release.yml releases only a commit of main, boots the image before anything is pushed, builds
 *   without the Actions cache any job on main can write, moves `latest` only for a stable vX.Y.Z,
 *   pushes main's builds to a package of their own, so the credential of the environment edge
 *   cannot write a release, and pushes an SBOM and a signed provenance attestation with the
 *   image, which SECURITY.md verifies against the workflow and the tag that released it.
 * - validate.yml runs the tests on the Node major of the image, the published packages on the Node
 *   their engines promise, boots the image for a change that reaches it, builds designIQ local's
 *   .mcpb, opens its modelers in the MCP Inspector and runs its suite on macOS and its portable
 *   suite with the .mcpb on Windows, with the tests of the packages it runs (notations,
 *   content-core, model-engines, decisions), for a change that reaches designIQ local, and
 *   reports the check the ruleset of main requires (validate) on every pull request, after every
 *   gate.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";

import { parse } from "yaml";

import { tempDir } from "./temp-dir.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const WORKFLOWS = join(REPO, ".github/workflows");

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  "continue-on-error"?: boolean | string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Job {
  name?: string;
  "runs-on"?: string;
  if?: string;
  needs?: string | string[];
  environment?: string;
  permissions?: Record<string, string>;
  defaults?: { run?: { shell?: string } };
  steps?: Step[];
  uses?: string;
}
interface Workflow {
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

const files = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));
const text = (file: string): string => readFileSync(join(WORKFLOWS, file), "utf8");
const workflows = new Map(files.map((file) => [file, parse(text(file)) as Workflow]));
const workflow = (file: string): Workflow => workflows.get(file) ?? assert.fail(`${file} is missing`);
const steps = (job: Job | undefined): Step[] => job?.steps ?? [];
const uses = (step: Step, action: string): boolean => step.uses?.startsWith(`${action}@`) ?? false;

// ── every workflow ───────────────────────────────────────────────────────────

test("every workflow grants nothing by default and every job states its permissions", () => {
  for (const [file, { permissions, jobs }] of workflows) {
    assert.deepEqual(permissions, {}, `${file}: a top-level permissions: {}`);
    for (const [id, job] of Object.entries(jobs))
      assert.ok(job.permissions !== undefined, `${file}: job ${id} has no permissions block of its own`);
  }
});

// the one checkout that pushes with its credentials: the starter template mirror
const PUSHING_CHECKOUTS = new Set(["sync-starter.yml:starter-repo"]);

test("a checkout keeps no token in .git/config, unless its job pushes with it", () => {
  for (const [file, { jobs }] of workflows)
    for (const job of Object.values(jobs))
      for (const step of steps(job).filter((s) => uses(s, "actions/checkout"))) {
        const at = `${file}:${String(step.with?.path ?? ".")}`;
        if (PUSHING_CHECKOUTS.has(at)) assert.notEqual(step.with?.["persist-credentials"], false, at);
        else assert.equal(step.with?.["persist-credentials"], false, `${at} needs persist-credentials: false`);
      }
});

test("every action is pinned to a full commit sha with its version beside it", () => {
  for (const file of files)
    for (const [line, ref = ""] of text(file).matchAll(/^\s*(?:-\s+)?uses:\s*(\S+.*)$/gm)) {
      if (ref.startsWith("./")) continue; // a workflow of this repository, at this commit
      assert.match(ref, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*\b/, `${file}: ${line.trim()}`);
    }
});

test("no run step expands an expression into its script: values arrive as environment variables", () => {
  for (const [file, { jobs }] of workflows)
    for (const [id, job] of Object.entries(jobs))
      for (const step of steps(job))
        assert.doesNotMatch(step.run ?? "", /\$\{\{/, `${file}: ${id}: ${step.name ?? step.run}`);
});

test("an App token asks for the permissions its job needs, and its key sits behind an environment", () => {
  for (const [file, { jobs }] of workflows)
    for (const [id, job] of Object.entries(jobs))
      for (const step of steps(job).filter((s) => uses(s, "actions/create-github-app-token"))) {
        // without a permission-* input the token gets every permission of the App's installation
        const asked = Object.keys(step.with ?? {}).filter((input) => input.startsWith("permission-"));
        assert.ok(asked.includes("permission-contents"), `${file}: ${id} asks for no permission`);
        assert.ok(!asked.includes("permission-workflows"), `${file}: ${id} must not rewrite workflows`);
        assert.equal(job.environment, "release-please", `${file}: ${id} reads the App's key`);
      }
});

test("only validate.yml reports a check named validate, the one the ruleset of main requires", () => {
  const named = [...workflows].flatMap(([file, { jobs }]) =>
    Object.entries(jobs)
      .filter(([id, job]) => (job.name ?? id) === "validate")
      .map(([id]) => `${file}:${id}`),
  );
  assert.deepEqual(named, ["validate.yml:validate"]);
});

// ── a workflow step as a shell script, in a repository of our own ────────────

const scratch = tempDir("designiq-ci-workflows-");
after(() => rmSync(scratch, { recursive: true, force: true }));

// isolated from the developer's git configuration (commit signing, hooks, default branch)
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};
function git(cwd: string, ...args: string[]): string {
  const run = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}
function commit(cwd: string, changes: string[]): string {
  for (const file of changes) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), `${file} ${Math.random()}\n`);
  }
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--allow-empty", "--message", changes.join(" ") || "empty");
  return git(cwd, "rev-parse", "HEAD");
}

/** runs `step` as Actions does (bash -e), with `env`; returns its exit status, output and GITHUB_OUTPUT */
function runStep(step: Step, cwd: string, env: Record<string, string>) {
  const output = join(scratch, `output-${Math.random()}`);
  writeFileSync(output, "");
  const script = join(scratch, `step-${Math.random()}.sh`);
  writeFileSync(script, step.run ?? assert.fail(`${step.name} has no run`));
  const run = spawnSync("bash", ["-e", script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_ENV, GITHUB_OUTPUT: output, ...env },
  });
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=", 2) as [string, string]),
  );
  return { status: run.status, log: `${run.stdout}${run.stderr}`, outputs };
}

// origin: main = a ← b, and a branch side = a ← s nobody merged
let origin = "";
let clone = "";
const sha = { a: "", b: "", side: "" };

before(() => {
  origin = join(scratch, "origin.git");
  git(scratch, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  clone = join(scratch, "clone");
  git(scratch, "init", "--quiet", "--initial-branch=main", clone);
  git(clone, "remote", "add", "origin", origin);
  sha.a = commit(clone, ["README.md"]);
  git(clone, "checkout", "--quiet", "-b", "side");
  sha.side = commit(clone, ["apps/live-host/src/server.ts"]);
  git(clone, "checkout", "--quiet", "main");
  sha.b = commit(clone, ["apps/web/index.html"]);
  git(clone, "push", "--quiet", "origin", "main", "side");
  git(clone, "fetch", "--quiet", "origin");
});

// ── release.yml ───────────────────────────────────────────────────────────────

const release = workflow("release.yml");
const [imageJobId, imageJob] = Object.entries(release.jobs)[0]!;
const releaseSteps = steps(imageJob);
const indexOf = (predicate: (step: Step) => boolean, what: string): number => {
  const index = releaseSteps.findIndex(predicate);
  assert.ok(index >= 0, `release.yml has no step that ${what}`);
  return index;
};
const gate = (): Step =>
  releaseSteps.find((step) => step.id === "ref") ?? assert.fail("release.yml: no step with id ref");

test("release.yml: one job, with what pushing and attesting the image needs and nothing else", () => {
  assert.equal(Object.keys(release.jobs).length, 1, imageJobId);
  assert.deepEqual(imageJob.permissions, {
    contents: "read",
    packages: "write",
    "id-token": "write",
    attestations: "write",
    "artifact-metadata": "write",
  });
  assert.match(imageJob.environment ?? "", /'release'/);
  const checkout = releaseSteps.find((step) => uses(step, "actions/checkout"));
  assert.equal(checkout?.with?.["fetch-depth"], 0, "main's history, to find the tagged commit on it");
});

test("release.yml: the commit must be on main, the image must boot, and only then is anything pushed", () => {
  const checked = releaseSteps.indexOf(gate());
  const booted = indexOf((step) => /^scripts\/smoke-live-host-image\.sh \S+$/.test(step.run ?? ""), "boots the image");
  const loggedIn = indexOf((step) => uses(step, "docker/login-action"), "logs in to GHCR");
  const pushed = indexOf((step) => step.with?.push === true, "pushes");
  const builtToBoot = indexOf((step) => step.with?.load === true, "loads an image to boot");
  assert.ok(checked < builtToBoot && builtToBoot < booted && booted < loggedIn && loggedIn < pushed);
  const bootTag = String(releaseSteps[builtToBoot]!.with?.tags);
  assert.equal(releaseSteps[booted]!.run, `scripts/smoke-live-host-image.sh ${bootTag}`);
  assert.equal(releaseSteps[builtToBoot]!.with?.push, undefined);
  assert.equal(releaseSteps[builtToBoot]!.with?.file, releaseSteps[pushed]!.with?.file);
});

test("release.yml: no build reads or writes the Actions cache", () => {
  for (const step of releaseSteps) {
    assert.equal(step.with?.["cache-from"], undefined, step.name ?? step.uses ?? "");
    assert.equal(step.with?.["cache-to"], undefined, step.name ?? step.uses ?? "");
  }
});

test("release.yml: latest moves only when the ref step calls the release stable", () => {
  const meta = releaseSteps.find((step) => uses(step, "docker/metadata-action"));
  assert.equal(meta?.with?.flavor, "latest=false", "no latest of metadata-action's own");
  const latest = String(meta?.with?.tags)
    .split("\n")
    .filter((rule) => /value=latest\b/.test(rule));
  assert.deepEqual(latest, ["type=raw,value=latest,enable=${{ steps.ref.outputs.stable == 'true' }}"]);
});

test("release.yml: the pushed image carries an SBOM and a signed provenance attestation of its digest", () => {
  const pushed = releaseSteps.find((step) => step.with?.push === true)!;
  assert.equal(pushed.id, "push");
  assert.equal(pushed.with?.provenance, "mode=max");
  assert.match(String(pushed.with?.sbom), /^generator=[^@\s]+@sha256:[0-9a-f]{64}$/);
  const attest = releaseSteps.find((step) => uses(step, "actions/attest-build-provenance"));
  assert.deepEqual(attest?.with, {
    "subject-name": "${{ steps.ref.outputs.image }}",
    "subject-digest": "${{ steps.push.outputs.digest }}",
    "push-to-registry": true,
  });
  assert.ok(releaseSteps.indexOf(attest!) > releaseSteps.indexOf(pushed));
});

test("release.yml: the emulator and BuildKit, which run privileged in the job, are pinned by digest", () => {
  const qemu = releaseSteps.find((step) => uses(step, "docker/setup-qemu-action"));
  const buildx = releaseSteps.find((step) => uses(step, "docker/setup-buildx-action"));
  assert.match(String(qemu?.with?.image), /^[^@\s]+@sha256:[0-9a-f]{64}$/);
  assert.match(String(buildx?.with?.["driver-opts"]), /^image=[^@\s]+@sha256:[0-9a-f]{64}$/);
});

// the packages: a release in the one on-prem installs pull, main's builds in one of their own
const RELEASE_IMAGE = "ghcr.io/miragon/designiq-live-host";
const EDGE_IMAGE = "ghcr.io/miragon/designiq-live-host-edge";

test("release.yml: main's builds go to a package of their own, so the credential of edge cannot write a release", () => {
  // GHCR grants write per package, not per tag: whatever pushes :edge into the release package
  // can overwrite :latest and every :vX.Y.Z as well, and a push to main needs no second person
  assert.deepEqual(release.env, { RELEASE_IMAGE, EDGE_IMAGE });
  assert.match(
    readFileSync(join(REPO, "deploy/docker-compose.yml"), "utf8"),
    /image: ghcr\.io\/miragon\/designiq-live-host:/,
  );
  // the environment with the reviewers is the one whose run pushes the release package
  assert.equal(imageJob.environment, "${{ github.ref_type == 'tag' && 'release' || 'edge' }}");
  const meta = releaseSteps.find((step) => uses(step, "docker/metadata-action"));
  const attest = releaseSteps.find((step) => uses(step, "actions/attest-build-provenance"));
  assert.equal(meta?.with?.images, "${{ steps.ref.outputs.image }}");
  assert.equal(attest?.with?.["subject-name"], "${{ steps.ref.outputs.image }}");
  // no step names a package of its own: every push and attestation goes where the ref step says
  for (const step of releaseSteps.filter((s) => s !== gate()))
    assert.doesNotMatch(
      JSON.stringify(step.with ?? {}),
      /ghcr\.io\/|env\.(RELEASE|EDGE)_IMAGE/,
      step.name ?? step.uses ?? "",
    );
});

function releaseRef(ref: string, type: "branch" | "tag", commitSha: string) {
  return runStep(gate(), clone, {
    ...release.env,
    GITHUB_SHA: commitSha,
    GITHUB_REF_NAME: ref,
    GITHUB_REF_TYPE: type,
  });
}

test("release.yml's ref step: a push to main goes to the edge package, not as a stable release", () => {
  const run = releaseRef("main", "branch", sha.b);
  assert.equal(run.status, 0, run.log);
  assert.deepEqual(run.outputs, { image: EDGE_IMAGE, stable: "false" });
});

test("release.yml's ref step: a vX.Y.Z tag on a commit of main is a stable release of the release package", () => {
  for (const commitSha of [sha.a, sha.b]) {
    const run = releaseRef("v5.18.0", "tag", commitSha);
    assert.equal(run.status, 0, run.log);
    assert.deepEqual(run.outputs, { image: RELEASE_IMAGE, stable: "true" });
  }
});

test("release.yml's ref step: a pre-release tag is released, without latest", () => {
  for (const tag of ["v6.0.0-rc.1", "v6.0.0-beta", "v6.0"]) {
    const run = releaseRef(tag, "tag", sha.b);
    assert.equal(run.status, 0, run.log);
    assert.deepEqual(run.outputs, { image: RELEASE_IMAGE, stable: "false" }, tag);
  }
});

test("release.yml's ref step: a tag on a commit main does not contain is refused", () => {
  const run = releaseRef("v5.18.1", "tag", sha.side);
  assert.equal(run.status, 1, run.log);
  assert.match(run.log, /::error::v5\.18\.1 \([0-9a-f]+\) is not on main/);
  assert.deepEqual(run.outputs, {});
});

// ── SECURITY.md ───────────────────────────────────────────────────────────────

test("SECURITY.md verifies a release image against the workflow and the tag that released it", () => {
  // --repo alone accepts an attestation any workflow of the repository signed, on any branch
  const security = readFileSync(join(REPO, "SECURITY.md"), "utf8").replace(/ \\\n\s*/g, " ");
  const commands = security.match(/^gh attestation verify .+$/gm) ?? [];
  assert.equal(commands.length, 1, "one verify command");
  const args = commands[0]!.split(/\s+/).slice(3);
  const flag = (name: string): string | undefined => args[args.indexOf(name) + 1];
  const [image, tag] = /^oci:\/\/([^:]+):(\S+)$/.exec(args[0]!)?.slice(1) ?? [];
  assert.equal(image, RELEASE_IMAGE);
  assert.equal(tag, "vX.Y.Z");
  assert.equal(flag("--repo"), "Miragon/design-iq");
  assert.equal(flag("--signer-workflow"), "Miragon/design-iq/.github/workflows/release.yml");
  assert.ok(
    releaseSteps.some((step) => uses(step, "actions/attest-build-provenance")),
    "release.yml signs it",
  );
  assert.equal(flag("--source-ref"), `refs/tags/${tag}`);
  assert.ok(args.includes("--deny-self-hosted-runners"));
  assert.equal(imageJob["runs-on"], "ubuntu-latest", "a runner GitHub hosts");
});

// ── validate.yml ──────────────────────────────────────────────────────────────

const validate = workflow("validate.yml");
const nodeMajorOf = (job: string): number => {
  const setup = steps(validate.jobs[job]).find((step) => uses(step, "actions/setup-node"));
  return Number(setup?.with?.["node-version"]);
};

test("validate.yml runs the checks on the Node major of the image", () => {
  const dockerfile = readFileSync(join(REPO, "apps/live-host/Dockerfile"), "utf8");
  const majors = new Set([...dockerfile.matchAll(/^FROM node:(\d+)/gm)].map((m) => Number(m[1])));
  assert.deepEqual([...majors], [nodeMajorOf("checks")]);
  assert.ok(steps(validate.jobs.checks).some((step) => step.run === "pnpm test"));
});

test("validate.yml tests the published packages on the oldest Node their engines promise", () => {
  for (const pkg of ["validator", "mcp"]) {
    const manifest = JSON.parse(readFileSync(join(REPO, "packages", pkg, "package.json"), "utf8")) as {
      name: string;
      engines: { node: string };
    };
    assert.equal(manifest.engines.node, `>=${nodeMajorOf("packages-node-22")}`, manifest.name);
    assert.ok(
      steps(validate.jobs["packages-node-22"]).some((step) => step.run?.includes(`--filter ${manifest.name}`)),
      manifest.name,
    );
  }
});

test("validate.yml's validate job passes only when every gate passed, and always reports", () => {
  const job = validate.jobs.validate!;
  assert.equal(job.if, "always()");
  const gates = [job.needs].flat() as string[];
  assert.deepEqual(gates.sort(), ["checks", "image", "packages-node-22", "vscode"]);
  // a gate that waited for an advisory job would be skipped with it, and a skipped gate fails validate
  for (const gate of gates) assert.equal(validate.jobs[gate]?.needs, undefined, `${gate} waits for no other job`);
  const [step] = steps(job);
  const run = (results: string) => runStep(step!, scratch, { RESULTS: results, NEEDS: "{}" }).status;
  assert.equal(run("success success success success"), 0);
  for (const other of ["failure", "cancelled", "skipped"])
    assert.equal(run(`success ${other} success success`), 1, other);
});

test("validate.yml packages the VS Code extension and runs both of its suites in a real VS Code", () => {
  const job = validate.jobs.vscode ?? assert.fail("validate.yml has no vscode job");
  assert.deepEqual(job.permissions, { contents: "read" });
  const runs = steps(job).map((step) => step.run ?? "");
  assert.ok(
    runs.some((run) => /^pnpm --filter design-iq package --out /.test(run)),
    "the .vsix is packaged",
  );
  assert.ok(
    steps(job).some((step) => uses(step, "actions/upload-artifact") && step.with?.name === "vsix"),
    "and kept as the run's artifact",
  );
  assert.ok(runs.includes("xvfb-run -a pnpm --filter design-iq test:e2e"), "the sync suite");
  assert.ok(runs.includes("xvfb-run -a pnpm --filter design-iq test:e2e:auth"), "the sign-in suite (M37)");
});

test("release-please.yml attaches the extension to a release: the job that packages it cannot write", () => {
  const { jobs } = workflow("release-please.yml");
  const pack = jobs.vsix ?? assert.fail("release-please.yml has no vsix job");
  const attach = jobs["vsix-release"] ?? assert.fail("release-please.yml has no vsix-release job");
  assert.equal(pack.if, "${{ needs.release-please.outputs.released == 'true' }}");
  assert.deepEqual(pack.permissions, { contents: "read" });
  const checkout = steps(pack).find((step) => uses(step, "actions/checkout"));
  assert.equal(checkout?.with?.ref, "${{ needs.release-please.outputs.tag }}", "the tag release-please cut");
  assert.ok(!steps(pack).some((step) => uses(step, "actions/setup-node") && step.with?.cache), "no Actions cache");
  assert.deepEqual(attach.permissions, { contents: "write" });
  assert.deepEqual([attach.needs].flat().sort(), ["release-please", "vsix"]);
  // the job that holds a write token runs none of the repository's code: no checkout, no install
  for (const step of steps(attach)) {
    assert.ok(!uses(step, "actions/checkout"), "no checkout where the token writes");
    assert.doesNotMatch(step.run ?? "", /\bpnpm\b|\bnode\b/);
  }
  assert.ok(steps(attach).some((step) => /^gh release upload "\$TAG" /.test(step.run ?? "")));
});

// the desktop extension's file, as Claude Desktop calls the extension (Miragon Design): the name
// apps/local's build writes and the users' page links (apps/local/test/names.test.ts)
const MCPB_FILE = "miragon-design.mcpb";

test("the workflows build, keep, check, attach and attest the .mcpb as miragon-design.mcpb, with its .sha256", () => {
  for (const file of ["validate.yml", "release-please.yml"]) {
    assert.deepEqual([...new Set(text(file).match(/[\w-]+\.mcpb\b/g))], [MCPB_FILE], `${file}: no other .mcpb file`);
  }
  const built = `apps/local/dist/${MCPB_FILE}\napps/local/dist/${MCPB_FILE}.sha256\n`;
  for (const [file, id] of [
    ["validate.yml", "local-mcpb"],
    ["release-please.yml", "mcpb"],
  ] as const) {
    const all = steps(workflow(file).jobs[id]);
    const build = all.find((step) => step.run?.includes("build:mcpb")) ?? assert.fail(`${file}: ${id} builds none`);
    assert.equal(build.run!.match(new RegExp(`cat apps/local/dist/${MCPB_FILE}\\.sha256`, "g"))?.length, 2, file);
    const kept = all.find((step) => uses(step, "actions/upload-artifact"));
    assert.equal(kept?.with?.path, built, `${file}: ${id} keeps the .mcpb and its .sha256`);
  }
  const attach = steps(workflow("release-please.yml").jobs["mcpb-release"]);
  assert.ok(
    attach.some((step) => step.run === `sha256sum -c ${MCPB_FILE}.sha256`),
    "the .sha256 names the file",
  );
  assert.ok(
    attach.some((step) => step.run?.startsWith(`gh release upload "$TAG" mcpb/${MCPB_FILE} mcpb/${MCPB_FILE}.sha256 `)),
    "both attached under the names the users' page links",
  );
  const attest = attach.find((step) => uses(step, "actions/attest-build-provenance"));
  assert.equal(attest?.with?.["subject-path"], `mcpb/${MCPB_FILE}`);
});

test("validate.yml boots the image release.yml builds, with the script release.yml boots it with", () => {
  const imageSteps = steps(validate.jobs.image);
  const build = imageSteps.find((step) => step.run?.startsWith("docker build "));
  assert.match(build?.run ?? "", /--file apps\/live-host\/Dockerfile --tag (\S+) \.$/);
  const tag = /--tag (\S+)/.exec(build!.run!)![1];
  assert.ok(imageSteps.some((step) => step.run === `scripts/smoke-live-host-image.sh ${tag}`));
  for (const step of [build, imageSteps.find((s) => s.run?.startsWith("scripts/smoke"))])
    assert.equal(step?.if, "steps.reach.outputs.run == 'true'");
});

const reach = (): Step =>
  steps(validate.jobs.image).find((step) => step.id === "reach") ?? assert.fail("validate.yml: no step with id reach");

function reaches(changes: string[], event = "pull_request"): string | undefined {
  git(clone, "checkout", "--quiet", "--detach", sha.b);
  commit(clone, changes);
  const run = runStep(reach(), clone, { BASE_SHA: sha.b, GITHUB_EVENT_NAME: event });
  assert.equal(run.status, 0, run.log);
  return run.outputs.run;
}

test("validate.yml boots the image for a pull request that changes what goes into it", () => {
  for (const change of [
    "apps/live-host/src/server.ts",
    "apps/web/src/main.tsx",
    "packages/notations/index.ts",
    "pnpm-lock.yaml",
    "package.json",
    ".npmrc",
    "patches/x.patch",
    ".dockerignore",
    "apps/live-host/Dockerfile",
    "apps/vscode/package.json",
    "scripts/smoke-live-host-image.sh",
    ".github/workflows/validate.yml",
    "packages/notations/templates/new.md",
  ])
    assert.equal(reaches(["docs/index.md", change]), "true", change);
});

test("validate.yml does not build the image for a change no stage of it takes", () => {
  assert.equal(
    reaches([
      "docs/on-prem/README.md",
      "process-documentation/processes/x.bpmn",
      "deploy/docker-compose.yml",
      "apps/beluga/src/main.ts",
      "apps/vscode/src/extension.ts",
      ".github/workflows/docs.yml",
      "README.md",
      "CHANGELOG.md",
    ]),
    "false",
  );
});

test("validate.yml boots the image for a pull request that moves a file out of it", () => {
  // git diff names a rename by its new path alone, and docs/ reaches no image
  git(clone, "checkout", "--quiet", "--detach", sha.b);
  mkdirSync(join(clone, "docs"), { recursive: true });
  git(clone, "mv", "apps/web/index.html", "docs/index.html");
  commit(clone, []);
  const run = runStep(reach(), clone, { BASE_SHA: sha.b, GITHUB_EVENT_NAME: "pull_request" });
  assert.equal(run.status, 0, run.log);
  assert.equal(run.outputs.run, "true", run.log);
});

test("validate.yml leaves a push to release.yml, which boots main's image before pushing it", () => {
  assert.equal(reaches(["apps/live-host/src/server.ts"], "push"), "false");
});

// designIQ local (apps/local): the .mcpb build with its smoke test, that .mcpb's modelers in the MCP
// Inspector, its suite on macOS, and its portable suite with the .mcpb on Windows
const LOCAL_JOBS = ["local-mcpb", "local-widget", "local-macos", "local-windows"] as const;
/** the condition of a step behind the reach gate */
const REACHED = "steps.reach.outputs.run == 'true'";
const localReach = (job: string): Step =>
  steps(validate.jobs[job]).find((step) => step.id === "reach") ??
  assert.fail(`validate.yml: ${job} has no reach step`);

function reachesLocal(job: string, changes: string[], event = "pull_request"): string | undefined {
  git(clone, "checkout", "--quiet", "--detach", sha.b);
  commit(clone, changes);
  const run = runStep(localReach(job), clone, { BASE_SHA: sha.b, GITHUB_EVENT_NAME: event });
  assert.equal(run.status, 0, run.log);
  return run.outputs.run;
}

test("validate.yml gates designIQ local's four jobs with one script, and every later step on it", () => {
  for (const job of LOCAL_JOBS)
    assert.equal(localReach(job).run, localReach("local-mcpb").run, `${job}: the same gate`);
  for (const job of LOCAL_JOBS) {
    const all = steps(validate.jobs[job]);
    const after = all.slice(all.indexOf(localReach(job)) + 1);
    assert.ok(after.length > 0, job);
    // an upload may keep what a failure left; anything else behind failure() would never run in a green job
    for (const step of after)
      assert.equal(
        uses(step, "actions/upload-artifact") ? step.if?.replace(/^failure\(\) && /, "") : step.if,
        REACHED,
        `${job}: ${step.name ?? step.uses ?? step.run}`,
      );
  }
});

/** holds that `id` waits for the .mcpb local-mcpb built and has it where the tests look for it, before `check` runs */
function takesTheMcpb(id: string, check: Step | undefined): void {
  const job = validate.jobs[id];
  assert.deepEqual([job?.needs].flat(), ["local-mcpb"], "it waits for the .mcpb");
  const upload = steps(validate.jobs["local-mcpb"]).find((step) => uses(step, "actions/upload-artifact"));
  assert.equal(upload?.if, REACHED, "local-mcpb uploads it when it is green");
  const download = steps(job).find((step) => uses(step, "actions/download-artifact"));
  assert.equal(download?.with?.name, upload?.with?.name, "the artifact local-mcpb uploads");
  assert.equal(download?.with?.path, "apps/local/dist", "where the tests look for it");
  assert.equal(check?.env?.DESIGNIQ_SMOKE_REQUIRED, "1", "the check of it runs, never skips");
  assert.ok(steps(job).indexOf(download!) < steps(job).indexOf(check!), "the .mcpb is there before the check");
}

test("validate.yml opens the modelers of the .mcpb local-mcpb built in the MCP Inspector, in a job of its own, advisory", () => {
  const job = validate.jobs["local-widget"] ?? assert.fail("validate.yml has no local-widget job");
  assert.ok(!([validate.jobs.validate?.needs].flat() as string[]).includes("local-widget"), "advisory (D13)");
  // local-windows waits for the .mcpb alone: a red modeler or a failed download of Chromium must not skip it
  for (const other of LOCAL_JOBS)
    assert.ok(!([validate.jobs[other]?.needs].flat() as string[]).includes("local-widget"), other);
  const all = steps(job);
  const check = all.find((step) => step.run?.includes("test/inspector-widget.test.ts"));
  takesTheMcpb("local-widget", check);
  assert.equal(check!["continue-on-error"], undefined, "a failure fails the job");
  // the browser of the Playwright the check runs, which each package pins for itself
  const browser = all.find((step) => step.run?.includes("playwright install"));
  assert.match(browser?.run ?? "", /^pnpm --filter @miragon\/design-iq-local exec playwright install .*\bchromium$/);
  assert.ok(all.indexOf(browser!) < all.indexOf(check!), "the browser is there before the check");
  const pictures = all.at(-1)!;
  assert.ok(uses(pictures, "actions/upload-artifact"), "the last step keeps the pictures");
  assert.equal(pictures.if, `failure() && ${REACHED}`, "of a failure");
  assert.equal(pictures.with?.path, "apps/local/dist/inspector", "where the check leaves them");
});

test("validate.yml runs designIQ local's portable suite on windows-latest with the .mcpb local-mcpb built, advisory", () => {
  const job = validate.jobs["local-windows"] ?? assert.fail("validate.yml has no local-windows job");
  assert.equal(job["runs-on"], "windows-latest");
  assert.equal(job.defaults?.run?.shell, "bash", "the reach gate's shell, on every run step");
  assert.ok(!([validate.jobs.validate?.needs].flat() as string[]).includes("local-windows"), "advisory (D13)");
  const all = steps(job);
  const checkout = all.findIndex((step) => uses(step, "actions/checkout"));
  assert.ok(
    all.slice(0, checkout).some((step) => step.run === "git config --global core.autocrlf false"),
    "the checkout keeps the bytes as committed",
  );
  const node = all.find((step) => uses(step, "actions/setup-node"));
  assert.equal(String(node?.with?.["node-version"]), "24");
  assert.ok(
    all.some((step) => step.run === 'pnpm install --frozen-lockfile --filter "@miragon/design-iq-local..."'),
    "designIQ local and its workspace dependencies only",
  );
  takesTheMcpb(
    "local-windows",
    all.find((step) => step.run?.includes("test:portable")),
  );
  for (const pkg of ["@designiq/notations", "@designiq/content-core", "@designiq/model-engines"])
    assert.ok(
      all.some((step) => step.run?.includes(`pnpm --filter ${pkg} test`)),
      pkg,
    );
});

test("validate.yml's local-windows runs the notations', content-core's, model-engines' and decisions' tests, each by its command", () => {
  const all = steps(validate.jobs["local-windows"]);
  const packages = all.filter((step) => step.run?.includes("pnpm --filter @designiq/"));
  assert.equal(packages.length, 1, "one step runs the packages' tests");
  const [step] = packages;
  const commands = step!
    .run!.split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  // the engines designIQ local runs, and the decision tests, since a DMN edit runs a decision's stored cases
  assert.deepEqual(commands, [
    "pnpm --filter @designiq/notations test",
    "pnpm --filter @designiq/content-core test",
    "pnpm --filter @designiq/model-engines test",
    "pnpm --filter @designiq/decisions test",
  ]);
  assert.equal(step!.if, "steps.reach.outputs.run == 'true'", "behind the reach gate");
  // every command's failure fails the step: the job's bash (-eo pipefail), and nothing that lets a failure pass
  assert.equal(step!.shell, undefined, "the job's shell, so a failing command stops the step");
  assert.equal(step!["continue-on-error"], undefined, "a failing command fails the job");
});

test("validate.yml builds the .mcpb and runs designIQ local's suite on macOS for a change that reaches either", () => {
  for (const change of [
    "apps/local/src/server.ts",
    "apps/web/src/mcp-app/main.ts",
    // the widgets import the web app's shared browser modules (keys.ts, engines/*.ts)
    "apps/web/src/lib/chrome-keys.ts",
    "apps/web/src/lib/canvas-theme.ts",
    // the smoke test and the suite run on a copy of the example content
    "process-documentation/processes/order-to-cash.bpmn",
    "process-documentation/processes/credit-limit-check.tests.yaml",
    // a dependency of apps/local, and a package nobody has listed anywhere yet
    "packages/http-kit/src/index.ts",
    "packages/someday/index.ts",
    "apps/web/public/favicon.svg",
    "pnpm-lock.yaml",
    "package.json",
    "pnpm-workspace.yaml",
    ".npmrc",
    "patches/x.patch",
    ".github/workflows/validate.yml",
  ])
    for (const job of LOCAL_JOBS)
      assert.equal(reachesLocal(job, ["docs/index.md", change]), "true", `${job}: ${change}`);
});

test("validate.yml skips them for a change that reaches neither the .mcpb nor designIQ local's suite", () => {
  for (const job of LOCAL_JOBS)
    assert.equal(
      reachesLocal(job, [
        "docs/designiq-local.md",
        "deploy/docker-compose.yml",
        "apps/live-host/src/server.ts",
        "apps/vscode/src/extension.ts",
        "apps/beluga/src/main.ts",
        ".github/workflows/release-please.yml",
        "README.md",
        "CHANGELOG.md",
      ]),
      "false",
      job,
    );
});

test("validate.yml runs them for a pull request that moves a file into a folder the gate passes over", () => {
  // git diff names a rename by its new path alone, and docs/ reaches neither
  git(clone, "checkout", "--quiet", "--detach", sha.b);
  mkdirSync(join(clone, "docs"), { recursive: true });
  git(clone, "mv", "apps/web/index.html", "docs/index.html");
  commit(clone, []);
  for (const job of LOCAL_JOBS) {
    const run = runStep(localReach(job), clone, { BASE_SHA: sha.b, GITHUB_EVENT_NAME: "pull_request" });
    assert.equal(run.status, 0, run.log);
    assert.equal(run.outputs.run, "true", `${job}: ${run.log}`);
  }
});

test("what local-mcpb's gate leaves out, nothing it builds depends on: no other workspace package names one", () => {
  // the folders the gate passes over that hold workspace packages, by those packages' names
  const left = ["apps/live-host", "apps/vscode", "apps/beluga", "docs"].map(
    (dir) => (JSON.parse(readFileSync(join(REPO, dir, "package.json"), "utf8")) as { name: string }).name,
  );
  const manifests = ["apps", "packages"]
    .flatMap((top) => readdirSync(join(REPO, top)).map((dir) => join(REPO, top, dir, "package.json")))
    .filter((file) => existsSync(file) && !/\/apps\/(live-host|vscode|beluga)\//.test(file));
  assert.ok(
    manifests.some((file) => file.endsWith("apps/local/package.json")),
    "apps/local is read",
  );
  for (const file of manifests) {
    const pkg = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, string> | undefined>;
    const named = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
      Object.keys(pkg[field] ?? {}),
    );
    for (const name of left) assert.ok(!named.includes(name), `${file} depends on ${name}, which the gate leaves out`);
  }
});

// the smoke runs on Node 20, the .mcpb manifest's floor, in validate.yml and in the release
const NODE20_JOBS = [
  ["validate.yml", "local-mcpb"],
  ["release-please.yml", "mcpb"],
] as const;

/** a folder with a stand-in `node` that prints `version` and records that it ran */
function standInNode(version: string): { bin: string; ran: string } {
  const bin = mkdtempSync(join(scratch, "node-"));
  const ran = join(bin, "ran");
  writeFileSync(join(bin, "node"), `#!/usr/bin/env bash\necho "$@" >> "${ran}"\necho ${version}\n`);
  chmodSync(join(bin, "node"), 0o755);
  return { bin, ran };
}

test("the Node 20 smoke runs remember a Node 20, and refuse to start without one", () => {
  for (const [file, id] of NODE20_JOBS) {
    const all = steps(workflow(file).jobs[id]);
    const remember =
      all.find((step) => step.name === "Remember Node 20 for the smoke test") ?? assert.fail(`${file}: ${id}`);
    const smoke =
      all.find((step) => /DESIGNIQ_SMOKE_NODE=/.test(step.run ?? "")) ?? assert.fail(`${file}: ${id}: no smoke run`);
    const at = `${file}: ${id}`;
    for (const [version, remembered] of [
      ["v20.19.5", true],
      ["v24.11.1", false],
      ["v22.21.0", false],
    ] as const) {
      const { bin } = standInNode(version);
      const githubEnv = join(bin, "github-env");
      writeFileSync(githubEnv, "");
      const run = runStep(remember, scratch, { PATH: `${bin}${delimiter}${process.env.PATH}`, GITHUB_ENV: githubEnv });
      if (remembered) {
        assert.equal(run.status, 0, `${at}: ${version}: ${run.log}`);
        assert.equal(readFileSync(githubEnv, "utf8"), `NODE20=${join(bin, "node")}\n`, `${at}: ${version}`);
      } else {
        assert.notEqual(run.status, 0, `${at}: a setup that left ${version} on the PATH fails`);
        assert.equal(readFileSync(githubEnv, "utf8"), "", `${at}: ${version} is not remembered`);
      }
    }
    // without NODE20 the smoke run fails, instead of running the bundle on the PATH's Node 24
    const { bin, ran } = standInNode("v24.11.1");
    const path = `${bin}${delimiter}${process.env.PATH}`;
    // unset (when this process has none to pass on) and empty
    const without: Array<Record<string, string>> = [{ NODE20: "" }, ...(process.env.NODE20 === undefined ? [{}] : [])];
    for (const missing of without) {
      const run = runStep(smoke, scratch, { PATH: path, ...missing });
      assert.notEqual(run.status, 0, `${at}: the smoke run starts without NODE20 (${JSON.stringify(missing)})`);
    }
    assert.ok(!existsSync(ran), `${at}: no node ran without NODE20`);
    assert.equal(runStep(smoke, scratch, { PATH: path, NODE20: "/opt/node20/bin/node" }).status, 0, at);
  }
});

// ── scripts/smoke-live-host-image.sh ──────────────────────────────────────────

test("the boot smoke shows the log of a container that stopped before Docker published its port", () => {
  // a stand-in docker whose container died at once: it has no port, and its log says why
  const bin = mkdtempSync(join(scratch, "docker-"));
  writeFileSync(
    join(bin, "docker"),
    [
      "#!/usr/bin/env bash",
      'case "$1" in',
      "  run) echo 0123abcd ;;",
      `  port) echo "no public port '8080/tcp' published for $2" >&2; exit 1 ;;`,
      "  logs) echo 'Error [ERR_MODULE_NOT_FOUND]: Cannot find package' ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "docker"), 0o755);
  const run = spawnSync("bash", [join(REPO, "scripts/smoke-live-host-image.sh"), "designiq-live-host:smoke"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
  });
  assert.equal(run.status, 1, `${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /^::error::boot smoke of designiq-live-host:smoke: the container stopped before/m);
  assert.match(run.stdout, /ERR_MODULE_NOT_FOUND/);
});
