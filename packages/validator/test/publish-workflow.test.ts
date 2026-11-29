/**
 * publish-npm.yml publishes @miragon/design-iq-validator and @miragon/design-iq-mcp, which the
 * content repo's skills run through npx on every user's machine. Whoever holds the OIDC token npm
 * trusts can publish them, so no code of the repository or of its dependencies may run where that
 * token can be minted: the build job installs, builds, checks and packs without it, and the publish
 * job takes the packed tarball and runs nothing else. Nothing a cache holds reaches either job, and
 * a branch publishes nothing.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { after, test } from "node:test";

import { parse } from "yaml";

const REPO = resolve(import.meta.dirname, "../../..");

interface Step {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Job {
  if?: string;
  needs?: string | string[];
  environment?: string;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  steps?: Step[];
  uses?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const read = (name: string): Workflow => parse(readFileSync(join(REPO, ".github/workflows", name), "utf8")) as Workflow;
const publishNpm = read("publish-npm.yml");
const build = publishNpm.jobs.build!;
const publish = publishNpm.jobs.publish!;

const scratch = mkdtempSync(join(tmpdir(), "designiq-publish-workflow-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("publish-npm.yml grants nothing by default, and only the publish job can mint an OIDC token", () => {
  assert.deepEqual(publishNpm.permissions, {});
  assert.deepEqual(build.permissions, { contents: "read" });
  assert.deepEqual(publish.permissions, { "id-token": "write" });
  assert.equal(
    publish.environment,
    "npm",
    "the environment whose rules (and npm's trusted publisher) hold the publish",
  );
  assert.deepEqual([publish.needs].flat(), ["build"]);
});

test("the publish job runs no code of the repository: no checkout, no install, no build, only npm publish", () => {
  const steps = publish.steps ?? [];
  const actions = steps.flatMap((step) => (step.uses ? [step.uses.replace(/@.*/, "")] : []));
  assert.deepEqual(actions, ["actions/download-artifact", "actions/setup-node"]);
  const runs = steps.flatMap((step) => (step.run ? [step.run] : []));
  assert.equal(runs.length, 1, "one run step: the publish");
  assert.doesNotMatch(runs[0]!, /\bpnpm\b|\bnpm (ci|install|run|exec)\b|\bnode\b|\bnpx\b/);
  assert.match(runs[0]!, /npm publish \.\/package\/\*\.tgz --access public --provenance/);
});

test("the build job checks out without keeping the token, builds without a cache, and refuses a branch", () => {
  const steps = build.steps ?? [];
  const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkout?.with?.["persist-credentials"], false);
  for (const setup of [...steps, ...(publish.steps ?? [])].filter((s) => s.uses?.startsWith("actions/setup-node@")))
    assert.equal(setup.with?.cache, undefined, "any job on main can write the Actions cache");
  const guard = steps.findIndex((step) => step.if === "github.ref != 'refs/heads/main'");
  assert.ok(guard >= 0, "a step that fails off main");
  assert.match(steps[guard]!.run ?? "", /exit 1/);
  assert.ok(guard < steps.indexOf(checkout!), "before anything is checked out");
});

test("the tarball travels under the package's own name: release-please publishes both packages in one run", () => {
  const upload = build.steps?.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
  const download = publish.steps?.find((step) => step.uses?.startsWith("actions/download-artifact@"));
  assert.equal(upload?.with?.name, "npm-${{ inputs.package }}");
  assert.equal(download?.with?.name, upload?.with?.name);
  assert.equal(upload?.with?.["if-no-files-found"], "error");
});

test("the tarball outlives the wait for the reviewers of the environment npm (30 days at most)", () => {
  // an approval after the artifact expired fails the download, and a re-run of the publish job
  // takes the same expired artifact; without retention-days the repository's default holds
  const upload = build.steps?.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
  const days = upload?.with?.["retention-days"];
  if (days !== undefined) assert.ok(Number(days) > 30, `retention-days: ${String(days)}`);
});

test("no run step expands an input or an output into its script (they arrive as environment variables)", () => {
  for (const job of [build, publish])
    for (const step of job.steps ?? []) assert.doesNotMatch(step.run ?? "", /\$\{\{/, step.name ?? step.run ?? "");
});

test("release-please grants the publish jobs what publish-npm.yml needs, nothing more", () => {
  const callers = Object.values(read("release-please.yml").jobs).filter((job) =>
    job.uses?.endsWith("/publish-npm.yml"),
  );
  assert.deepEqual(callers.map((job) => job.with?.package).sort(), ["mcp", "validator"]);
  for (const caller of callers) assert.deepEqual(caller.permissions, { contents: "read", "id-token": "write" });
});

test("the starter is mirrored once npm has the validator it runs, never from main ahead of it", () => {
  // its CLAUDE.md, README and skills run `npx @miragon/design-iq-validator@5` with this release's
  // flags: mirrored on a push to main, a flag main documents before npm has it fails every run
  const sync = read("sync-starter.yml");
  assert.deepEqual(Object.keys(sync.on ?? {}).sort(), ["workflow_call", "workflow_dispatch"], "no push mirrors it");
  const releasePlease = read("release-please.yml");
  const callers = Object.values(releasePlease.jobs).filter(
    (job) => job.uses === "./.github/workflows/sync-starter.yml",
  );
  assert.equal(callers.length, 1, "release-please mirrors it with a release");
  const caller = callers[0]!;
  assert.ok([caller.needs].flat().includes("publish-validator"), "after the validator is published");
  assert.equal(caller.if, releasePlease.jobs["publish-validator"]?.if, "only when a release was cut");
  assert.equal(releasePlease.jobs["publish-validator"]?.with?.package, "validator");
  // by hand, only a release tag: a dispatch on main would put the starter ahead again
  const guard = sync.jobs.sync?.steps?.[0];
  assert.equal(guard?.if, "github.event_name == 'workflow_dispatch' && !startsWith(github.ref, 'refs/tags/v')");
  assert.match(guard?.run ?? "", /exit 1/);
});

// The publish step with a stand-in npm: it publishes the downloaded tarball unless the version is
// on the registry already (a re-run after a partial release).
function runPublishStep(published: boolean): string[] {
  const cwd = mkdtempSync(join(scratch, "publish-"));
  const bin = join(cwd, "bin");
  mkdirSync(bin);
  mkdirSync(join(cwd, "package"));
  writeFileSync(join(cwd, "package/miragon-design-iq-validator-9.9.9.tgz"), "");
  const calls = join(cwd, "calls");
  writeFileSync(
    join(bin, "npm"),
    `#!/usr/bin/env bash\necho "$*" >> "${calls}"\n[ "$1" = view ] && exit ${published ? 0 : 1}\nexit 0\n`,
  );
  chmodSync(join(bin, "npm"), 0o755);
  const step = publish.steps!.find((s) => s.run !== undefined)!;
  writeFileSync(join(cwd, "step.sh"), step.run!);
  const run = spawnSync("bash", ["-e", "step.sh"], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
      NAME: "@miragon/design-iq-validator",
      VERSION: "9.9.9",
    },
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  return readFileSync(calls, "utf8").trim().split("\n");
}

test("the publish step publishes the packed tarball with provenance", () => {
  assert.deepEqual(runPublishStep(false), [
    "view @miragon/design-iq-validator@9.9.9 version",
    "publish ./package/miragon-design-iq-validator-9.9.9.tgz --access public --provenance",
  ]);
});

test("the publish step leaves a version that is on the registry already alone", () => {
  assert.deepEqual(runPublishStep(true), ["view @miragon/design-iq-validator@9.9.9 version"]);
});
