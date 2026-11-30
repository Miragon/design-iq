import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config.ts";

/**
 * Chromium runs with its sandbox: Playwright's default (chromiumSandbox: false) starts
 * it with --no-sandbox. CI is the exception, where it runs as it did: GitHub's
 * ubuntu-24.04 runners deny unprivileged user namespaces to a program without an
 * AppArmor profile (kernel.apparmor_restrict_unprivileged_userns; actions/runner-images
 * #10443, and #11489, which would have lifted it in the image, was closed), Playwright's
 * Chromium has none, and lifting it is a sysctl the workflow would run with sudo.
 */
export const chromiumSandbox = (env: NodeJS.ProcessEnv): boolean => !/^(?:1|true)$/i.test(env.CI ?? "");

// The app's own Vite config: each renderer's stylesheet is scoped under its
// canvas class, as the SPA loads it.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ["test/browser/**/*.browser.test.ts"],
      // the conformance kit's keys case moves the focus of the one page
      fileParallelism: false,
      browser: {
        enabled: true,
        provider: playwright({ launchOptions: { chromiumSandbox: chromiumSandbox(process.env) } }),
        headless: true,
        instances: [{ browser: "chromium" }],
      },
    },
  }),
);
