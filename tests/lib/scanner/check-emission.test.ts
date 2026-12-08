import { describe, it, expect } from "vitest";
import { getCheckEmission } from "@/lib/scanner/check-emission";
import { detectors as contentDetectors } from "@/lib/scanner/checks/content";
import { detectors as headerDetectors } from "@/lib/scanner/checks/headers";

/**
 * target-blank-no-noopener and the legacy open-redirect were silent stubs
 * while their /checks pages still existed, and answered "yes, it runs as part
 * of every scan" for ids no scan could report. Both are retired now: the
 * detector and the checks-data entry are gone and each id answers a 301
 * (tests/lib/seo/retired-checks.test.ts), so nothing is left to flag.
 */
describe("retired stubs are gone", () => {
  it("has no detector for either id", () => {
    expect(headerDetectors["target-blank-no-noopener"]).toBeUndefined();
    expect(contentDetectors["open-redirect"]).toBeUndefined();
  });

  it("leaves a live check promising its own id", () => {
    expect(getCheckEmission("directory-listing").emitted).toBe(true);
    expect(getCheckEmission("clickjack-missing").emitted).toBe(true);
    expect(getCheckEmission("page-anchor-target-blank-no-noopener")).toEqual({
      emitted: true,
      emittedAs: [],
      documentationOnly: false,
    });
  });
});
