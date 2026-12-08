/**
 * The dashboard's edge with the v4 contract (app/dashboard/v4-scan.ts): what a
 * refused create means, and a v4 Scan as the result components read it.
 */
import { describe, it, expect } from "vitest";
import {
  readCreateRefusal,
  scanResultFromV4,
  summaryWithCounts,
} from "@/app/dashboard/v4-scan";
import type { V4Scan } from "@/lib/api/v4/public-types";

describe("summaryWithCounts", () => {
  it("fills a severity the Scan left out with zero", () => {
    expect(summaryWithCounts({ high: 2, total: 2 })).toEqual({
      critical: 0,
      high: 2,
      medium: 0,
      low: 0,
      info: 0,
      total: 2,
    });
  });

  it("works the total out when the Scan carries none", () => {
    expect(summaryWithCounts({ critical: 1, low: 3 }).total).toBe(4);
  });

  it("reads a missing summary as an empty one", () => {
    expect(summaryWithCounts(undefined).total).toBe(0);
  });
});

describe("scanResultFromV4", () => {
  const scan: Omit<V4Scan, "id"> = {
    url: "https://example.test/",
    scannedAt: "2026-12-01T10:00:00.000Z",
    duration: 1200,
    summary: { medium: 1, total: 1 },
    findings: [],
    tags: [{ tag: "prod", source: "user" }],
    diffAgainst: { newIds: ["a"], fixedIds: [] },
  };

  it("completes the summary and keeps everything else under its own name", () => {
    const result = scanResultFromV4(scan);

    expect(result.summary).toEqual({
      critical: 0,
      high: 0,
      medium: 1,
      low: 0,
      info: 0,
      total: 1,
    });
    expect(result.url).toBe(scan.url);
    expect(result).toMatchObject({
      tags: scan.tags,
      diffAgainst: scan.diffAgainst,
    });
  });
});

describe("readCreateRefusal", () => {
  it("treats DAILY_LIMIT as the plan limit and nothing else", () => {
    expect(
      readCreateRefusal(429, {
        error: "Daily scan limit reached.",
        code: "DAILY_LIMIT",
        requestId: "r1",
        details: { limit: 5, used: 5, remaining: 0 },
      }),
    ).toEqual({ kind: "daily_limit" });
  });

  it("does not read a 429 as the plan limit from its sentence", () => {
    // The wording of a refusal is not a contract. A concurrency 429 that
    // happens to mention the scan limit must not open the upgrade modal.
    const refusal = readCreateRefusal(429, {
      error: "You have hit your daily scan limit of running scans.",
      code: "CONCURRENT_SCAN_LIMIT",
      requestId: "r2",
    });

    expect(refusal.kind).toBe("error");
    expect(refusal).toMatchObject({
      code: "CONCURRENT_SCAN_LIMIT",
      status: 429,
    });
  });

  it("reads a failed login from the authReport the 422 carries", () => {
    expect(
      readCreateRefusal(422, {
        error: "Authenticated scan aborted: bad password",
        code: "INVALID_REQUEST",
        requestId: "r3",
        details: { authReport: { status: "failed", reason: "bad password" } },
      }),
    ).toEqual({ kind: "auth_failed", reason: "bad password" });
  });

  it("reads a failed login from the AUTH_FAILED code too", () => {
    expect(
      readCreateRefusal(422, {
        error: "The login did not work.",
        code: "AUTH_FAILED",
        requestId: "r4",
      }),
    ).toEqual({ kind: "auth_failed", reason: "The login did not work." });
  });

  it("does not call a 422 without a login report a failed login", () => {
    expect(
      readCreateRefusal(422, {
        error: "url must be a string",
        code: "INVALID_REQUEST",
        requestId: "r5",
      }).kind,
    ).toBe("error");
  });

  it("carries the code, the status and the reason a target is blocked", () => {
    expect(
      readCreateRefusal(403, {
        error: "This target cannot be scanned.",
        code: "BLOCKED",
        requestId: "r6",
        details: { reason: "Restricted for compliance reasons." },
      }),
    ).toEqual({
      kind: "error",
      message: "This target cannot be scanned.",
      reason: "Restricted for compliance reasons.",
      status: 403,
      code: "BLOCKED",
    });
  });

  it("falls back to the caller's sentence for a body that is not an envelope", () => {
    expect(readCreateRefusal(502, "<html>bad gateway</html>")).toEqual({
      kind: "error",
      message: "An unexpected error occurred.",
      reason: null,
      status: 502,
      code: null,
    });
  });
});
