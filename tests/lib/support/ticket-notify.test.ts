/**
 * The mail the ticket system sends, and what it says when one cannot be sent.
 *
 * Two properties, both about what a staffer or an operator can trust:
 * the staff alert carries no Reply-To (a ticket owner's own mailbox was being
 * set as the reply target on mail sent from our domain), and a failed send is
 * logged with the ticket's id and never with an address, where it used to be
 * swallowed without a line.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

const mockSendEmail = vi.fn();
vi.mock("@/lib/email", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

// The recipient's saved language, by id or by address. German for the owner
// so a test can tell the locale that reached the builder from a default.
const mockResolveLocale = vi.fn(
  async (r: { userId?: number | null; email?: string | null }) =>
    r.userId === 3 || r.email === "owner.private@example.com" ? "de" : "en",
);
vi.mock("@/lib/i18n/recipient-locale", () => ({
  resolveRecipientLocale: (r: { userId?: number; email?: string }) =>
    mockResolveLocale(r),
}));

vi.mock("@/lib/email/email", () => ({
  supportTicketStaffAlertEmail: (
    locale: string,
    opts: { ticketId: number },
  ) => ({
    subject: `Ticket #${opts.ticketId}`,
    html: "<p>staff</p>",
    text: "staff",
    locale,
  }),
  supportTicketReceivedEmail: (locale: string, opts: { ticketId: number }) => ({
    subject: `Received #${opts.ticketId}`,
    html: "<p>received</p>",
    text: "received",
    locale,
  }),
  supportTicketReplyEmail: (locale: string, opts: { ticketId: number }) => ({
    subject: `Reply #${opts.ticketId}`,
    html: "<p>reply</p>",
    text: "reply",
    locale,
  }),
  supportTicketStatusChangedEmail: (
    locale: string,
    opts: { ticketId: number },
  ) => ({
    subject: `Status #${opts.ticketId}`,
    html: "<p>status</p>",
    text: "status",
    locale,
  }),
}));

const mockAlertAddress = vi.fn();
vi.mock("@/lib/config/own-email", () => ({
  staffAlertAddress: () => mockAlertAddress(),
}));

const mockCreateNotification = vi.fn();
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: (...args: unknown[]) =>
    mockCreateNotification(...args),
}));

const {
  notifyStaffOfTicketActivity,
  confirmTicketToUser,
  notifyUserOfStaffReply,
  notifyUserOfTicketStatus,
} = await import("@/lib/support/ticket-notify");

const OWNER_EMAIL = "owner.private@example.com";

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockAlertAddress.mockReset();
  mockAlertAddress.mockResolvedValue("help@example.org");
  mockCreateNotification.mockReset();
  mockCreateNotification.mockResolvedValue(undefined);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

/** Everything console.error was handed, flattened to one searchable string. */
function logged(): string {
  return errorSpy.mock.calls
    .map((call: unknown[]) =>
      call
        .map((arg) =>
          arg instanceof Error ? arg.message : JSON.stringify(arg),
        )
        .join(" "),
    )
    .join("\n");
}

describe("notifyStaffOfTicketActivity", () => {
  const opts = {
    ticketId: 42,
    subject: "Cannot scan",
    category: "scanning" as const,
    fromEmail: OWNER_EMAIL,
    body: "It hangs.",
    isNew: true,
  };

  it("sends no Reply-To, so the owner's mailbox is not a reply target on our mail", async () => {
    await notifyStaffOfTicketActivity(opts);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const sent = mockSendEmail.mock.calls[0][0];
    expect(sent).not.toHaveProperty("replyTo");
    expect(sent.subject).toBe("Ticket #42");
  });

  it("sends nothing when the instance has no support address of its own", async () => {
    mockAlertAddress.mockRejectedValue(new Error("SUPPORT_EMAIL is not set"));
    await notifyStaffOfTicketActivity(opts);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(logged()).toContain("could not email staff about a ticket");
  });

  it("logs a failed send by ticket id, with the error, and never the address", async () => {
    const failure = new Error("550 5.7.0 Blocked by SpamAssassin");
    mockSendEmail.mockRejectedValue(failure);
    await notifyStaffOfTicketActivity(opts);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [message, ctx, err] = errorSpy.mock.calls[0];
    expect(message).toBe("[support] could not email staff about a ticket");
    expect(ctx).toEqual({ ticketId: 42, isNew: true });
    // The Error itself, not its message: the capture keeps a stack only for one.
    expect(err).toBe(failure);
    expect(logged()).not.toContain(OWNER_EMAIL);
  });
});

