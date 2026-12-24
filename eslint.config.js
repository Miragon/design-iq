// Flat ESLint config for the designIQ monorepo (one root config, no per-package configs).
// Pragmatic first adoption: the genuinely bug-catching type-aware rules
// (no-floating-promises, no-misused-promises) are ERRORS; stylistic strictness
// (no-explicit-any) is a WARN ratchet. Prettier owns formatting (config last).
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import jsdoc from "eslint-plugin-jsdoc";
import reactHooks from "eslint-plugin-react-hooks";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

// Miragon/modeler-suite's lint ratchet (its tooling/eslint.mjs, complexityRatchet): what moves there by
// ADR 0011 holds its limits here first, so that it moves as measured. A PR that readies more code for the
// suite adds its files to the blocks below.
const linesAtMost = (max) => ["error", { max, skipBlankLines: true, skipComments: true }];
function suiteRatchet(files) {
  return {
    files,
    ignores: ["**/*.{test,spec}.{ts,tsx}"],
    rules: {
      complexity: ["error", 40],
      "max-depth": ["error", 6],
      "max-lines-per-function": linesAtMost(150),
      "max-lines": linesAtMost(1000),
    },
  };
}
// ... and the suite's limits since its Oxlint (tooling/oxlint.mjs, sourceLimits) for what it has copied
// already: the kit of Miragon/modeler-suite#766. Its rule that every function has an owner (C11), with no
// class of static members alone, has no ESLint rule: the copy recipe's run of the suite's Oxlint checks it.
function suiteLimits(files) {
  return {
    files,
    ignores: ["**/*.{test,spec}.{ts,tsx}"],
    rules: {
      complexity: ["error", 25],
      "max-depth": ["error", 6],
      "max-lines-per-function": linesAtMost(100),
      "max-lines": linesAtMost(500),
      "max-params": ["error", 4],
    },
  };
}
// ... and the suite's rules for every TypeScript file, tests included (its TYPESCRIPT_RULES on the recommended
// sets both configs share), where they are stricter than designIQ's: the jsdoc rules (a block comment of more
// than one line keeps its text off the `/**` and `*/` lines; the rule's autofix moves it), no-explicit-any as an
// error, an unused rest sibling counted as unused and preserve-caught-error. The suite copies these files as they
// are, so they pass its lint here first.
function suiteRules(files, ignores = []) {
  return {
    files,
    ignores,
    plugins: { jsdoc },
    rules: {
      "jsdoc/check-alignment": "error",
      "jsdoc/multiline-blocks": "error",
      "jsdoc/no-multi-asterisks": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "preserve-caught-error": "error",
    },
  };
}

