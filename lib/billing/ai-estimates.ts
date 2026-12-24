/**
 * Plan token budgets are metered in tokens, which nobody can picture. The
 * pricing page shows "about N" verifications or reviews instead, worked out
 * from the plan's own token limit with the two per-job figures below.
 */

// One finding verification on an empty page at the default settings reserves
// about 22k tokens (changelog: "about 22k tokens with the default settings";
// AI_VERIFY_MAX_TOKENS 6000 plus the system prompt and finding prompt
// counted at one token per byte). Real calls usually spend less.
export const TOKENS_PER_VERIFICATION = 22_000;

// One GitHub review is bounded by GITHUB_REVIEW_MAX_TOKENS_PER_RUN, the 300k
// input a single run may send (lib/config/config-values.ts). A small repo
// costs far less; this is a full-size one.
export const TOKENS_PER_GITHUB_REVIEW = 300_000;

/**
 * Whole jobs a token budget buys, rounded down to a number worth printing
 * (1s under 10, 5s under 100, 50s under 1,000, 100s above) and never below 1.
 */
export function approxJobs(tokens: number, tokensPerJob: number): number {
  const n = Math.floor(tokens / tokensPerJob);
  const step = n < 10 ? 1 : n < 100 ? 5 : n < 1000 ? 50 : 100;
  return Math.max(1, Math.floor(n / step) * step);
}
