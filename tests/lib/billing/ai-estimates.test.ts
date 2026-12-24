import { describe, it, expect } from "vitest";
import {
  approxJobs,
  TOKENS_PER_GITHUB_REVIEW,
  TOKENS_PER_VERIFICATION,
} from "@/lib/billing/ai-estimates";

describe("approxJobs", () => {
  it("turns each plan's token limit into a friendly count", () => {
    expect(approxJobs(80_000, TOKENS_PER_VERIFICATION)).toBe(3);
    expect(approxJobs(2_000_000, TOKENS_PER_VERIFICATION)).toBe(90);
    expect(approxJobs(8_000_000, TOKENS_PER_VERIFICATION)).toBe(350);
    expect(approxJobs(16_000_000, TOKENS_PER_VERIFICATION)).toBe(700);
    expect(approxJobs(1_000_000, TOKENS_PER_GITHUB_REVIEW)).toBe(3);
    expect(approxJobs(5_000_000, TOKENS_PER_GITHUB_REVIEW)).toBe(15);
    expect(approxJobs(10_000_000, TOKENS_PER_GITHUB_REVIEW)).toBe(30);
  });

  it("never says zero", () => {
    expect(approxJobs(1_000, TOKENS_PER_VERIFICATION)).toBe(1);
  });
});
