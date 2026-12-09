import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What runCertExpiryWarnings does with a due warning: claim it, put it in the
 * bell, mail it under the Certificate expiry preference, and write nothing
 * while mail is off. Which warnings are due (14, 7, 1 days, renewed
 * certificates) is proved against a real database in
 * tests/integration/cert-expiry-selection.test.ts.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const settings = vi.hoisted(() => ({ FEATURE_EMAIL_NOTIFICATIONS: true }));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: keyof typeof settings) => settings[key]),
}));

const mockSend = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) => mockSend(...args),
}));

const mockBell = vi.fn();
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: (...args: unknown[]) => mockBell(...args),
}));

const { runCertExpiryWarnings, CERT_EXPIRY_SQL } =
  await import("@/lib/notifications/cert-expiry");

const NOW = new Date("2026-12-01T00:00:00Z");

const due = {
  user_id: 7,
  email: "sam@example.com",
  host: "shop.example.dev",
  not_after: "2026-12-08T12:00:00.000Z",
  threshold: 7,
  subject_key: "shop.example.dev|2026-12-08T12:00:00.000Z|7",
};

function serve(rows: unknown[], claimWins = true) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql === CERT_EXPIRY_SQL) return { rows };
    if (sql.includes("INSERT INTO lifecycle_emails")) {
      return { rows: claimWins ? [{ user_id: 1 }] : [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockSend.mockReset();
  mockSend.mockResolvedValue(true);
  mockBell.mockReset();
  mockBell.mockResolvedValue(undefined);
  settings.FEATURE_EMAIL_NOTIFICATIONS = true;
});

describe("runCertExpiryWarnings", () => {
  it("writes no claim and no bell entry while mail is off", async () => {
    settings.FEATURE_EMAIL_NOTIFICATIONS = false;
    serve([due]);

    await runCertExpiryWarnings(NOW);

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockBell).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("claims the warning under its host, end date and threshold, then rings the bell and mails", async () => {
    serve([due]);

    const stats = await runCertExpiryWarnings(NOW);

    const claim = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO lifecycle_emails"),
    );
    expect(claim?.[1]).toEqual([7, "cert_expiry", due.subject_key]);
    expect(mockBell).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 7, type: "cert_expiry" }),
    );
    expect(mockBell.mock.calls[0][0].message).toContain("shop.example.dev");
    const sent = mockSend.mock.calls[0][0];
    expect(sent.type).toBe("cert_expiry");
    expect(sent.emailContent.text).toContain("7 days from now");
    expect(stats).toMatchObject({ candidates: 1, sent: 1 });
  });

  it("does nothing more when another pass holds the claim", async () => {
    serve([due], false);

    await runCertExpiryWarnings(NOW);

    expect(mockBell).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("still rings the bell when the preference holds the mail back", async () => {
    serve([due]);
    mockSend.mockResolvedValue(false);

    const stats = await runCertExpiryWarnings(NOW);

    expect(mockBell).toHaveBeenCalledTimes(1);
    expect(stats).toMatchObject({ sent: 0, held: 1 });
  });

  it("mails even when the bell could not be written", async () => {
    serve([due]);
    mockBell.mockRejectedValueOnce(new Error("bell down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const stats = await runCertExpiryWarnings(NOW);

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(stats.sent).toBe(1);
  });
});

describe("the selection", () => {
  const sql = CERT_EXPIRY_SQL.replace(/\s+/g, " ");

  it("looks only at active schedules of enabled accounts", () => {
    expect(sql).toContain("WHERE s.active AND u.disabled_at IS NULL");
  });

  it("leaves an already expired certificate to the scan's own finding", () => {
    expect(sql).toContain("l.not_after::timestamptz > NOW()");
  });
});
