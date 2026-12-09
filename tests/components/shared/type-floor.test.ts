import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * Nothing in app/ or components/ is set below 11px, except the files named
 * here. The admin panel got its floor first (admin-type-floor.test.ts); this
 * is the same rule for the rest of the app, with a baseline because the rest
 * was not clean when it was written: 10px chips on every finding row of the
 * shared and host reports, 857 characters under 12px on one shared page at
 * 390px.
 *
 * The baseline is a ratchet. A file may not gain a site, and a file that
 * loses its last one has to leave the list, so the number only falls.
 * app/docs is outside the rule until the docs pass, where dense tables are
 * deliberate.
 */
const BASELINE: Record<string, number> = {
  "app/browser/[id]/page.tsx": 6,
  "app/shared/[token]/page.tsx": 2,
  "components/ai-chat/chat-widget.tsx": 4,
  "components/browser/network-request-row.tsx": 4,
  "components/compare/compare-header.tsx": 1,
  "components/compare/compare-host-scan-picker.tsx": 1,
  "components/docs/docs-code-frame.tsx": 1,
  "components/docs/docs-endpoint-card.tsx": 1,
  "components/domains/domain-control-panel.tsx": 2,
  "components/history/history-scan-row.tsx": 2,
  "components/landing/landing-nav.tsx": 1,
  "components/modals/tos-modal.tsx": 2,
  "components/pricing/pricing-cards.tsx": 1,
  "components/pricing/pricing-hero.tsx": 1,
  "components/profile/tabs/developer/api-keys-section.tsx": 2,
  "components/profile/tabs/developer/domains-section.tsx": 2,
  "components/profile/tabs/developer/schedules-section.tsx": 5,
  "components/profile/tabs/developer/webhooks-section.tsx": 4,
  "components/profile/tabs/profile-billing-tab.tsx": 1,
  "components/repos/repos-list.tsx": 1,
  "components/scanner/crawl-url-selector.tsx": 1,
  "components/scanner/footer.tsx": 1,
  "components/scanner/scan-form.tsx": 1,
  "components/scanner/scan-summary.tsx": 1,
  "components/scanner/scanning-indicator.tsx": 3,
  "components/scanner/software-inventory-panel.tsx": 5,
  "components/scanner/third-party-lookups-panel.tsx": 1,
  "components/shared/notification-center.tsx": 1,
  "components/shared/response-readout.tsx": 1,
  "components/shared/tour/tour-callout.tsx": 1,
  "components/shares/shares-row.tsx": 1,
};

function undersized(): Record<string, number> {
  const files = execFileSync("git", ["ls-files", "app", "components"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("app/docs/"));
  const found: Record<string, number> = {};
  for (const file of files) {
    const hits = (
      readFileSync(file, "utf8").match(/text-\[(\d+(?:\.\d+)?)px\]/g) ?? []
    ).filter((m) => Number(/\d+(?:\.\d+)?/.exec(m)?.[0]) < 11);
    if (hits.length) found[file] = hits.length;
  }
  return found;
}

describe("app type floor", () => {
  const found = undersized();

  it("adds no text size below 11px", () => {
    const grew = Object.entries(found)
      .filter(([file, n]) => n > (BASELINE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (baseline ${BASELINE[file] ?? 0})`);
    expect(grew).toEqual([]);
  });

  it("drops a file from the baseline once it is clean", () => {
    const stale = Object.entries(BASELINE)
      .filter(([file, n]) => (found[file] ?? 0) < n)
      .map(([file, n]) => `${file}: baseline ${n}, now ${found[file] ?? 0}`);
    expect(stale).toEqual([]);
  });
});
