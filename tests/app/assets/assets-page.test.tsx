// @vitest-environment jsdom
/**
 * /assets list loading.
 *
 * bug-ui-user-3: a reload of /assets?page=3 always landed on page 1, because
 * an effect clamped the page against the empty list from before the fetch
 * landed and wrote the result back to the URL.
 * perf-client-3: a scope switch while the first list was loading let the
 * slower answer win, so the heading and the rows disagreed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";

// The loading region reads its label from the catalog; no provider here, so the
// hooks answer from the English one.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

// One object for every render, like Next's own router: a fresh one each time
// would change fetchAssets's identity and refetch forever.
const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/assets",
}));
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
// The shell and the view tabs have their own suites and need providers.
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/history/history-view-tabs", () => ({
  HistoryViewTabs: () => null,
}));

import AssetsPage from "@/app/assets/page";

function asset(host: string) {
  return {
    host,
    scanCount: 1,
    latestScanId: 1,
    latestUrl: `https://${host}`,
    latestScannedAt: new Date().toISOString(),
    findingsCount: 0,
    summary: {},
    safetyRating: "safe",
    isPublic: true,
  };
}

function json(assets: unknown[]): Response {
  return new Response(JSON.stringify({ assets, truncated: false }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("/assets?page=", () => {
  it("keeps page 3 of 45 hosts after the list loads", async () => {
    window.history.replaceState(null, "", "/assets?page=3");
    fetchMock.mockResolvedValue(
      json(Array.from({ length: 45 }, (_, i) => asset(`h${i}.example.com`))),
    );

    render(<AssetsPage />);

    const current = await screen.findByRole("button", { name: "Page 3" });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(window.location.search).toBe("?page=3");
    expect(screen.getByText("h20.example.com")).toBeTruthy();
  });

  it("shows the last page for a page past the end without rewriting the URL", async () => {
    window.history.replaceState(null, "", "/assets?page=9");
    fetchMock.mockResolvedValue(
      json(Array.from({ length: 25 }, (_, i) => asset(`h${i}.example.com`))),
    );

    render(<AssetsPage />);

    const current = await screen.findByRole("button", { name: "Page 3" });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(window.location.search).toBe("?page=9");
  });
});

describe("the scope switch", () => {
  it("shows the newest scope when the older request answers last", async () => {
    window.history.replaceState(null, "", "/assets");
    let answerMine!: (res: Response) => void;
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("scope=all")) {
        return Promise.resolve(json([asset("public.example.com")]));
      }
      return new Promise<Response>((resolve) => {
        answerMine = resolve;
      });
    });

    render(<AssetsPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(async () => {
      screen.getByRole("button", { name: "All public hosts" }).click();
    });
    expect(await screen.findByText("public.example.com")).toBeTruthy();

    await act(async () => {
      answerMine(json([asset("mine.example.com")]));
    });

    expect(screen.queryByText("mine.example.com")).toBeNull();
    expect(screen.getByText("public.example.com")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "All public hosts" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});
