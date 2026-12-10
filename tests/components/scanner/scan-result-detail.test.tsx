/**
 * ScanResultDetail hands the scan's diff to the two parts that show it: the
 * line under the verdict and the findings list. Both are replaced by stand-ins
 * that print what they were given, since each has its own suite.
 *
 * It also owns the order of a result: the verdict, then the findings, with the
 * host context in a rail beside them (a Host and a Notes tab on a phone), and
 * nothing of the host context between the verdict and the list.
 */
import fs from "node:fs";
import path from "node:path";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { scanResultFromV4 } from "@/lib/history/detail";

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
    severityFilter?: string;
    children?: ReactNode;
  }) => (
    <i
      data-new={(props.newIds ?? ["none"]).join(",")}
      data-sev-filter={props.severityFilter ?? "default"}
    />
  ),
}));

const MESSAGES = await getMessages("en");

const { ScanResultDetail, ScanResultSkeleton } =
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

const render = (
  r: ScanResult,
  compareScanId?: string,
  extra: Partial<ComponentProps<typeof ScanResultDetail>> = {},
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      {...({
        locale: "en",
        messages: MESSAGES,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      <ScanResultDetail
        result={r}
        onSelectIssue={() => {}}
        compareScanId={compareScanId}
        {...extra}
      />
    </NextIntlClientProvider>,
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

  it("puts the finding count on the phone tab and says it nowhere else", () => {
    const one = render(result([finding("a")]));
    const two = render(result([finding("a"), finding("b")]));
    expect(one).toContain("Findings 1<");
    expect(two).toContain("Findings 2<");
    // The verdict card owns the count (ScanSummary), so the list section
    // carries no second copy of it.
    expect(one).not.toMatch(/\b1 finding</);
  });
});

describe("the order of a result", () => {
  const out = render(result([finding("a"), finding("b")]), "abc", {
    panelFooter: <i data-footer="yes" />,
    subdomain: <i data-subdomain="yes" />,
  });

  it("is verdict, then findings, then the host rail", () => {
    const verdict = out.indexOf("data-summary");
    const findings = out.indexOf('data-result-part="findings"');
    const list = out.indexOf("data-sev-filter");
    const rail = out.indexOf('data-result-part="rail"');
    expect(verdict).toBeGreaterThan(-1);
    expect(verdict).toBeLessThan(findings);
    expect(findings).toBeLessThan(list);
    expect(list).toBeLessThan(rail);
  });

  it("leaves the severity filter to the verdict: the list draws no tiles of its own", () => {
    expect(out).toContain('data-sev-filter="none"');
  });

  it("puts nothing of the host context between the verdict and the list", () => {
    const between = out.slice(
      out.indexOf("data-summary"),
      out.indexOf("data-sev-filter"),
    );
    expect(between).not.toContain("This scan");
    expect(between).not.toContain("About this host");
  });

  it("offers Findings, Host and Notes on a phone, and hides what is not selected", () => {
    expect(out).toContain('aria-label="Result sections"');
    expect(out).toContain(">Host<");
    expect(out).toContain(">Notes<");
    // Findings is the tab a result opens on, so the rail starts hidden below lg.
    expect(out).toMatch(/<aside[^>]*max-lg:hidden/);
    expect(out).not.toMatch(/data-result-part="findings"[^>]*max-lg:hidden/);
  });

  it("has no Notes tab when the surface passes no notes (shared and host views)", () => {
    const bare = render(result([finding("a")]));
    expect(bare).not.toContain(">Notes<");
    expect(bare).not.toContain('data-rail-group="notes"');
  });

  it("lists This scan with a fixed label column and right-aligned values", () => {
    expect(out).toContain("This scan");
    expect(out).toContain("data-rail-facts");
    expect(out).toContain("grid-cols-[7rem_minmax(0,1fr)]");
    expect(out).toContain("text-right");
    expect(out).toContain(">Scanned<");
    expect(out).toContain(">Took<");
  });

  it("hides the Took row on the host report, whose duration is synthetic", () => {
    const host = render(result([finding("a")]), undefined, {
      hideDuration: true,
    });
    expect(host).not.toContain(">Took<");
  });

  it("renders the notes group and the subdomain row from the caller's nodes", () => {
    expect(out).toContain('data-rail-group="notes"');
    expect(out).toContain('data-footer="yes"');
    expect(out).toContain('data-subdomain="yes"');
  });
});

describe("every host panel is still reachable from the rail", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/scanner/scan-result-detail.tsx"),
    "utf8",
  );
  const railStart = src.indexOf(`aria-label="About this host"`);
  const rail = src.slice(railStart, src.indexOf("</aside>", railStart));

  it.each([
    "<ResponseHeaders",
    "<ScreenshotPanel",
    "<DnsRecordsPanel",
    "<PortScanPanel",
    "{subdomain}",
    "<SoftwareInventoryPanel",
    "<ThirdPartyLookupsPanel",
    "<ThreatIntelPanel",
    "{panelFooter}",
    "Preview social cards",
  ])("renders %s inside the aside", (needle) => {
    expect(rail).toContain(needle);
  });

  it("keeps the crawl pages list with the findings it selects, not in the rail", () => {
    expect(rail).not.toContain("<CrawlPagesInfo");
    const findings = src.slice(
      src.indexOf('data-result-part="findings"'),
      railStart,
    );
    expect(findings).toContain("<CrawlPagesInfo");
  });
});

describe("the loading picture", () => {
  const out = renderToStaticMarkup(<ScanResultSkeleton />);

  it("is one busy status region with a label", () => {
    expect(out).toMatch(/role="status"[^>]*aria-busy="true"/);
    expect(out).toContain("Loading scan result");
  });

  it("marks the same sections, in the same order, as the loaded result", () => {
    const names = [...out.matchAll(/data-skeleton-section="([a-z]+)"/g)].map(
      (m) => m[1],
    );
    expect(names).toEqual(["verdict", "findings", "rail"]);
    const loaded = render(result([finding("a")]), undefined, {
      panelFooter: <i />,
    });
    expect(loaded).toContain('data-skeleton-section="findings"');
    expect(loaded).toContain('data-skeleton-section="rail"');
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
    expect(out).toContain("Findings 2<");
  });
});
