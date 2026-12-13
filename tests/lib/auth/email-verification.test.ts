import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * sendEmailVerification's link. The pg pool and the outbound send are mocked;
 * the settings resolver and the email template are the real code.
 */

let systemSettingsRows: { key: string; value: string }[] = [];
const mockQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
  if (sql.includes("FROM system_settings")) return { rows: systemSettingsRows };
  return { rows: [] };
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

const mockSendEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return {
    ...actual,
    sendEmail: (params: unknown) => mockSendEmail(params),
  };
});

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { sendEmailVerification } = await import("@/lib/auth/email-verification");

const savedAppUrl = process.env.APP_URL;

beforeEach(() => {
  systemSettingsRows = [];
  mockQuery.mockClear();
  mockSendEmail.mockClear();
  invalidateSettingsCache();
});

afterEach(() => {
  if (savedAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = savedAppUrl;
});

async function sentText(): Promise<string> {
  await sendEmailVerification(7, "Alex", "Alex@Example.com ");
  await new Promise((resolve) => setImmediate(resolve));
  expect(mockSendEmail).toHaveBeenCalledTimes(1);
  const sent = mockSendEmail.mock.calls[0][0] as { to: string; text: string };
  expect(sent.to).toBe("alex@example.com");
  return sent.text;
}

describe("sendEmailVerification", () => {
  it("states the lifetime the link was really given", async () => {
    systemSettingsRows = [{ key: "EMAIL_VERIFICATION_HOURS", value: "3" }];
    expect(await sentText()).toContain("3 hours");
  });

  it("greets nobody by the word there when the account has no name", async () => {
    await sendEmailVerification(7, null, "alex@example.com");
    await new Promise((resolve) => setImmediate(resolve));
    const sent = mockSendEmail.mock.calls[0][0] as { text: string };
    expect(sent.text).not.toMatch(/\bthere\b/i);
  });

  // The build-time APP_URL constant was fixed when this module loaded; a
  // self-hosted container sets its own URL afterwards, at runtime.
  it("links to the URL the running process was given", async () => {
    process.env.APP_URL = "https://scanner.example.org";

    expect(await sentText()).toMatch(
      /https:\/\/scanner\.example\.org\/verify-email\?token=[0-9a-f]{64}/,
    );
  });

  // Any admin can save the row, and the token in this link verifies an
  // address, so it must not go wherever an admin points it.
  it("ignores a URL saved in the admin settings", async () => {
    process.env.APP_URL = "https://scanner.example.org";
    systemSettingsRows = [{ key: "APP_URL", value: "https://evil.example" }];

    const text = await sentText();
    expect(text).toContain("https://scanner.example.org/verify-email?token=");
    expect(text).not.toContain("evil.example");
  });

  // verify-email only sets email_verified_at while the account still holds
  // the address the token records, so the row must carry the address the link
  // was actually mailed to, normalised the same way users.email is.
  it("binds the token to the address it mails", async () => {
    await sendEmailVerification(7, "Alex", " Alex@Example.com ");

    const insert = mockQuery.mock.calls.find(([sql]) =>
      sql.startsWith("INSERT INTO email_verification_tokens"),
    );
    expect(insert?.[0]).toMatch(/\(user_id, token_hash, expires_at, email\)/);
    expect(insert?.[1]?.[0]).toBe(7);
    expect(insert?.[1]?.[3]).toBe("alex@example.com");
  });

  // The email-change path spends a per-address allowance before this runs and
  // has to give it back when no mail left, so it asks to see the failure
  // instead of the swallowed log line every other caller gets.
  it("lets a send failure reach a caller that waits for it", async () => {
    mockSendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await expect(
      sendEmailVerification(7, "Alex", "alex@example.com", undefined, {
        awaitSend: true,
      }),
    ).rejects.toThrow("smtp down");
  });

  it("swallows a send failure for a caller that does not wait", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await sendEmailVerification(7, "Alex", "alex@example.com");
    await new Promise((resolve) => setImmediate(resolve));
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});
