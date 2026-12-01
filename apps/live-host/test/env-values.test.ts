/**
 * The environment read strictly (domain/env-values.ts, review L36): `Number("25s")`
 * is NaN, and NaN switched the size limit, the connection caps or the shutdown's
 * timer off without a word. Every documented default and example still works.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clientIds, EnvValueError, httpUrl, oneOf, onOff, wholeNumber } from "../src/domain/env-values.ts";

test("whole numbers: unset or empty is the default, digits are the number, anything else stops the boot by name", () => {
  assert.equal(wholeNumber({}, "LIVE_SHUTDOWN_MS", 25_000), 25_000);
  assert.equal(wholeNumber({ LIVE_SHUTDOWN_MS: "" }, "LIVE_SHUTDOWN_MS", 25_000), 25_000);
  assert.equal(wholeNumber({ LIVE_SHUTDOWN_MS: " 12000 " }, "LIVE_SHUTDOWN_MS", 25_000), 12_000);
  assert.equal(wholeNumber({ LIVE_MAX_DOC_BYTES: "8000000" }, "LIVE_MAX_DOC_BYTES", 1), 8_000_000);
  assert.equal(wholeNumber({ PORT: "0" }, "PORT", 8301, { min: 0, max: 65_535 }), 0);
  for (const bad of ["25s", "8MB", "1e6", "-1", "0", "2.5", "NaN", "abc"]) {
    assert.throws(
      () => wholeNumber({ LIVE_SHUTDOWN_MS: bad }, "LIVE_SHUTDOWN_MS", 25_000),
      (e: unknown) =>
        e instanceof EnvValueError &&
        e.message === `LIVE_SHUTDOWN_MS must be a whole number of at least 1 (got "${bad}")`,
    );
  }
  assert.throws(() => wholeNumber({ PORT: "70000" }, "PORT", 8301, { min: 0, max: 65_535 }), {
    message: 'PORT must be a whole number from 0 to 65535 (got "70000")',
  });
  assert.equal(wholeNumber({ LIVE_INSTANCE_WAIT_MS: "0" }, "LIVE_INSTANCE_WAIT_MS", 30_000, { min: 0 }), 0);
});

test("switches: the documented 1 and its spellings, 0 and its; a typo stops the boot", () => {
  for (const yes of ["1", "true", "TRUE", "yes", "on"])
    assert.equal(onOff({ LIVE_MCP_READONLY: yes }, "LIVE_MCP_READONLY"), true);
  for (const no of ["0", "false", "no", "off", "", undefined]) {
    assert.equal(onOff({ LIVE_MCP_READONLY: no }, "LIVE_MCP_READONLY"), false);
  }
  assert.throws(() => onOff({ LIVE_MCP_READONLY: "ture" }, "LIVE_MCP_READONLY"), {
    message: 'LIVE_MCP_READONLY must be 1 or 0 (also true/false, yes/no, on/off) (got "ture")',
  });
});

test("choices: any case, unset is the default, another value stops the boot", () => {
  assert.equal(oneOf({}, "LIVE_LOG_FORMAT", ["text", "json"], "text"), "text");
  assert.equal(oneOf({ LIVE_LOG_FORMAT: "JSON" }, "LIVE_LOG_FORMAT", ["text", "json"], "text"), "json");
  assert.throws(() => oneOf({ LIVE_LOG_FORMAT: "xml" }, "LIVE_LOG_FORMAT", ["text", "json"], "text"), {
    message: 'LIVE_LOG_FORMAT must be one of text, json (got "xml")',
  });
});

test("URLs: an absolute http(s) URL, unset is none; anything a browser cannot open stops the boot", () => {
  assert.equal(httpUrl({}, "LIVE_OIDC_LOGOUT_URL"), undefined);
  assert.equal(httpUrl({ LIVE_OIDC_LOGOUT_URL: " " }, "LIVE_OIDC_LOGOUT_URL"), undefined);
  const url = "https://login.example.com/realms/designiq/protocol/openid-connect/logout";
  assert.equal(httpUrl({ LIVE_OIDC_LOGOUT_URL: url }, "LIVE_OIDC_LOGOUT_URL"), url);
  for (const bad of ["keycloak/logout", "ftp://login.example.com/logout", "javascript:alert(1)"]) {
    assert.throws(() => httpUrl({ LIVE_OIDC_LOGOUT_URL: bad }, "LIVE_OIDC_LOGOUT_URL"), {
      message: `LIVE_OIDC_LOGOUT_URL must be an absolute http(s) URL (got "${bad}")`,
    });
  }
});

test("client id lists: separated by commas or blanks, unset is none; a value no client id can be stops the boot", () => {
  const name = "LIVE_OIDC_ALLOWED_CLIENTS";
  assert.equal(clientIds({}, name), undefined);
  assert.equal(clientIds({ [name]: " " }, name), undefined);
  assert.deepEqual(
    clientIds({ [name]: "0f9e2b7c-1d2e-4c5b-9a8f-112233445566, 5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d" }, name),
    ["0f9e2b7c-1d2e-4c5b-9a8f-112233445566", "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d"],
  );
  assert.deepEqual(clientIds({ [name]: "designiq-web designiq-mcp,designiq-web" }, name), [
    "designiq-web",
    "designiq-mcp",
  ]);
  assert.deepEqual(clientIds({ [name]: "https://claude.ai/oauth/claude-code-client-metadata" }, name), [
    "https://claude.ai/oauth/claude-code-client-metadata",
  ]);
  // an Entra ID GUID in lower case, as its tokens name it (Entra ID takes it in any case);
  // the same GUID in two cases is one client. Any other id keeps its case
  assert.deepEqual(
    clientIds(
      { [name]: "0F9E2B7C-1D2E-4C5B-9A8F-112233445566,0f9e2b7c-1d2e-4c5b-9a8f-112233445566 Designiq-Web" },
      name,
    ),
    ["0f9e2b7c-1d2e-4c5b-9a8f-112233445566", "Designiq-Web"],
  );
  for (const bad of [",", "designiq-web;rm -rf", 'a"b', "x".repeat(257)]) {
    assert.throws(
      () => clientIds({ [name]: bad }, name),
      (e: unknown) => e instanceof EnvValueError && e.message.startsWith(`${name} must be OAuth client ids`),
      bad,
    );
  }
});
