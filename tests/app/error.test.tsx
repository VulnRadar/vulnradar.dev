/**
 * The 500 page copies its error ID through useCopyFeedback and announces it
 * in a live region, with a label that does not change when it is copied. It
 * had its own timer and a label that swapped, which a screen reader does not
 * reliably read out.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/shared/auth-cache-client", () => ({
  hasCachedSignIn: () => false,
}));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: () => null,
}));
vi.mock("@/lib/ui/stale-chunk", () => ({
  reloadOnceForStaleChunk: () => false,
}));

import ErrorPage from "@/app/error";

describe("app/error", () => {
  it("shows the digest with a fixed copy label and a polite announcement", () => {
    const error = Object.assign(new Error("boom"), { digest: "abc123" });
    const html = renderToStaticMarkup(
      <ErrorPage error={error} reset={() => {}} />,
    );
    expect(html).toContain("abc123");
    expect(html).toContain('aria-label="Copy error ID"');
    expect(html).toContain('role="status"');
  });

  it("offers no copy button without a digest", () => {
    const html = renderToStaticMarkup(
      <ErrorPage error={new Error("boom")} reset={() => {}} />,
    );
    expect(html).not.toContain("Copy error ID");
  });
});
