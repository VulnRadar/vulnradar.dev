/**
 * No hand-rolled plural ternary. `n === 1 ? "scan" : "scans"` was written at
 * about seventy sites, and the ones fed from a COUNT(*) column compare a
 * string against 1, take the plural branch on a singular row and print
 * "1 scans" (the admin users table, the teams list). pluralize() and plural()
 * in lib/ui/plural.ts coerce the count once.
 *
 * Matched: `=== 1 ? "word" : "words"`, the shape pluralize() replaces exactly
 * (an irregular pair such as "entry" / "entries" ends in s too and is caught;
 * pass pluralForm). A ternary that picks between two different sentences is
 * not it.
 *
 * BASELINE is the files that still have one, by count. It only shrinks: a file
 * not named here, or one past its count, fails.
 */
import { describe, expect, it } from "vitest";
import { countByFile, ratchet } from "../../repo/_source-files";

const TERNARY = /===? 1 \? "[a-z]+" : "[a-z]+s"/g;

const BASELINE: Record<string, number> = {
  "app/api/internal/admin/audit-log/export/route.ts": 1,
  "app/api/internal/admin/email-logs/route.ts": 1,
  "app/api/internal/admin/error-logs/route.ts": 1,
  "app/assets/page.tsx": 2,
  "app/checks/category/[category]/page.tsx": 1,
  "components/admin/features/backup-manager.tsx": 2,
  "components/admin/features/contact-submissions-view.tsx": 1,
  "components/admin/features/content-manager.tsx": 1,
  "components/admin/features/email-logs-manager.tsx": 3,
  "components/admin/features/engine-feedback-manager.tsx": 4,
  "components/admin/features/error-logs-manager.tsx": 3,
  "components/admin/features/health-overview-utils.ts": 2,
  "components/admin/features/support-inbox.tsx": 1,
  "components/assets/asset-row.tsx": 1,
  "components/changelog/changelog-feed.ts": 1,
  "components/changelog/changelog-release.tsx": 1,
  "components/contact/support-tickets.tsx": 1,
  "components/demo/demo-results-header.tsx": 1,
  "components/repos/github-scan-result-modal.tsx": 2,
  "components/scanner/ai-choice-modal.tsx": 4,
  "components/scanner/ai-verify-result-modal.tsx": 3,
  "components/scanner/crawl-url-selector.tsx": 2,
  "components/scanner/issue-detail.tsx": 2,
  "components/scanner/scanning-indicator.tsx": 1,
  "components/shares/shares-row.tsx": 1,
};

describe("plural ternaries", () => {
  const counts = countByFile(
    ["app", "components"],
    (src) => src.match(TERNARY)?.length ?? 0,
  );

  it("goes through pluralize() and plural()", () => {
    expect(ratchet(counts, BASELINE).over).toEqual([]);
  });

  it("keeps the baseline honest: a file that improved lowers its count", () => {
    expect(ratchet(counts, BASELINE).stale).toEqual([]);
  });

  it("matches the shape it is meant to", () => {
    const hit = (s: string) => s.match(TERNARY)?.length ?? 0;
    expect(hit('{n === 1 ? "scan" : "scans"}')).toBe(1);
    expect(hit('{n == 1 ? "key" : "keys"}')).toBe(1);
    expect(hit('{n !== 1 ? "keys" : "key"}')).toBe(0);
    expect(hit('{n === 1 ? "is" : "are"}')).toBe(0);
  });
});
