// @vitest-environment jsdom
/**
 * /support: the ticket list with its tabs and status words, the rail, and a
 * thread opened from ?ticket=<id> with the composer, Mark resolved and a Close
 * ticket that asks first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import {
  MAX_OPEN_TICKETS_PER_USER,
  TICKET_MESSAGE_MAX,
} from "@/lib/support/ticket-constants";

const auth = vi.hoisted(() => ({
  me: { userId: 1 } as { userId: number } | null,
}));
import { Intl } from "../../_helpers/intl";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: auth.me, isLoading: false }),
}));
vi.mock("@/components/shared/turnstile-widget", () => ({
  TurnstileWidget: () => null,
}));

const { SupportTickets } = await import("@/components/support/support-tickets");

const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function ticket(over: Record<string, unknown>) {
  return {
    id: 1,
    subject: "Scheduled scan skipped",
    category: "scanning",
    status: "awaiting_user",
    created_at: ago(3 * 86_400_000),
    last_message_at: ago(38 * 60_000),
    message_count: 4,
    shared: false,
    shared_owner_name: null,
    ...over,
  };
}

const LIST = [
  ticket({ id: 1 }),
  ticket({
    id: 2,
    subject: "Invoice shows Pro twice",
    category: "billing",
    status: "awaiting_staff",
    message_count: 2,
  }),
  ticket({
    id: 3,
    subject: "Cookie banner blocks the form",
    category: "other",
    status: "resolved",
    last_message_at: ago(10 * 86_400_000),
  }),
  ticket({
    id: 4,
    subject: "Seat count looks off",
    category: "account",
    status: "awaiting_staff",
    shared: true,
    shared_owner_name: "Jordan Okafor",
  }),
];

function thread(status: string, owner = true) {
  return {
    ticket: {
      id: 1,
      subject: "Scheduled scan skipped",
      category: "scanning",
      status,
      createdAt: ago(3 * 86_400_000),
    },
    messages: [
      {
        id: 10,
        isStaff: false,
        body: "The weekly schedule did not run on Dec 7.",
        createdAt: ago(3 * 86_400_000),
        authorName: "Alex",
        mine: true,
      },
      {
        id: 11,
        isStaff: true,
        body: "Re-queued it, it finished at 08:41.",
        createdAt: ago(38 * 60_000),
        authorName: "Mara",
        mine: false,
      },
    ],
    viewerIsStaff: false,
    viewerIsOwner: owner,
    translationAvailable: true,
  };
}

type Sent = { method: string; url: string; body: unknown };
let sent: Sent[];
let threadStatus: string;
let listStatus: number;

beforeEach(() => {
  sent = [];
  threadStatus = "awaiting_user";
  listStatus = 200;
  auth.me = { userId: 1 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      sent.push({
        method,
        url: String(url),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (/support-tickets\/\d+$/.test(String(url))) {
        if (method === "PATCH") {
          threadStatus = (JSON.parse(String(init?.body)) as { status: string })
            .status;
          return json(200, { success: true });
        }
        if (method === "POST") return json(200, { success: true });
        if (String(url).endsWith("/404")) return json(404, {});
        return json(200, thread(threadStatus));
      }
      if (String(url).endsWith("/support-tickets")) {
        return json(listStatus, {
          tickets: LIST,
          limit: 100,
          truncated: false,
        });
      }
      return json(200, {});
    }),
  );
  window.history.pushState(null, "", "/support");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the ticket list", () => {
  it("opens on the Open tab, with a status word and a count on each tab", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    expect(await screen.findByText("Scheduled scan skipped")).toBeTruthy();
    expect(screen.getByText("Awaiting your reply")).toBeTruthy();
    expect(screen.getByText("Awaiting staff")).toBeTruthy();
    // Resolved and shared tickets live on their own tabs.
    expect(screen.queryByText("Cookie banner blocks the form")).toBeNull();
    expect(screen.queryByText("Seat count looks off")).toBeNull();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Open2",
      "Resolved and closed1",
      "Shared with me1",
    ]);
  });

  it("lists shared tickets with who shared them, and resolved ones with their word", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    await screen.findByText("Scheduled scan skipped");
    fireEvent.click(screen.getByRole("tab", { name: /Shared with me/ }));
    expect(screen.getByText("Seat count looks off")).toBeTruthy();
    expect(screen.getByText("Shared by Jordan Okafor")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Resolved and closed/ }));
    expect(screen.getByText("Resolved")).toBeTruthy();
  });

  it("shows the rail: other ways to reach us and the limits from the constants", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    await screen.findByText("Scheduled scan skipped");
    expect(screen.getByText("Other ways to reach us")).toBeTruthy();
    expect(screen.getByText("Contact form, no ticket")).toBeTruthy();
    expect(screen.getByText("Documentation")).toBeTruthy();
    expect(screen.getByText("Limits")).toBeTruthy();
    // Two of the four are this account's own and open; the resolved one is old.
    expect(screen.getByText(`2 of ${MAX_OPEN_TICKETS_PER_USER}`)).toBeTruthy();
    expect(
      screen.getByText(
        `${TICKET_MESSAGE_MAX.toLocaleString("en-US")} characters`,
      ),
    ).toBeTruthy();
  });

  it("says the tickets could not load, and offers a retry, when the list fails", async () => {
    listStatus = 500;
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    expect(await screen.findByText("Could not load your tickets")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("asks for a new sign-in instead of an endless skeleton when the session has ended", () => {
    auth.me = null;
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    expect(screen.getByText("Sign in to see your tickets")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
    ).toBe("/login");
    expect(sent).toHaveLength(0);
  });

  it("opens New ticket in a dialog, marked as the primary action", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    await screen.findByText("Scheduled scan skipped");
    const button = screen.getByRole("button", { name: "New ticket" });
    expect(button.hasAttribute("data-primary-action")).toBe(true);
    fireEvent.click(button);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/You have 2 of 20 tickets in flight/)).toBeTruthy();
  });
});

describe("a thread opened from ?ticket=", () => {
  beforeEach(() => {
    window.history.pushState(null, "", "/support?ticket=1");
  });

  it("shows the subject, the status word, the messages and the composer's counter", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    expect(
      await screen.findByRole("heading", { name: "Scheduled scan skipped" }),
    ).toBeTruthy();
    expect(
      screen.getByText("The weekly schedule did not run on Dec 7."),
    ).toBeTruthy();
    expect(
      screen.getByText("Re-queued it, it finished at 08:41."),
    ).toBeTruthy();
    expect(screen.getByText("ticket #1")).toBeTruthy();
    expect(screen.getByText(/0 \/ 5,000, no attachments/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send reply" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    // The list view's header is not on a thread.
    expect(screen.queryByText("Other ways to reach us")).toBeNull();
  });

  it("sends a reply to the ticket", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    // The loading picture has a switched-off composer: wait for the real one.
    const box = await waitFor(() => {
      const el = screen.getByLabelText("Reply");
      expect((el as HTMLTextAreaElement).disabled).toBe(false);
      return el;
    });
    fireEvent.change(box, { target: { value: "Yes, Saturday at 8 PM." } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() =>
      expect(sent.find((s) => s.method === "POST")?.body).toEqual({
        message: "Yes, Saturday at 8 PM.",
      }),
    );
  });

  it("marks resolved without asking, since it can be reopened", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark resolved" }),
    );
    await waitFor(() =>
      expect(sent.find((s) => s.method === "PATCH")?.body).toEqual({
        status: "resolved",
      }),
    );
    expect(await screen.findByRole("button", { name: "Reopen" })).toBeTruthy();
  });

  it("asks before closing and says the user cannot reply after", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Close ticket" }),
    );
    expect(await screen.findByText("Close this ticket?")).toBeTruthy();
    expect(screen.getByText(/You cannot reply after closing/)).toBeTruthy();
    expect(sent.some((s) => s.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close ticket" }));
    await waitFor(() =>
      expect(sent.find((s) => s.method === "PATCH")?.body).toEqual({
        status: "closed",
      }),
    );
    // A closed ticket takes no reply.
    await waitFor(() => expect(screen.queryByLabelText("Reply")).toBeNull());
  });

  it("goes back to the list with All tickets", async () => {
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "All tickets" }));
    expect(await screen.findByText("Other ways to reach us")).toBeTruthy();
    expect(window.location.search).toBe("");
  });

  it("says a ticket that is not yours is not yours", async () => {
    window.history.pushState(null, "", "/support?ticket=404");
    render(
      <Intl>
        <SupportTickets />
      </Intl>,
    );
    expect(await screen.findByText("This ticket is not yours")).toBeTruthy();
  });
});
