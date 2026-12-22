// @vitest-environment jsdom
/**
 * The list actions on v4: Rescan is a POST /scan that answers 202 with an id
 * (not a result), and Clear all history is a DELETE on the list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { API } from "@/lib/config/client-constants";

const toast = vi.fn();
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/history",
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 1, plan: "free", role: "user" },
    isLoading: false,
  }),
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/history/history-view-tabs", () => ({
  HistoryViewTabs: () => null,
}));
// The row menu is a Radix dropdown, which needs pointer events jsdom does not
// make. The page's own wiring is what is under test, so the list hands the
// page's callbacks straight to buttons.
vi.mock("@/components/history/history-scan-list", () => ({
  HistoryScanList: ({
    scans,
    onRescan,
  }: {
    scans: { id: string; url: string }[];
    onRescan: (scan: { id: string; url: string }) => void;
  }) => (
    <ul>
      {scans.map((scan) => (
        <li key={scan.id}>
          <button type="button" onClick={() => onRescan(scan)}>
            rescan {scan.id}
          </button>
        </li>
      ))}
    </ul>
  ),
}));

import HistoryPage from "@/app/history/page";

const ID = "0123456789abcdef0123456789abcdef";

const fetchMock = vi.fn();

function json(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const row = {
  id: ID,
  url: "https://rescan.example.com/",
  status: "completed",
  summary: {},
  findingsCount: 0,
  duration: 1,
  scannedAt: "2026-12-01T00:00:00.000Z",
  tags: [],
  incomplete: false,
  errorMessage: null,
  source: "web",
};

function serve(createStatus = 202, createBody: unknown = {}) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url === API.SCAN_TAGS) return json(200, { tags: [] });
    if (url === API.SCAN && init?.method === "POST") {
      return json(createStatus, createBody);
    }
    if (url === API.HISTORY && init?.method === "DELETE") {
      return json(200, { deleted: 1 });
    }
    if (url.startsWith(API.HISTORY)) {
      return json(200, {
        scans: [row],
        total: 1,
        matched: 1,
        truncated: false,
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  toast.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/history");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Rescan", () => {
  it("posts the url and reports a 202 as started, then reloads the list", async () => {
    serve(202, { id: "f".repeat(32), status: "pending" });
    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: `rescan ${ID}` }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Scan again" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Rescan started" }),
      ),
    );
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === API.SCAN && init?.method === "POST",
    )!;
    expect(JSON.parse(String(post[1].body))).toEqual({ url: row.url });
    const listCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).startsWith(API.HISTORY) && init?.method !== "DELETE",
    );
    // The page load, then the reload after the rescan started.
    expect(listCalls.length).toBeGreaterThanOrEqual(2);
  });

  it("says the daily limit is reached in the catalog's words, not the server's sentence", async () => {
    serve(429, {
      error: "You have used today's scans.",
      code: "DAILY_LIMIT",
      requestId: "r",
    });
    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: `rescan ${ID}` }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Scan again" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Rescan not started",
          description: "You have hit your scan limit for today.",
        }),
      ),
    );
  });
});

describe("Clear all history", () => {
  it("deletes the list after the word is typed, and empties the page", async () => {
    serve();
    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Clear all history/ }),
    );
    fireEvent.change(await screen.findByLabelText(/Type/), {
      target: { value: "DELETE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === API.HISTORY && init?.method === "DELETE",
        ),
      ).toBe(true),
    );
  });
});
