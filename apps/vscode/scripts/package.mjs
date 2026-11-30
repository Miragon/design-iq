/**
 * Packages the extension as a .vsix with vsce, from the production bundle that
 * `pnpm bundle` writes first (no sourcemap: the VSIX carries no source). What
 * goes in is package.json's "files" (out/extension.js and the LICENSE) plus the
 * README and the manifest; the monorepo's LICENSE is copied here for the
 * packaging and removed afterwards. The version is the release's
 * (release-please raises it with every release).
 *
 *   pnpm --filter design-iq package                  # design-iq-<version>.vsix here
 *   pnpm --filter design-iq package --out <file>     # anywhere else
 *
 * Nothing is published: the VSIX is installed with
 * `code --install-extension design-iq-<version>.vsix`.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// vsce of this package, not of a root node_modules (the repository is vendored as a submodule elsewhere)
import { createVSIX } from "@vscode/vsce";

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const at = args.indexOf("--out");
const out = at >= 0 ? args[at + 1] : undefined;
if (at >= 0 && !out) throw new Error("--out needs a file");
const packagePath = out ? resolve(out) : undefined;
// vsce writes the file but makes no folder: CI packages into $RUNNER_TEMP/vsix/, which is not there yet
if (packagePath) mkdirSync(dirname(packagePath), { recursive: true });

const license = join(here, "LICENSE");
const copied = !existsSync(license);
if (copied) copyFileSync(join(here, "..", "..", "LICENSE"), license);
try {
  await createVSIX({
    cwd: here,
    // everything the extension runs is in its bundle, and vsce cannot read a pnpm tree
    dependencies: false,
    ...(packagePath ? { packagePath } : {}),
  });
} finally {
  if (copied) rmSync(license, { force: true });
}
