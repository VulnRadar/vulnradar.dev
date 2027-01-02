// @vitest-environment jsdom
/** The shares surface in German: words from the catalog. */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { SharesRow } from "@/components/shares/shares-row";
import { SharesStats } from "@/components/shares/shares-stats";
import { SharesEmptyState } from "@/components/shares/shares-empty-state";
import { SharesTable } from "@/components/shares/shares-table";
import type { Share } from "@/components/shares/shares-types";

const de = CATALOG.de.shares;

function inGerman(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  ).container;
}

const share: Share = {
  id: 1,
  url: "https://example.com",
  scannedAt: "2026-01-15T00:00:00.000Z",
  token: "t".repeat(64),
  expiresAt: null,
  publiclyListed: true,
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  siteGrade: "B" as const,
  findings: [],
  findingsCount: 0,
};

describe("shares in German", () => {
  it("words a row, its expiry and its public hint", () => {
    const html = inGerman(
      <SharesRow
        share={share}
        revoking={false}
        togglingPubliclyListed={false}
        onRevoke={vi.fn()}
        onOpenShareModal={vi.fn()}
        onTogglePubliclyListed={vi.fn()}
      />,
    ).innerHTML;
    expect(html).toContain(de.expiryNever);
    expect(html).toContain(de.rowCopyLabel);
    expect(html).toContain(de.verdictClean);
    expect(html).not.toContain("Never expires");
    expect(html).not.toContain("Copy share link");
  });

  it("words the table heads, the summary and the empty state", () => {
    const table = inGerman(
      <SharesTable
        shares={[share]}
        revoking={null}
        togglingPubliclyListed={null}
        onRevoke={vi.fn()}
        onOpenShareModal={vi.fn()}
        onTogglePubliclyListed={vi.fn()}
      />,
    ).textContent;
    expect(table).toContain(de.colReport);
    expect(table).not.toContain("Expires");
    expect(inGerman(<SharesStats shares={[share]} />).textContent).toContain(
      de.statsClean,
    );
    expect(inGerman(<SharesEmptyState />).textContent).toContain(de.emptyTitle);
  });
});
