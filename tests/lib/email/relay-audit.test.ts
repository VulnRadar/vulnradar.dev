import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The audit log records the turn of the mail relay, not every send: one row
 * when the first send fails after a good run, one when the first send gets
 * through after failures, and nothing for a relay that is simply working.
 * A relay that refused one recipient or one message is not an outage.
 */
const sendMail = vi.fn();
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail }) },
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [] })) },
}));
const emit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => emit(...args),
}));

const ENV = { ...process.env };

beforeEach(() => {
  vi.resetModules();
  // The streak lives on globalThis, so a module reload does not clear it.
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("vulnradar.email.relay")
  ];
  sendMail.mockReset();
  emit.mockReset();
  process.env = {
    ...ENV,
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "587",
    SMTP_USER: "user@example.com",
    SMTP_PASS: "app-password",
  };
});

afterEach(() => {
  process.env = { ...ENV };
});

const message = {
  to: "reader@example.com",
  subject: "Hi",
  text: "body",
  html: "<p>body</p>",
  template: "passwordReset",
};

/** The audit module is imported when a turn happens, so let that settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function outage(extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error("Invalid login"), {
    code: "EAUTH",
    responseCode: 535,
    ...extra,
  });
}

describe("sendEmail and the relay's audit rows", () => {
  it("writes nothing for a relay that keeps delivering", async () => {
    sendMail.mockResolvedValue({ messageId: "1" });
    const { sendEmail } = await import("@/lib/email/email");
    await sendEmail(message);
    await sendEmail(message);
    await settle();
    expect(emit).not.toHaveBeenCalled();
  });

  it("writes one failing row for a run of failures, then one recovered row with the count", async () => {
    sendMail.mockRejectedValue(outage());
    const { sendEmail } = await import("@/lib/email/email");
    for (let i = 0; i < 3; i++) {
      await expect(sendEmail(message)).rejects.toThrow();
    }
    await settle();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith({
      event: "email.relay_failing",
      metadata: {
        template: "passwordReset",
        smtpCode: 535,
        errorCode: "EAUTH",
      },
    });

    sendMail.mockReset();
    sendMail.mockResolvedValue({ messageId: "2" });
    await sendEmail(message);
    await sendEmail(message);
    await settle();
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith({
      event: "email.relay_recovered",
      metadata: { failedSends: 3 },
    });
  });

  it("starts a new streak after a recovery", async () => {
    const { sendEmail } = await import("@/lib/email/email");
    sendMail.mockRejectedValueOnce(outage());
    await expect(sendEmail(message)).rejects.toThrow();
    sendMail.mockResolvedValueOnce({ messageId: "1" });
    await sendEmail(message);
    sendMail.mockRejectedValueOnce(outage());
    await expect(sendEmail(message)).rejects.toThrow();
    await settle();
    expect(
      emit.mock.calls.map(([e]) => (e as { event: string }).event),
    ).toEqual([
      "email.relay_failing",
      "email.relay_recovered",
      "email.relay_failing",
    ]);
  });

  it.each(["EENVELOPE", "EMESSAGE"])(
    "does not read a %s as the relay being down",
    async (code) => {
      sendMail.mockRejectedValue(
        Object.assign(new Error("rejected"), { code, responseCode: 550 }),
      );
      const { sendEmail } = await import("@/lib/email/email");
      await expect(sendEmail(message)).rejects.toThrow();
      await settle();
      expect(emit).not.toHaveBeenCalled();
    },
  );
});
