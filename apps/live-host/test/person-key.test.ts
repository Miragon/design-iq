/**
 * A person's key (src/domain/person-key.ts): every input a connection source asks the
 * git host with, so one person's sessions share an answer and no other identity reads
 * it; and forget-user.ts, which deletes the stored answers of every GitLab identity a
 * login had, those 5.18.0 stored under the login as it was, and nobody else's.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { SqliteAccessAnswers } from "../src/adapters/sqlite/access-answers.ts";
import { openLiveDb } from "../src/adapters/sqlite/open.ts";
import { personKey } from "../src/domain/person-key.ts";
import { tempDir } from "./temp-dir.ts";

const user = (login: string, more: { gitlabId?: number | null; gitlabLogin?: string | null } = {}) => ({
  provider: "oidc",
  login,
  ...more,
});

test("personKey: the login as before without a GitLab claim, the GitLab identity beside it with one", () => {
  assert.equal(personKey(user("Petra")), "oidc:petra", "the stored answers of earlier releases stay valid");
  assert.equal(personKey(user("oid-1", { gitlabId: 7 })), "oidc:oid-1#gitlab-id=7");
  assert.equal(personKey(user("oid-1", { gitlabId: null })), "oidc:oid-1#gitlab-id=none");
  assert.equal(personKey(user("petra", { gitlabLogin: "Petra.GL" })), "oidc:petra#gitlab-login=petra.gl");
  assert.equal(personKey(user("petra", { gitlabLogin: null })), "oidc:petra#gitlab-login");
  assert.notEqual(personKey(user("oid-1", { gitlabId: 7 })), personKey(user("oid-1", { gitlabId: 8 })));
});

test("personKey: no login spells another person's key", () => {
  const pairs: Array<[Parameters<typeof personKey>[0], Parameters<typeof personKey>[0]]> = [
    [user("oid-1#gitlab-id=7"), user("oid-1", { gitlabId: 7 })],
    [user("petra#gitlab-login=x"), user("petra", { gitlabLogin: "x" })],
    [user("petra#gitlab-login"), user("petra", { gitlabLogin: null })],
    [user("petra", { gitlabLogin: "none" }), user("petra", { gitlabLogin: null })],
    [user("a%23b"), user("a#b")],
    [user("petra", { gitlabLogin: "x#gitlab-id=7" }), user("petra", { gitlabLogin: "x", gitlabId: 7 })],
  ];
  for (const [a, b] of pairs)
    assert.notEqual(personKey(a), personKey(b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
});

test("forget-user.ts deletes the person's stored access answers of every GitLab identity, and nobody else's", () => {
  const dataDir = tempDir("designiq-forget-key-");
  try {
    const db = openLiveDb(join(dataDir, "live.db"));
    const answers = new SqliteAccessAnswers(db);
    const keys = [
      personKey(user("petra")),
      personKey(user("Petra", { gitlabId: 7 })),
      personKey(user("petra", { gitlabId: null })),
      personKey(user("petra", { gitlabLogin: "petra.gl" })),
      // other people, some whose key starts like hers
      personKey(user("petra2")),
      personKey(user("petra#gitlab-id=7")),
      personKey(user("max", { gitlabId: 7 })),
    ];
    for (const key of keys) answers.set(key, "acme/models", true, Date.now());
    db.close();
    const out = execFileSync(
      process.execPath,
      [join(import.meta.dirname, "../src/tools/forget-user.ts"), "oidc:Petra"],
      {
        env: { ...process.env, LIVE_DATA_DIR: dataDir },
        encoding: "utf8",
      },
    );
    assert.match(out, /4 access_answers/);
    const after = openLiveDb(join(dataDir, "live.db"));
    const left = (after.prepare("SELECT user FROM access_answers ORDER BY user").all() as Array<{ user: string }>).map(
      (row) => row.user,
    );
    after.close();
    assert.deepEqual(left, ["oidc:max#gitlab-id=7", "oidc:petra%23gitlab-id=7", "oidc:petra2"]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("forget-user.ts deletes the answers 5.18.0 stored under a login with a # (an Entra guest's UPN), and no other login's (review of the access cache)", () => {
  const dataDir = tempDir("designiq-forget-raw-");
  const guest = "guest_example.com#EXT#@tenant.onmicrosoft.com";
  try {
    const db = openLiveDb(join(dataDir, "live.db"));
    const answers = new SqliteAccessAnswers(db);
    // 5.18.0 stored `<provider>:<login>` in lower case, the # as it was
    answers.set(`oidc:${guest}`.toLowerCase(), "acme/models", true, Date.now());
    answers.set(personKey(user(guest)), "acme/models", true, Date.now());
    answers.set(personKey(user(guest, { gitlabId: 7 })), "acme/models", true, Date.now());
    // another login that begins like the guest's, and another guest
    answers.set("oidc:guest_example.com", "acme/models", true, Date.now());
    answers.set("oidc:other_example.com#ext#@tenant.onmicrosoft.com", "acme/models", true, Date.now());
    db.close();
    const forget = (who: string): string =>
      execFileSync(process.execPath, [join(import.meta.dirname, "../src/tools/forget-user.ts"), who], {
        env: { ...process.env, LIVE_DATA_DIR: dataDir },
        encoding: "utf8",
      });
    const left = (): string[] => {
      const after = openLiveDb(join(dataDir, "live.db"));
      const rows = (
        after.prepare("SELECT user FROM access_answers ORDER BY user").all() as Array<{ user: string }>
      ).map((row) => row.user);
      after.close();
      return rows;
    };
    // the login that begins like the guest's: its own row only, not the guest's 5.18.0 one
    assert.match(forget("oidc:guest_example.com"), /1 access_answers/);
    assert.equal(left().length, 4);
    assert.match(forget(`oidc:${guest}`), /3 access_answers/);
    assert.deepEqual(left(), ["oidc:other_example.com#ext#@tenant.onmicrosoft.com"]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
