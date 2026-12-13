import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * The live evaluation of the assistant: opt-in, never run by CI.
 *
 * It has its own config for the reason tests/integration/vitest.config.ts has
 * one. The root config collects tests/**\/*.test.ts, and this tier's files are
 * named *.eval.ts, so `npx vitest run` never sees them: they spend real tokens
 * against a real provider and their answers are not deterministic. The only way
 * in is
 *
 *   npx vitest run --config tests/ai-eval/vitest.config.ts
 *
 * `root` points back at the repository so the `@/` alias and every relative
 * import behave as they do in the unit suite.
 *
 * One fork, one file at a time: the harness arranges the faked database per
 * case in module state, so two cases running at once would read each other's
 * fixture. A reply with reasoning and up to five tool steps can take a minute
 * on a slow provider, hence the long timeout.
 */
const REPO_ROOT = path.resolve(__dirname, "..", "..");

export default defineConfig({
  root: REPO_ROOT,
  test: {
    environment: "node",
    include: ["tests/ai-eval/**/*.eval.ts"],
    pool: "forks",
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": REPO_ROOT,
    },
  },
});
