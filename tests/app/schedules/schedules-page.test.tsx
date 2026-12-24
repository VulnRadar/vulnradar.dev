// @vitest-environment jsdom
/**
 * /schedules: scheduled scans as a page of their own, with the same guard as
 * /alerts: the list answers 401 for an expired session and the page sends it to
 * /login. ?schedule= still pre-fills the form.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { render, screen, waitFor } from "@testing-library/react";
import { API, ROUTES } from "@/lib/config/client-constants";
import { Intl } from "../../_helpers/intl";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 7, plan: "pro" },
    isStaff: false,
    isLoading: false,
  }),
}));
const flags = vi.hoisted(() => ({ featureScheduledScans: true }));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ loaded: true, ...flags }),
}));
vi.mock("@/lib/hooks/use-assignable-teams", () => ({
  useAssignableTeams: () => ({ assignable: [], all: [], loaded: true }),
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children?: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

import SchedulesPage from "@/app/schedules/page";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  router.push.mockClear();
  flags.featureScheduledScans = true;
  window.history.replaceState(null, "", "/schedules");
});
afterEach(() => vi.unstubAllGlobals());

describe("/schedules signed in", () => {
  it("loads the schedules and shows them under the page title", async () => {
    const fetchMock = vi.fn(async () =>
      json({
        schedules: [
          {
            id: 3,
            url: "https://shop.example.test/",
            frequency: "daily",
            active: true,
            created_at: "2026-11-01T00:00:00.000Z",
            last_run: null,
            next_run: null,
            user_id: 7,
            team_id: null,
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <Intl>
        <SchedulesPage />
      </Intl>,
    );

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Scheduled scans");
    expect(h1.className).toContain("text-xl sm:text-2xl");
    expect(await screen.findByText("https://shop.example.test/")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(API.SCHEDULES);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("pre-fills the form from ?schedule=, as the scan result's link sends it", async () => {
    window.history.replaceState(
      null,
      "",
      "/schedules?schedule=https%3A%2F%2Fblog.example.test%2F",
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ schedules: [] })),
    );
    render(
      <Intl>
        <SchedulesPage />
      </Intl>,
    );
    await waitFor(() => {
      const input = screen.getByLabelText(
        "URL to scan on a schedule",
      ) as HTMLInputElement;
      expect(input.value).toBe("https://blog.example.test/");
    });
  });

  it("holds the panel's skeleton, labelled, until the list lands", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <Intl>
        <SchedulesPage />
      </Intl>,
    );
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.textContent).toContain("Loading your scheduled scans");
    expect(
      region.querySelector('[data-skeleton-section="schedules"]'),
    ).not.toBeNull();
  });

  it("says so when scheduled scans are turned off", async () => {
    flags.featureScheduledScans = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ schedules: [] })),
    );
    render(
      <Intl>
        <SchedulesPage />
      </Intl>,
    );
    expect(
      await screen.findByText("Scheduled scans are turned off"),
    ).toBeTruthy();
  });
});

describe("/schedules signed out", () => {
  it("sends an expired session to the login page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Unauthorized" }, 401)),
    );
    render(
      <Intl>
        <SchedulesPage />
      </Intl>,
    );
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(ROUTES.LOGIN));
  });
});
