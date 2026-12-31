import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Mail header injection (SECURITY.md threat model, T21). A subject or a
 * reply-to address can carry text someone else typed. If a CR LF in it
 * reached the wire as a line break, "Hi\r\nBcc: someone@example.net" would add
 * a recipient, and mail from our own domain would go to an address nobody
 * chose. sendEmail hands those values to nodemailer as fields, never as raw
 * header lines, and nodemailer folds a line break into the value.
 *
 * Here nodemailer builds the real message (its stream transport, which writes
 * the bytes it would send and opens no connection), so the assertion is on
 * what an SMTP server would receive.
 */

type Sent = { envelope: { from: string; to: string[] }; message: Buffer };

const sent: Sent[] = [];

vi.mock("nodemailer", async () => {
  const real = await vi.importActual<typeof import("nodemailer")>("nodemailer");
  const stream = real.default.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
  });
  return {
    default: {
      createTransport: () => ({
        sendMail: async (mail: Parameters<typeof stream.sendMail>[0]) => {
          const info = (await stream.sendMail(mail)) as unknown as Sent;
          sent.push(info);
          return info;
        },
      }),
    },
  };
});

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [] })) },
}));

beforeEach(() => {
  vi.resetModules();
  sent.length = 0;
  vi.stubEnv("SMTP_HOST", "smtp.example.com");
  vi.stubEnv("SMTP_PORT", "587");
  vi.stubEnv("SMTP_USER", "user@example.com");
  vi.stubEnv("SMTP_PASS", "app-password");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The header block of the one message sent, one entry per header line. */
function headerLines(): string[] {
  expect(sent).toHaveLength(1);
  const raw = sent[0].message.toString("utf8");
  return raw.slice(0, raw.indexOf("\r\n\r\n")).split("\r\n");
}

const HOSTILE = [
  "Your scan\r\nBcc: victim@example.net",
  "Your scan\nBcc: victim@example.net",
  "Your scan\rBcc: victim@example.net",
];

describe("the sender when only the SMTP login is set", () => {
  it.each([
    ["user@example.com", "user@example.com"],
    ["apikey", "noreply@scanner.example"],
  ])("login %s sends from %s", async (login, sender) => {
    vi.stubEnv("SMTP_USER", login);
    vi.stubEnv("SMTP_FROM", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://scanner.example");
    const { sendEmail } = await import("@/lib/email/email");
    await sendEmail({
      to: "owner@example.com",
      subject: "Hello",
      text: "body",
      html: "<p>body</p>",
      template: "threat-model-fixture",
    });
    expect(sent[0].envelope).toEqual({
      from: sender,
      to: ["owner@example.com"],
    });
  });
});

describe("sendEmail keeps caller text inside its own header", () => {
  it.each(HOSTILE)(
    "a line break in the subject adds no header (%j)",
    async (subject) => {
      const { sendEmail } = await import("@/lib/email/email");
      await sendEmail({
        to: "owner@example.com",
        subject,
        text: "body",
        html: "<p>body</p>",
        template: "threat-model-fixture",
      });

      const lines = headerLines();
      expect(lines.filter((l) => /^bcc:/i.test(l))).toEqual([]);
      expect(lines.filter((l) => /^subject:/i.test(l))).toHaveLength(1);
      expect(sent[0].envelope.to).toEqual(["owner@example.com"]);
    },
  );

  it("a line break in the reply-to adds no header and no recipient", async () => {
    const { sendEmail } = await import("@/lib/email/email");
    await sendEmail({
      to: "owner@example.com",
      subject: "Hello",
      text: "body",
      html: "<p>body</p>",
      replyTo: "sender@example.com\r\nBcc: victim@example.net",
      template: "threat-model-fixture",
    });

    const lines = headerLines();
    expect(lines.filter((l) => /^bcc:/i.test(l))).toEqual([]);
    // nodemailer 11 drops an address it cannot read as one.
    expect(lines.filter((l) => /^reply-to:/i.test(l))).toEqual([]);
    expect(sent[0].envelope.to).toEqual(["owner@example.com"]);
  });

  it("starts no header line with anything but a header name or folding", async () => {
    const { sendEmail } = await import("@/lib/email/email");
    await sendEmail({
      to: "owner@example.com",
      subject: HOSTILE[0],
      text: "body",
      html: "<p>body</p>",
      replyTo: "sender@example.com\r\nX-Injected: 1",
      template: "threat-model-fixture",
    });

    for (const line of headerLines()) {
      expect(line, line).toMatch(/^(?:[A-Za-z][A-Za-z0-9-]*:|[ \t])/);
      expect(line).not.toMatch(/^x-injected:/i);
    }
  });
});
