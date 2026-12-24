// @vitest-environment jsdom
/**
 * /history opening one scan on v4: an old all-digit ?scan= goes through the
 * resolver first and the address bar follows it to the public id (P-LEGACY),
 * a stranger's id lands on the not-found state, and ownership, which v4's Scan
 * does not carry, comes from the resolver.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";

// The page reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn() }),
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
vi.mock("@/components/history/history-detail-header", () => ({
  HistoryDetailHeader: ({ isOwner }: { isOwner: boolean }) => (
    <div data-testid="header" data-owner={String(isOwner)} />
  ),
}));
vi.mock("@/components/scanner/scan-result-detail", () => ({
  ScanResultDetail: ({
    result,
    screenshotSrc,
  }: {
    result: { url: string };
    screenshotSrc?: string;
  }) => (
    <div data-testid="report" data-screenshot={screenshotSrc ?? ""}>
      {result.url}
    </div>
  ),
}));

import HistoryPage from "@/app/history/page";

const PUBLIC_ID = "0123456789abcdef0123456789abcdef";

const fetchMock = vi.fn();

function json(status: number, body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const V4_SCAN = {
  id: PUBLIC_ID,
  url: "https://opened.example.com/",
  scannedAt: "2026-12-01T00:00:00.000Z",
  duration: 900,
  summary: { total: 0 },
  findings: [],
  notes: "",
  isPublic: true,
  tags: [],
  screenshot: { width: 1, height: 1, capturedAt: "2026-12-01T00:00:00.000Z" },
};

interface World {
  /** What the resolver answers, by the raw id it was asked about. */
  resolve: Record<string, { status: number; body?: unknown }>;
  item?: { status: number; body?: unknown };
}

function serve(world: World) {
  fetchMock.mockImplementation((url: string) => {
    if (url.startsWith(API.HISTORY_RESOLVE)) {
      const raw = new URL(url, "http://localhost").searchParams.get("id") ?? "";
      const answer = world.resolve[raw] ?? { status: 404 };
      return json(answer.status, answer.body ?? { error: "Scan not found" });
    }
    if (url === API.HISTORY_ITEM(PUBLIC_ID)) {
      const item = world.item ?? { status: 200, body: V4_SCAN };
      return json(item.status, item.body ?? {});
    }
    if (url === API.SCAN_TAGS) return json(200, { tags: [] });
    if (url.startsWith(API.HISTORY)) {
      return json(200, {
        scans: [],
        total: 0,
        matched: 0,
        truncated: false,
      });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

const calls = (prefix: string) =>
  fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith(prefix));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("/history?scan= with an old numeric id", () => {
  it("resolves it, opens the scan on v4 by its public id and rewrites the URL", async () => {
    window.history.replaceState(null, "", "/history?scan=456&finding=x");
    serve({
      resolve: { "456": { status: 200, body: { id: PUBLIC_ID, owned: true } } },
    });

    render(<HistoryPage />);

    expect(await screen.findByTestId("report")).toBeTruthy();
    expect(screen.getByText("https://opened.example.com/")).toBeTruthy();
    expect(screen.getByTestId("header").getAttribute("data-owner")).toBe(
      "true",
    );
    // The numeric id never reaches the v4 call, and the link is a public-id
    // link from here on.
    expect(calls(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(1);
    expect(calls(API.HISTORY_ITEM(456))).toHaveLength(0);
    expect(new URLSearchParams(window.location.search).get("scan")).toBe(
      PUBLIC_ID,
    );
    // The rewrite is the same scan, not a switch to another: the finding in
    // the link survives it, and there was one resolve, not one per URL write.
    expect(new URLSearchParams(window.location.search).get("finding")).toBe(
      "x",
    );
    expect(calls(API.HISTORY_RESOLVE)).toHaveLength(1);
  });

  it("shows the not-found state for a scan that is not the caller's, and asks v4 for nothing", async () => {
    window.history.replaceState(null, "", "/history?scan=456");
    serve({ resolve: {} });

    render(<HistoryPage />);

    expect(await screen.findByText(/could not be found/)).toBeTruthy();
    expect(calls(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(0);
    expect(screen.queryByTestId("report")).toBeNull();
    // Nothing to retry: a 404 does not resolve on a second try.
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(new URLSearchParams(window.location.search).get("scan")).toBe("456");
  });

  it("offers Retry when the resolver itself failed", async () => {
    window.history.replaceState(null, "", "/history?scan=456");
    serve({ resolve: { "456": { status: 500 } } });

    render(<HistoryPage />);

    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("/history?scan= with a public id", () => {
  it("opens it on v4 straight away, with owner controls only for the owner", async () => {
    window.history.replaceState(null, "", `/history?scan=${PUBLIC_ID}`);
    serve({
      resolve: {
        [PUBLIC_ID]: { status: 200, body: { id: PUBLIC_ID, owned: true } },
      },
    });

    render(<HistoryPage />);

    expect(await screen.findByTestId("report")).toBeTruthy();
    expect(screen.getByTestId("header").getAttribute("data-owner")).toBe(
      "true",
    );
    expect(calls(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(1);
  });

  it("gives a team reader the report without owner controls", async () => {
    window.history.replaceState(null, "", `/history?scan=${PUBLIC_ID}`);
    serve({
      resolve: {
        [PUBLIC_ID]: { status: 200, body: { id: PUBLIC_ID, owned: false } },
      },
    });

    render(<HistoryPage />);

    expect(await screen.findByTestId("report")).toBeTruthy();
    expect(screen.getByTestId("header").getAttribute("data-owner")).toBe(
      "false",
    );
  });

  it("keeps the owner controls off when the ownership lookup fails, and still opens the report", async () => {
    window.history.replaceState(null, "", `/history?scan=${PUBLIC_ID}`);
    serve({ resolve: { [PUBLIC_ID]: { status: 500 } } });

    render(<HistoryPage />);

    expect(await screen.findByTestId("report")).toBeTruthy();
    expect(screen.getByTestId("header").getAttribute("data-owner")).toBe(
      "false",
    );
  });

  it("shows the not-found state when v4 answers 404", async () => {
    window.history.replaceState(null, "", `/history?scan=${PUBLIC_ID}`);
    serve({ resolve: {}, item: { status: 404 } });

    render(<HistoryPage />);

    await waitFor(() =>
      expect(screen.getByText(/could not be found/)).toBeTruthy(),
    );
  });

  it("points the screenshot at the public id, not at a numeric one", async () => {
    window.history.replaceState(null, "", `/history?scan=${PUBLIC_ID}`);
    serve({
      resolve: {
        [PUBLIC_ID]: { status: 200, body: { id: PUBLIC_ID, owned: true } },
      },
    });

    render(<HistoryPage />);

    const report = await screen.findByTestId("report");
    expect(report.getAttribute("data-screenshot")).toBe(
      API.SCAN_SCREENSHOT(PUBLIC_ID),
    );
  });
});
