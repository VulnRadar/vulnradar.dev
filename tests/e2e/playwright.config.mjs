/**
 * The layout gate (tests/e2e): every route at phone, tablet and desktop
 * widths in both themes, against a running production build seeded by
 * tests/e2e/global-setup.mjs. site-checks.yml boots the image and runs it;
 * locally, point E2E_BASE_URL and E2E_DATABASE_URL at a throwaway instance
 * and run `npx playwright test -c tests/e2e/playwright.config.mjs`. It lives
 * here rather than at the root so the release tarball, which strips tests/,
 * never ships it.
 *
 * The two projects are the two themes. Specs open their own contexts, so the
 * viewport, the account and the language are set per test.
 *
 * Files are *.e2e.mjs, which vitest's collection (*.test.ts and *.spec.ts
 * under tests/) never picks up.
 */
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { OUTPUT_DIR } from "./lib/harness.mjs";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.mjs",
  globalSetup: "./global-setup.mjs",
  outputDir: path.join(OUTPUT_DIR, "artifacts"),
  fullyParallel: true,
  workers: process.env.CI ? 4 : 2,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: path.join(OUTPUT_DIR, "report") }],
    ["json", { outputFile: path.join(OUTPUT_DIR, "results.json") }],
  ],
  use: {
    // The runner's own Chrome, as the sitemap check uses it: nothing is
    // downloaded to run the suite.
    channel: "chrome",
    headless: true,
    // A click on a control that never becomes enabled or reachable waited out
    // the whole 120s test timeout. 15s is far past any real wait here.
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "dark", use: { colorScheme: "dark" } },
    { name: "light", use: { colorScheme: "light" } },
  ],
});
