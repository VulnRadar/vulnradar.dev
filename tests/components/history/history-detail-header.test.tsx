/**
 * The result header's meta line and action row (owner mockup feedback 6l and
 * 6m): the visibility, the URL and their icons share one line, and the round
 * "..." trigger sits on the same axis and height as the controls beside it.
 */
import { describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { renderToStaticMarkup } from "react-dom/server";
import type { ScanResult } from "@/lib/scanner/types";

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/scanner/scan-actions-menu", () => ({
  ScanActionsMenu: () => <i data-menu="yes" />,
}));
vi.mock("@/components/scanner/result-next-steps", () => ({
  ResultProgressLines: () => null,
}));

const { HistoryDetailHeader } =
  await import("@/components/history/history-detail-header");

const scan = {
  url: "https://shop.example.test/",
  scannedAt: "2026-11-27T17:14:00.000Z",
  duration: 2300,
  findings: [],
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
} as ScanResult;

const render = (isPublic: boolean) =>
  renderToStaticMarkup(
    <HistoryDetailHeader
      scanDetail={scan}
      scanId="abc"
      isOwner
      isPublic={isPublic}
      onBack={() => {}}
      onDeleted={() => {}}
      onVerified={() => {}}
      onPrivacyChanged={() => {}}
    />,
  );

describe("HistoryDetailHeader", () => {
  it("puts the visibility, the URL and their icons on one 20px line, centred", () => {
    const out = render(true);
    const meta = out.slice(out.indexOf("data-result-meta"));
    expect(meta).toContain("items-center");
    expect(meta).toContain("leading-5");
    expect(meta).toContain("Public");
    expect(meta).toContain("https://shop.example.test/");
    // The icon is centred with the word, not hung off the baseline.
    expect(meta).toMatch(/inline-flex items-center gap-1\.5[^>]*>\s*<svg/);
    // The URL is mono and drops on a phone, where the heading already says it.
    expect(meta).toContain("font-mono");
    expect(meta).toContain("hidden");
  });

  it("says Private for a private scan", () => {
    expect(render(false)).toContain("Private");
    expect(render(false)).not.toContain("Public");
  });

  it("keeps the actions in one 32px row centred on a single axis", () => {
    const out = render(true);
    const row = out.slice(out.indexOf("data-result-actions"));
    expect(row.slice(0, 200)).toContain("h-8");
    expect(out).toMatch(
      /data-result-actions[^>]*items-center|items-center[^>]*data-result-actions/,
    );
    expect(out).toContain('data-menu="yes"');
  });

  it("keeps the way back, the heading and the copy control", () => {
    const out = render(true);
    expect(out).toContain('aria-label="Back to history"');
    expect(out).toContain("shop.example.test");
    expect(out).toContain("<h1");
  });
});
