// @vitest-environment jsdom
/**
 * Profile > Developer keeps API keys and one line linking to each of the pages
 * webhooks and scheduled scans moved to. A link written before the move
 * (?dtab=webhooks, ?dtab=schedules) is sent on to the page with its other
 * parameters, so a tour, an email or a bookmark still reaches the feature.
 */
import "../../../../_helpers/dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 7, plan: "pro", apiKeys: 5 },
    isStaff: false,
    isLoading: false,
  }),
}));
const flags = vi.hoisted(() => ({
  featureApiKeys: true,
  featureWebhooks: true,
  featureScheduledScans: true,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ loaded: true, ...flags }),
}));
vi.mock("@/components/profile/tabs/developer/api-keys-section", () => ({
  ApiKeysSection: () => <div>api keys panel</div>,
}));

import { ProfileDeveloperTab } from "@/components/profile/tabs/profile-developer-tab";

function mount() {
  const props = {
    setError: vi.fn(),
    setSuccess: vi.fn(),
    loading: false,
    preloadedApiKeys: [],
  };
  render(
    <ProfileDeveloperTab
      {...(props as unknown as Parameters<typeof ProfileDeveloperTab>[0])}
    />,
  );
}

beforeEach(() => {
  router.replace.mockClear();
  flags.featureApiKeys = true;
  flags.featureWebhooks = true;
  flags.featureScheduledScans = true;
  window.history.replaceState(null, "", "/profile?tab=developer");
});

describe("the Developer tab", () => {
  it("shows API keys and one link line to each moved page", () => {
    mount();
    expect(screen.getByText("api keys panel")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /Alerts and webhooks/ })
        .getAttribute("href"),
    ).toBe("/alerts");
    expect(
      screen
        .getByRole("link", { name: /Scheduled scans/ })
        .getAttribute("href"),
    ).toBe("/schedules");
    // The sections themselves are not here any more.
    expect(screen.queryByText("Where results get posted")).toBeNull();
    expect(screen.queryByLabelText("URL to scan on a schedule")).toBeNull();
  });

  it("leaves out the link for a feature this deployment has turned off", () => {
    flags.featureWebhooks = false;
    mount();
    expect(
      screen.queryByRole("link", { name: /Alerts and webhooks/ }),
    ).toBeNull();
    expect(screen.getByRole("link", { name: /Scheduled scans/ })).toBeTruthy();
  });

  it("sends an old ?dtab=webhooks link to /alerts, keeping the preset", async () => {
    window.history.replaceState(
      null,
      "",
      "/profile?tab=developer&dtab=webhooks&preset=slack",
    );
    mount();
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/alerts?preset=slack"),
    );
  });

  it("sends an old ?dtab=schedules link to /schedules, keeping the prefill", async () => {
    window.history.replaceState(
      null,
      "",
      "/profile?tab=developer&dtab=schedules&schedule=https%3A%2F%2Fa.test%2F&schedulePorts=1",
    );
    mount();
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(
        "/schedules?schedule=https%3A%2F%2Fa.test%2F&schedulePorts=1",
      ),
    );
  });

  it("does not redirect a visit to the tab itself", () => {
    mount();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
