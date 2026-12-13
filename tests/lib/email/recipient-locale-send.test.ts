import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * sendEmail writes the shell in the RECIPIENT's language.
 *
 * Nothing here sets up a request, the way nothing does for a worker: next's
 * request APIs throw if touched, so a sender that reached for the cookie
 * would fail here rather than quietly mail in the sender's language.
 */
vi.mock("next/headers", () => ({
  cookies: () => {
    throw new Error("sendEmail read the request's cookies");
  },
  headers: () => {
    throw new Error("sendEmail read the request's headers");
  },
}));

const sendMail = vi.fn();
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

/** Saved language by lower-cased address, as users.locale holds it. */
const saved = new Map<string, string | null>();
const query = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes("FROM users WHERE lower(email)")) {
    const locale = saved.get(String(params[0]).toLowerCase());
    return { rows: locale === undefined ? [] : [{ locale }] };
  }
  return { rows: [] };
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => query(sql, params),
  },
}));

const localeLookups = () =>
  query.mock.calls.filter(([sql]) => sql.includes("FROM users WHERE"));

async function send(options: Record<string, unknown>) {
  const { sendEmail } = await import("@/lib/email/email");
  await sendEmail({
    subject: "Scan finished",
    text: "Your scan finished.",
    html: "<p>Your scan finished.</p>",
    unsubscribeToken: "tok",
    unsubscribeColumn: "email_scan_complete",
    ...options,
  } as Parameters<typeof sendEmail>[0]);
  return sendMail.mock.calls.at(-1)?.[0] as { html: string; text: string };
}

beforeEach(() => {
  vi.resetModules();
  process.env.SMTP_HOST = "smtp.example.com";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_USER = "user@example.com";
  process.env.SMTP_PASS = "app-password";
  sendMail.mockReset();
  sendMail.mockResolvedValue({ messageId: "1" });
  query.mockClear();
  saved.clear();
});

describe("sendEmail and the recipient's language", () => {
  it("renders a German account's mail in German with no request behind it", async () => {
    saved.set("kai@example.com", "de");
    const mail = await send({ to: "Kai@Example.com" });
    expect(mail.html).toContain('<html lang="de"');
    expect(mail.html).toContain("E-Mail-Einstellungen verwalten");
    expect(mail.text).toContain("E-Mail-Einstellungen verwalten:");
    expect(localeLookups()).toHaveLength(1);
  });

  it("gives an address with no account English", async () => {
    const mail = await send({ to: "stranger@example.com" });
    expect(mail.html).toContain('<html lang="en"');
    expect(mail.html).toContain("Manage email preferences");
  });

  it("maps a regional value to the language we ship", async () => {
    saved.set("ana@example.com", "pt-PT");
    const mail = await send({ to: "ana@example.com" });
    expect(mail.html).toContain('<html lang="pt-BR"');
  });

  it("keeps a language the builder already wrote the message in, without a lookup", async () => {
    saved.set("kai@example.com", "de");
    const mail = await send({ to: "kai@example.com", locale: "ja" });
    expect(mail.html).toContain('<html lang="ja"');
    expect(localeLookups()).toHaveLength(0);
  });

  it("does not look anything up for a message that skips the shell", async () => {
    await send({ to: "kai@example.com", skipLayout: true });
    expect(localeLookups()).toHaveLength(0);
  });

  it("still sends, in English, when the lookup fails", async () => {
    query.mockImplementationOnce(async () => {
      throw new Error("db unavailable");
    });
    const mail = await send({ to: "kai@example.com" });
    expect(mail.html).toContain('<html lang="en"');
  });
});
