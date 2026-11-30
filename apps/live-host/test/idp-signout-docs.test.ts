/**
 * The Keycloak quickstart's sign-out, as an operator follows it (docs/on-prem/idp-quickstart.md,
 * deploy/.env.example, deploy/keycloak/realm-designiq.json). With LIVE_OIDC_LOGOUT=idp the
 * browser goes on to Keycloak's end-session endpoint with post_logout_redirect_uri =
 * <LIVE_PUBLIC_URL>/ (http/api.ts), and Keycloak refuses a return it does not know with
 * "Invalid redirect uri": the sign-out does not happen and its session stays, so the next
 * person at a shared computer is signed in as the one before. The quickstart's "Beyond
 * localhost" named the redirect URI and the web origin but neither the post-logout return
 * nor LIVE_OIDC_LOGOUT_URL, and its step 3 said Logout left Keycloak's session, though the
 * block step 2 has you uncomment as is turns IdP sign-out on.
 *
 * The same block names the realm's client for AI clients and its callback port, which the
 * Connect an AI client dialog puts into its command (finding 21): Keycloak registers no
 * client itself, so a block without them hands out a command Keycloak refuses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const quickstart = read("docs/on-prem/idp-quickstart.md");

/** a `## ` section of a Markdown page, from its heading to the next one */
function section(page: string, heading: string): string {
  const start = page.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `a section "${heading}"`);
  const end = page.indexOf("\n## ", start + 1);
  return page.slice(start, end < 0 ? undefined : end);
}

/** the commented assignments of .env.example's OIDC block, the one step 2 uncomments as is */
function oidcBlock(): Map<string, string> {
  const env = read("deploy/.env.example");
  const start = env.indexOf("# ── OIDC");
  assert.ok(start >= 0, "an OIDC block in .env.example");
  const end = env.indexOf("\n# ── ", start + 1);
  const block = new Map<string, string>();
  for (const line of env.slice(start, end).split("\n")) {
    const assignment = /^#([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (assignment) block.set(assignment[1]!, assignment[2]!);
  }
  return block;
}

interface Client {
  clientId: string;
  redirectUris: string[];
  webOrigins: string[];
  attributes: Record<string, string>;
}
const clients = (JSON.parse(read("deploy/keycloak/realm-designiq.json")) as { clients: Client[] }).clients;
const web = clients.find((c) => c.clientId === "designiq-web")!;
/** the quickstart's LIVE_PUBLIC_URL: the origin of the realm's one browser redirect */
const PUBLIC_URL = new URL(web.redirectUris[0]!).origin;
/** where the browser reaches Keycloak: the origin of the issuer the block names */
const KEYCLOAK = new URL(oidcBlock().get("LIVE_OIDC_ISSUER")!).origin;

test("the realm takes the return the Live Host sends after a sign-out at the quickstart's address", () => {
  assert.equal(PUBLIC_URL, "http://localhost:8301");
  // Keycloak's attribute: "##"-separated, "+" = every redirect URI's origin, which a path-ful
  // redirect URI never matches for a bare "<LIVE_PUBLIC_URL>/"
  const returns = web.attributes["post.logout.redirect.uris"]!.split("##");
  assert.ok(returns.includes(`${PUBLIC_URL}/`), `${PUBLIC_URL}/ is a valid post logout redirect URI`);
  const block = oidcBlock();
  assert.equal(block.get("LIVE_OIDC_CLIENT_ID"), web.clientId);
  assert.equal(
    block.get("LIVE_OIDC_LOGOUT_URL"),
    `${block.get("LIVE_OIDC_ISSUER")}/protocol/openid-connect/logout`,
    "the end-session endpoint of the issuer the block names",
  );
});

test("the block names the realm's client for AI clients and its callback port, which the Connect dialog hands out", () => {
  // Keycloak registers no client itself: without both, the dialog's command is one it refuses (finding 21)
  const mcp = clients.find((c) => c.clientId === "designiq-mcp");
  assert.ok(mcp, "the realm has a client for AI clients");
  const block = oidcBlock();
  assert.equal(block.get("LIVE_MCP_CLIENT_ID"), mcp.clientId);
  const callbacks = mcp.redirectUris.map((uri) => new URL(uri));
  assert.ok(
    callbacks.some((uri) => uri.hostname === "localhost" && uri.port === block.get("LIVE_MCP_CALLBACK_PORT")),
    `LIVE_MCP_CALLBACK_PORT=${block.get("LIVE_MCP_CALLBACK_PORT")} is the port of a callback of ${mcp.clientId}: ${mcp.redirectUris.join(", ")}`,
  );
});

test("Beyond localhost names every realm entry and every variable that carries a localhost address", () => {
  const beyond = section(quickstart, "6. Beyond localhost");
  // what the admin console calls each setting of designiq-web that holds the quickstart's address
  const labels: Array<[string, string[]]> = [
    ["Valid redirect URIs", web.redirectUris],
    ["Web origins", web.webOrigins],
    ["Valid post logout redirect URIs", web.attributes["post.logout.redirect.uris"]!.split("##")],
  ];
  for (const [label, values] of labels) {
    assert.ok(
      values.some((value) => value.startsWith(PUBLIC_URL)),
      `${label} holds ${PUBLIC_URL} (else this list is out of date)`,
    );
    assert.ok(beyond.includes(`_${label}_`), `"Beyond localhost" names ${label}`);
  }
  // the block's addresses the browser opens follow KEYCLOAK_PUBLIC_URL; those over the
  // compose network (http://keycloak:8080) stay
  const browserFacing = [...oidcBlock()].filter(([, value]) => value.startsWith(KEYCLOAK)).map(([name]) => name);
  for (const name of ["LIVE_OIDC_ISSUER", "LIVE_OIDC_AUTHORIZE_URL", "LIVE_OIDC_LOGOUT_URL"]) {
    assert.ok(browserFacing.includes(name), `${name} holds ${KEYCLOAK} (else this list is out of date)`);
  }
  for (const name of browserFacing) assert.ok(beyond.includes(`\`${name}\``), `"Beyond localhost" names ${name}`);
  assert.match(beyond, /Invalid redirect uri/, "and what Keycloak answers without the post-logout entry");
});

test("step 3 says what the block step 2 uncomments as is does to Logout", () => {
  assert.match(
    section(quickstart, "2. Point the Live Host at it"),
    /OIDC block from\s+`\.env\.example` uncommented as is/,
  );
  const logout = section(quickstart, "3. Sign in")
    .split("\n\n")
    .find((paragraph) => paragraph.startsWith("**Logout**"));
  assert.ok(logout, "step 3 has a Logout paragraph");
  const flat = logout.replace(/\s+/g, " ");
  if (oidcBlock().get("LIVE_OIDC_LOGOUT") === "idp") {
    assert.match(flat, /`\.env\.example` block of step 2 sets it already/);
    assert.match(flat, /there Logout ends Keycloak's session too/);
  } else {
    assert.doesNotMatch(flat, /sets it already/);
  }
});

test("the Sign-out docs say that an unregistered return keeps the IdP's session", () => {
  const signOut = section(
    read("docs/on-prem/configuration.md").replace(/\n### /g, "\n## "),
    "Sign-out, session end and revoked access",
  );
  const flat = signOut.replace(/\s+/g, " ");
  assert.match(flat, /refuses the sign-out itself, shows its error page and keeps its session/);
  assert.match(flat, /Keycloak answers _Invalid redirect uri_/);
});
