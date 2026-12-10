import { it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { runLifecycleMail } from "@/lib/notifications/lifecycle-mail";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
} from "./_db";

const sent = vi.hoisted(
  () => [] as { userId: number; type: string; subject: string }[],
);
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(
    async (args: {
      userId: number;
      type: string;
      emailContent: { subject: string };
    }) => {
      sent.push({
        userId: args.userId,
        type: args.type,
        subject: args.emailContent.subject,
      });
      return true;
    },
  ),
}));

/**
 * The watch reminder and dormant note selections against a real PostgreSQL.
 * A faked pool cannot say whether the 7 to 14 day window, the schedule and
 * account tests, the most-scanned host and the claim in lifecycle_emails
 * actually do what they say.
 */

async function account(
  opts: { verified?: boolean; disabled?: boolean } = {},
): Promise<number> {
  const { id } = await createUser();
  await pool.query(
    `UPDATE users
        SET email_verified_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
            disabled_at = CASE WHEN $3 THEN NOW() ELSE NULL END
      WHERE id = $1`,
    [id, opts.verified ?? true, opts.disabled ?? false],
  );
  return id;
}

async function scan(
  userId: number,
  url: string,
  daysAgo: number,
  extra: { grade?: string; critical?: number; high?: number } = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO scan_history (user_id, url, status, scanned_at, summary, result_meta)
     VALUES ($1, $2, 'completed', NOW() - make_interval(days => $3), $4, $5)`,
    [
      userId,
      url,
      daysAgo,
      JSON.stringify({ critical: extra.critical ?? 0, high: extra.high ?? 0 }),
      extra.grade ? JSON.stringify({ siteGrade: extra.grade }) : null,
    ],
  );
}

function sentTo(userId: number) {
  return sent.filter((s) => s.userId === userId);
}

describeIntegration("lifecycle mail selection, against the real schema", () => {
  beforeAll(async () => {
    await setSettings({
      FEATURE_EMAIL_NOTIFICATIONS: true,
      FEATURE_SCHEDULED_SCANS: true,
    });
  });
  afterAll(async () => {
    await clearSettings();
  });
  beforeEach(() => {
    sent.length = 0;
  });

  it("reminds a 10-day-old first scan about the host it scanned most, once", async () => {
    const id = await account();
    await scan(id, "https://once.example.test/", 10);
    await scan(id, "https://most.example.test/", 9);
    await scan(id, "https://most.example.test/", 8, {
      grade: "C",
      critical: 1,
      high: 2,
    });

    await runLifecycleMail();
    await runLifecycleMail();

    expect(sentTo(id)).toEqual([
      {
        userId: id,
        type: "reminders",
        subject: "Watch most.example.test weekly",
      },
    ]);
    const { rows } = await pool.query(
      "SELECT kind, subject_key FROM lifecycle_emails WHERE user_id = $1",
      [id],
    );
    expect(rows).toEqual([{ kind: "watch_reminder", subject_key: "first" }]);
  });

  it("skips a first scan 30 days old", async () => {
    const id = await account();
    await scan(id, "https://old.example.test/", 30);
    await scan(id, "https://old.example.test/", 3);

    await runLifecycleMail();

    expect(sentTo(id)).toEqual([]);
  });

  it("skips an account that already has a schedule", async () => {
    const id = await account();
    await scan(id, "https://scheduled.example.test/", 10);
    await pool.query(
      "INSERT INTO scheduled_scans (user_id, url, active) VALUES ($1, $2, false)",
      [id, "https://scheduled.example.test/"],
    );

    await runLifecycleMail();

    expect(sentTo(id)).toEqual([]);
  });

  it("skips a disabled account and an unverified one", async () => {
    const disabled = await account({ disabled: true });
    const unverified = await account({ verified: false });
    await scan(disabled, "https://disabled.example.test/", 10);
    await scan(unverified, "https://unverified.example.test/", 10);

    await runLifecycleMail();

    expect(sentTo(disabled)).toEqual([]);
    expect(sentTo(unverified)).toEqual([]);
  });

  it("skips a former Google-only account until it has a password", async () => {
    const stuck = await account();
    const back = await account();
    await scan(stuck, "https://stuck.example.test/", 10);
    await scan(back, "https://back-in.example.test/", 10);
    await pool.query(
      "UPDATE users SET auth_provider = 'google_removed', password_hash = NULL WHERE id = ANY($1)",
      [[stuck, back]],
    );
    await pool.query(
      "UPDATE users SET password_hash = 'not-a-real-hash' WHERE id = $1",
      [back],
    );

    await runLifecycleMail();

    expect(sentTo(stuck)).toEqual([]);
    expect(sentTo(back)).toHaveLength(1);
  });

  it("skips an account that turned Reminders off", async () => {
    const id = await account();
    await scan(id, "https://quiet.example.test/", 10);
    await pool.query(
      `INSERT INTO notification_preferences (user_id, email_reminders) VALUES ($1, false)
       ON CONFLICT (user_id) DO UPDATE SET email_reminders = false`,
      [id],
    );

    await runLifecycleMail();

    expect(sentTo(id)).toEqual([]);
  });

  it("writes no claim while mail is off", async () => {
    const id = await account();
    await scan(id, "https://off.example.test/", 10);
    await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: false });
    try {
      await runLifecycleMail();
    } finally {
      await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: true });
    }

    const { rows } = await pool.query(
      "SELECT 1 FROM lifecycle_emails WHERE user_id = $1",
      [id],
    );
    expect(rows).toHaveLength(0);
    expect(sentTo(id)).toEqual([]);
  });

  it("sends one dormant note per absence, and none to an account signed in since", async () => {
    const away = await account();
    await scan(away, "https://away.example.test/", 70, { grade: "B" });
    const back = await account();
    await scan(back, "https://back.example.test/", 70);
    await pool.query(
      `INSERT INTO sessions (id, user_id, expires_at, created_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days', NOW() - INTERVAL '1 day')`,
      [`lifecycle-${back}`, back],
    );

    await runLifecycleMail();
    await runLifecycleMail();

    expect(sentTo(away)).toEqual([
      {
        userId: away,
        type: "reminders",
        subject: expect.stringContaining(
          "away.example.test has not been scanned since",
        ),
      },
    ]);
    expect(sentTo(back)).toEqual([]);
  });

  it("sends no second dormant note when the key moved but the absence did not", async () => {
    const id = await account();
    await scan(id, "https://moved.example.test/", 75);
    // The note went out under a later sign-in's date; that sessions row has
    // since been pruned, so the key now falls back to the scan date.
    await pool.query(
      `INSERT INTO lifecycle_emails (user_id, kind, subject_key, sent_at)
       VALUES ($1, 'dormant_note', to_char(NOW() - INTERVAL '65 days', 'YYYY-MM-DD'), NOW() - INTERVAL '2 days')`,
      [id],
    );

    await runLifecycleMail();

    expect(sentTo(id)).toEqual([]);
  });

  it("sends no dormant note when the last scan is older than 90 days, even after a sign-in in the window", async () => {
    const stale = await account();
    await scan(stale, "https://stale.example.test/", 120);
    await pool.query(
      `INSERT INTO sessions (id, user_id, expires_at, created_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days', NOW() - INTERVAL '70 days')`,
      [`lifecycle-${stale}`, stale],
    );

    await runLifecycleMail();

    expect(sentTo(stale)).toEqual([]);
  });
});
