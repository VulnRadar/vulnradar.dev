/**
 * The 500 page copies its error ID through useCopyFeedback and announces it
 * in a live region, with a label that does not change when it is copied. It
 * had its own timer and a label that swapped, which a screen reader does not
 * reliably read out.
 */
import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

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

  it("calls the digest an Error ID and says support can look it up", () => {
    const error = Object.assign(new Error("boom"), { digest: "abc123" });
    const html = renderToStaticMarkup(
      <ErrorPage error={error} reset={() => {}} />,
    );
    expect(html).toContain("Error ID");
    expect(html).toContain("Support can look this ID up");
    expect(html).not.toContain("error.digest");
  });

  it("offers no copy button without a digest", () => {
    const html = renderToStaticMarkup(
      <ErrorPage error={new Error("boom")} reset={() => {}} />,
    );
    expect(html).not.toContain("Copy error ID");
    expect(html).not.toContain("Error ID");
    expect(html).not.toContain("Support can look this ID up");
  });
});
