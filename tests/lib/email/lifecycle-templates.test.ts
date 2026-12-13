/**
 * The three lifecycle templates: the watch reminder, the dormant note and the
 * certificate expiry warning. Their copy is checked here; the subject,
 * preheader and size bar they share with every template is in email.test.ts
 * through the corpus.
 *
 * Rendered through sendEmail with an unsubscribe token, the way
 * sendNotificationEmail sends them, so the footer under test is the real one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMailMock = vi.fn();
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: sendMailMock }) },
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

const APP = "https://vr.example";
const TOKEN = "11111111-2222-3333-4444-555555555555";

beforeEach(() => {
  vi.resetModules();
  sendMailMock.mockReset();
  sendMailMock.mockResolvedValue({ messageId: "x" });
  process.env.SMTP_HOST = "smtp.example.com";
  process.env.SMTP_USER = "user@example.com";
  process.env.SMTP_PASS = "pw";
});

async function templates() {
  const e = await import("@/lib/email/email");
  return {
    e,
    list: [
      await e.watchReminderEmail(
        "en",
        {
          host: "shop.example.dev",
          url: "https://shop.example.dev/",
          grade: "C",
          scanCount: 4,
          criticalCount: 1,
          highCount: 2,
        },
        `${APP}/schedules?schedule=https%3A%2F%2Fshop.example.dev%2F`,
      ),
      await e.dormantNoteEmail(
        "en",
        {
          host: "app.example.dev",
          url: "https://app.example.dev/",
          grade: "B",
          scannedAt: "2026-09-01T10:00:00Z",
        },
        `${APP}/dashboard?url=https%3A%2F%2Fapp.example.dev%2F`,
      ),
      await e.certExpiryEmail(
        "en",
        "shop.example.dev",
        "2026-09-15T12:00:00.000Z",
        7,
      ),
    ],
  };
}

describe("lifecycle templates", () => {
  it("render a text and an HTML part with the unsubscribe footer", async () => {
    const { e, list } = await templates();
    for (const t of list) {
      expect(t.text.length, t.template).toBeGreaterThan(40);
      expect(t.html, t.template).toContain("<h1");

      const column =
        t.template === "certExpiry" ? "email_cert_expiry" : "email_reminders";
      sendMailMock.mockClear();
      await e.sendEmail({
        to: "u@example.com",
        ...t,
        unsubscribeToken: TOKEN,
        unsubscribeColumn: column,
      });
      const sent = sendMailMock.mock.calls[0][0] as {
        html: string;
        text: string;
        headers?: Record<string, string>;
      };
      expect(sent.html, t.template).toContain(TOKEN);
      expect(sent.headers?.["List-Unsubscribe"], t.template).toContain(TOKEN);
      expect(sent.headers?.["List-Unsubscribe"], t.template).toContain(column);
    }
  });

  it("carry no tracking pixel and no redirect link", async () => {
    const { list } = await templates();
    for (const t of list) {
      expect(t.html, t.template).not.toMatch(/<img/i);
      const hrefs = [...t.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      for (const href of hrefs) {
        expect(href.startsWith(`${APP}/`), `${t.template}: ${href}`).toBe(true);
        expect(href, t.template).not.toMatch(/redirect|track|click/i);
      }
    }
  });

  it("puts the host in the watch button and the prefilled form behind it", async () => {
    const [reminder] = (await templates()).list;
    expect(reminder.subject).toBe("Watch shop.example.dev weekly");
    expect(reminder.html).toContain("Watch shop.example.dev weekly");
    expect(reminder.html).toContain(
      "/schedules?schedule=https%3A%2F%2Fshop.example.dev%2F",
    );
    expect(reminder.text).toContain("Last grade: C");
    expect(reminder.text).toContain("Open critical and high: 3");
  });

  it("leaves the grade out when the scan never stored one", async () => {
    const e = await import("@/lib/email/email");
    const t = await e.dormantNoteEmail(
      "en",
      {
        host: "old.example.dev",
        url: "https://old.example.dev/",
        grade: null,
        scannedAt: "2026-09-01T10:00:00Z",
      },
      `${APP}/dashboard?url=x`,
    );
    expect(t.text).not.toContain("graded");
    expect(t.html).not.toContain("Last grade");
    expect(t.html).toContain("Rescan old.example.dev");
  });

  it("escapes a host it puts into markup", async () => {
    const e = await import("@/lib/email/email");
    const t = await e.certExpiryEmail(
      "en",
      "<b>x</b>.example",
      "2026-09-15T12:00:00Z",
      1,
    );
    expect(t.html).not.toContain("<b>x</b>");
    expect(t.html).toContain("&lt;b&gt;x&lt;/b&gt;.example");
  });

  it("says less than a day rather than zero days", async () => {
    const e = await import("@/lib/email/email");
    const t = await e.certExpiryEmail(
      "en",
      "a.example",
      "2026-09-15T12:00:00Z",
      0,
    );
    expect(t.text).toContain("less than a day from now");
    expect(t.text).not.toContain("0 days");
  });
});
