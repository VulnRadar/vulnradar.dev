// @vitest-environment jsdom
/**
 * The row's copy button keeps one accessible name and announces the copy in a
 * live region beside it, instead of swapping its icon and aria-pressed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";

const copyMock = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock("@/lib/ui/clipboard", () => ({ copyToClipboard: copyMock }));

import { SharesRow } from "@/components/shares/shares-row";

beforeEach(() => copyMock.mockClear());

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

describe("SharesRow copy button", () => {
  it("announces the copy without changing its name or using aria-pressed", async () => {
    render(
      <SharesRow
        share={{
          id: 1,
          url: "https://example.com",
          scannedAt: "2026-01-15T00:00:00.000Z",
          token: "t".repeat(64),
          expiresAt: null,
          publiclyListed: false,
          summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
          siteGrade: "B" as const,
          findings: [],
          findingsCount: 0,
        }}
        revoking={false}
        togglingPubliclyListed={false}
        onRevoke={vi.fn()}
        onOpenShareModal={vi.fn()}
        onTogglePubliclyListed={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: "Copy share link" });

    fireEvent.click(button);

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Share link copied"),
    );
    expect(button.getAttribute("aria-label")).toBe("Copy share link");
    expect(button.hasAttribute("aria-pressed")).toBe(false);
  });
});
