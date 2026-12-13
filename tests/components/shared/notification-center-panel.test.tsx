// @vitest-environment jsdom
/**
 * The bell panel: it links to the Notifications page and to the preferences,
 * counts only what is unread, shows the same rows and inline actions as the
 * page, and is a bottom sheet on a phone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import {
  APP_VERSION,
  VERSION_COOKIE_NAME,
} from "@/lib/config/client-constants";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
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
vi.mock("@/lib/hooks/use-online", () => ({ useOnline: () => true }));

import { NotificationBell } from "@/components/shared/notification-center";
import { clearActiveNotificationsCache } from "@/components/shared/active-notifications";

const REPLY = {
  id: 12,
  type: "support_reply",
  title: "Reply on your ticket: Scan skipped",
  message: "Mara: confirmed.",
  action_label: "Open ticket",
  action_url: "/support?ticket=482",
  related_type: "support_ticket",
  related_id: 482,
  created_at: new Date().toISOString(),
};

function stubFetch(rows: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = String(url).includes("/notifications/active")
        ? { notifications: [] }
        : { notifications: rows };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

beforeEach(() => {
  clearActiveNotificationsCache();
  document.cookie = `${VERSION_COOKIE_NAME}=${APP_VERSION}`;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the bell panel", () => {
  it("links to the page and to the preferences", async () => {
    stubFetch([REPLY]);
    render(
      <Intl>
        <NotificationBell />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    const all = await screen.findByRole("link", {
      name: "See all notifications",
    });
    expect(all.getAttribute("href")).toBe("/notifications");
    expect(
      screen
        .getByRole("link", { name: "Notification preferences" })
        .getAttribute("href"),
    ).toBe("/profile?tab=notifications");
  });

  it("counts what is unread, and the count drops when it is all read", async () => {
    stubFetch([REPLY]);
    render(
      <Intl>
        <NotificationBell />
      </Intl>,
    );
    expect(
      await screen.findByRole("button", { name: "Notifications (1 unread)" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark all read" }),
    );
    expect(
      await screen.findByRole("button", { name: "Notifications" }),
    ).toBeTruthy();
    // The row stays, read, until the panel is left.
    expect(screen.getByText("Reply on your ticket: Scan skipped")).toBeTruthy();
  });

  it("shows the empty state in one line, with a way to the page", async () => {
    stubFetch([]);
    render(
      <Intl>
        <NotificationBell />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    expect(await screen.findByText("All caught up")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "See all notifications" }),
    ).toBeTruthy();
  });
});

describe("the bell on a phone", () => {
  it("opens a bottom sheet, not a popover", async () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query.includes("max-width: 639px"),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    stubFetch([REPLY]);
    render(
      <Intl>
        <NotificationBell />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
    const dialog = await screen.findByRole("dialog");
    // The sheet's own class set is what makes it a bottom sheet.
    expect(dialog.className).toContain("rounded-t-xl");
    expect(
      await screen.findByRole("link", { name: "See all notifications" }),
    ).toBeTruthy();
  });
});
