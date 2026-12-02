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
  // @designiq/notations and @designiq/decisions (the decision gate, --decisions)
  // are workspace-only (never published): inline them into the bundle; every
  // other DECLARED dependency stays external and installs from npm. The
  // decisions' engine, @emaarco/dmn-js-simulation, is left undeclared on
  // purpose, so the workspace's version of it is inlined (package.json "//").
  // onlyBundle names every npm package the bundle may carry, so the build fails
  // instead of copying in one whose declaration was forgotten.
  deps: {
    alwaysBundle: [/^@designiq\/(notations|decisions)/],
    onlyBundle: ["@emaarco/dmn-js-simulation", "inferno", "min-dash"],
  },
});
