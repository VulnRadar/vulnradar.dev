// @vitest-environment jsdom
/** The compare surface in German: words from the catalog, sentences built with it. */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { severityLabeller } from "@/lib/i18n/severity";
import {
  describeChange,
  type ChangeContext,
} from "@/components/compare/compare-diff-view";
import { CompareVerdict } from "@/components/compare/compare-verdict";
import { CompareSeverityTable } from "@/components/compare/compare-severity-table";
import { CompareFindingsList } from "@/components/compare/compare-findings-list";
import type { DiffResult } from "@/components/compare/compare-types";

const de = CATALOG.de.compare;

const scan = (id: string, count: number, summary: Record<string, number>) => ({
  id,
  url: "https://shop.example.test/",
  findings_count: count,
  scanned_at: "2026-12-01T09:00:00.000Z",
  summary,
});

const RESULT: DiffResult = {
  scanA: scan("a", 4, { critical: 2, medium: 2 }),
  scanB: scan("b", 3, { medium: 3 }),
  diff: {
    added: [{ title: "CSP report-only", severity: "medium" }],
    removed: [
      { title: "Missing CSP header", severity: "critical" },
      { title: "Exposed .git", severity: "critical" },
    ],
    unchanged: [{ title: "Server header", severity: "info" }],
    changed: [
      { title: "Cookie flags", severity: "medium", previousSeverity: "high" },
    ],
    summary: { added: 1, removed: 2, unchanged: 1, changed: 1 },
  },
};

function inGerman(node: React.ReactNode) {
  return (
    render(
      <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
        {node}
      </NextIntlClientProvider>,
    ).container.textContent ?? ""
  );
}

describe("compare in German", () => {
  it("builds the verdict sentence from the catalog", () => {
    const ctx = {
      t: createTranslator({
        locale: "de",
        messages: CATALOG.de,
        namespace: "compare",
      }) as unknown as ChangeContext["t"],
      locale: "de",
      severityLabel: severityLabeller(
        createTranslator({
          locale: "de",
          messages: CATALOG.de,
          namespace: "result",
        }),
      ),
    };
    const { headline, detail } = describeChange(RESULT, ctx);
    expect(headline).toBe("1 Fund weniger.");
    expect(detail).toContain("2 behoben (2 kritisch)");
    expect(detail).not.toMatch(/closed|new|changed/);
  });

  it("words the verdict, the severity table and the findings list", () => {
    const verdict = inGerman(<CompareVerdict result={RESULT} />);
    expect(verdict).toContain(de.partFixed);
    expect(verdict).not.toContain("fixed");
    expect(inGerman(<CompareSeverityTable result={RESULT} />)).toContain(
      de.severityHeading,
    );
    const list = inGerman(<CompareFindingsList diff={RESULT.diff} />);
    expect(list).toContain(de.groupFixed);
    expect(list).toContain(de.groupUnchanged);
    expect(list).not.toContain("Unchanged");
  });
});
