import { describe, expect, it } from "vitest";
import { PREVIOUS_COMPLETED_SCAN_SQL } from "@/lib/history/compare-queries";

describe("PREVIOUS_COMPLETED_SCAN_SQL", () => {
  // The same rule as lib/scanner/previous-scan.ts. A crawl's page rows share
  // the tracker's scanned_at and have higher ids, so without this they win the
  // ORDER BY. Postgres proves it in tests/integration/compare-status.test.ts.
  it("leaves a crawl's per-page rows out, as the scan summary does", () => {
    expect(PREVIOUS_COMPLETED_SCAN_SQL).toContain("crawl_parent_id IS NULL");
  });
});
