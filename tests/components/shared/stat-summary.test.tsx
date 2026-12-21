import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  StatSummary,
  barShares,
  type StatSummaryPart,
} from "@/components/shared/stat-summary";

/**
 * StatSummary is for numbers that are parts of a whole (ledger 6k10, 6k17):
 * the total as text, a thin proportional bar, a legend of dot, count and
 * label. The assertions are the mocked behaviours, one each.
 */
const PARTS: StatSummaryPart[] = [
  {
    key: "clean",
    label: "clean",
    count: 2,
    tone: "ok",
    href: "/shares?s=clean",
  },
  { key: "warn", label: "have warnings", count: 2, tone: "warn" },
  { key: "bad", label: "exploitable", count: 1, tone: "severity-critical" },
];

const SEVERITIES: StatSummaryPart[] = [
  { key: "critical", label: "Critical", count: 0, tone: "severity-critical" },
  { key: "high", label: "High", count: 2, tone: "severity-high" },
  { key: "medium", label: "Medium", count: 1, tone: "severity-medium" },
  { key: "low", label: "Low", count: 0, tone: "severity-low" },
  {
    key: "info",
    label: "Info",
    count: 7,
    tone: "severity-info",
    inBar: false,
  },
];

function html(
  parts: StatSummaryPart[],
  extra: Partial<Parameters<typeof StatSummary>[0]> = {},
) {
  return renderToStaticMarkup(
    <StatSummary parts={parts} totalLabel="links live" {...extra} />,
  );
}

function segments(out: string): number {
  return (out.match(/flex:\d+ 1 0%/g) ?? []).length;
}

describe("barShares", () => {
  it("is proportional and sums to 100", () => {
    const shares = barShares(PARTS);
    expect(shares.map((s) => s.percent)).toEqual([40, 40, 20]);
    expect(shares.reduce((n, s) => n + s.percent, 0)).toBeCloseTo(100);
  });

  it("skips a part at zero and a part left out of the bar", () => {
    const shares = barShares([
      { key: "a", label: "a", count: 3, tone: "severity-high" },
      { key: "b", label: "b", count: 0, tone: "severity-low" },
      {
        key: "info",
        label: "info",
        count: 9,
        tone: "severity-info",
        inBar: false,
      },
    ]);
    expect(shares).toEqual([{ key: "a", percent: 100 }]);
  });
});

describe("StatSummary markup", () => {
  it("prints the total as text, summed over every part", () => {
    expect(html(PARTS)).toMatch(/<b[^>]*>5<\/b>links live/);
  });

  it("takes an explicit total over the sum", () => {
    expect(html(PARTS, { total: 12 })).toMatch(/<b[^>]*>12<\/b>links live/);
  });

  it("draws one bar segment per part above zero, grown by its count", () => {
    const out = html(PARTS);
    expect(out).toContain("flex:2 1 0%");
    expect(out).toContain("flex:1 1 0%");
    expect(segments(out)).toBe(3);
  });

  it("hides the bar from assistive tech and keeps the legend as text", () => {
    const out = html(PARTS);
    expect(out).toMatch(/<div aria-hidden="true" class="flex h-1\.5 gap-0\.5/);
    expect(out).toContain("have warnings");
    expect(out).toContain("exploitable");
  });

  it("keeps a part at zero in the legend with a muted hollow dot", () => {
    const out = html([
      { key: "a", label: "critical", count: 0, tone: "severity-critical" },
      { key: "b", label: "high", count: 4, tone: "severity-high" },
    ]);
    expect(out).toContain("ring-inset ring-muted-foreground/50");
    expect(out).toContain("critical");
    expect(segments(out)).toBe(1);
    // the zero dot does not take the tone colour
    expect(out).not.toContain("bg-[hsl(var(--severity-critical))]");
  });

  it("makes a legend entry with an href a real link", () => {
    expect(html(PARTS)).toContain('href="/shares?s=clean"');
  });

  it("makes a legend entry with onClick a button with pressed state", () => {
    const out = html([
      {
        key: "a",
        label: "clean",
        count: 1,
        tone: "ok",
        onClick: () => {},
        active: true,
      },
    ]);
    expect(out).toMatch(/<button[^>]*aria-pressed="true"/);
  });

  it("takes the colour from an existing token, with ok and warn as aliases", () => {
    const out = html(PARTS);
    expect(out).toContain("bg-[hsl(var(--success))]");
    expect(out).toContain("bg-[hsl(var(--warning))]");
    expect(out).toContain("bg-[hsl(var(--severity-critical))]");
  });

  it("never colours the count itself", () => {
    expect(html(PARTS)).not.toMatch(/<b[^>]*text-\[hsl/);
  });
});

describe("StatSummary strip layout (the severity strip)", () => {
  it("is five equal columns on a phone and a wrapping row from sm, one entry per part", () => {
    const out = html(SEVERITIES, { layout: "strip" });
    expect(out).toContain(
      "grid grid-cols-5 gap-x-2 gap-y-1 sm:flex sm:flex-wrap sm:gap-x-4",
    );
    expect(out.match(/<li /g)).toHaveLength(5);
  });

  it("has no total text", () => {
    const out = html(SEVERITIES, { layout: "strip", totalLabel: "links" });
    expect(out).not.toContain("links");
  });

  it("leaves info out of the bar", () => {
    expect(segments(html(SEVERITIES, { layout: "strip" }))).toBe(2);
  });

  it("turns the bar green with the note when nothing is above info", () => {
    const quiet = SEVERITIES.map((p) =>
      p.key === "info" ? p : { ...p, count: 0 },
    );
    const out = html(quiet, {
      layout: "strip",
      emptyNote: "Nothing above info",
    });
    expect(out).toContain("Nothing above info");
    expect(out).toContain('class="flex-1 bg-[hsl(var(--success))]"');
  });

  it("does not draw the note while something is above info", () => {
    const out = html(SEVERITIES, {
      layout: "strip",
      emptyNote: "Nothing above info",
    });
    expect(out).not.toContain("Nothing above info");
  });

  it("names the block and draws the hint beside the bar", () => {
    const out = html(SEVERITIES, {
      layout: "strip",
      label: "Findings by severity",
      hint: <i data-hint />,
      "data-tour": "scanSeverity",
    });
    expect(out).toContain('role="group"');
    expect(out).toContain('aria-label="Findings by severity"');
    expect(out).toContain('data-tour="scanSeverity"');
    expect(out.indexOf("data-hint")).toBeGreaterThan(out.indexOf("flex:"));
  });

  it("makes a filtering count a 44px target on a phone, and a plain one not", () => {
    const filtered = html(
      SEVERITIES.map((p) => ({ ...p, onClick: () => {} })),
      { layout: "strip" },
    );
    expect(filtered).toContain("max-sm:min-h-11");
    expect(html(SEVERITIES, { layout: "strip" })).not.toContain("min-h-11");
  });

  it("keeps a zero count at full muted strength", () => {
    expect(html(SEVERITIES, { layout: "strip" })).not.toMatch(
      /text-muted-foreground\/\d/,
    );
  });
});
