/**
 * The verdict panel under the scan: the words and numbers it prints follow the
 * reader's language, and it says what changed since the last scan.
 *
 * Rendered the way tests/lib/i18n/hooks.test.ts renders hooks: through
 * NextIntlClientProvider with react-dom/server, node environment, no DOM.
 */
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import type { ScanResult } from "@/lib/scanner/types";
import { readScanDiff } from "@/components/scanner/scan-diff";
import { CONFIDENCE_THRESHOLDS } from "@/lib/scanner/confidence";
import { readingCount } from "@/lib/history/scan-shape";
import { GRADE_RULES } from "@/lib/scanner/grade-rules";

vi.mock("@/lib/database/db", () => ({ default: {} }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null }),
}));

const { ScanSummary } = await import("@/components/scanner/scan-summary");

function result(over: Partial<ScanResult> = {}): ScanResult {
  return {
    url: "https://example.com/",
    scannedAt: new Date().toISOString(),
    duration: 1234,
    findings: [],
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
    ...over,
  };
}

async function html(
  locale: Locale,
  props: Partial<ComponentProps<typeof ScanSummary>> & { result: ScanResult },
): Promise<string> {
  const providerProps = {
    locale,
    messages: await getMessages(locale),
    timeZone: "UTC",
  } as unknown as ComponentProps<typeof NextIntlClientProvider>;
  return renderToStaticMarkup(
    <NextIntlClientProvider {...providerProps}>
      <ScanSummary {...props} />
    </NextIntlClientProvider>,
  );
}

describe("ScanSummary in the reader's language", () => {
  it("shows the French headline for a scan that did not finish, not the English one", async () => {
    const out = await html("fr", {
      result: result({ incomplete: ["dns"] }),
    });
    expect(out).toContain("Cette analyse ne s&#x27;est pas terminée");
    expect(out).not.toContain("This scan did not finish");
    expect(out).not.toContain("never finished");
  });

  it("translates every verdict headline in every language", async () => {
    const high = {
      id: "x",
      title: "t",
      severity: "high" as const,
      category: "headers" as const,
      description: "",
      evidence: "",
      riskImpact: "",
      explanation: "",
      fixSteps: [],
      codeExamples: [],
    };
    const cases: ScanResult[] = [
      result({ incomplete: ["dns"] }),
      result(),
      result({
        findings: [high],
        summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
      }),
    ];
    for (const locale of ["es", "fr", "de", "pt-BR", "ja"] as const) {
      for (const r of cases) {
        const out = await html(locale, { result: r });
        expect(out, locale).not.toMatch(
          /This scan did not finish|Nothing found on this scan|Actively exploitable|Review before you trust/,
        );
      }
    }
  });

  it("formats checks run for the locale: 1.234 in German, 1,234 in English", async () => {
    const r = result({ checksRun: 1234 });
    expect(await html("de", { result: r })).toContain("1.234");
    const en = await html("en", { result: r });
    expect(en).toContain("1,234");
    expect(en).not.toContain("1.234");
  });

  it("draws as many readings as its loading picture reserves", async () => {
    const summary = {
      critical: 0,
      high: 0,
      medium: 1,
      low: 0,
      info: 0,
      total: 1,
    };
    const every = {
      dangerScore: 7,
      sslGrade: "A" as const,
      engineConfidence: 95,
      checksRun: 1234,
      scanners: ["headers"],
    };
    for (const meta of [
      {},
      { checksRun: 0 },
      { sslGrade: "A" as const },
      every,
    ]) {
      const out = await html("en", {
        result: result({ ...meta, summary } as Partial<ScanResult>),
      });
      expect(out.match(/border-l border-t/g)).toHaveLength(
        readingCount(meta, 1),
      );
    }
  });

  it("keeps the /10 score as it is", async () => {
    expect(await html("de", { result: result({ dangerScore: 7 }) })).toContain(
      "7/10",
    );
  });

  it("words the duration and the confidence for the locale", async () => {
    const out = await html("de", {
      result: result({ duration: 1234, engineConfidence: 95 }),
    });
    expect(out).toContain("1,2");
    expect(out).toMatch(/95\s?%/);
  });

  it("announces a copied URL beside the copy button, in a live region", async () => {
    const out = await html("en", { result: result() });
    expect(out).toContain('aria-label="Copy scanned URL"');
    // The announcement is mounted empty before anything is copied.
    expect(out).toMatch(/<span[^>]*role="status"[^>]*aria-live="polite"/);
  });
});

