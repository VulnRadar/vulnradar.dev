import { describe, expect, it } from "vitest";
import {
  describeRange,
  formatVersion,
  inRange,
  parseVersion,
  previousRelease,
  rangeParses,
  rangesCover,
  rangesOverlap,
} from "@/lib/scanner/version-range";

describe("parseVersion", () => {
  it("reads numbers and one trailing letter", () => {
    expect(parseVersion("1.1.1k")).toEqual({ parts: [1, 1, 1], letter: "k" });
    expect(parseVersion("v2.4.49")).toEqual({ parts: [2, 4, 49], letter: "" });
    expect(parseVersion("10")).toEqual({ parts: [10], letter: "" });
  });

  it("refuses build metadata, a distro revision, a milestone, a wildcard and a prerelease", () => {
    for (const raw of [
      "1.2.3+build.5",
      "1.18.0-0ubuntu1",
      "9.0.0.M1",
      "2.4.x",
      "2.4.*",
      "1.2.3-rc1",
      "1.1.1a1",
      "",
      "latest",
    ])
      expect(parseVersion(raw), raw).toBeNull();
  });
});

describe("inRange", () => {
  it("reads OpenSSL letters in order", () => {
    const ranges = [{ introduced: "1.1.1", fixed: "1.1.1k" }];
    expect(inRange("1.1.1", ranges)).toBe(true);
    expect(inRange("1.1.1j", ranges)).toBe(true);
    expect(inRange("1.1.1k", ranges)).toBe(false);
    expect(inRange("1.1.1l", ranges)).toBe(false);
    expect(inRange("1.1.0l", ranges)).toBe(false);
  });

  it("compares Apache 2.4 numerically, not as text", () => {
    const ranges = [{ introduced: "2.4.49", lastAffected: "2.4.50" }];
    expect(inRange("2.4.49", ranges)).toBe(true);
    expect(inRange("2.4.50", ranges)).toBe(true);
    expect(inRange("2.4.51", ranges)).toBe(false);
    expect(inRange("2.4.5", ranges)).toBe(false);
    expect(inRange("2.4.x", ranges)).toBe(false);
  });

  it("keeps Tomcat lines apart and refuses a milestone", () => {
    const ranges = [
      { introduced: "9.0.0", fixed: "9.0.31" },
      { introduced: "8.5.0", fixed: "8.5.51" },
    ];
    expect(inRange("9.0.30", ranges)).toBe(true);
    expect(inRange("8.5.50", ranges)).toBe(true);
    expect(inRange("8.5.51", ranges)).toBe(false);
    expect(inRange("9.0.31", ranges)).toBe(false);
    expect(inRange("9.0.0.M1", ranges)).toBe(false);
  });

  it("never matches a prerelease, even inside the range", () => {
    expect(inRange("1.19.0-rc1", [{ introduced: "0", fixed: "2.0.0" }])).toBe(
      false,
    );
  });

  it("treats fixed as exclusive, lastAffected as inclusive and introduced 0 as the first release", () => {
    expect(inRange("1.20.1", [{ introduced: "0", fixed: "1.20.1" }])).toBe(
      false,
    );
    expect(inRange("0.0.1", [{ introduced: "0", fixed: "1.20.1" }])).toBe(true);
    expect(
      inRange("1.20.1", [{ introduced: "0", lastAffected: "1.20.1" }]),
    ).toBe(true);
    expect(inRange("99.0", [{ introduced: "3.0" }])).toBe(true);
  });

  it("never matches a range it cannot parse", () => {
    const bad = [{ introduced: "1.x", fixed: "2.0" }];
    expect(rangeParses(bad[0])).toBe(false);
    expect(inRange("1.5", bad)).toBe(false);
    expect(
      rangeParses({ introduced: "0", fixed: "2.0", lastAffected: "1.9" }),
    ).toBe(false);
  });
});

describe("rangesCover and rangesOverlap", () => {
  const wide = [{ introduced: "0", fixed: "2.0.0" }];
  it("covers a range inside it and not one that runs past it", () => {
    expect(rangesCover(wide, [{ introduced: "1.0.0", fixed: "1.5.0" }])).toBe(
      true,
    );
    expect(rangesCover(wide, [{ introduced: "1.0.0", fixed: "2.0.0" }])).toBe(
      true,
    );
    expect(
      rangesCover(wide, [{ introduced: "1.0.0", lastAffected: "2.0.0" }]),
    ).toBe(false);
    expect(rangesCover(wide, [{ introduced: "1.0.0" }])).toBe(false);
    expect(
      rangesCover(
        [{ introduced: "1.0.0", fixed: "2.0.0" }],
        [{ introduced: "0", fixed: "1.5.0" }],
      ),
    ).toBe(false);
  });

  it("joins touching ranges before judging", () => {
    const split = [
      { introduced: "0", fixed: "1.2.0" },
      { introduced: "1.2.0", fixed: "2.0.0" },
    ];
    expect(rangesCover(split, [{ introduced: "1.0.0", fixed: "1.5.0" }])).toBe(
      true,
    );
  });

  it("never covers a range it cannot parse", () => {
    expect(rangesCover(wide, [{ introduced: "1.x", fixed: "1.5" }])).toBe(
      false,
    );
  });

  it("overlaps when a version could be in both, not at an exclusive end", () => {
    expect(rangesOverlap(wide, [{ introduced: "1.9.0", fixed: "3.0.0" }])).toBe(
      true,
    );
    expect(rangesOverlap(wide, [{ introduced: "2.0.0", fixed: "3.0.0" }])).toBe(
      false,
    );
    expect(
      rangesOverlap(
        [{ introduced: "0", lastAffected: "2.0.0" }],
        [{ introduced: "2.0.0" }],
      ),
    ).toBe(true);
  });
});

describe("previousRelease and describeRange", () => {
  it("steps back one patch or one letter, and not past a zero", () => {
    const prev = (v: string) => {
      const p = previousRelease(parseVersion(v)!);
      return p ? formatVersion(p) : null;
    };
    expect(prev("1.20.1")).toBe("1.20.0");
    expect(prev("1.1.1k")).toBe("1.1.1j");
    expect(prev("1.1.1a")).toBe("1.1.1");
    expect(prev("2.0.0")).toBeNull();
  });

  it("says the range in words", () => {
    expect(describeRange({ introduced: "0.6.18", fixed: "1.20.1" })).toBe(
      "affected from 0.6.18 up to, not including, 1.20.1",
    );
    expect(describeRange({ introduced: "0", lastAffected: "2.4.50" })).toBe(
      "affected from the first release up to and including 2.4.50",
    );
  });
});
