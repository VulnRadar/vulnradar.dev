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
