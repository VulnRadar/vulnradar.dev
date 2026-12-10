import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one notice to accounts whose only way in was Google sign-in, removed in
 * 4.0: claim each account once, send only a claimed one, release a claim whose
 * send threw, and write nothing while mail is off. Which accounts the SQL picks
 * is proved against a real database in tests/integration/google-removal.test.ts.
 */

process.env.SMTP_HOST = "smtp.example.com";
process.env.SMTP_USER = "user@example.com";
process.env.SMTP_PASS = "pw";

const sendMailMock = vi.fn();
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: sendMailMock }) },
}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const settings = vi.hoisted(() => ({ FEATURE_EMAIL_NOTIFICATIONS: true }));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: keyof typeof settings) => settings[key]),
}));
vi.mock("@/lib/config/server-app-url", () => ({
  serverAppUrl: vi.fn(async () => "https://saved.example"),
  secretLinkAppUrl: () => "https://vr.example",
}));

const mail = vi.hoisted(() => ({ configured: true, send: vi.fn() }));
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return {
    ...actual,
    isEmailConfigured: () => mail.configured,
    sendEmail: (...args: unknown[]) => mail.send(...args),
  };
});

const {
  runGoogleRemovedNotice,
  schedulePeriodicGoogleRemovedNotice,
  stopPeriodicGoogleRemovedNotice,
  setPasswordUrl,
  GOOGLE_REMOVED_RECIPIENTS_SQL,
} = await import("@/lib/notifications/google-removed-notice");
const { LIFECYCLE_MAIL_MAX_PER_RUN, LIFECYCLE_MAIL_INTERVAL_MS } =
  await import("@/lib/notifications/lifecycle-constants");

const rows = [
  { user_id: 7, email: "sam@example.com" },
  { user_id: 8, email: "kim+vr@example.com" },
];

/** Serve the selection and grant (or refuse) every claim. */
function serve({ recipients = rows as unknown[], claimWins = true } = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql === GOOGLE_REMOVED_RECIPIENTS_SQL) return { rows: recipients };
    if (sql.includes("INSERT INTO lifecycle_emails")) {
      return { rows: claimWins ? [{ user_id: 1 }] : [] };
    }
    return { rows: [] };
  });
}

function sqlOf(fragment: string) {
  return mockQuery.mock.calls.filter(([sql]) => String(sql).includes(fragment));
}

beforeEach(() => {
  mockQuery.mockReset();
  mail.send.mockReset();
  mail.send.mockResolvedValue(undefined);
  mail.configured = true;
  settings.FEATURE_EMAIL_NOTIFICATIONS = true;
});

