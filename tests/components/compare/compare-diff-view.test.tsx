// @vitest-environment jsdom
/**
 * The compare page as mocked (compare.html, which the owner approved): a
 * verdict panel with the diff as one bar and legend, the severity table, the
 * findings with the unchanged ones collapsed, and a rail with the two scans
 * and the actions. Parts of one whole are a StatSummary, never a row of
 * coloured numbers (ledger 6k17).
 */
import { describe, expect, it } from "vitest";
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { createTranslator } from "next-intl";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { severityLabeller } from "@/lib/i18n/severity";
import {
  describeChange,
  type ChangeContext,
  severityRows,
} from "@/components/compare/compare-diff-view";
import { CompareFindingsList } from "@/components/compare/compare-findings-list";
import { CompareSeverityTable } from "@/components/compare/compare-severity-table";
import { CompareVerdict } from "@/components/compare/compare-verdict";
import type { DiffResult } from "@/components/compare/compare-types";

const ctx = {
  t: createTranslator({
    locale: "en",
    messages: CATALOG.en,
    namespace: "compare",
  }) as unknown as ChangeContext["t"],
  locale: "en",
  severityLabel: severityLabeller(
    createTranslator({
      locale: "en",
      messages: CATALOG.en,
      namespace: "result",
    }),
  ),
};

const read = (rel: string) =>
  readFileSync(path.resolve(__dirname, "../../..", rel), "utf8");

function scan(id: string, count: number, summary: Record<string, number>) {
  return {
    id,
    url: "https://shop.example.test/",
    findings_count: count,
    scanned_at: "2026-12-01T09:00:00.000Z",
    summary,
  };
}

const RESULT: DiffResult = {
  scanA: scan("a", 17, { critical: 3, high: 2, medium: 5, low: 6, info: 1 }),
  scanB: scan("b", 14, { critical: 0, high: 0, medium: 7, low: 6, info: 1 }),
  diff: {
    added: [
      { title: "CSP allows unsafe-eval", severity: "medium" },
      { title: "CSP report-only", severity: "low" },
    ],
    removed: [
      { title: "Missing CSP header", severity: "critical" },
      { title: "Exposed .git", severity: "critical" },
    ],
    unchanged: [{ title: "Server header", severity: "info" }],
    changed: [
      {
        title: "Cookie HttpOnly",
        severity: "medium",
        previousSeverity: "high",
      },
    ],
    summary: { added: 2, removed: 2, unchanged: 1, changed: 1 },
  },
};

describe("describeChange", () => {
  it("leads with the net change and says what moved underneath it", () => {
    const { headline, detail } = describeChange(RESULT, ctx);
    expect(headline).toBe("3 fewer findings.");
    expect(detail).toBe(
      "2 closed (2 critical). 2 new (1 medium, 1 low). 1 changed severity.",
    );
  });

  it("agrees in number and says so when nothing differs", () => {
    const one = {
      ...RESULT,
      scanB: { ...RESULT.scanB, findings_count: 18 },
    };
    expect(describeChange(one, ctx).headline).toBe("1 more finding.");
    const none = {
      ...RESULT,
      scanB: { ...RESULT.scanB, findings_count: 17 },
      diff: { ...RESULT.diff, added: [], removed: [], changed: [] },
    };
    expect(describeChange(none, ctx)).toEqual({
      headline: "The same number of findings.",
      detail: "Both scans returned the same findings.",
    });
  });
});

describe("severityRows", () => {
  it("is one row per level with a signed change and a bar scaled to the peak", () => {
    const rows = severityRows(RESULT.scanA.summary, RESULT.scanB.summary);
    expect(rows.map((r) => r.severity)).toEqual([
      "critical",
      "high",
      "medium",
      "low",
      "info",
    ]);
    expect(rows[0]).toMatchObject({ a: 3, b: 0, change: -3 });
    expect(rows[2]).toMatchObject({ a: 5, b: 7, change: 2, fill: 100 });
    expect(rows[4].fill).toBe(Math.round((1 / 7) * 100));
  });

  it("treats a missing summary as zeros instead of NaN", () => {
    const rows = severityRows(undefined, {});
    expect(rows.every((r) => r.a === 0 && r.b === 0 && r.fill === 0)).toBe(
      true,
    );
  });
});

describe("compare components", () => {
  it("draws the diff as one summary with a legend, not coloured numbers", () => {
    render(
      <Intl>
        <CompareVerdict result={RESULT} />
      </Intl>,
    );
    expect(screen.getByText("findings compared")).toBeTruthy();
    for (const word of ["new", "fixed", "severity changed", "unchanged"]) {
      expect(screen.getByText(word)).toBeTruthy();
    }
  });

  it("renders the severity table with the change column", () => {
    render(
      <Intl>
        <CompareSeverityTable result={RESULT} />
      </Intl>,
    );
    expect(screen.getByText("-3")).toBeTruthy();
    expect(screen.getByText("+2")).toBeTruthy();
  });

  it("keeps the unchanged findings behind a Show control", () => {
    render(
      <Intl>
        <CompareFindingsList diff={RESULT.diff} />
      </Intl>,
    );
    const toggle = screen.getByRole("button", { name: "Show" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const list = document.getElementById(
      toggle.getAttribute("aria-controls") ?? "",
    );
    expect(list?.hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.textContent).toBe("Hide");
    expect(list?.hidden).toBe(false);
  });
});

describe("app/compare/page.tsx", () => {
  const page = read("app/compare/page.tsx");

  it("lays the diff out in the mocked order: verdict, severity, findings, then the rail", () => {
    const order = [
      "<CompareVerdict",
      "<CompareSeverityTable",
      "<CompareFindingsList",
      "<CompareRail",
    ].map((tag) => page.indexOf(tag));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("uses the shared overflow menu and a single column below lg", () => {
    expect(read("components/compare/compare-actions-menu.tsx")).toContain(
      "ActionMenu",
    );
    expect(page).toContain("grid-cols-1");
    expect(page).toContain("lg:grid-cols-[minmax(0,1fr)_320px]");
    expect(page).not.toContain("gridTemplateColumns");
  });

  it("keeps the picker's Compare button a primary phone action", () => {
    expect(read("components/compare/compare-host-scan-picker.tsx")).toContain(
      "data-primary-action",
    );
  });
});
