// @vitest-environment jsdom
/**
 * The public scans directory in German (wave 8f3): the page, the table, its
 * rows, the empty state and the failure boundary read the catalog.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { PublicScan } from "@/components/public-scans/public-scans-types";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
}));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({
    badge,
    children,
  }: {
    badge?: string;
    children: React.ReactNode;
  }) => (
    <div>
      <span data-testid="badge">{badge}</span>
      {children}
    </div>
  ),
}));
vi.mock("@/components/shared/route-error", () => ({
  RouteError: ({
    title,
    description,
  }: {
    title: string;
    description: string;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  ),
}));

const { default: PublicScansPage } = await import("@/app/public-scans/page");
const { default: PublicScansError } = await import("@/app/public-scans/error");
const { PublicScansTable } = await import("@/components/public-scans");

const de = CATALOG.de.publicScans as Record<string, string>;

function inGerman(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

const scan: PublicScan = {
  token: "abc",
  url: "https://example.com/",
  scannedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  verdict: "unsafe",
  summary: { critical: 1 },
  findingsCount: 1,
  scannedBy: "Priya",
  scannedByAvatar: null,
  scannedByRole: "user",
  tags: [],
};

describe("the directory page in German", () => {
  it("shows the empty state and the page's own words from the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ scans: [], total: 0 }))),
    );
    inGerman(<PublicScansPage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      de.title,
    );
    expect(screen.getByTestId("badge").textContent).toBe(de.badge);
    expect(screen.getByText(de.subtitle)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(de.emptyTitle)).toBeTruthy());
    expect(screen.getByText(de.emptyDescription)).toBeTruthy();
    expect(document.body.textContent).not.toContain("No public scans yet");
  });

  it("says the load failed in German, not in the server's words", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "Upstream exploded" }), {
            status: 500,
          }),
      ),
    );
    inGerman(<PublicScansPage />);
    await waitFor(() => expect(screen.getByText(de.loadFailed)).toBeTruthy());
    expect(document.body.textContent).not.toContain("Upstream exploded");
  });
});

describe("the table in German", () => {
  it("translates the columns, the verdict, the count and the age", () => {
    inGerman(<PublicScansTable scans={[scan]} />);
    for (const key of [
      "colSite",
      "colVerdict",
      "colFindings",
      "colScannedBy",
    ]) {
      expect(screen.getByText(de[key]), key).toBeTruthy();
    }
    expect(screen.getByText(de.verdictUnsafe)).toBeTruthy();
    expect(document.body.textContent).toContain("vor 3 Std.");
    expect(document.body.textContent).not.toContain("Exploitable");
    expect(document.body.textContent).not.toContain("3h ago");
  });

  it("writes the empty findings count through the plural rule", () => {
    inGerman(
      <PublicScansTable
        scans={[{ ...scan, findingsCount: 0, summary: {}, verdict: "safe" }]}
      />,
    );
    expect(screen.getByText("0 Funde")).toBeTruthy();
    expect(screen.getByText(de.verdictSafe)).toBeTruthy();
  });
});

describe("the failure boundary in German", () => {
  it("passes translated title and description", () => {
    inGerman(<PublicScansError error={new Error("x")} reset={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe(de.errorTitle);
    expect(screen.getByText(de.errorDescription)).toBeTruthy();
  });
});