describe("the new-since-last-scan line", () => {
  const withDiff = (diffAgainst: unknown, extra: Partial<ScanResult> = {}) =>
    ({ ...result(extra), diffAgainst }) as ScanResult;

  const DIFF = {
    newIds: ["a", "b", "c"],
    fixedIds: ["d", "e", "f", "g", "h"],
  };

  it("says how many are new and fixed, and links to Compare with this scan", async () => {
    const out = await html("en", {
      result: withDiff(DIFF),
      compareScanId: "abc123",
    });
    expect(out).toContain("3 new, 5 fixed since the previous scan");
    expect(out).toContain('href="/compare?b=abc123"');
  });

  it("names the date when the diff carries one", async () => {
    const out = await html("en", {
      result: withDiff({
        ...DIFF,
        previousScannedAt: "2026-10-12T09:00:00.000Z",
      }),
    });
    expect(out).toContain("3 new, 5 fixed since Oct 12, 2026");
  });

  it("is plain text without a scan id to compare", async () => {
    const out = await html("en", { result: withDiff(DIFF) });
    expect(out).toContain("3 new, 5 fixed");
    expect(out).not.toContain("/compare");
  });

  it("is in the reader's language", async () => {
    const out = await html("de", { result: withDiff(DIFF) });
    expect(out).toContain("3 neu, 5 behoben seit dem vorherigen Scan");
  });

  it("is absent on a scan with no diff, such as a first scan or a public view", async () => {
    const out = await html("en", { result: result() });
    expect(out).not.toContain("since the previous scan");
  });
});

describe("readScanDiff", () => {
  it("accepts the shape the v4 Scan carries, which names no previous scan id", () => {
    expect(
      readScanDiff({
        diffAgainst: { newIds: ["a"], fixedIds: [] },
      }),
    ).toEqual({ newIds: ["a"], fixedIds: [] });
  });

  it("still accepts a stored diff that has one", () => {
    expect(
      readScanDiff({
        diffAgainst: { previousScanId: 1, newIds: ["a"], fixedIds: [] },
      }),
    ).toEqual({ newIds: ["a"], fixedIds: [] });
  });

  it.each([
    ["nothing", {}],
    ["null", { diffAgainst: null }],
    ["a string", { diffAgainst: "x" }],
    [
      "ids that are not strings",
      { diffAgainst: { previousScanId: 1, newIds: [1], fixedIds: [] } },
    ],
    ["no fixed ids", { diffAgainst: { newIds: [] } }],
  ])("returns null for %s", (_label, input) => {
    expect(readScanDiff(input)).toBeNull();
  });

  it("drops a previous date it cannot read", () => {
    expect(
      readScanDiff({
        diffAgainst: {
          newIds: [],
          fixedIds: [],
          previousScannedAt: "not a date",
        },
      }),
    ).toEqual({ newIds: [], fixedIds: [] });
  });
});

