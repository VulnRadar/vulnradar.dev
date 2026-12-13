// @vitest-environment jsdom
/**
 * /notifications: Unread and Earlier groups, each row's inline actions, Mark
 * all read, the Preferences link, Load more, and the states (loading, empty,
 * failed). Driven through a stubbed fetch so each action is seen to call the
 * same endpoint the bell always did.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import {
  APP_VERSION,
  VERSION_COOKIE_NAME,
} from "@/lib/config/client-constants";

vi.mock("next/navigation", () => ({
  usePathname: () => "/notifications",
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

import { NotificationsPage } from "@/components/notifications/notifications-page";
import { clearActiveNotificationsCache } from "@/components/shared/active-notifications";

const INVITE = {
  id: 11,
  type: "team_invite",
  title: "Priya Nair invited you to Kettle Labs",
  message: "Join as a member.",
  action_label: null,
  action_url: null,
  related_type: "team_invite",
  related_id: 90,
  created_at: new Date().toISOString(),
};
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

type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let userRows: unknown[];
let userStatus: number;

function respond(url: string, init?: RequestInit): Response {
  const method = init?.method ?? "GET";
  calls.push({
    url,
    method,
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  if (url.includes("/notifications/active")) {
    return json(200, { notifications: [] });
  }
  if (url.includes("/notifications")) {
    return method === "GET"
      ? json(userStatus, { notifications: userRows, error: "boom" })
      : json(200, { success: true });
  }
  return json(200, { success: true });
}

beforeEach(() => {
  clearActiveNotificationsCache();
  // The version notice is a notification of its own and would be a row here.
  document.cookie = `${VERSION_COOKIE_NAME}=${APP_VERSION}`;
  calls = [];
  userRows = [INVITE, REPLY];
  userStatus = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) =>
      respond(String(url), init),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Notifications page", () => {
  it("lists unread rows under Unread, with the count in the summary and the title's hint", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    expect(
      await screen.findByText("Priya Nair invited you to Kettle Labs"),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Unread" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Earlier" })).toBeNull();
    expect(screen.getByText(/^2 unread\./)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "About notifications" }),
    ).toBeTruthy();
  });

  it("offers Accept and Decline on an invite and Open ticket on a reply", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    await screen.findByText("Reply on your ticket: Scan skipped");
    expect(screen.getByRole("button", { name: "Accept invite" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    const open = screen.getByRole("link", { name: /Open ticket/ });
    expect(open.getAttribute("href")).toBe("/support?ticket=482");
  });

  it("accepting an invite posts its invite id and turns the row into its result", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Accept invite" }),
    );
    expect(await screen.findByText("You joined the team")).toBeTruthy();
    const post = calls.find((c) => c.url.endsWith("/teams/accept-invite"));
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({ inviteId: 90 });
    expect(screen.getByRole("link", { name: /Open the team/ })).toBeTruthy();
  });

  it("declining asks first, then deletes the invitation and removes the row", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    expect(await screen.findByText("Decline this invitation?")).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Decline", hidden: false }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Priya Nair invited you to Kettle Labs"),
      ).toBeNull(),
    );
    const del = calls.find((c) => c.method === "DELETE");
    expect(del?.url).toMatch(/\/teams\/invitations$/);
    expect(del?.body).toEqual({ inviteId: 90 });
  });

  it("Mark all read patches once and moves every row to Earlier", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark all read" }),
    );
    expect(await screen.findByRole("region", { name: "Earlier" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Unread" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
    const patch = calls.filter((c) => c.method === "PATCH");
    expect(patch).toHaveLength(1);
    expect(patch[0].body).toEqual({ markAllRead: true });
    expect(screen.getByText(/^Nothing unread\./)).toBeTruthy();
  });

  it("dismissing one row patches its id and removes it", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Dismiss Reply on your ticket: Scan skipped",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Reply on your ticket: Scan skipped"),
      ).toBeNull(),
    );
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ id: 12 });
  });

  it("links to the preferences that choose what also emails you", async () => {
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    await screen.findByText("Reply on your ticket: Scan skipped");
    const links = screen.getAllByRole("link", {
      name: /Preferences|also email/,
    });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const l of links) {
      expect(l.getAttribute("href")).toBe("/profile?tab=notifications");
    }
  });

  it("holds rows past the first 25 behind Load more", async () => {
    userRows = Array.from({ length: 30 }, (_, i) => ({
      ...REPLY,
      id: 100 + i,
      title: `Reply number ${i}`,
    }));
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    await screen.findByText("Reply number 0");
    expect(screen.queryByText("Reply number 29")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load 5 more" }));
    expect(await screen.findByText("Reply number 29")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Load .* more/ })).toBeNull();
  });

  it("says All caught up when there is nothing", async () => {
    userRows = [];
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    expect(await screen.findByText("All caught up")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
  });

  it("says it could not load, with a retry, when the inbox request fails", async () => {
    userStatus = 500;
    render(
      <Intl>
        <NotificationsPage />
      </Intl>,
    );
    expect(
      await screen.findByText("Could not load your notifications"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
