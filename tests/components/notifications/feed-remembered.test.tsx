// @vitest-environment jsdom
/**
 * The header is part of every page, so the bell mounts again on each
 * navigation. It used to start empty and count up (the version notice, then
 * the staff notices, then the inbox) on every page. It starts from the last
 * answer now, and the first load shows one number, once all of it is in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  userId: 7,
  rows: [] as unknown[],
  get: vi.fn(),
}));

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: h.userId, role: "user" } }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({
    notificationPollIntervalMs: 30_000,
    notificationDefaultDismissMaxAgeSeconds: 86_400,
    versionCookieMaxAgeSeconds: 86_400,
  }),
}));
vi.mock("@/lib/api/client", () => ({
  apiGet: h.get,
  apiPost: vi.fn(),
  apiPatch: vi.fn(async () => ({})),
  apiDelete: vi.fn(),
}));
vi.mock("@/components/shared/active-notifications", () => ({
  fetchActiveNotifications: vi.fn(async () => [
    {
      id: 3,
      type: "bell",
      title: "Staff reminder",
      message: "Review the open tickets.",
      cookie_id: "staff-reminder",
      path_pattern: null,
      is_dismissible: true,
      variant: "info",
    },
  ]),
}));

import { act, render, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { useNotificationFeed } from "@/components/notifications/use-notification-feed";

const row = (id: number) => ({
  id,
  type: "scan",
  title: `Scan ${id}`,
  message: "Finished.",
  action_label: null,
  action_url: null,
  created_at: "2026-12-01T00:00:00Z",
  metadata: null,
});

/** Mounts one page's bell and records every count it draws. */
function mountPage() {
  const counts: number[] = [];
  let feed!: ReturnType<typeof useNotificationFeed>;
  function Bell() {
    feed = useNotificationFeed({ pathname: "/dashboard" });
    counts.push(feed.unreadCount);
    return <b data-testid="count">{feed.unreadCount}</b>;
  }
  const view = render(<Bell />);
  const shown = () => Number(view.getByTestId("count").textContent);
  return { counts, shown, view, feed: () => feed };
}

beforeEach(() => {
  h.rows = [row(1), row(2), row(3)];
  h.get.mockImplementation(async () => ({ notifications: h.rows }));
});

describe("the bell's count across pages", () => {
  it("goes straight to the total on the first load, then holds it on the next page", async () => {
    h.userId = 7;
    const first = mountPage();
    // Three rows, one staff notice and the version notice.
    await waitFor(() => expect(first.shown()).toBe(5));
    expect(new Set(first.counts)).toEqual(new Set([0, 5]));
    first.view.unmount();

    const second = mountPage();
    // What is on screen before any fetch has answered.
    expect(second.shown()).toBe(5);
    await act(async () => {});
    expect(second.counts.slice(second.counts.indexOf(5))).toEqual(
      second.counts.slice(second.counts.indexOf(5)).map(() => 5),
    );
    second.view.unmount();
  });

  it("does not bring a read row back on the next page", async () => {
    h.userId = 8;
    const first = mountPage();
    await waitFor(() => expect(first.shown()).toBe(5));
    await act(() => first.feed().markRead("user-1"));
    expect(first.shown()).toBe(4);
    first.view.unmount();
    h.get.mockImplementation(() => new Promise(() => {}));
    const second = mountPage();
    expect(second.shown()).toBe(4);
    second.view.unmount();
  });

  it("never shows one account's list to the next", async () => {
    h.userId = 9;
    const first = mountPage();
    await waitFor(() => expect(first.shown()).toBe(5));
    first.view.unmount();
    h.userId = 10;
    h.get.mockImplementation(() => new Promise(() => {}));
    const second = mountPage();
    expect(second.shown()).toBe(0);
    expect(second.feed().items.some((i) => i.key.startsWith("user-"))).toBe(
      false,
    );
    second.view.unmount();
  });
});
