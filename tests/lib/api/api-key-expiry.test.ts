import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The week's notice before a key with an expiry stops working. The claim and
 * the stamp are one UPDATE ... RETURNING, so a warned key never matches again;
 * tests/integration/api-key-expiry-warnings.test.ts proves that against a real
 * database, and this suite proves what is done with the rows it returns.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockSend = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) => mockSend(...args),
}));

// The recipient's saved language, so a test can see it reach the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "de"));
vi.mock("@/lib/i18n/recipient-locale", () => ({
  resolveRecipientLocale: mockResolveLocale,
}));
const mockTemplate = vi.fn(
  (
    _locale: string,
    name: string,
    expiresAt: Date | string,
    manageUrl: string,
  ) => ({
    subject: `Your API key ${name} expires`,
    text: `${String(expiresAt)} ${manageUrl}`,
    html: "",
  }),
);
vi.mock("@/lib/email/email", () => ({
  apiKeyExpiringEmail: (...args: [string, string, Date | string, string]) =>
    mockTemplate(...args),
}));
vi.mock("@/lib/config/server-app-url", () => ({
  serverAppUrl: vi.fn(async () => "https://vr.example"),
}));

const { runApiKeyExpiryWarnings } = await import("@/lib/api/api-key-expiry");

const EXPIRES = new Date("2026-12-10T00:00:00Z");

function expiring(id: number, userId: number) {
  return {
    id,
    user_id: userId,
    name: `key-${id}`,
    expires_at: EXPIRES,
    email: `u${userId}@example.com`,
  };
}

beforeEach(() => {
  mockQuery.mockReset();
  mockSend.mockReset();
  mockSend.mockResolvedValue(true);
  mockTemplate.mockClear();
});

describe("runApiKeyExpiryWarnings", () => {
  it("claims and stamps the keys in the statement that finds them", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await runApiKeyExpiryWarnings();

    const sql = String(mockQuery.mock.calls[0][0]).replace(/\s+/g, " ");
    expect(sql).toMatch(
      /^UPDATE api_keys ak SET expiry_warning_sent_at = NOW\(\)/,
    );
    expect(sql).toContain("ak.expiry_warning_sent_at IS NULL");
    expect(sql).toContain("ak.revoked_at IS NULL");
    expect(sql).toContain("ak.expires_at > NOW()");
    expect(sql).toContain("ak.expires_at <= NOW() + INTERVAL '7 days'");
    expect(sql).toContain("RETURNING");
  });

  it("sends one mail per key, and none on the next pass", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [expiring(1, 9), expiring(2, 9)] })
      .mockResolvedValueOnce({ rows: [] });

    expect(await runApiKeyExpiryWarnings()).toBe(2);
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(await runApiKeyExpiryWarnings()).toBe(0);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it("sends it as a security notice to the key's owner, linking to the keys", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [expiring(3, 11)] });
    await runApiKeyExpiryWarnings();

    // The key owner's saved language, looked up by their id.
    expect(mockResolveLocale).toHaveBeenCalledWith({ userId: 11 });
    expect(mockTemplate).toHaveBeenCalledWith(
      "de",
      "key-3",
      EXPIRES,
      "https://vr.example/profile?tab=developer",
    );
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 11,
        userEmail: "u11@example.com",
        type: "security",
      }),
    );
  });

  it("keeps going when one mail fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [expiring(4, 1), expiring(5, 2)] });
    mockSend.mockRejectedValueOnce(new Error("smtp down"));

    expect(await runApiKeyExpiryWarnings()).toBe(1);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });
});
