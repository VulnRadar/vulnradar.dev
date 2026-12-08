import { describe, expect, it } from "vitest";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { parseHistoryDetail } from "@/lib/history/detail";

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
