import { describe, expect, it } from "vitest";
import {
  bulkScanCompleteEmail,
  type BulkScanOutcome,
} from "@/lib/email/bulk-scan-email";

const summary = { critical: 1, high: 1, medium: 0, low: 0, info: 0, total: 2 };

function outcome(scanId: number, status: BulkScanOutcome["status"]) {
  return {
    scanId,
    url: `https://site-${scanId}.example.com/`,
    status,
    summary: status === "completed" ? summary : null,
  } satisfies BulkScanOutcome;
}

describe("bulkScanCompleteEmail", () => {
  it("totals findings across the completed URLs and counts the rest as unfinished", () => {
    const mail = bulkScanCompleteEmail([
      outcome(1, "completed"),
      outcome(2, "completed"),
      outcome(3, "failed"),
    ]);
    expect(mail.subject).toBe("Bulk scan complete: 4 findings across 2 URLs");
    expect(mail.text).toContain("2 of 3 URLs scanned, 4 findings in total");
    expect(mail.text).toContain("1 URL did not finish");
  });

  it("caps the listed URLs so a large batch is not a large email", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      outcome(i + 1, "completed"),
    );
    const mail = bulkScanCompleteEmail(many);
    expect(mail.text.match(/^- https:/gm)).toHaveLength(25);
    expect(mail.text).toContain("and 15 more URLs");
  });

  it("escapes a URL in the HTML body", () => {
    const mail = bulkScanCompleteEmail([
      { ...outcome(1, "completed"), url: "https://x.example.com/?a=<b>" },
    ]);
    expect(mail.html).not.toContain("<b>");
  });
});
