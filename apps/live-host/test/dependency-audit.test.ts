/**
 * Known advisories had no gate (review L55): `pnpm audit --prod` listed 28 of them, and one that
 * mattered would have passed as unnoticed as these. The check that holds a merge now runs the
 * audit of the production dependencies, after the install it audits, and fails on a high or
 * critical advisory: what runs in the image, in the browser and for npm users. Moderate and low
 * ones, and the dev tools', stay with Dependabot.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

const REPO = resolve(import.meta.dirname, "../../..");
interface Step {
  name?: string;
  run?: string;
  if?: string;
  "continue-on-error"?: boolean;
}
const validate = parse(readFileSync(join(REPO, ".github/workflows/validate.yml"), "utf8")) as {
  jobs: Record<string, { steps: Step[]; needs?: string[] }>;
};

test("validate.yml audits the production dependencies after installing them, failing on high and critical", () => {
  const steps = validate.jobs.checks!.steps;
  const audit = steps.findIndex((step) => step.run === "pnpm audit --prod --audit-level high");
  assert.ok(audit >= 0, "a step `pnpm audit --prod --audit-level high` in the checks job");
  assert.ok(audit > steps.findIndex((step) => step.run === "pnpm install --frozen-lockfile"), "after the install");
  assert.equal(steps[audit]!.if, undefined, "on every run");
  assert.notEqual(steps[audit]!["continue-on-error"], true, "and it holds the merge");
  assert.ok(validate.jobs.validate!.needs?.includes("checks"), "the required check waits for it");
});
