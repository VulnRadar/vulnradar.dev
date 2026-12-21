// @vitest-environment jsdom
/**
 * The API quality grade: its own block beside the security grade, never in
 * it. It says it is separate, explains itself behind an (i) with a link to
 * the docs, and says "Not enough to grade" rather than a letter built on a
 * handful of answers.
 */
import "../../_helpers/dom";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";
import type { ScanResult } from "@/lib/scanner/types";
import { ApiQualityGrade } from "@/components/scanner/api-quality-grade";
import { readApiQuality } from "@/components/scanner/api-quality";
import { MIN_CHECKED_ITEMS } from "@/lib/scanner/api-quality/grade";
import { apiQuality } from "./_api-quality";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: () => (
    <section data-summary>
      <span data-grade-tile>A</span>
    </section>
  ),
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: () => <p>the findings list</p>,
}));

const { ScanResultDetail } =
  await import("@/components/scanner/scan-result-detail");

const report = (overrides: Record<string, unknown> = {}) =>
  readApiQuality({ apiQuality: apiQuality(overrides) })!;

describe("ApiQualityGrade", () => {
  it("shows the letter, says it is separate, and opens the checks", () => {
    const onSeeChecks = vi.fn();
    const { container } = render(
      <Intl>
        <ApiQualityGrade report={report()} onSeeChecks={onSeeChecks} />
      </Intl>,
    );
    const tile = container.querySelector("[data-api-grade-tile]")!;
    const { grade } = apiQuality();
    expect(tile.textContent).toContain(grade);
    expect(tile.textContent).toContain(`API quality grade ${grade}`);
    expect(screen.getByText("Separate from the security grade")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "See the 14 API checks" }),
    );
    expect(onSeeChecks).toHaveBeenCalledTimes(1);
  });

  it("counts the checks it links to from the items it was given", () => {
    const items = apiQuality().items.slice(0, 1);
    render(
      <Intl>
        <ApiQualityGrade report={report({ items })} onSeeChecks={() => {}} />
      </Intl>,
    );
    expect(
      screen.getByRole("button", { name: "See the 1 API check" }),
    ).toBeTruthy();
  });

  it("explains the grade behind the (i), with the scale, the caps and the docs link", () => {
    const { container } = render(
      <Intl>
        <ApiQualityGrade report={report()} />
      </Intl>,
    );
    expect(
      screen.getByRole("button", { name: "About the API quality grade" }),
    ).toBeTruthy();
    const text = container.textContent ?? "";
    expect(text).toContain(
      "A is a well-built API. F is one missing the basics.",
    );
    expect(text).toContain("caps the grade at C");
    expect(text).toContain("left out");
    expect(text).toContain(
      `fewer than ${MIN_CHECKED_ITEMS} checked items give no grade`,
    );
    expect(text).toContain("It never changes the security grade");
    const links = [...container.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(links.length).toBeGreaterThan(0);
    expect(new Set(links)).toEqual(new Set(["/docs/results#api-quality"]));
  });

  it("says 'Not enough to grade' with fewer than five checked items", () => {
    const items = apiQuality().items.filter((_, i) => i < 3 || i > 10);
    const sparse = report({ items, grade: "A" });
    expect(sparse.grade).toBeNull();
    const { container } = render(
      <Intl>
        <ApiQualityGrade report={sparse} onSeeChecks={() => {}} />
      </Intl>,
    );
    expect(
      container.querySelector("[data-api-not-graded]")!.textContent,
    ).toContain("Not enough to grade");
    expect(
      container.querySelector("[data-api-grade-tile]")!.textContent,
    ).not.toMatch(/^[A-F]$/);
  });

  it("is a section of its own, apart from the security grade's", () => {
    const result = {
      url: "https://api.example.test/",
      scannedAt: "2026-10-01T00:00:00.000Z",
      duration: 1,
      findings: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
      siteGrade: "A",
      target: { type: "rest-api", confidence: 95, source: "detected" },
      apiQuality: apiQuality({ grade: "F" }),
    } as unknown as ScanResult;
    const { container } = render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    const summary = container.querySelector("[data-summary]")!;
    const grade = container.querySelector("[data-api-quality-grade]")!;
    expect(summary.contains(grade)).toBe(false);
    expect(grade.contains(summary)).toBe(false);
    // The security grade comes first in the page.
    expect(
      summary.compareDocumentPosition(grade) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // One tile each: the API letter is not the security letter's element.
    expect(grade.querySelectorAll("[data-grade-tile]").length).toBe(0);
    expect(grade.querySelector("[data-api-grade-tile]")!.textContent).toContain(
      "F",
    );
    expect(summary.textContent).not.toContain("API quality");
  });

  it("is absent once the scan's type was changed to a website", () => {
    // The stored report outlives the change, so changing back brings it back.
    const result = {
      url: "https://api.example.test/",
      scannedAt: "2026-10-01T00:00:00.000Z",
      duration: 1,
      findings: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
      target: { type: "website", confidence: 95, source: "user" },
      apiQuality: apiQuality(),
    } as unknown as ScanResult;
    const { container } = render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    expect(container.querySelector("[data-api-quality-grade]")).toBeNull();
    expect(screen.queryByRole("tab", { name: "API quality" })).toBeNull();
  });

  it("is absent from a result with no report", () => {
    const result = {
      url: "https://example.test/",
      scannedAt: "2026-10-01T00:00:00.000Z",
      duration: 1,
      findings: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
    } as unknown as ScanResult;
    const { container } = render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    expect(container.querySelector("[data-api-quality-grade]")).toBeNull();
    expect(screen.queryByRole("tab", { name: "API quality" })).toBeNull();
  });
});
