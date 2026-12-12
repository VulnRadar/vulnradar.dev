// @vitest-environment jsdom
/**
 * /alerts: webhooks as a page of their own. Signed in, it loads the list and
 * draws the panel under an H1 Tier B title. A request the server answers 401
 * (a session that expired under an open tab) sends the visitor to /login, the
 * way the profile page does; an anonymous visit never gets this far because
 * the middleware bounces every non-public path.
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
const flags = vi.hoisted(() => ({ featureWebhooks: true }));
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

import AlertsPage from "@/app/alerts/page";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  router.push.mockClear();
  flags.featureWebhooks = true;
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  window.history.replaceState(null, "", "/alerts");
});
afterEach(() => vi.unstubAllGlobals());

describe("/alerts signed in", () => {
  it("loads the webhooks and shows them under the page title", async () => {
    const fetchMock = vi.fn(async () =>
      json({
        webhooks: [
          {
            id: 1,
            url: "https://discord.com/api/webhooks/9/secret-part",
            url_host: "discord.com",
            name: "Discord Alerts",
            type: "discord",
            active: true,
            created_at: "2026-11-01T00:00:00.000Z",
            user_id: 7,
            team_id: null,
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <Intl>
        <AlertsPage />
      </Intl>,
    );

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Alerts and webhooks");
    // H1 Tier B, not the marketing title.
    expect(h1.className).toContain("text-xl sm:text-2xl");

    expect(await screen.findByText("Discord Alerts")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(API.WEBHOOKS);
    expect(document.body.textContent).not.toContain("secret-part");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("holds the panel's skeleton, labelled, until the list lands", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <Intl>
        <AlertsPage />
      </Intl>,
    );
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.textContent).toContain("Loading your webhooks");
    expect(
      region.querySelector('[data-skeleton-section="webhooks"]'),
    ).not.toBeNull();
  });

  it("says so, instead of a form that would be refused, when webhooks are off", async () => {
    flags.featureWebhooks = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ webhooks: [] })),
    );
    render(
      <Intl>
        <AlertsPage />
      </Intl>,
    );
    expect(await screen.findByText("Webhooks are turned off")).toBeTruthy();
    expect(
      document.querySelector('[data-skeleton-section="webhooks"]'),
    ).toBeNull();
  });

  it("shows a failed load as a failure with Retry, never as an empty list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "boom" }, 500)),
    );
    render(
      <Intl>
        <AlertsPage />
      </Intl>,
    );
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("/alerts signed out", () => {
  it("sends an expired session to the login page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Unauthorized" }, 401)),
    );
    render(
      <Intl>
        <AlertsPage />
      </Intl>,
    );
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(ROUTES.LOGIN));
    expect(screen.queryByText("Discord Alerts")).toBeNull();
  });
});
