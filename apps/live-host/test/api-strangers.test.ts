/**
 * The lines a caller without a session causes over HTTP (src/http/api.ts, review M51 and
 * the review of the operations theme): every bearer the IdP's verifier refused wrote a line
 * with the request's path as sent, up to the line cap of 8192 characters, unthrottled, so
 * one anonymous client could fill the kept logs in seconds. Now such a line goes to
 * `strangerLine` (server.ts throttles it) with the path cut at 300 characters; a signed-in
 * person's refusals stay plain lines.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { AppError } from "@designiq/http-kit";

import { SessionStore } from "../src/adapters/sqlite/sessions.ts";
import { type ApiOptions, startApi } from "../src/http/api.ts";

test("a refused bearer is a stranger's line, its path bounded; a signed-in person's refusal is never one", async (t) => {
  const sessions = new SessionStore(new DatabaseSync(":memory:"));
  const petra = sessions.create({ login: "petra", name: "Petra", avatarUrl: null, provider: "oidc" });
  const theirs: string[] = [];
  const plain: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => void plain.push(args.join(" "));
  t.after(() => {
    console.log = log;
  });
  const webDist = mkdtempSync(join(tmpdir(), "designiq-webdist-"));
  t.after(() => rmSync(webDist, { recursive: true, force: true }));
  const opts: ApiOptions = {
    webDist,
    publicUrl: "http://live.test",
    github: {} as ApiOptions["github"],
    sessions,
    registry: { list: () => [], get: () => undefined } as unknown as ApiOptions["registry"],
    workspaces: {} as ApiOptions["workspaces"],
    access: { canWrite: async () => false, canRead: async () => false } as unknown as ApiOptions["access"],
    liveDocs: () => [],
    dropLineage: () => {},
    lineageFollowsFile: () => {},
    renameLineage: () => {},
    saveLineage: () => {},
    rooms: { retire: () => undefined, hold: () => () => {} },
    openDoc: async () => {
      throw new Error("no rooms here");
    },
    maxDocBytes: 8_000_000,
    oidc: {
      issuer: "https://idp.example",
      verify: async () => {
        throw new AppError("auth/invalid-token", "invalid bearer token", { status: 401, expose: true });
      },
    },
    strangerLine: (line) => void theirs.push(line),
  };
  const server = startApi(0, opts);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const long = `/api/repos/acme/${"x".repeat(8000)}/content`;
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${base}${long}`, { headers: { authorization: "Bearer a.b.c" } });
    assert.equal(res.status, 401);
  }
  assert.equal(theirs.length, 3, theirs.join("\n"));
  for (const line of theirs) {
    assert.match(line, /^401 auth\/invalid-token on GET \/api\/repos\/acme\/x+\.\.\. \(\d+ more characters\): /);
    assert.ok(line.length < 1100, `${line.length} characters`);
  }
  assert.deepEqual(
    plain.filter((line) => line.includes("auth/invalid-token")),
    [],
    "no unthrottled line for a stranger",
  );

  // a signed-in person's refusal is no stranger's line
  const res = await fetch(`${base}/api/repos/acme/nope/content?path=processes/a.bpmn`, {
    headers: { authorization: `Bearer ${petra.id}` },
  });
  assert.ok(res.status >= 400 && res.status < 500, String(res.status));
  assert.equal(theirs.length, 3);
});