describe("runGoogleRemovedNotice", () => {
  it("claims each account once under the google_removed kind, then sends it", async () => {
    serve();
    const stats = await runGoogleRemovedNotice();

    expect(stats).toEqual({
      candidates: 2,
      sent: 2,
      errors: 0,
      mailOff: false,
    });
    const claims = sqlOf("INSERT INTO lifecycle_emails");
    expect(claims.map(([, params]) => params)).toEqual([
      [7, "google_removed", "notice"],
      [8, "google_removed", "notice"],
    ]);
    expect(String(claims[0][0])).toMatch(/ON CONFLICT DO NOTHING\s+RETURNING/);
    expect(mail.send).toHaveBeenCalledTimes(2);
    const first = mail.send.mock.calls[0][0] as Record<string, unknown>;
    expect(first.to).toBe("sam@example.com");
    expect(first.template).toBe("googleRemovedNotice");
    // The link carries the reader to a password form: the environment origin, never the saved setting.
    expect(JSON.stringify(first)).toContain("https://vr.example/login");
    expect(JSON.stringify(first)).not.toContain("saved.example");
    // Transactional: no unsubscribe token, so no footer and no preference.
    expect(first).not.toHaveProperty("unsubscribeToken");
  });

  it("asks for at most one batch and only for accounts not yet told", async () => {
    serve({ recipients: [] });
    await runGoogleRemovedNotice();

    const [select] = sqlOf("auth_provider = 'google_removed'");
    expect(select[1]).toEqual([LIFECYCLE_MAIL_MAX_PER_RUN]);
    expect(GOOGLE_REMOVED_RECIPIENTS_SQL).toContain(
      "le.kind = 'google_removed'",
    );
    expect(GOOGLE_REMOVED_RECIPIENTS_SQL).toContain(
      "u.email_verified_at IS NOT NULL",
    );
    expect(GOOGLE_REMOVED_RECIPIENTS_SQL).toContain("u.password_hash IS NULL");
  });

  it("sends nothing for an account another pass already claimed", async () => {
    serve({ claimWins: false });
    const stats = await runGoogleRemovedNotice();

    expect(mail.send).not.toHaveBeenCalled();
    expect(stats.sent).toBe(0);
  });

  it("releases the claim when the send throws, so the next pass retries it", async () => {
    serve({ recipients: [rows[0]] });
    mail.send.mockRejectedValueOnce(new Error("relay down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const stats = await runGoogleRemovedNotice();

    expect(stats.errors).toBe(1);
    const releases = sqlOf("DELETE FROM lifecycle_emails");
    expect(releases.map(([, params]) => params)).toEqual([
      [7, "google_removed", "notice"],
    ]);
  });

  it.each([
    [
      "the mail setting is off",
      () => (settings.FEATURE_EMAIL_NOTIFICATIONS = false),
    ],
    ["no relay is configured", () => (mail.configured = false)],
  ])("claims nothing and sends nothing when %s", async (_label, turnOff) => {
    serve();
    turnOff();

    const stats = await runGoogleRemovedNotice();

    expect(stats.mailOff).toBe(true);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
  });
});

describe("the timer", () => {
  it("runs on the lifecycle cadence and stops once nobody is left to tell", async () => {
    vi.useFakeTimers();
    try {
      serve({ recipients: [] });
      const clear = vi.spyOn(globalThis, "clearInterval");
      const timer = schedulePeriodicGoogleRemovedNotice();

      await vi.advanceTimersByTimeAsync(LIFECYCLE_MAIL_INTERVAL_MS);

      expect(sqlOf("auth_provider = 'google_removed'")).toHaveLength(1);
      expect(clear).toHaveBeenCalledWith(timer);
      await vi.advanceTimersByTimeAsync(LIFECYCLE_MAIL_INTERVAL_MS);
      expect(sqlOf("auth_provider = 'google_removed'")).toHaveLength(1);
    } finally {
      stopPeriodicGoogleRemovedNotice();
      vi.useRealTimers();
    }
  });

  it("keeps waiting while mail is off, so turning it on later still sends", async () => {
    vi.useFakeTimers();
    try {
      settings.FEATURE_EMAIL_NOTIFICATIONS = false;
      serve();
      schedulePeriodicGoogleRemovedNotice();

      await vi.advanceTimersByTimeAsync(LIFECYCLE_MAIL_INTERVAL_MS);
      settings.FEATURE_EMAIL_NOTIFICATIONS = true;
      await vi.advanceTimersByTimeAsync(LIFECYCLE_MAIL_INTERVAL_MS);

      expect(mail.send).toHaveBeenCalledTimes(2);
    } finally {
      stopPeriodicGoogleRemovedNotice();
      vi.useRealTimers();
    }
  });
});

describe("googleRemovedNoticeEmail", () => {
  const url = setPasswordUrl("https://vr.example", "kim+vr@example.com");

  it("links to the sign-in page's set-a-password form with the address filled in", () => {
    expect(url).toBe(
      "https://vr.example/login?notice=google_removed&email=kim%2Bvr%40example.com",
    );
  });

  it("has a text and an HTML part that say the account is intact and how to get back in", async () => {
    const { googleRemovedNoticeEmail } = await import("@/lib/email/email");
    const t = googleRemovedNoticeEmail(url);

    expect(t.template).toBe("googleRemovedNotice");
    expect(t.subject).toMatch(/Set a password/);
    for (const part of [t.text, t.html]) {
      expect(part).toMatch(/no longer offers Google sign-in/);
      expect(part).toMatch(/scans and its settings are unchanged/);
      expect(part).toMatch(/link GitHub or Discord/);
    }
    expect(t.text).toContain(url);
    expect(t.html).toContain("Set a password");
    expect(t.text).not.toMatch(/\u2014|\u2013|\u00b7/);
    expect(t.html).not.toMatch(/\u2014|\u2013|\u00b7/);
  });

  it("carries no tracking pixel, no redirect link and no unsubscribe footer", async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/email/email")>(
        "@/lib/email/email",
      );
    const t = actual.googleRemovedNoticeEmail(url);
    expect(t.html).not.toMatch(/<img/i);
    const hrefs = [...t.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href.replace(/&amp;/g, "&")).toBe(url);
    }

    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue({ messageId: "x" });
    await actual.sendEmail({ to: "kim+vr@example.com", ...t });
    const sent = sendMailMock.mock.calls[0][0] as {
      html: string;
      headers?: Record<string, string>;
    };
    expect(sent.headers?.["List-Unsubscribe"]).toBeUndefined();
    expect(sent.html).not.toContain("Manage email preferences");
  });
});
