// @vitest-environment jsdom
/**
 * A staff notice the reader dismissed stays out of the unread count from the
 * first render it is in. The dismissal lives in a cookie, and reading it a
 * render late flashed an unread 1 on the bell on every page load.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7, role: "user" } }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    notificationPollIntervalMs: 300_000,
    notificationDefaultDismissMaxAgeSeconds: 86_400,
    versionCookieMaxAgeSeconds: 86_400,
  }),
}));
vi.mock("@/lib/api/client", () => ({
  apiGet: vi.fn(async () => ({ notifications: [] })),
  apiPost: vi.fn(),
  apiPatch: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock("@/components/shared/active-notifications", () => ({
  fetchActiveNotifications: vi.fn(async () => [
    {
      id: 3,
      type: "bell",
      title: "Staff reminder",
      message: "Review the open tickets before Friday.",
      cookie_id: "staff-reminder",
      path_pattern: null,
      is_dismissible: true,
      variant: "info",
    },
  ]),
}));

import { render, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import {
  APP_VERSION,
  VERSION_COOKIE_NAME,
} from "@/lib/config/client-constants";
import { useNotificationFeed } from "@/components/notifications/use-notification-feed";

describe("notification feed: a dismissed notice", () => {
  it("never counts as unread, not even for the render it arrives in", async () => {
    document.cookie = `${VERSION_COOKIE_NAME}=${APP_VERSION}; path=/`;
    document.cookie = "dismissed_staff-reminder=1; path=/";
    const counts: number[] = [];
    let loaded = false;
    function Probe() {
      const feed = useNotificationFeed({ pathname: "/dashboard" });
      counts.push(feed.unreadCount);
      loaded = !feed.loading;
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(loaded).toBe(true));
    expect(counts.every((n) => n === 0)).toBe(true);
  });
});
