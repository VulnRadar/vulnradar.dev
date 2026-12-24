import { describe, expect, it } from "vitest";
import checks from "@/lib/scanner/checks-data/headers.json";

/**
 * A site that pastes an example from /checks/csp-missing must not get new CSP
 * findings from it for a directive the example left out.
 */
const examples = checks.find((c) => c.id === "csp-missing")!.codeExamples;

describe("the csp-missing examples", () => {
  it.each(examples.map((e) => [e.label, e.code] as const))(
    "%s sets every directive the other CSP checks ask for",
    (label, code) => {
      const wanted = ["default-src", "object-src", "base-uri", "form-action"];
      // A browser ignores frame-ancestors in a meta tag.
      if (label !== "HTML Meta Tag") wanted.push("frame-ancestors");
      for (const directive of wanted) expect(code).toContain(`${directive} '`);
    },
  );
});