describe("the verdict strip", () => {
  const F = (id: string, severity: string, title: string) =>
    ({
      id: `${id}--abc`,
      title,
      severity,
      category: "headers",
      description: "",
      evidence: "",
      riskImpact: "",
      explanation: "",
      fixSteps: [],
      codeExamples: [],
    }) as never;

  const full = (): ScanResult =>
    result({
      findings: [
        F("tls-cert-expired", "critical", "TLS Certificate Expiry"),
        F("weak-tls", "high", "Weak TLS Protocol Version"),
        F("csp-missing", "medium", "Missing CSP"),
      ],
      summary: { critical: 1, high: 1, medium: 1, low: 0, info: 2, total: 5 },
      siteGrade: "F",
      dangerScore: 9,
      sslGrade: "D",
      engineConfidence: 91,
      checksRun: 310,
      duration: 2300,
    });

  it("carries the grade, the verdict sentence and what to fix first, in that order", async () => {
    const out = await html("en", { result: full() });
    const grade = out.indexOf("data-grade-tile");
    const headline = out.indexOf("Actively exploitable issues found");
    const fix = out.indexOf(
      "Fix first: TLS Certificate Expiry, then Weak TLS Protocol Version.",
    );
    const strip = out.indexOf('aria-label="Findings by severity"');
    const readings = out.indexOf("Risk score");
    for (const i of [grade, headline, fix, strip, readings]) {
      expect(i).toBeGreaterThan(-1);
    }
    expect(grade).toBeLessThan(headline);
    expect(headline).toBeLessThan(fix);
    expect(fix).toBeLessThan(strip);
    expect(strip).toBeLessThan(readings);
  });

  it("shows the severity counts once", async () => {
    const out = await html("en", { result: full() });
    expect(out.match(/aria-label="Findings by severity"/g)).toHaveLength(1);
    expect(out.match(/data-part="critical"/g)).toHaveLength(1);
  });

  it("keeps the readings: risk score, SSL grade, confidence, checks, duration, scanned", async () => {
    const out = await html("en", { result: full() });
    expect(out).toContain("9/10");
    expect(out).toMatch(/>D<\/span>/);
    expect(out).toMatch(/91\s?%/);
    expect(out).toContain("310");
    expect(out).toContain("2.3");
    expect(out).toContain("Scanned");
  });

  it("states the findings count once, large, with the word muted", async () => {
    const out = await html("en", { result: full() });
    expect(out.match(/data-findings-count/g)).toHaveLength(1);
    expect(out).toMatch(
      /data-findings-count[^>]*><span class="text-3xl[^"]*">5<\/span> <span class="text-sm text-muted-foreground">findings<\/span>/,
    );
    expect(out).not.toContain(">Findings<");
  });

  describe("as one card with a row of readings", () => {
    const labels = (out: string) =>
      [
        ...out.matchAll(
          /<div class="mt-0\.5 flex items-center gap-1 text-xs text-muted-foreground"><span>([^<]+)<\/span>/g,
        ),
      ].map((m) => m[1]);

    it("lists risk score, SSL grade, confidence, checks, duration, scanned in one row", async () => {
      const out = await html("en", { result: full() });
      expect(labels(out)).toEqual([
        "Risk score",
        "SSL grade",
        "Confidence",
        "Checks run",
        "Duration",
        "Scanned",
      ]);
      expect(out).toContain("--cols:6");
      expect(out).toContain("--sm-cols:3");
      expect(out).not.toContain("<dl");
    });

    it("draws hairline dividers on the cells, not boxes", async () => {
      const out = await html("en", { result: full() });
      expect(out.match(/border-l border-t border-border\/50/g)).toHaveLength(6);
      expect(out).not.toContain("rounded-xl border border-border bg-card px-3");
    });

    it("adds the scope as a seventh column only for a narrowed scan", async () => {
      const narrowed = await html("en", {
        result: { ...full(), scanners: ["ssl", "headers"] },
      });
      expect(labels(narrowed)).toEqual([
        "Risk score",
        "SSL grade",
        "Confidence",
        "Checks run",
        "Duration",
        "Scope",
        "Scanned",
      ]);
      expect(narrowed).toContain("--cols:7");
      expect(narrowed).toContain("col-span-3");
      expect(narrowed).toContain("2 categories");
      const plain = await html("en", { result: full() });
      expect(labels(plain)).not.toContain("Scope");
      expect(plain).not.toContain("--cols:7");
    });

    it("drops a reading the scan has no number for, and the duration on the host report", async () => {
      const out = await html("en", {
        result: result({ checksRun: 120 }),
        hideDuration: true,
      });
      // A clean scan says how many checks ran in the verdict's body already.
      expect(labels(out)).toEqual(["Scanned"]);
    });

    it("puts each (i) beside its label", async () => {
      const out = await html("en", { result: full() });
      expect(out).toMatch(
        /Risk score<\/span>[^]*?aria-label="What does the risk score mean\?"/,
      );
      expect(out).toMatch(
        /SSL grade<\/span>[^]*?aria-label="What does the SSL grade mean\?"/,
      );
      expect(out).toMatch(
        /Confidence<\/span>[^]*?aria-label="What does engine confidence mean\?"/,
      );
    });

    it("colours the icon by meaning and keeps the number in the foreground colour", async () => {
      const out = await html("en", { result: full() });
      // Risk 9 is unsafe and SSL D is weak.
      expect(out).toContain(
        "size-4 shrink-0 text-[hsl(var(--severity-critical))]",
      );
      expect(out).toContain("size-4 shrink-0 text-destructive");
      expect(out).toContain(
        "text-base font-medium tabular-nums text-foreground",
      );
    });
  });

  it("makes the counts filter buttons only where the list sits below", async () => {
    expect(await html("en", { result: full() })).not.toContain(
      'aria-pressed="',
    );
    const out = await html("en", { result: full(), filterFindings: true });
    expect(out.match(/aria-pressed="false"/g)).toHaveLength(5);
  });

  it("names the missing areas of a partial scan that still found things", async () => {
    const out = await html("en", {
      result: { ...full(), incomplete: ["dns"] },
    });
    expect(out).toMatch(/role="status"[^>]*>[\s\S]*did not finish/);
  });

  it("shows the nothing-above-info note on a clean scan, with the clean verdict", async () => {
    const out = await html("en", { result: result({ checksRun: 120 }) });
    expect(out).toContain("Nothing found on this scan");
    expect(out).toContain("Nothing above info");
    expect(out).not.toContain("Fix first");
  });

  it("gives every score and grade an InfoHint with a docs link", async () => {
    const out = await html("en", { result: full(), filterFindings: true });
    for (const [label, anchor] of [
      ["What does the site grade mean?", "grade"],
      ["What does the risk score mean?", "danger-score"],
      ["What does the SSL grade mean?", "grade"],
      ["What does engine confidence mean?", "confidence"],
      ["What do the severity counts mean?", "severity"],
    ] as const) {
      expect(out, label).toContain(`aria-label="${label}"`);
      expect(out, label).toContain(`href="/docs/results#${anchor}"`);
    }
  });

  it("says in the engine confidence hint how many findings are high, medium and low confidence", async () => {
    const at = (confidence?: number) => ({
      id: `f${confidence}`,
      title: "t",
      severity: "low" as const,
      category: "headers" as const,
      description: "",
      evidence: "",
      riskImpact: "",
      explanation: "",
      fixSteps: [],
      codeExamples: [],
      confidence,
    });
    const out = await html("en", {
      result: {
        ...full(),
        engineConfidence: 90,
        findings: [
          at(CONFIDENCE_THRESHOLDS.high),
          at(undefined),
          at(CONFIDENCE_THRESHOLDS.medium),
          at(CONFIDENCE_THRESHOLDS.medium - 1),
        ],
      },
    });
    expect(out).toContain(
      "Of 4 findings: 2 high confidence, 1 medium, 1 low. The grade leans on the high ones.",
    );
  });

  it("counts the hint on the confidence the grade reads, not the one an AI verdict moved", async () => {
    const moved = {
      id: "f-moved",
      title: "t",
      severity: "low" as const,
      category: "headers" as const,
      description: "",
      evidence: "",
      riskImpact: "",
      explanation: "",
      fixSteps: [],
      codeExamples: [],
      // Evidence 90 is high; the AI's -35 shows it as low, but the grade still
      // weighs it as high.
      confidence: 55,
      confidenceFactors: [
        { source: "evidence" as const, effect: 90, reason: "Seen." },
        { source: "ai" as const, effect: -35, reason: "Maybe not." },
      ],
    };
    const out = await html("en", {
      result: { ...full(), engineConfidence: 90, findings: [moved] },
    });
    expect(out).toContain(
      "Of 1 finding: 1 high confidence, 0 medium, 0 low. The grade leans on the high ones.",
    );
  });
});

