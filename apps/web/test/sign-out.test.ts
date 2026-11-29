/**
 * The header's Logout (src/lib/sign-out.ts, review H24, L58, L82): it asks
 * first while an editor holds changes the Live Host has not confirmed, and
 * after the sign-out the page goes away whole, to the start page or to the
 * identity provider's sign-out the host names, so no editor stays mounted on
 * a session that is gone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LogoutResult } from "@designiq/contracts/live-host";

import { signOut } from "../src/lib/sign-out.ts";
import { type Unconfirmed, unconfirmedChanges } from "../src/lib/unconfirmed-changes.ts";

function setup(holds: Unconfirmed, answer: boolean, result: LogoutResult = { ok: true }) {
  const changes = unconfirmedChanges();
  changes.register(() => holds);
  const steps: string[] = [];
  const deps = {
    changes,
    confirm: async () => {
      steps.push("asked");
      return answer;
    },
    logout: async () => {
      steps.push("logout");
      return result;
    },
    forget: () => void steps.push("forget"),
    navigate: (url: string) => void steps.push(`navigate ${url}`),
  };
  return { changes, steps, deps };
}

test("nothing held: no question; the session ends, the page goes to the start page", async () => {
  const { steps, deps } = setup("none", false);
  assert.equal(await signOut(deps), true);
  assert.deepEqual(steps, ["logout", "forget", "navigate /"]);
});

test("changes only this tab has: it asks; Stay keeps the session, the page and the changes", async () => {
  const { changes, steps, deps } = setup("held", false);
  assert.equal(await signOut(deps), false);
  assert.deepEqual(steps, ["asked"]);
  assert.equal(changes.state(), "held", "the unload guard still protects them");
});

test("log out anyway: the session ends, the unload guard asks no second time, the IdP's sign-out is next", async () => {
  const redirect =
    "https://idp.example/logout?client_id=web&post_logout_redirect_uri=https%3A%2F%2Fdesigniq.example%2F";
  const { changes, steps, deps } = setup("held", true, { ok: true, redirect });
  assert.equal(await signOut(deps), true);
  assert.deepEqual(steps, ["asked", "logout", "forget", `navigate ${redirect}`]);
  assert.equal(changes.state(), "none", "the person chose to leave them: the way out asks nothing more");
});

test("a sign-out the host does not answer stays on the page, its changes guarded", async () => {
  const { changes, steps, deps } = setup("held", true);
  deps.logout = async () => {
    steps.push("logout");
    throw new Error("the Live Host does not answer");
  };
  await assert.rejects(() => signOut(deps), /does not answer/);
  assert.deepEqual(steps, ["asked", "logout"]);
  assert.equal(changes.state(), "held");
});
