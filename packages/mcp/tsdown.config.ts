// Publish-boundary build ONLY (the workspace itself runs the raw .ts via Node
// type stripping — see tsconfig.base.json). `pnpm --filter @miragon/design-iq-mcp build`
// emits dist/server.js + dist/http.js (tools.ts becomes a shared chunk) for npm;
// dev bin/exports keep pointing at the raw .ts entries.
import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["server.ts", "http.ts"],
  format: "esm",
  platform: "node",
  // "type": "module" package — emit dist/server.js + dist/http.js, not .mjs
  fixedExtension: false,
  // both entries are programs with nothing to import, yet a TypeScript consumer that
  // starts one by import (`import "@miragon/design-iq-mcp/http"`) needs a declaration
  dts: true,
  // @designiq/notations, @designiq/contracts, @designiq/http-kit and @designiq/mcp-kit are
  // workspace-only (never published) — inline them into the bundle; every
  // other dependency stays external and installs from npm (fast-xml-parser,
  // @miragon/wardley-dsl, Context Map's reading
  // (@miragon/context-maps-operations/reading), the Board's
  // (@miragon/board-operations/reading), Value Chain's
  // (@miragon/value-chain-operations/reading), Team Topology's
  // (@miragon/team-topologies-operations/reading) and the reading kit's
  // @miragon/modeler-operations are declared as dependencies here because
  // the inlined notations imports them at runtime;
  // @modelcontextprotocol/node because the inlined mcp-kit/mount does). Only a
  // DECLARED dependency stays external. onlyBundle names every npm package the
  // bundle may carry, none, so the build fails instead of copying in one whose
  // declaration was forgotten: @miragon/board-schema-model, say, which this
  // package does not declare, since it imports none of the notations modules
  // that need it (codecs.ts, templates.ts, retarget.ts).
  deps: {
    alwaysBundle: [/^@designiq\/(notations|contracts|http-kit|mcp-kit|github-app)/],
    onlyBundle: [],
  },
});
