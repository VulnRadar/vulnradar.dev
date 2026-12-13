// @vitest-environment jsdom
/**
 * The bell and the Notifications page in German: every word on them comes
 * from the notifications catalog, and a row written with a key is rendered in
 * the reader's language rather than the one it was stored in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { getMessages } from "@/lib/i18n/messages";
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
import { NotificationsPage } from "@/components/notifications/notifications-page";
import { clearActiveNotificationsCache } from "@/components/shared/active-notifications";

const de = await getMessages("de");

const INVITE = {
  id: 11,
  type: "team_invite",
  // What a 3.x client and the English fallback would show.
  title: "Team invite from Priya",
  message: "Priya invited you to join Kettle Labs.",
  action_label: null,
  action_url: null,
  related_type: "team_invite",
  related_id: 90,
  message_key: "teamInvite",
  message_params: { team: "Kettle Labs" },
  created_at: new Date().toISOString(),
};
const REPLY = {
  id: 12,
  type: "support_reply",
  title: "Support replied to your ticket",
  message: "Ticket #482: Scan skipped",
  action_label: "View ticket",
  action_url: "/support?ticket=482",
  related_type: "support_ticket",
  related_id: 482,
  message_key: "supportReply",
  message_params: { ticketId: 482, subject: "Scan skipped" },
  created_at: new Date().toISOString(),
};
const OLD = {
  ...REPLY,
  id: 13,
  title: "Reply from before 4.0",
  message: "Stored English.",
  message_key: null,
  message_params: null,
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

const inGerman = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
    {node}
  </NextIntlClientProvider>
);

beforeEach(() => {
  clearActiveNotificationsCache();
  document.cookie = `${VERSION_COOKIE_NAME}=${APP_VERSION}`;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the bell in German", () => {
  it("names itself, its count and its panel from the catalog", async () => {
    stubFetch([INVITE, REPLY, OLD]);
    render(inGerman(<NotificationBell />));
    const trigger = await screen.findByRole("button", {
      name: "Benachrichtigungen (3 ungelesen)",
    });
    fireEvent.click(trigger);
    expect(
      await screen.findByRole("button", { name: "Alle als gelesen markieren" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Alle Benachrichtigungen ansehen" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Benachrichtigungseinstellungen" }),
    ).toBeTruthy();
  });

  it("renders a keyed row in German and a row from before 4.0 as stored", async () => {
    stubFetch([INVITE, REPLY, OLD]);
    render(inGerman(<NotificationBell />));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen/ }),
    );
    expect(await screen.findByText("Team-Einladung: Kettle Labs")).toBeTruthy();
    expect(
      screen.getByText("Der Support hat auf dein Ticket geantwortet"),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Ticket ansehen/ })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Einladung annehmen" }),
    ).toBeTruthy();
    expect(screen.getByText("Reply from before 4.0")).toBeTruthy();
    expect(screen.queryByText("Support replied to your ticket")).toBeNull();
  });

  it("asks before declining, in German", async () => {
    stubFetch([INVITE]);
    render(inGerman(<NotificationBell />));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen/ }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Ablehnen" }));
    expect(await screen.findByText("Diese Einladung ablehnen?")).toBeTruthy();
  });

  it("says it is empty in German", async () => {
    stubFetch([]);
    render(inGerman(<NotificationBell />));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen/ }),
    );
    expect(await screen.findByText("Alles erledigt")).toBeTruthy();
    expect(screen.queryByText("All caught up")).toBeNull();
  });
});

describe("the Notifications page in German", () => {
  it("has its title, summary and groups from the catalog", async () => {
    stubFetch([INVITE, REPLY]);
    render(inGerman(<NotificationsPage />));
    expect(await screen.findByText(/^2 ungelesen\./)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Ungelesen" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Einstellungen" })).toBeTruthy();
    expect(
      screen.getByRole("link", {
        name: "Lege fest, welche davon dir auch per E-Mail geschickt werden",
      }),
    ).toBeTruthy();
    expect(screen.queryByText(/unread/)).toBeNull();
  });
});
