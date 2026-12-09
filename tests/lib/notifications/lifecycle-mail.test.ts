import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What runLifecycleMail does with the rows its selection returns: claim each
 * message, send only a claimed one, keep the claim when the mail is held back,
 * and write nothing at all while mail is off. Which accounts the SQL picks is
 * proved against a real database in
 * tests/integration/lifecycle-mail-selection.test.ts.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const settings = vi.hoisted(() => ({
  FEATURE_EMAIL_NOTIFICATIONS: true,
  FEATURE_SCHEDULED_SCANS: true,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: keyof typeof settings) => settings[key]),
}));
vi.mock("@/lib/config/server-app-url", () => ({
  serverAppUrl: vi.fn(async () => "https://vr.example"),
}));

const mockSend = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) => mockSend(...args),
}));

const { runLifecycleMail, WATCH_REMINDER_SQL, DORMANT_NOTE_SQL } =
  await import("@/lib/notifications/lifecycle-mail");
const { LIFECYCLE_MAIL_MAX_PER_RUN } =
  await import("@/lib/notifications/lifecycle-constants");

const reminderRow = {
  user_id: 7,
  email: "sam@example.com",
  host: "shop.example.dev",
  scan_count: 4,
  url: "https://shop.example.dev/",
  grade: "C",
  critical: 1,
  high: 2,
};

const dormantRow = {
  user_id: 8,
  email: "kim@example.com",
  subject_key: "2026-09-20",
  host: "app.example.dev",
  url: "https://app.example.dev/",
  grade: "B",
  scanned_at: new Date("2026-09-20T10:00:00Z"),
};

/** Serve the two selections and grant (or refuse) every claim. */
function serve({
  reminders = [] as unknown[],
  dormant = [] as unknown[],
  claimWins = true,
} = {}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql === WATCH_REMINDER_SQL) return { rows: reminders };
    if (sql === DORMANT_NOTE_SQL) return { rows: dormant };
    if (sql.includes("INSERT INTO lifecycle_emails")) {
      return { rows: claimWins ? [{ user_id: 1 }] : [] };
    }
    if (sql.includes("DELETE FROM lifecycle_emails")) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  });
}

function claims(): unknown[][] {
  return mockQuery.mock.calls
    .filter(([sql]) => String(sql).includes("INSERT INTO lifecycle_emails"))
    .map(([, params]) => params as unknown[]);
}

beforeEach(() => {
  mockQuery.mockReset();
  mockSend.mockReset();
  mockSend.mockResolvedValue(true);
  settings.FEATURE_EMAIL_NOTIFICATIONS = true;
  settings.FEATURE_SCHEDULED_SCANS = true;
});

