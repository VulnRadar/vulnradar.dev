import { describe, expect, it } from "vitest";
import type { V4Scan } from "@/lib/api/v4/public-types";
import {
  parseHistoryDetail,
  scanResultFromV4,
  summaryWithCounts,
} from "@/lib/history/detail";

function scan(over: Partial<V4Scan> = {}): V4Scan {
  return {
    id: "0123456789abcdef0123456789abcdef",
    url: "https://example.com/",
    scannedAt: "2026-12-01T00:00:00.000Z",
    duration: 900,
    summary: { critical: 1, total: 1 },
    findings: [],
    ...over,
  };
}

describe("parseHistoryDetail", () => {
  it("maps the scan onto the result the report renders", () => {
    const { result } = parseHistoryDetail(
      scan({ dangerScore: 70, aiSummary: "One finding.", checksRun: 40 }),
    );
    expect(result).toMatchObject({
      url: "https://example.com/",
      scannedAt: "2026-12-01T00:00:00.000Z",
      dangerScore: 70,
      aiSummary: "One finding.",
      checksRun: 40,
    });
  });

  it("fills the severity counts a v4 summary leaves out, as the dashboard does", () => {
    const { result } = parseHistoryDetail(
      scan({ summary: { critical: 1, total: 1 } }),
    );
    expect(result.summary).toEqual({
      critical: 1,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
      total: 1,
    });
  });

  it("carries the stored grades through", () => {
    const { result } = parseHistoryDetail(
      scan({ siteGrade: "C", sslGrade: "A+" }),
    );
    expect(result).toMatchObject({ siteGrade: "C", sslGrade: "A+" });
  });

  it("reads the history-only fields, with the defaults a fresh scan has", () => {
    const bare = parseHistoryDetail(scan());
    expect(bare).toMatchObject({ notes: "", isPublic: true, tags: [] });

    const full = parseHistoryDetail(
      scan({
        notes: "look at this",
        isPublic: false,
        tags: [{ tag: "client", source: "user" }],
      }),
    );
    expect(full).toMatchObject({
      notes: "look at this",
      isPublic: false,
      tags: [{ tag: "client", source: "user" }],
    });
  });

  it("gives the crawl panel its own row shape: findingsCount becomes findings_count", () => {
    const { crawl } = parseHistoryDetail(
      scan({
        crawl: {
          pagesDiscovered: 3,
          pagesScanned: 2,
          pagesSkipped: 1,
          pages: [
            {
              url: "https://example.com/a",
              findings: [],
              findingsCount: 4,
              summary: { high: 4 },
              duration: 120,
            },
          ],
        },
      }),
    );
    expect(crawl).toEqual({
      pagesDiscovered: 3,
      pagesScanned: 2,
      pagesSkipped: 1,
      pagesUnreachable: undefined,
      pages: [
        {
          url: "https://example.com/a",
          findings: [],
          findings_count: 4,
          summary: { high: 4 },
          duration: 120,
        },
      ],
    });
  });

  it("keeps a crawl that read no page when it can say which it could not read", () => {
    const { crawl } = parseHistoryDetail(
      scan({
        crawl: {
          pagesDiscovered: 2,
          pagesScanned: 0,
          pages: [],
          pagesUnreachable: [{ url: "https://example.com/x", reason: "403" }],
        },
      }),
    );
    expect(crawl?.pagesUnreachable).toHaveLength(1);
  });

  it("has no crawl panel for a scan that was not a crawl, or a crawl that says nothing", () => {
    expect(parseHistoryDetail(scan()).crawl).toBeNull();
    expect(
      parseHistoryDetail(
        scan({ crawl: { pagesDiscovered: 0, pagesScanned: 0, pages: [] } }),
      ).crawl,
    ).toBeNull();
  });
});

describe("summaryWithCounts", () => {
  it("fills a severity the Scan left out with zero", () => {
    expect(summaryWithCounts({ high: 2, total: 2 })).toEqual({
      critical: 0,
      high: 2,
      medium: 0,
      low: 0,
      info: 0,
      total: 2,
    });
  });

  it("works the total out when the Scan carries none", () => {
    expect(summaryWithCounts({ critical: 1, low: 3 }).total).toBe(4);
  });

  it("reads a missing summary as an empty one", () => {
    expect(summaryWithCounts(undefined).total).toBe(0);
  });
});

describe("scanResultFromV4", () => {
  const scan: Omit<V4Scan, "id"> = {
    url: "https://example.test/",
    scannedAt: "2026-12-01T10:00:00.000Z",
    duration: 1200,
    summary: { medium: 1, total: 1 },
    findings: [],
    tags: [{ tag: "prod", source: "user" }],
    diffAgainst: { newIds: ["a"], fixedIds: [] },
  };

  it("completes the summary and keeps everything else under its own name", () => {
    const result = scanResultFromV4(scan);

    expect(result.summary).toEqual({
      critical: 0,
      high: 0,
      medium: 1,
      low: 0,
      info: 0,
      total: 1,
    });
    expect(result.url).toBe(scan.url);
    expect(result).toMatchObject({
      tags: scan.tags,
      diffAgainst: scan.diffAgainst,
    });
  });
});
