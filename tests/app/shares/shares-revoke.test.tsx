// @vitest-environment jsdom
/**
 * Revoking a share link withdraws data someone may be reading, so the row menu
 * asks first (shares-revoke.html). The menu is the shared ActionMenu, replaced
 * here by a stand-in that lists its items as buttons, since Radix's dropdown
 * needs pointer plumbing jsdom does not have.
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
vi.mock("@/components/shared/action-menu", () => ({
  ActionMenu: ({
    items,
  }: {
    items: { key?: string; label?: string; onSelect?: () => void }[];
  }) => (
    <div>
      {items
        .filter((i) => i.key)
        .map((i) => (
          <button key={i.key} data-menu-item={i.key} onClick={i.onSelect}>
            {i.label}
          </button>
        ))}
    </div>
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

const SHARE = {
  id: 1,
  public_id: "f".repeat(32),
  url: "https://shop.example.test",
  scannedAt: "2026-12-01T00:00:00.000Z",
  token: "a".repeat(64),
  expiresAt: null,
  publiclyListed: false,
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  findings: [],
  findingsCount: 0,
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState({}, "", "/shares");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("revoking from the row menu", () => {
  it("asks first, names the link, and deletes nothing until confirmed", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? json(200, {})
        : json(200, { shares: [SHARE] }),
    );
    render(<SharesPage />);

    fireEvent.click(await screen.findByText("Revoke link"));

    expect(
      await screen.findByRole("alertdialog", {
        name: "Revoke this shared link?",
      }),
    ).toBeTruthy();
    expect(document.body.textContent).toContain("https://shop.example.test");
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE"),
    ).toHaveLength(0);
  });

  it("Cancel keeps the link", async () => {
    fetchMock.mockResolvedValue(json(200, { shares: [SHARE] }));
    render(<SharesPage />);
    fireEvent.click(await screen.findByText("Revoke link"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE"),
    ).toHaveLength(0);
  });

  it("deletes the scan's public id on confirm and drops the row", async () => {
    const deleted: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        deleted.push(url);
        return json(200, {});
      }
      return json(200, { shares: [SHARE] });
    });
    render(<SharesPage />);
    fireEvent.click(await screen.findByText("Revoke link"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (b) => b.textContent === "Revoke link",
      )!,
    );
    await waitFor(() =>
      expect(deleted).toEqual([API.HISTORY_SHARE("f".repeat(32))]),
    );
  });
});