describe("ScanSummary on a report cut down for strangers", () => {
  it("keeps the verdict of the whole scan and never calls it clean", async () => {
    const out = await html("en", {
      result: result({ limited: { verdict: "unsafe" }, checksRun: 900 }),
    });
    const { result: en } = (await getMessages("en")) as unknown as {
      result: Record<string, string>;
    };
    expect(out).toContain(en.verdictUnsafeHeadline.replace(/'/g, "&#x27;"));
    expect(out).toContain(en.limitedVerdictDetail);
    expect(out).not.toContain(en.verdictCleanHeadline);
    expect(out).not.toContain(en.noneFired);
  });
});

describe("what holds the grade back", () => {
  const graded = (over: Partial<ScanResult>) =>
    html("en", { result: result(over) });

  it("names the broken rules of the next grade only", async () => {
    const out = await graded({
      siteGrade: "C",
      gradeRules: { broken: ["B1", "B4", "P4"], unchecked: [] },
    });
    expect(out).toContain(
      "To reach B, these rules still have to hold: HTTP goes to HTTPS; Sign-in cookies are protected.",
    );
    expect(out).not.toContain("security.txt");
  });

  it("names the grade every rule opens", async () => {
    for (const rule of GRADE_RULES) {
      const out = await graded({
        siteGrade: "F",
        gradeRules: { broken: [rule.id], unchecked: [] },
      });
      expect(out, rule.id).toContain(`To reach ${rule.opens},`);
      expect(out, rule.id).toContain(rule.title);
    }
  });

  it("says why there is no grade", async () => {
    const out = await graded({
      incomplete: ["tls"],
      gradeRules: { broken: [], unchecked: ["F1", "B2"] },
    });
    expect(out).toContain("No grade: this scan did not check everything");
  });

  it("says nothing for an A+, or for a scan graded before the rules", async () => {
    expect(
      await graded({
        siteGrade: "A+",
        gradeRules: { broken: [], unchecked: [] },
      }),
    ).not.toContain("data-grade-next");
    expect(await graded({ siteGrade: "B" })).not.toContain("data-grade-next");
  });
});
