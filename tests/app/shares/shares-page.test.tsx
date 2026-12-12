// @vitest-environment jsdom
/**
 * /shares: the open share modal reads the live row (not a copy taken when it
 * opened), and a ?page= past the last page is clamped for display.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

import SharesPage from "@/app/shares/page";

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeShare(id: number, publiclyListed = false) {
  return {
    id,
    public_id: String(id).padStart(32, "f"),
    url: `https://site-${id}.example.com`,
    scannedAt: "2026-01-15T00:00:00.000Z",
    token: `${"a".repeat(60)}${String(id).padStart(4, "0")}`,
    expiresAt: null,
    publiclyListed,
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    findings: [],
    findingsCount: 0,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState({}, "", "/shares");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the shared-reports modal", () => {
  it("shows the switch On after a list toggle succeeds, and a second toggle sends false", async () => {
    const puts: unknown[] = [];
    const putUrls: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        putUrls.push(url);
        puts.push(JSON.parse(String(init.body)));
        return json(200, {});
      }
      return json(200, { shares: [makeShare(1, false)] });
    });

    render(<SharesPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Change when it expires/ }),
    );

    const toggle = await screen.findByRole("switch", {
      name: "List in Public Scans",
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    fireEvent.click(
      await screen.findByRole("button", { name: "List it publicly" }),
    );

    await waitFor(() =>
      expect(
        screen
          .getByRole("switch", { name: "List in Public Scans" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(document.body.textContent).toContain(
      "visible to anyone on the public Public Scans directory",
    );
    expect(puts).toEqual([{ publiclyListed: true }]);
    // Addressed by the public id the row carries, not the numeric row id.
    expect(putUrls).toEqual([
      API.HISTORY_SHARE_PUBLICLY_LISTED("f".repeat(31) + "1"),
    ]);

    fireEvent.click(
      screen.getByRole("switch", { name: "List in Public Scans" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove from the list" }),
    );
    await waitFor(() =>
      expect(puts).toEqual([
        { publiclyListed: true },
        { publiclyListed: false },
      ]),
    );
  });
});

describe("the pager", () => {
  it("clamps ?page=9 on a 2-page list to page 2 of 2", async () => {
    window.history.replaceState({}, "", "/shares?page=9");
    fetchMock.mockResolvedValue(
      json(200, {
        shares: Array.from({ length: 20 }, (_, i) => makeShare(i + 1)),
      }),
    );

    render(<SharesPage />);

    expect(
      (await screen.findAllByText("11 to 20 of 20")).length,
    ).toBeGreaterThan(0);
    const current = document.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe("2");
  });
});