export default tseslint.config(
  {
    // never lint generated / vendored / data-contract trees, config files, or the
    // content repo (its own tsconfig arrives in a later phase)
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.live/**", // host-owned runtime state (cloned tenant workspaces)
      "**/.control/**", // control-plane runtime state
      "apps/vscode/out/**",
      "apps/vscode/.vscode-test/**",
      "apps/beluga/out/**",
      "apps/beluga/release/**",
      "process-documentation/**",
      "packages/validator/test/fixtures/**",
      "apps/*/scripts/**", // manual smoke/ops scripts (plain .mjs, outside the tsconfig projects)
      "scripts/*.mjs", // repo-level CI helper scripts (plain .mjs, outside the tsconfig projects)
      "**/*.vue",
      "**/*.config.{js,ts,mjs,mts}",
      "eslint.config.js",
      ".dependency-cruiser.mjs",
      "scripts/oss-split/overlay/**", // export templates — linted in the public repo (ADR 0004)
      ".oss-export/**", // export staging tree
      "docs/.vitepress/**", // the docs site: VitePress config and build cache
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "simple-import-sort": simpleImportSort },
    rules: {
      // the two type-aware rules worth the projectService cost — real async bugs
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
      // checksVoidReturn off: async event handlers / setInterval callbacks are a
      // deliberate, pervasive pattern here — the genuinely-useful part (a promise
      // used as a condition) stays on
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
      // destructure-to-omit (`const { jti, ...rest } = x`) + _-prefixed intentional unused
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // auto-fixable hygiene
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
      // ratchet toward error later
      "@typescript-eslint/no-explicit-any": "warn",
      // stylistic core rule — noisy on intentional rethrows; revisit as a ratchet
      "preserve-caught-error": "off",
    },
  },
  // Node servers/tools/packages: node globals; server logging is legitimate
  {
    files: [
      "apps/control-plane/**/*.ts",
      "apps/live-host/**/*.ts",
      "apps/vscode/**/*.ts",
      "apps/beluga/**/*.ts",
      "packages/**/*.ts",
    ],
    ignores: ["apps/beluga/src/renderer/**"],
    languageOptions: { globals: { ...globals.node } },
  },
  // React clients (web + the control-plane operator SPA + Beluga's window + the shared UI kit): browser globals + hooks
  {
    files: [
      "apps/web/**/*.{ts,tsx}",
      "apps/control-plane/ui/**/*.{ts,tsx}",
      "apps/beluga/src/renderer/**/*.{ts,tsx}",
      "packages/ui-kit/**/*.{ts,tsx}",
    ],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // just the two stable rules — skip the experimental compiler-adjacent set
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  // Tests + stubs need loose typing (mocks, stub payloads)
  {
    files: ["**/test/**/*.ts", "**/*.test.ts", "apps/live-host/src/guest-test.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      // node:test `test(...)` returns a promise that is intentionally not awaited
      "@typescript-eslint/no-floating-promises": "off",
    },
  },
  // A test's temporary directory goes through its package's test/temp-dir.ts, whose
  // tempDir(prefix) removes it when the test file's process exits (CONTRIBUTING.md).
  // A raw mkdtemp of the system's temp folder left hundreds behind per run.
  {
    files: [
      "apps/live-host/test/**/*.ts",
      "apps/local/test/**/*.ts",
      "apps/beluga/test/*.ts",
      "packages/content-core/test/**/*.ts",
      "packages/github-app/test/**/*.ts",
      "packages/mcp/test/**/*.ts",
      "packages/notations/test/**/*.ts",
      "packages/validator/test/**/*.ts",
    ],
    ignores: ["**/test/temp-dir.ts", "packages/validator/test/fixtures/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression:matches([callee.name=/^mkdtemp(Sync)?$/], [callee.property.name=/^mkdtemp(Sync)?$/]) " +
            "CallExpression:matches([callee.name='tmpdir'], [callee.property.name='tmpdir'])",
          message:
            "Make a test's temporary directory with tempDir(prefix) from ./temp-dir.ts: it is removed when the test file's process exits.",
        },
      ],
    },
  },
  // The code designIQ local's stdio server reuses (ADR 0010) writes nothing to the
  // console: stdout is that server's protocol, and a stray console.log corrupts it.
  // console is a global, so dependency-cruiser cannot see it.
  {
    files: [
      "packages/content-core/src/**/*.ts",
      "packages/model-engines/src/**/*.ts",
      "packages/decisions/sidecar.ts",
      "packages/mcp-kit/widgets.ts",
      "packages/notations/graph.ts",
      "packages/notations/paths.ts",
      "packages/notations/reading/**/*.ts",
    ],
    rules: { "no-console": "error" },
  },
  // designIQ local itself: stdout carries the MCP protocol, so its own log goes to
  // stderr (console.error/console.warn) and nothing else writes to the console.
  {
    files: ["apps/local/src/**/*.ts"],
    rules: { "no-console": ["error", { allow: ["error", "warn"] }] },
  },
  // what S1 of ADR 0011 moves to Miragon/modeler-suite: the engine kit, its conformance and its toy engine,
  // Context Map's engine and the readings with their kit
  suiteLimits([
    "packages/model-engines/src/kit/**/*.ts",
    "packages/model-engines/src/core/{contract,catalog,fields}.ts",
    "packages/model-engines/test/{engine-level,kit-*}.ts",
    "packages/notations/reading/kit/**/*.ts",
  ]),
  suiteRatchet(["packages/model-engines/src/context-map/**/*.ts", "packages/notations/reading/**/*.ts"]),
  // ... of Context Map's engine the files written since the suite's limits, which hold them
  suiteLimits(["packages/model-engines/src/context-map/{lines,slots}.ts"]),
  // ... with their tests: the kit's (KIT_SET in .dependency-cruiser.mjs, without designIQ's own kit-ids and
  // kit-collected), Context Map's engine-level tests and the reading-level tests
  suiteRules(
    [
      "packages/model-engines/src/kit/**/*.ts",
      "packages/model-engines/src/core/{contract,catalog,fields}.ts",
      "packages/model-engines/test/{engine-level,kit-*}.ts",
      "packages/model-engines/src/context-map/**/*.ts",
      "packages/model-engines/test/engine-context-map*.ts",
      "packages/notations/reading/**/*.ts",
      "packages/notations/test/reading-*.ts",
    ],
    ["packages/model-engines/test/kit-{ids,collected}.test.ts"],
  ),
  // ── architecture complement (see .dependency-cruiser.mjs) — rules a dependency
  //    graph can't see, because they're globals/properties, not imports.
  // 1) env access belongs in the composition roots (server.ts) — WARN ratchet:
  //    verified scattered across ~10 files today; flip to error as the hexagonal
  //    refactor moves config reading into server.ts.
  {
    files: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts", "packages/mcp/*.ts"],
    ignores: [
      "apps/*/src/server.ts", // composition roots
      "apps/beluga/src/main/main.ts", // the Electron main process is Beluga's composition root
      "apps/live-host/src/tools/**", // CLIs are their own roots
      "apps/live-host/src/guest-test.ts", // standalone spike client
      "packages/mcp/server.ts",
      "packages/mcp/http.ts", // MCP transport bootstrap (own root)
    ],
    rules: {
      "no-restricted-properties": [
        "warn",
        {
          object: "process",
          property: "env",
          message: "Read env in the composition root (server.ts) and pass config down.",
        },
      ],
    },
  },
  // 2) pure modules must not do network I/O (fetch is a global, invisible to
  //    dependency-cruiser). Clean today → error from day one.
  {
    files: [
      "apps/control-plane/src/{reconcile,cookies,stripe,rate-limit,entitlements}.ts",
      "apps/live-host/src/{doc-size-guard,conn-limit,crypt}.ts",
      "apps/live-host/src/repos/rooms.ts",
      "apps/*/src/domain/**/*.ts", // the hexagonal target folders, once they exist
      "apps/*/src/ports/**/*.ts",
    ],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "Pure module — inject the HTTP call through a port instead." },
      ],
    },
  },
  prettier,
);
