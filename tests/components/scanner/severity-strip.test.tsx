/**
 * The severity counts of a result, drawn once (owner, 2026-12-08): a thin
 * proportional bar of everything above info, then a dot, the count and the
 * label for each level. A level at zero recedes to a hollow dot, and a result
 * with nothing above info says so on a green bar. The counts are the filter of
 * the findings list below.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Severity } from "@/lib/scanner/types";
import { SeverityStrip } from "@/components/scanner/severity-strip";
import {
  barSegments,
  parseSeverityFilter,
  pressSeverity,
  serializeSeverityFilter,
} from "@/components/scanner/severity-filter";
import { SEVERITY_ORDER } from "@/components/scanner/severity-badge";

const counts = (over: Partial<Record<Severity, number>> = {}) => ({
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  info: 0,
  ...over,
});

describe("barSegments", () => {
  it("is proportional, sums to 100 and leaves out zero levels", () => {
    const segs = barSegments(
      counts({ critical: 1, high: 1, medium: 6, low: 7 }),
    );
    expect(segs.map((s) => s.severity)).toEqual([
      "critical",
      "high",
      "medium",
      "low",
    ]);
    expect(segs.map((s) => s.count)).toEqual([1, 1, 6, 7]);
    expect(segs.reduce((n, s) => n + s.percent, 0)).toBeCloseTo(100);
    expect(segs[2].percent).toBeCloseTo((6 / 15) * 100);
  });

  it("excludes info, so a result of nothing but info has no segments", () => {
    expect(barSegments(counts({ info: 9 }))).toEqual([]);
    const segs = barSegments(counts({ low: 2, info: 40 }));
    expect(segs).toHaveLength(1);
    expect(segs[0].percent).toBe(100);
  });
});

describe("SeverityStrip", () => {
  it("renders the five counts in order, each with its label", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip
        counts={counts({ critical: 1, high: 2, medium: 3, low: 4, info: 5 })}
      />,
    );
    const order = SEVERITY_ORDER.map((s) =>
      html.indexOf(`data-severity="${s}"`),
    );
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const label of ["Critical", "High", "Medium", "Low", "Info"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("gives a zero count the muted hollow dot and a nonzero one its colour", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip counts={counts({ high: 2 })} />,
    );
    expect(html.match(/data-dot="zero"/g)).toHaveLength(4);
    expect(html).toContain('data-dot="high"');
    expect(html).toContain("ring-muted-foreground/50");
    expect(html).toContain("text-muted-foreground/60");
  });

  it("draws segments with flex proportional to the count and none for info", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip counts={counts({ critical: 1, medium: 3, info: 8 })} />,
    );
    expect(html).toContain('data-segment="critical"');
    expect(html).toContain('data-segment="medium"');
    expect(html).not.toContain('data-segment="info"');
    expect(html).toMatch(/data-segment="medium"[^>]*style="flex:3"/);
    expect(html).toMatch(/data-segment="critical"[^>]*style="flex:1"/);
  });

  it("says nothing above info, on a green bar, when there is nothing else", () => {
    for (const c of [counts(), counts({ info: 3 })]) {
      const html = renderToStaticMarkup(<SeverityStrip counts={c} />);
      expect(html).toContain("Nothing above info");
      expect(html).toContain("bg-[hsl(var(--success))]");
      expect(html).not.toContain("data-segment=");
    }
  });

  it("does not say it when something above info exists", () => {
    expect(
      renderToStaticMarkup(<SeverityStrip counts={counts({ low: 1 })} />),
    ).not.toContain("Nothing above info");
  });

  it("hides the bar from assistive tech: the counts are the accessible text", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip counts={counts({ high: 1 })} />,
    );
    expect(html).toMatch(/<div aria-hidden="true"[^>]*data-severity-bar/);
  });

  it("is five equal columns on a phone with the number over the label", () => {
    const html = renderToStaticMarkup(<SeverityStrip counts={counts()} />);
    expect(html).toContain("grid-cols-5");
    expect(html).toContain("flex-col");
    expect(html).toContain("sm:flex-row");
  });

  it("renders plain text without a filter and buttons with one", () => {
    const plain = renderToStaticMarkup(
      <SeverityStrip counts={counts({ high: 1 })} />,
    );
    expect(plain).not.toContain("<button");
    const filtered = renderToStaticMarkup(
      <SeverityStrip
        counts={counts({ high: 1 })}
        filter={{ active: new Set(SEVERITY_ORDER), onPress: () => {} }}
      />,
    );
    expect(filtered.match(/<button/g)).toHaveLength(5);
    // Everything on: nothing is pressed.
    expect(filtered).not.toContain('aria-pressed="true"');
  });

  it("marks the narrowed level pressed and fades the others", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip
        counts={counts({ high: 1, low: 2 })}
        filter={{ active: new Set<Severity>(["high"]), onPress: () => {} }}
      />,
    );
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      /aria-pressed="true"[^>]*data-severity="high"|data-severity="high"[^>]*aria-pressed="true"/,
    );
    expect(html).toContain("opacity-50");
  });

  it("makes each count a 44px target on a phone", () => {
    const html = renderToStaticMarkup(
      <SeverityStrip
        counts={counts()}
        filter={{ active: new Set(SEVERITY_ORDER), onPress: () => {} }}
      />,
    );
    expect(html).toContain("min-h-11");
  });
});

describe("the strip's filter", () => {
  it("narrows to the pressed level from everything", () => {
    expect([...pressSeverity(new Set(SEVERITY_ORDER), "high")]).toEqual([
      "high",
    ]);
  });

  it("adds and drops levels once narrowed", () => {
    const one = new Set<Severity>(["high"]);
    expect([...pressSeverity(one, "low")].sort()).toEqual(["high", "low"]);
    expect([
      ...pressSeverity(new Set<Severity>(["high", "low"]), "low"),
    ]).toEqual(["high"]);
  });

  it("goes back to everything when the last level is dropped or the fifth added", () => {
    expect(pressSeverity(new Set<Severity>(["high"]), "high").size).toBe(5);
    expect(
      pressSeverity(
        new Set<Severity>(["critical", "high", "medium", "low"]),
        "info",
      ).size,
    ).toBe(5);
  });

  it("round-trips through ?fsev=, and treats an empty or bad value as everything", () => {
    expect(serializeSeverityFilter(new Set(SEVERITY_ORDER))).toBeNull();
    expect(
      serializeSeverityFilter(new Set<Severity>(["low", "critical"])),
    ).toBe("critical,low");
    expect(parseSeverityFilter("critical,low")).toEqual(
      new Set(["critical", "low"]),
    );
    expect(parseSeverityFilter("").size).toBe(5);
    expect(parseSeverityFilter("nonsense").size).toBe(5);
  });
});
