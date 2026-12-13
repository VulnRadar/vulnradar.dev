import { describe, expect, it } from "vitest";

import { errorBody } from "@/lib/api/error-envelope";
import { errorCodeOf, projectError } from "@/lib/api/v4/adapters/error";

import { v3Cases } from "./_schema";

function project(name: string) {
  const c = v3Cases("errors")[name];
  return projectError(structuredClone(c.body), c.status, "req-ambient");
}

describe("error code precedence (spec 7.2)", () => {
  it("prefers statusCode, then code, then paused, then the status default", () => {
    expect(errorCodeOf({ statusCode: "BLOCKED", code: "FORBIDDEN" }, 403)).toBe(
      "BLOCKED",
    );
    expect(errorCodeOf({ code: "SCOPE_MISSING" }, 403)).toBe("SCOPE_MISSING");
    expect(errorCodeOf({ paused: true }, 503)).toBe("SERVICE_PAUSED");
    expect(errorCodeOf({}, 404)).toBe("NOT_FOUND");
  });

  it("skips a name outside the registry or one that does not travel with the status", () => {
    expect(project("adminOwnCode").code).toBe("FORBIDDEN");
    expect(project("codeNotForStatus").code).toBe("INVALID_REQUEST");
  });
});

describe("the v4 error envelope", () => {
  it("moves the quota figures into details, camelCase, unlimited as null", () => {
    expect(project("dailyLimit")).toEqual({
      error:
        "Daily scan limit reached. Upgrade your plan or wait until midnight UTC for the limit to reset.",
      code: "DAILY_LIMIT",
      requestId: "req-ambient",
      details: {
        limit: 150,
        used: 150,
        remaining: 0,
        resetsAt: "2026-11-21T00:00:00.000Z",
      },
    });
    expect(project("keyBudgetUnlimitedSpelling").details).toMatchObject({
      limit: null,
      remaining: null,
    });
  });

  it("moves BLOCKED's explanation to details.reason", () => {
    expect(project("blocked")).toEqual({
      error: "This target cannot be scanned.",
      code: "BLOCKED",
      requestId: "req-ambient",
      details: {
        reason:
          "This domain or IP address has been restricted from scanning for security, privacy, or compliance reasons.",
      },
    });
  });

  it("strips status, statusCode, paused and success", () => {
    for (const name of [
      "paused",
      "legacyHelper",
      "apiResponseFailV3",
      "concurrent",
    ]) {
      const out = project(name);
      for (const key of ["status", "statusCode", "paused", "success"]) {
        expect(out, `${name}.${key}`).not.toHaveProperty(key);
        expect(out.details ?? {}, `${name}.details.${key}`).not.toHaveProperty(
          key,
        );
      }
    }
    expect(project("paused").code).toBe("SERVICE_PAUSED");
  });

  it("keeps the handler's request id over the ambient one", () => {
    expect(project("legacyHelper").requestId).toBe("req-0f9e8d7c");
  });

  it("keeps a details object as it is", () => {
    expect(project("validation").details).toEqual({
      issues: [{ path: ["url"], message: "Required" }],
    });
  });

  it("uses message when there is no error, and the code's meaning when there is neither", () => {
    expect(project("messageOnly").error).toBe(
      "Could not generate an AI summary for this scan.",
    );
    expect(project("notJson")).toEqual({
      error: "Something failed on the server.",
      code: "INTERNAL_ERROR",
      requestId: "req-ambient",
    });
  });

  it("leaves an answer that is already the v4 envelope unchanged", () => {
    const already = v3Cases("errors").alreadyV4;
    expect(project("alreadyV4")).toEqual(already.body);
    const built = errorBody({
      version: "v4",
      status: 429,
      code: "CONCURRENT_SCAN_LIMIT",
      message: "Too many scans running.",
      requestId: "req-9",
      details: { running: 3 },
    });
    expect(projectError(built, 429, "other")).toEqual(built);
  });
});