describe("runLifecycleMail", () => {
  it("writes no claim and sends nothing while mail is off", async () => {
    settings.FEATURE_EMAIL_NOTIFICATIONS = false;
    serve({ reminders: [reminderRow], dormant: [dormantRow] });

    const stats = await runLifecycleMail();

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(stats.sent).toBe(0);
  });

  it("claims the reminder once per account and mails the site scanned most", async () => {
    serve({ reminders: [reminderRow] });

    const stats = await runLifecycleMail();

    expect(claims()).toEqual([[7, "watch_reminder", "first"]]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    const sent = mockSend.mock.calls[0][0];
    expect(sent.type).toBe("reminders");
    expect(sent.userId).toBe(7);
    expect(sent.emailContent.subject).toBe("Watch shop.example.dev weekly");
    expect(sent.emailContent.text).toContain(
      "https://vr.example/profile?tab=developer&dtab=schedules&schedule=https%3A%2F%2Fshop.example.dev%2F",
    );
    expect(stats).toMatchObject({ candidates: 1, sent: 1, held: 0 });
  });

  it("sends nothing when another pass already holds the claim", async () => {
    serve({
      reminders: [reminderRow],
      dormant: [dormantRow],
      claimWins: false,
    });

    const stats = await runLifecycleMail();

    expect(claims()).toHaveLength(2);
    expect(mockSend).not.toHaveBeenCalled();
    expect(stats.sent).toBe(0);
  });

  it("keeps the claim when the preference holds the mail back", async () => {
    serve({ reminders: [reminderRow] });
    mockSend.mockResolvedValue(false);

    const stats = await runLifecycleMail();

    expect(claims()).toHaveLength(1);
    expect(stats).toMatchObject({ sent: 0, held: 1, errors: 0 });
  });

  it("keys the dormant note on the day of the last activity and links a rescan", async () => {
    serve({ dormant: [dormantRow] });

    await runLifecycleMail();

    expect(claims()).toEqual([[8, "dormant_note", "2026-09-20"]]);
    const sent = mockSend.mock.calls[0][0];
    expect(sent.type).toBe("reminders");
    expect(sent.emailContent.text).toContain(
      "https://vr.example/dashboard?url=https%3A%2F%2Fapp.example.dev%2F",
    );
    expect(sent.emailContent.html).toContain("Rescan app.example.dev");
  });

  it("skips the watch reminder where schedules are switched off", async () => {
    settings.FEATURE_SCHEDULED_SCANS = false;
    serve({ reminders: [reminderRow], dormant: [dormantRow] });

    await runLifecycleMail();

    const selections = mockQuery.mock.calls.map(([sql]) => sql);
    expect(selections).not.toContain(WATCH_REMINDER_SQL);
    expect(claims()).toEqual([[8, "dormant_note", "2026-09-20"]]);
  });

  it("asks for no more than one run's worth across both messages", async () => {
    const reminders = Array.from({ length: 3 }, (_, i) => ({
      ...reminderRow,
      user_id: 100 + i,
    }));
    serve({ reminders });

    await runLifecycleMail();

    const limitOf = (sql: string) =>
      mockQuery.mock.calls.find(([s]) => s === sql)?.[1];
    expect(limitOf(WATCH_REMINDER_SQL)).toEqual([LIFECYCLE_MAIL_MAX_PER_RUN]);
    expect(limitOf(DORMANT_NOTE_SQL)).toEqual([LIFECYCLE_MAIL_MAX_PER_RUN - 3]);
  });

  it("counts a failed send and carries on with the next account", async () => {
    serve({ reminders: [reminderRow, { ...reminderRow, user_id: 9 }] });
    mockSend.mockRejectedValueOnce(new Error("smtp down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const stats = await runLifecycleMail();

    expect(stats).toMatchObject({ sent: 1, errors: 1 });
  });

  it("releases the claim when the send throws, so the next pass retries it", async () => {
    serve({ reminders: [reminderRow] });
    mockSend.mockRejectedValueOnce(new Error("smtp down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await runLifecycleMail();

    const releases = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("DELETE FROM lifecycle_emails"),
    );
    expect(releases.map(([, params]) => params)).toEqual([
      [7, "watch_reminder", "first"],
    ]);
  });

  it("keeps the claim when the mail is held back on purpose", async () => {
    serve({ reminders: [reminderRow] });
    mockSend.mockResolvedValue(false);

    await runLifecycleMail();

    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("DELETE FROM lifecycle_emails"),
      ),
    ).toBe(false);
  });
});

describe("the selections", () => {
  const flat = (sql: string) => sql.replace(/\s+/g, " ");

  it("only ever look at verified, enabled accounts that kept Reminders on", () => {
    for (const sql of [WATCH_REMINDER_SQL, DORMANT_NOTE_SQL]) {
      expect(flat(sql)).toContain("u.disabled_at IS NULL");
      expect(flat(sql)).toContain("u.email_verified_at IS NOT NULL");
      expect(flat(sql)).toContain("np.email_reminders");
    }
  });

  it("take a first scan 7 to 14 days old and an absence of 60 to 90 days", () => {
    expect(flat(WATCH_REMINDER_SQL)).toContain(
      "BETWEEN NOW() - INTERVAL '14 days' AND NOW() - INTERVAL '7 days'",
    );
    expect(flat(DORMANT_NOTE_SQL)).toContain(
      "BETWEEN NOW() - INTERVAL '90 days' AND NOW() - INTERVAL '60 days'",
    );
  });
});
