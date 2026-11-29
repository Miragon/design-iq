// Publish-boundary build ONLY (the workspace itself runs the raw .ts via Node
// type stripping — see tsconfig.base.json). `pnpm --filter @miragon/design-iq-validator build`
// emits dist/validate.js (library) + dist/cli.js (bin) for npm; dev bin/exports
// keep pointing at src/.
import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/validate.ts", "src/cli.ts"],
  format: "esm",
  platform: "node",
  // "type": "module" package — emit dist/validate.js, not .mjs
  fixedExtension: false,
  // the library entry is typed (dist/validate.d.ts, @designiq/notations' types inlined
  // like its code): validate.ts documents its use as a library (review L53)
  dts: true,
  // @designiq/notations is workspace-only (never published) — inline it into the
  // bundle; every other dependency stays external and installs from npm.
  deps: { alwaysBundle: [/^@designiq\/notations/] },
});
