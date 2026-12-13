/**
 * Which failure screen a refused scan gets, from the v4 error code
 * (describeFailure in components/scanner/dashboard-error-state.tsx). The code
 * is the answer when the server sent one; the sentence is only the fallback
 * for a failure that never reached it.
 */
import { describe, expect, it } from "vitest";
import { describeFailure } from "@/components/scanner/dashboard-error-state";

describe("describeFailure with a v4 code", () => {
  it("shows a blocked target for BLOCKED whatever the sentence says", () => {
    expect(describeFailure("Nope.", 403, "BLOCKED").kind).toBe("blocked");
  });

  it("shows the validation screen for INVALID_REQUEST and INVALID_ID", () => {
    expect(describeFailure("Bad body.", 400, "INVALID_REQUEST").kind).toBe(
      "validation",
    );
    expect(describeFailure("Bad id.", 400, "INVALID_ID").kind).toBe(
      "validation",
    );
  });

  it("tells the three 429s apart by code", () => {
    // Same status, same sentence: only the code differs.
    const sentence = "Slow down.";
    expect(describeFailure(sentence, 429, "TARGET_RATE_LIMIT").kind).toBe(
      "target_busy",
    );
    expect(describeFailure(sentence, 429, "CONCURRENT_SCAN_LIMIT").kind).toBe(
      "too_many_running",
    );
    expect(describeFailure(sentence, 429, "RATE_LIMITED").kind).toBe(
      "rate_limit",
    );
  });

  it("lets a caller that knows the kind override the code", () => {
    expect(
      describeFailure("x", 422, "INVALID_REQUEST", "auth_failed").kind,
    ).toBe("auth_failed");
  });

  it("still classifies a failure with no code from its status", () => {
    expect(describeFailure("Something broke.", 503).kind).toBe("server");
  });
});
