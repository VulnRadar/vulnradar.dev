// @vitest-environment jsdom
/**
 * The /history list as a page: what it asks the server for on load, how it
 * follows a scan that is still running, and how a user reaches scans past the
 * first page of rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";

const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => router,
  usePathname: () => "/history",
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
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
vi.mock("@/components/scanner/scan-result-detail", () => ({
  ScanResultDetail: () => null,
}));

import HistoryPage from "@/app/history/page";
import messages from "@/lib/i18n/messages/en/history.json";

function scan(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    url: `https://${id}.example.com`,
    summary: {},
    findingsCount: 0,
    duration: 1,
    scannedAt: new Date().toISOString(),
    status: "completed",
    tags: [],
    ...over,
  };
}

function list(scans: unknown[], extra: Record<string, unknown> = {}) {
  return new Response(
    JSON.stringify({
      scans,
      total: scans.length,
      matched: scans.length,
      truncated: false,
      ...extra,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const fetchMock = vi.fn();

function historyCalls(): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0]))
    .filter((u) => /\/history(\?|$)/.test(u));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("loading /history", () => {
  it("makes one list request for a link carrying ?q=foo, and it already has q=foo", async () => {
    window.history.replaceState(null, "", "/history?q=foo");
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("/scan/tags")
          ? new Response(JSON.stringify({ tags: [] }), { status: 200 })
          : list([scan("foo-1")]),
      ),
    );

    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    expect(
      (await screen.findAllByText(/foo-1\.example\.com/)).length,
    ).toBeGreaterThan(0);
    const calls = historyCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("q=foo");
  });
});

describe("a scan that is still running", () => {
  it("fills in its findings when it finishes, without a reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.history.replaceState(null, "", "/history");
    let calls = 0;
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/scan/tags")) {
        return Promise.resolve(
          new Response(JSON.stringify({ tags: [] }), { status: 200 }),
        );
      }
      calls++;
      return Promise.resolve(
        calls === 1
          ? list([scan("s1", { status: "running" })])
          : list([
              scan("s1", {
                status: "completed",
                findingsCount: 2,
                summary: { high: 2 },
              }),
            ]),
      );
    });

    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );
    expect((await screen.findAllByText("Running")).length).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });

    expect(screen.queryAllByText("Running")).toHaveLength(0);
    expect(calls).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(calls).toBe(2);
  });
});

describe("rows past the first page of results", () => {
  it("offers Load older scans with no search or filter on", async () => {
    window.history.replaceState(null, "", "/history");
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("/scan/tags")) {
        return Promise.resolve(
          new Response(JSON.stringify({ tags: [] }), { status: 200 }),
        );
      }
      if (url.includes("offset=2")) {
        return Promise.resolve(list([scan("older-1")], { total: 3 }));
      }
      return Promise.resolve(
        list([scan("n1"), scan("n2")], { truncated: true, total: 3 }),
      );
    });

    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );
    const button = await screen.findByRole("button", {
      name: "Load older scans",
    });
    await act(async () => {
      fireEvent.click(button);
    });

    expect(historyCalls().some((u) => u.includes("offset=2"))).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Load older scans" }),
    ).toBeNull();
    expect(screen.getAllByText(/older-1\.example\.com/).length).toBeGreaterThan(
      0,
    );
  });
});

describe("a search that matches nothing", () => {
  it("keeps the search box and says nothing matched, not that there are no scans", async () => {
    window.history.replaceState(null, "", "/history?q=nomatch");
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("/scan/tags")
          ? new Response(JSON.stringify({ tags: [] }), { status: 200 })
          : list([], { total: 263, matched: 0 }),
      ),
    );

    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    expect(await screen.findByText(messages.emptyFilteredTitle)).toBeTruthy();
    expect(screen.queryByText(messages.emptyNoneTitle)).toBeNull();
    expect(screen.getByDisplayValue("nomatch")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: messages.clearAll }),
    ).toBeTruthy();
  });

  it("still tells an empty account to run its first scan", async () => {
    window.history.replaceState(null, "", "/history");
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes("/scan/tags")
          ? new Response(JSON.stringify({ tags: [] }), { status: 200 })
          : list([]),
      ),
    );

    render(
      <Intl>
        <HistoryPage />
      </Intl>,
    );

    expect(await screen.findByText(messages.emptyNoneTitle)).toBeTruthy();
  });
});
