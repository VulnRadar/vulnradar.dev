import { describe, it, expect } from "vitest";
import type { AdvisoryView } from "@/components/admin/features/check-research/types";
import {
  advisoriesCsv,
  advisoriesLeft,
  advisoryStateWords,
  canDraftNow,
  changedFields,
  english,
  SEVERITIES,
  STATUS_TONE,
  gateSummary,
  rangeInWords,
  rangesInWords,
  sourceLabel,
} from "@/components/admin/features/check-research/format";
import { advisory, definition } from "./_fixtures";

describe("rangeInWords", () => {
  it("reads each interval kind as a sentence", () => {
    expect(rangeInWords({ introduced: "1.18.0", fixed: "1.20.1" })).toBe(
      "1.18.0 up to, not including, 1.20.1",
    );
    expect(rangeInWords({ introduced: "0", fixed: "2.0" })).toBe(
      "every version before 2.0",
    );
    expect(rangeInWords({ introduced: "1.0", lastAffected: "1.4" })).toBe(
      "1.0 through 1.4",
    );
    expect(rangeInWords({ introduced: "0", lastAffected: "1.4" })).toBe(
      "1.4 and every version before it",
    );
    expect(rangeInWords({ introduced: "3.1" })).toBe("3.1 and later");
    expect(rangeInWords({ introduced: "0" })).toBe("every version");
  });

  it("joins several and says when there is none", () => {
    expect(
      rangesInWords([
        { introduced: "1.0", fixed: "1.2" },
        { introduced: "2.0", fixed: "2.3" },
      ]),
    ).toBe("1.0 up to, not including, 1.2; 2.0 up to, not including, 2.3");
    expect(rangesInWords(null)).toBe("No range recorded");
  });
});

describe("gateSummary", () => {
  it("separates passed, refused, stale and not run", () => {
    expect(gateSummary(null, true).label).toBe("Gate not run");
    expect(gateSummary({ passed: true }, true).tone).toBe("ok");
    const refused = gateSummary({ passed: false, refusals: ["a", "b"] }, true);
    expect(refused).toMatchObject({ tone: "crit", lines: ["a", "b"] });
    expect(refused.label).toBe("Gate refused: 2 reasons");
    const stale = gateSummary({ passed: true }, false);
    expect(stale.tone).toBe("warn");
    expect(stale.label).toBe("Edited since the gate ran");
  });
});

describe("advisory states", () => {
  it("offers Draft now only where a draft is possible", () => {
    expect(canDraftNow(advisory({ state: "draft-ready" }))).toBe(true);
    expect(canDraftNow(advisory({ state: "below-threshold" }))).toBe(true);
    expect(canDraftNow(advisory({ state: "failed" }))).toBe(true);
    expect(canDraftNow(advisory({ state: "covered" }))).toBe(false);
    expect(canDraftNow(advisory({ state: "unprovable" }))).toBe(false);
    expect(canDraftNow(advisory({ state: "drafted" }))).toBe(true);
    expect(
      canDraftNow(
        advisory({
          state: "skipped",
          stateNote: "The model skipped it: not a version check",
        }),
      ),
    ).toBe(true);
    expect(
      canDraftNow(advisory({ state: "skipped", stateNote: "withdrawn" })),
    ).toBe(false);
  });

  it("names the built-in check that covers one", () => {
    expect(
      advisoryStateWords(advisory({ state: "covered", coveredBy: "x-1" }))
        .label,
    ).toBe("Covered by x-1");
  });
});

describe("sources and changes", () => {
  it("prints the three source names the way the run log does", () => {
    expect(sourceLabel("osv")).toBe("OSV (incl. GitHub advisories)");
    expect(sourceLabel("nvd")).toBe("NVD");
    expect(sourceLabel("kev")).toBe("CISA KEV");
  });

  it("lists only the fields that differ", () => {
    const changes = changedFields(
      definition(),
      definition({ severity: "critical", kev: { dateAdded: "2026-01-02" } }),
    );
    expect(changes.map((c) => c.label)).toEqual([
      "Severity",
      "Known exploited",
    ]);
    expect(changes[1]).toMatchObject({
      before: "Not listed",
      after: "Listed 2026-01-02",
    });
  });
});

describe("advisoriesLeft", () => {
  const run = {
    id: 1,
    trigger: "manual",
    status: "partial",
    startedAt: "2026-12-24T08:00:00Z",
    finishedAt: null,
    sources: { nvd: { status: "ok", count: 694 } },
    advisoriesSeen: 694,
    draftsCreated: 10,
    proposalsCreated: 0,
    tokensUsed: 0,
    // The exact text lib/check-research/run.ts writes (run.test.ts holds it).
    error: "394 advisories over the per-run limit of 300 were not stored",
  } as const;

  it("counts what a run that only hit its limit left behind", () => {
    expect(advisoriesLeft(run)).toBe(394);
  });

  it("stays an error when anything else went wrong", () => {
    expect(
      advisoriesLeft({ ...run, error: `${run.error}; draft for X: timeout` }),
    ).toBeNull();
    expect(
      advisoriesLeft({
        ...run,
        sources: { nvd: { status: "failed", count: 0 } },
      }),
    ).toBeNull();
  });
});

describe("advisoriesCsv", () => {
  it("writes a row per advisory and defuses a title that is a formula", () => {
    const csv = advisoriesCsv([
      {
        id: "CVE-2026-1",
        advisoryId: "nvd:CVE-2026-1",
        source: "nvd",
        cveIds: ["CVE-2026-1"],
        product: "nginx",
        ranges: [{ introduced: "0", fixed: "1.2.3" }],
        severity: "high",
        kev: true,
        state: "draft-ready",
        title: "=HYPERLINK(1)",
      } as unknown as AdvisoryView,
    ]);
    const [, row] = csv.split("\r\n");
    expect(row).toMatch(
      /^CVE-2026-1,CVE-2026-1,nginx,every version before 1\.2\.3,high,yes,/,
    );
    expect(row).toContain("'=HYPERLINK(1)");
  });
});

describe("messages built from a stored id", () => {
  it("has one for every severity, status, run status and proposal", () => {
    const keys = [
      ...SEVERITIES.map((s) => `severity.${s}`),
      ...Object.keys(STATUS_TONE).map((s) => `checkStatus.${s}`),
      ...["running", "ok", "partial", "failed"].map((s) => `runStatus.${s}`),
      ...["update", "retire", "upstream"].map((p) => `proposal.${p}`),
      ...["fire", "quiet"].flatMap((e) =>
        ["Fired", "Quiet"].map((f) => `gate.case.${e}${f}`),
      ),
    ];
    // A missing message comes back as its own dotted key.
    for (const key of keys)
      expect(english(key), key).not.toContain(`research.${key}`);
  });
});
