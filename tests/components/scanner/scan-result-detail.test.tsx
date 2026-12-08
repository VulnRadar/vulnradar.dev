/**
 * ScanResultDetail hands the scan's diff to the two parts that show it: the
 * line under the verdict and the findings list. Both are replaced by stand-ins
 * that print what they were given, since each has its own suite.
 */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { scanResultFromV4 } from "@/app/dashboard/v4-scan";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: (props: { compareScanId?: string | number | null }) => (
    <i data-summary={String(props.compareScanId ?? "none")} />
  ),
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: (props: {
    newIds?: readonly string[];
    children?: ReactNode;
  }) => <i data-new={(props.newIds ?? ["none"]).join(",")} />,
}));

const { ScanResultDetail } =
  await import("@/components/scanner/scan-result-detail");

function finding(id: string): Vulnerability {
  return {
    id,
    title: id,
    severity: "low",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
  };
}

function result(findings: Vulnerability[], extra: object = {}): ScanResult {
  return {
    url: "https://example.com/",
    scannedAt: "2026-10-01T00:00:00.000Z",
    duration: 1,
    findings,
    summary: {
      critical: 0,
      high: 0,
      medium: 0,
      low: findings.length,
      info: 0,
      total: findings.length,
    },
    ...extra,
  } as ScanResult;
}

const render = (r: ScanResult, compareScanId?: string) =>
  renderToStaticMarkup(
    <ScanResultDetail
      result={r}
      onSelectIssue={() => {}}
      compareScanId={compareScanId}
    />,
  );

describe("ScanResultDetail", () => {
  it("passes the diff's new ids to the findings list and the scan id to the summary", () => {
    const out = render(
      result([finding("a"), finding("b")], {
        diffAgainst: { newIds: ["b"], fixedIds: [] },
      }),
      "abc",
    );
    expect(out).toContain('data-new="b"');
    expect(out).toContain('data-summary="abc"');
  });

  it("passes nothing when the scan carries no diff", () => {
    expect(render(result([finding("a")]))).toContain('data-new="none"');
  });

  it("counts one finding as 1 finding, not 1 findings", () => {
    expect(render(result([finding("a")]))).toContain("1 finding<");
    expect(render(result([finding("a"), finding("b")]))).toContain(
      "2 findings<",
    );
  });
});

describe("ScanResultDetail on a closed v4 Scan", () => {
  // The Scan the status route and the history item send: every key the page
  // reads is one the v4 allow-list keeps, and the previous scan is named only
  // by the ids that changed (its numeric id is not sent).
  const scan: Omit<V4Scan, "id"> = {
    url: "https://example.com/",
    scannedAt: "2026-10-01T00:00:00.000Z",
    duration: 1,
    summary: { low: 2, total: 2 },
    findings: [finding("a"), finding("b")],
    diffAgainst: { newIds: ["b"], fixedIds: ["z"] },
  };

  it("shows what is new since the previous scan", () => {
    const out = render(scanResultFromV4(scan), "0123456789abcdef");
    expect(out).toContain('data-new="b"');
    expect(out).toContain('data-summary="0123456789abcdef"');
    expect(out).toContain("2 findings<");
  });
});
