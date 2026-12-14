/**
 * ux-flows-9: a private host's row sent its owner to the unfiltered History
 * list, and a public one to the public report with no way to the owner's own
 * scans. On "My scans" the row now opens that host in History either way, and
 * the public report is the secondary link.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AssetRow } from "@/components/assets/assets-types";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { AssetRowItem, assetHistoryHref } =
  await import("@/components/assets/asset-row");

const BASE: AssetRow = {
  host: "app.example.com",
  scanCount: 2,
  latestScanId: 9,
  latestUrl: "https://app.example.com/",
  latestScannedAt: "2026-12-01T10:00:00Z",
  findingsCount: 0,
  summary: {},
  safetyRating: "safe",
  isPublic: true,
};

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
}

describe("an asset row on My scans", () => {
  it("opens a private host in History filtered to it, with no public report link", () => {
    const html = renderToStaticMarkup(
      <AssetRowItem asset={{ ...BASE, isPublic: false }} scope="mine" />,
    );
    expect(hrefs(html)).toEqual(["/history?q=app.example.com"]);
    expect(html).not.toContain("Public report");
  });

  it("opens a public host in History first and offers its report second", () => {
    const html = renderToStaticMarkup(
      <AssetRowItem asset={BASE} scope="mine" />,
    );
    expect(hrefs(html)).toEqual([
      "/history?q=app.example.com",
      "/host/app.example.com",
    ]);
    expect(html).toContain("Public report");
  });
});

describe("an asset row on All public hosts", () => {
  it("goes to the public report, since these are not the caller's scans", () => {
    const html = renderToStaticMarkup(
      <AssetRowItem asset={BASE} scope="all" />,
    );
    expect(hrefs(html)).toEqual(["/host/app.example.com"]);
  });
});

describe("assetHistoryHref", () => {
  it("encodes the host so an IPv6 literal or odd character stays in the query", () => {
    expect(assetHistoryHref("[::1]")).toBe("/history?q=%5B%3A%3A1%5D");
  });
});