describe("confirmTicketToUser", () => {
  it("logs a failed confirmation by ticket id and never throws", async () => {
    mockSendEmail.mockRejectedValue(new Error("connection refused"));
    await expect(
      confirmTicketToUser({
        ticketId: 7,
        subject: "s",
        category: "billing",
        ownerEmail: OWNER_EMAIL,
        body: "b",
      }),
    ).resolves.toBeUndefined();
    expect(errorSpy.mock.calls[0][0]).toBe(
      "[support] could not confirm a ticket to its owner",
    );
    expect(errorSpy.mock.calls[0][1]).toEqual({ ticketId: 7 });
    expect(logged()).not.toContain(OWNER_EMAIL);
  });
});

describe("notifyUserOfStaffReply", () => {
  const opts = {
    ticketId: 9,
    subject: "s",
    ownerUserId: 3,
    ownerEmail: OWNER_EMAIL,
    body: "b",
  };

  it("writes the reply in the owner's language, looked up by the account id", async () => {
    await notifyUserOfStaffReply(opts);
    expect(mockResolveLocale).toHaveBeenCalledWith({ userId: 3 });
    expect(mockSendEmail.mock.calls[0][0].locale).toBe("de");
  });

  it("gives the bell the supportReply key with the ticket number and subject", async () => {
    await notifyUserOfStaffReply(opts);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "supportReply",
        params: { ticketId: 9, subject: "s" },
        message: "Ticket #9: s",
      }),
    );
  });

  it("still emails when the bell notification fails, and logs the bell", async () => {
    mockCreateNotification.mockRejectedValue(new Error("notifications down"));
    await notifyUserOfStaffReply(opts);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toBe(
      "[support] could not create the reply notification",
    );
    expect(errorSpy.mock.calls[0][1]).toEqual({ ticketId: 9, userId: 3 });
  });

  it("logs a failed reply email by ticket and user id", async () => {
    mockSendEmail.mockRejectedValue(new Error("smtp down"));
    await notifyUserOfStaffReply(opts);
    expect(errorSpy.mock.calls[0][0]).toBe(
      "[support] could not email a ticket reply",
    );
    expect(errorSpy.mock.calls[0][1]).toEqual({ ticketId: 9, userId: 3 });
    expect(logged()).not.toContain(OWNER_EMAIL);
  });
});

describe("notifyUserOfTicketStatus", () => {
  it("logs a failed status email by ticket id and status", async () => {
    mockSendEmail.mockRejectedValue(new Error("smtp down"));
    await notifyUserOfTicketStatus({
      ticketId: 5,
      subject: "s",
      ownerEmail: OWNER_EMAIL,
      status: "closed",
    });
    expect(errorSpy.mock.calls[0][0]).toBe(
      "[support] could not email a ticket status change",
    );
    expect(errorSpy.mock.calls[0][1]).toEqual({
      ticketId: 5,
      status: "closed",
    });
    expect(logged()).not.toContain(OWNER_EMAIL);
  });

  it("is silent when the send works", async () => {
    await notifyUserOfTicketStatus({
      ticketId: 5,
      subject: "s",
      ownerEmail: OWNER_EMAIL,
      status: "resolved",
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("writes the status change in the owner's language, by their address", async () => {
    await notifyUserOfTicketStatus({
      ticketId: 5,
      subject: "s",
      ownerEmail: OWNER_EMAIL,
      status: "resolved",
    });
    expect(mockResolveLocale).toHaveBeenCalledWith({ email: OWNER_EMAIL });
    expect(mockSendEmail.mock.calls[0][0].locale).toBe("de");
  });
});
