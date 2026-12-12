// @vitest-environment jsdom
/**
 * The badge builder reads its words from the catalog: rendered in German, the
 * empty state and the scan list say what badge.json says in German.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { BadgeEmptyState } from "@/components/badge/badge-empty-state";
import { BadgeScanList } from "@/components/badge/badge-scan-list";
import type { ScanEntry } from "@/components/badge/badge-types";
import { getMessages } from "@/lib/i18n/messages";
import { intlWrapperFor } from "../teams/_translate";

const wrapper = await intlWrapperFor("de");
const de = (await getMessages("de")) as unknown as {
  badge: Record<string, string>;
};

describe("the badge page pieces in German", () => {
  it("prints the German empty state", () => {
    const { container } = render(<BadgeEmptyState />, { wrapper });
    const text = container.textContent ?? "";
    expect(text).toContain(de.badge.emptyTitle);
    expect(text).toContain(de.badge.emptyAction);
    expect(text).not.toContain("Scan something first");
  });

  it("prints the German scan list heading, count and rating word", () => {
    const scan = {
      id: 1,
      url: "https://example.com",
      share_token: null,
      site_badge_token: null,
      site_badge_scope: null,
      findings: [],
      findings_count: 0,
      scanned_at: "2026-12-04T10:00:00.000Z",
    } as ScanEntry;
    const { container } = render(
      <BadgeScanList
        scans={[scan]}
        selected={null}
        searchQuery=""
        onSearchChange={() => {}}
        onSelect={() => {}}
      />,
      { wrapper },
    );
    const text = container.textContent ?? "";
    expect(text).toContain(de.badge.selectScan);
    expect(text).toContain("1 Scan");
    expect(text).toContain(de.badge.ratingSafe);
    expect(text).not.toContain("Select a scan");
  });
});
