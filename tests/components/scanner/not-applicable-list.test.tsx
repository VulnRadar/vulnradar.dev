// @vitest-environment jsdom
/**
 * The not-applicable section: checks the target type ruled out. They are a
 * list to read, never findings: nothing in it reaches the grade, the totals or
 * the filters, and the section says so.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import type { ScanResult } from "@/lib/scanner/types";
import { NotApplicableList } from "@/components/scanner/not-applicable-list";
import {
  readNotApplicable,
  readResultTarget,
} from "@/components/scanner/target-type";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: ({ result }: { result: ScanResult }) => (
    <i data-summary-findings={result.findings.length} />
  ),
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: ({ findings }: { findings: unknown[] }) => (
    <i data-listed={findings.length} />
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { ScanResultDetail } =
  await import("@/components/scanner/scan-result-detail");

const rows = [
  { id: "csp-missing", title: "Content Security Policy", reason: "No page." },
  { id: "x-frame-options", title: "Clickjacking", reason: "Not rendered." },
];

describe("NotApplicableList", () => {
  it("is collapsed, counts its rows, and says they do not count", () => {
    const { container } = render(
      <Intl>
        <NotApplicableList checks={rows} />
      </Intl>,
    );
    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(screen.getByText("Not applicable to this target (2)")).toBeTruthy();
    expect(
      screen.getByText(
        /do not count toward the grade, the totals or the filters/,
      ),
    ).toBeTruthy();
  });

  it("gives each row the check's title, its reason and a link to its /checks page", () => {
    render(
      <Intl>
        <NotApplicableList checks={rows} />
      </Intl>,
    );
    const link = screen.getByRole("link", { name: "Clickjacking" });
    expect(link.getAttribute("href")).toBe("/checks/x-frame-options");
    expect(screen.getByText("Not rendered.")).toBeTruthy();
  });

  it("draws nothing for a scan that ruled nothing out", () => {
    const { container } = render(
      <Intl>
        <NotApplicableList checks={[]} />
      </Intl>,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("readNotApplicable", () => {
  it("skips rows that are not a check and tolerates a missing list", () => {
    expect(
      readNotApplicable({
        notApplicable: [rows[0], { id: 3 }, "x", null, { id: "a", title: "A" }],
      }),
    ).toEqual([rows[0], { id: "a", title: "A", reason: "" }]);
    expect(readNotApplicable({})).toEqual([]);
  });

  it("reads a stored result's { finding, reason } entries, and links the check id", () => {
    const checks = readNotApplicable({
      notApplicable: [
        {
          finding: { id: "csp-missing--a1b2", title: "No CSP" },
          reason: "JSON.",
        },
      ],
    });
    expect(checks).toEqual([
      { id: "csp-missing--a1b2", title: "No CSP", reason: "JSON." },
    ]);
    render(
      <Intl>
        <NotApplicableList checks={checks} />
      </Intl>,
    );
    expect(
      screen.getByRole("link", { name: "No CSP" }).getAttribute("href"),
    ).toBe("/checks/csp-missing");
  });
});

describe("readResultTarget", () => {
  it("reads the engine's evidence objects and detected answer", () => {
    expect(
      readResultTarget({
        target: {
          type: "rest-api",
          confidence: 90,
          source: "user",
          evidence: [{ signal: "Chosen", detail: "Set by a person." }],
          detected: { type: "website", confidence: 80 },
        },
      }),
    ).toMatchObject({
      type: "rest-api",
      setByUser: true,
      detected: "website",
      evidence: ["Set by a person."],
    });
  });
});

describe("in a result", () => {
  const result = {
    url: "https://api.example.com",
    scannedAt: "2026-12-01T00:00:00Z",
    duration: 1000,
    summary: { critical: 0, high: 0, medium: 0, low: 1, info: 0, total: 1 },
    findings: [
      { id: "f1", title: "One", severity: "low", category: "headers" },
    ],
    target: { type: "rest-api", confidence: "high", source: "auto" },
    notApplicable: rows,
  } as unknown as ScanResult;

  it("leaves the findings count and the findings list at what was found", () => {
    const { container } = render(
      <Intl>
        <ScanResultDetail result={result} onSelectIssue={() => {}} />
      </Intl>,
    );
    expect(
      container
        .querySelector("[data-summary-findings]")!
        .getAttribute("data-summary-findings"),
    ).toBe("1");
    expect(
      container.querySelector("[data-listed]")!.getAttribute("data-listed"),
    ).toBe("1");
    expect(screen.getByRole("tab", { name: /Findings\s*1/ })).toBeTruthy();
    expect(container.querySelector("[data-not-applicable]")).toBeTruthy();
    expect(container.querySelector("[data-target-type]")).toBeTruthy();
  });

  it("shows neither the chip nor the list for a scan from before classification", () => {
    const old = { ...result, target: undefined, notApplicable: undefined };
    const { container } = render(
      <Intl>
        <ScanResultDetail
          result={old as unknown as ScanResult}
          onSelectIssue={() => {}}
        />
      </Intl>,
    );
    expect(container.querySelector("[data-not-applicable]")).toBeNull();
    expect(container.querySelector("[data-target-type]")).toBeNull();
  });
});
