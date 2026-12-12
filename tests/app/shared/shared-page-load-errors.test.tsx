// @vitest-environment jsdom
/**
 * ux-copy-2: every failed load of a shared report used to say the link was
 * dead and had probably been revoked or mistyped, with the server's own error
 * sentence glued in front. A dropped connection or a 503 during a deploy made
 * the recipient give up on a link that worked. Only a 404 or a 410 means the
 * link is gone; anything else is a load that can be tried again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { setIntlLocale } from "../../_helpers/intl-hooks";
import { CATALOG } from "@/lib/i18n/messages/catalog";

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("next/navigation", () => ({
  useParams: () => ({ token: "a".repeat(64) }),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
// The chrome is a nav and a footer with their own suites; this is about what
// the page puts inside it.
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

import SharedScanPage from "@/app/shared/[token]/page";

const SERVER_TEXT = "Shared scan not found or link has been revoked";

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("/shared/[token] when the report does not load", () => {
  it.each([404, 410])(
    "calls a %s a link that no longer works, without the server's sentence",
    async (status) => {
      fetchMock.mockResolvedValueOnce(json(status, { error: SERVER_TEXT }));

      render(<SharedScanPage />);

      expect(
        await screen.findByRole("heading", {
          name: "This link no longer works",
        }),
      ).toBeTruthy();
      expect(document.body.textContent).toContain("revoked");
      expect(document.body.textContent).not.toContain(SERVER_TEXT);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    },
  );

  it("offers a retry for a 503 that answers with an HTML page", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("<html><body>Bad gateway</body></html>", {
        status: 503,
        headers: { "Content-Type": "text/html" },
      }),
    );

    render(<SharedScanPage />);

    expect(
      await screen.findByRole("heading", {
        name: "We could not load this report",
      }),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("revoked");
    expect(document.body.textContent).not.toContain("Bad gateway");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("offers a retry for a request that never reached the server, and Try again loads it again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fetchMock.mockResolvedValueOnce(json(404, { error: SERVER_TEXT }));

    render(<SharedScanPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", {
        name: "This link no longer works",
      }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0]);
  });
});

describe("/shared/[token] in German", () => {
  afterEach(() => setIntlLocale("en"));

  it("words the dead-link and retry states from the catalog", async () => {
    setIntlLocale("de");
    fetchMock.mockResolvedValueOnce(json(410, {}));
    const dead = render(<SharedScanPage />);
    expect(
      await screen.findByRole("heading", {
        name: CATALOG.de.shares.sharedGoneTitle,
      }),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain(
      "This link no longer works",
    );
    expect(document.body.textContent).toContain(
      CATALOG.de.shares.sharedGoneCta.replace("{app}", "VulnRadar"),
    );
    dead.unmount();

    fetchMock.mockResolvedValueOnce(json(503, {}));
    render(<SharedScanPage />);
    expect(
      await screen.findByRole("button", {
        name: CATALOG.de.shares.sharedTryAgain,
      }),
    ).toBeTruthy();
  });
});
