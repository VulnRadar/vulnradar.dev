// @vitest-environment jsdom
/**
 * The badge page's scope switch reports a failed PATCH instead of leaving
 * an unhandled rejection, and its snippet copy buttons announce the copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";

const copyMock = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock("@/lib/ui/clipboard", () => ({ copyToClipboard: copyMock }));

import { BadgePreview } from "@/components/badge/badge-preview";
import type { ScanEntry } from "@/components/badge/badge-types";

const scan: ScanEntry = {
  id: 1,
  url: "https://example.com",
  share_token: null,
  site_badge_token: "b".repeat(64),
  site_badge_scope: "user",
  findings: [],
  findings_count: 0,
  scanned_at: "2026-01-15T00:00:00.000Z",
};

const fetchMock = vi.fn();

/** The builder's GET answers normally; only the scope PATCH is under test. */
function scopePatch(answer: () => Promise<Response>) {
  fetchMock.mockImplementation((_url: unknown, init?: RequestInit) =>
    init?.method === "PATCH"
      ? answer()
      : Promise.resolve(
          new Response(
            JSON.stringify({ scope: "user", options: null, preview: null }),
          ),
        ),
  );
}

function renderPreview(onScopeChange = vi.fn()) {
  render(
    <BadgePreview
      selected={scan}
      token={scan.site_badge_token}
      generating={false}
      onScopeChange={onScopeChange}
    />,
  );
  return onScopeChange;
}

beforeEach(() => {
  fetchMock.mockReset();
  copyMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the scope switch", () => {
  it("shows the server's message when the PATCH is refused, and does not change the scope", async () => {
    scopePatch(
      async () =>
        new Response(JSON.stringify({ error: "Too many requests" }), {
          status: 500,
        }),
    );
    const onScopeChange = renderPreview();

    fireEvent.click(screen.getByRole("switch", { name: /Update from anyone/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Too many requests",
    );
    expect(onScopeChange).not.toHaveBeenCalled();
  });

  it("shows an error when the request never reaches the server", async () => {
    scopePatch(() => Promise.reject(new TypeError("Failed to fetch")));
    const onScopeChange = renderPreview();

    fireEvent.click(screen.getByRole("switch", { name: /Update from anyone/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Nothing was changed",
    );
    expect(onScopeChange).not.toHaveBeenCalled();
  });

  it("calls onScopeChange and shows no error on success", async () => {
    scopePatch(async () => new Response("{}", { status: 200 }));
    const onScopeChange = renderPreview();

    fireEvent.click(screen.getByRole("switch", { name: /Update from anyone/ }));

    await waitFor(() => expect(onScopeChange).toHaveBeenCalledWith("global"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the snippet copy buttons", () => {
  it("keep a fixed name and announce the copy in a live region beside them", async () => {
    renderPreview();
    const button = screen.getByRole("button", {
      name: "Copy the HTML snippet",
    });

    fireEvent.click(button);

    await waitFor(() =>
      expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain(
        "HTML snippet copied",
      ),
    );
    expect(button.getAttribute("aria-label")).toBe("Copy the HTML snippet");
    expect(copyMock).toHaveBeenCalledTimes(1);
  });
});
