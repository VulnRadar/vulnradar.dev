/**
 * Import first (before anything that reads the config) to run a suite the way
 * the published Docker image runs: compiled with one NEXT_PUBLIC_APP_URL,
 * started with another. vitest.config.ts swaps the build value in wherever
 * Next.js would.
 */
export const BUILD_URL = "https://vulnradar.dev";
export const OPERATOR_URL = "https://scanner.example.com";

(globalThis as Record<string, unknown>).__BUILD_APP_URL__ = BUILD_URL;
process.env.NEXT_PUBLIC_APP_URL = OPERATOR_URL;
