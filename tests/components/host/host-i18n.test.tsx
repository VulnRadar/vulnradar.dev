/**
 * The host report's own words come from the catalog (wave 8f3): rendered in
 * German, none of them is the English the files used to print.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { ReportHead } from "@/components/host/report-head";
import { DomainTakedownLine } from "@/components/host/domain-takedown-line";
import { DangerScoreTrend } from "@/components/host/danger-score-trend";
import { textOf } from "../../lib/i18n/_chrome";

function render(locale: Locale, node: React.ReactNode): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>,
  );
}

const host = (locale: Locale) => CATALOG[locale].host as Record<string, string>;

describe("the host report in German", () => {
  it("names the head's buttons from the catalog", () => {
    const html = render(
      "de",
      <ReportHead
        heading={<h1>example.com</h1>}
        siteUrl="https://example.com"
        ctaHref="/demo"
        ctaLabel="Scanne deine eigene Website"
        onBack={() => {}}
        menu={null}
      />,
    );
    expect(html).toContain(`aria-label="${host("de").back}"`);
    expect(textOf(html)).toContain(host("de").visitSite);
    expect(html).not.toContain("Visit site");
    expect(html).not.toContain('aria-label="Back"');
  });

  it("translates the takedown line", () => {
    const text = textOf(render("de", <DomainTakedownLine />));
    expect(text).toContain(host("de").takedownTitle);
    expect(text).toContain(host("de").takedownBody);
    expect(text).toContain(host("de").takedownLink);
    expect(text).not.toContain("Own this domain?");
  });

  it("translates the trend's failure message instead of printing English", () => {
    const text = textOf(
      render("de", <DangerScoreTrend hostname="example.com" points={null} />),
    );
    expect(text).toContain(host("de").trendTitle);
    expect(text).toContain(host("de").trendFailed);
    expect(text).not.toContain("Risk score over time");
  });

  it("picks the sentence for the series, not one English template", () => {
    const one = [
      { scanId: 1, scannedAt: "2026-01-01T00:00:00Z", dangerScore: 3 },
    ];
    const mine = textOf(
      render(
        "de",
        <DangerScoreTrend hostname="example.com" points={one} scope="mine" />,
      ),
    );
    const pub = textOf(
      render("de", <DangerScoreTrend hostname="example.com" points={one} />),
    );
    expect(mine).toContain(host("de").trendOnlyOneMine);
    expect(pub).toContain(host("de").trendOnlyOnePublic);
  });

  it("writes the chart's text alternative in German, with dates in German", () => {
    const points = [
      { scanId: 1, scannedAt: "2026-01-05T12:00:00Z", dangerScore: 3 },
      { scanId: 2, scannedAt: "2026-02-10T12:00:00Z", dangerScore: 7 },
    ];
    const html = render(
      "de",
      <DangerScoreTrend hostname="example.com" points={points} />,
    );
    const text = textOf(html);
    expect(text).toContain("Risikowert der letzten 2 öffentlichen Scans");
    expect(text).toContain(host("de").trendScanDate);
    expect(text).toContain("10. Feb.");
    expect(text).toContain("+4 seit dem ältesten angezeigten Scan");
    expect(text).not.toContain("since the oldest scan shown");
  });

  it("still reads in English for an English reader", () => {
    const text = textOf(render("en", <DomainTakedownLine />));
    expect(text).toContain("Own this domain?");
  });
});

describe("the host namespace", () => {
  it.each(["es", "fr", "de", "pt-BR", "ja"] as const)(
    "has a %s sentence for every English one",
    (locale) => {
      for (const [key, value] of Object.entries(host("en"))) {
        expect(host(locale)[key], key).toBeTruthy();
        if (value.split(/\s+/).length >= 3) {
          expect(host(locale)[key], key).not.toBe(value);
        }
      }
    },
  );
});
