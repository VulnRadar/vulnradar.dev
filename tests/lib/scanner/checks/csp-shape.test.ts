import { describe, expect, it } from "vitest";
import { combinedPolicy } from "@/lib/scanner/checks/_csp-shape";

describe("several policies read as the one a browser enforces", () => {
  it("leaves a single policy as it was sent", () => {
    expect(combinedPolicy(["Default-Src 'Self';  img-src *;"])).toBe(
      "Default-Src 'Self';  img-src *;",
    );
    expect(combinedPolicy(["", " "])).toBe("");
  });

  it.each([
    // Its host adds a framing rule to the site's own policy.
    [["frame-ancestors 'none'", "script-src *"], "script-src *"],
    // What one allows and the other forbids is forbidden.
    [
      ["script-src 'self' 'unsafe-inline'", "script-src 'self'"],
      "script-src 'self'",
    ],
    [["default-src 'self'", "script-src *"], "script-src 'self'"],
    [["default-src *", "default-src 'none'"], "default-src 'none'"],
    // Both allow it, so it is allowed.
    [
      ["script-src 'unsafe-eval'", "script-src a.test 'unsafe-eval'"],
      "script-src 'unsafe-eval'",
    ],
  ])("%j holds %s", (policies, directive) => {
    expect(combinedPolicy(policies).split("; ")).toContain(directive);
  });

  it("keeps a directive that only one policy has", () => {
    const both = combinedPolicy(["base-uri 'none'", "img-src 'self'"]);
    expect(both).toBe("base-uri 'none'; img-src 'self'");
  });
});
