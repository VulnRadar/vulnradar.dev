/**
 * What a repo scan left out has to read as a number and a reason. The route
 * sent filesSkippedByCaps as a boolean, which the page read as one file, and
 * GitHub truncating the tree was never mentioned at all.
 */
import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Intl } from "../../_helpers/intl";

// The dialog renders through a portal, which renderToStaticMarkup leaves
// empty; only the copy is under test here.
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const { GithubScanResultModal } =
  await import("@/components/repos/github-scan-result-modal");
const { parseGithubScanResponse } =
  await import("@/components/repos/scan-outcome");

function render(extra: Record<string, unknown>): string {
  const outcome = parseGithubScanResponse({
    url: "octocat/hello-world",
    scannedAt: "2026-11-30T10:00:00Z",
    duration: 900,
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
    findings: [],
    scanHistoryId: 11,
    ref: "main",
    filesScanned: 3,
    aiTokensUsed: 100,
    aiReviewCoverage: {
      filesReviewed: 3,
      filesTotal: 3,
      batchesReviewed: 1,
      batchesFailed: 0,
      batchesTotal: 1,
      filesSkippedOverRunCap: [],
    },
    ...extra,
  });
  return renderToStaticMarkup(
    <Intl>
      <GithubScanResultModal
        open
        onOpenChange={() => {}}
        loading={false}
        repoFullName="octocat/hello-world"
        error={null}
        outcome={outcome}
      />
    </Intl>,
  ).replace(/<!-- -->/g, "");
}

describe("GithubScanResultModal: what the scan left out", () => {
  it("prints the number of files the caps skipped", () => {
    const html = render({ filesSkippedByCaps: 2 });
    expect(html).toContain(
      "2 files skipped to stay within the scan size limit",
    );
  });

  it("says nothing about caps when none were skipped, or from a 3.9.x boolean", () => {
    for (const value of [0, true, false]) {
      expect(render({ filesSkippedByCaps: value })).not.toContain("skipped to");
    }
  });

  it("warns when GitHub truncated the tree", () => {
    expect(render({ treeTruncated: true })).toContain(
      "GitHub listed only part of this repository",
    );
    expect(render({ treeTruncated: false })).not.toContain("listed only part");
  });

  it("shows which ref was scanned, a commit SHA shortened", () => {
    expect(render({ ref: "release/2.x" })).toContain("release/2.x");
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const html = render({ ref: sha });
    expect(html).toContain("0123456");
    expect(html).not.toContain(sha);
  });
});
