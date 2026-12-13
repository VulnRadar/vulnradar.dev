/**
 * The webhook failure, webhook modification and API key expiry emails. Their
 * siblings (created, deleted, the masked endpoint) are tested in email.test.ts.
 */
import { describe, it, expect, vi } from "vitest";

// email.ts reads settings through the database module, which refuses to load
// without a DATABASE_URL. The templates under test never touch it.
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

describe("webhookDeliveryFailedEmail: streaks and answers a retry cannot change", () => {
  const base = {
    firstStatus: 503,
    retryStatus: 503,
    manageUrl: "https://vulnradar.dev/profile",
  };

  it("says when the webhook will pause, and that this is the one email", async () => {
    const { webhookDeliveryFailedEmail } = await import("@/lib/email/email");
    const email = await webhookDeliveryFailedEmail(
      "en",
      "https://hooks.example.dev",
      {
        ...base,
        pauseAfter: 5,
      },
    );
    expect(email.text).toContain("After 5 failed deliveries in a row");
    expect(email.text).toContain("only email you will get");
    expect(email.html).toContain("Retry");
  });

  it("leaves out the retry row when there was no retry", async () => {
    const { webhookDeliveryFailedEmail } = await import("@/lib/email/email");
    const email = await webhookDeliveryFailedEmail(
      "en",
      "https://hooks.example.dev",
      {
        ...base,
        firstStatus: 404,
        retryStatus: null,
        retried: false,
      },
    );
    expect(email.text).not.toContain("Retry:");
    expect(email.text).toContain("HTTP 404");
    expect(email.text).toContain("none was made");
    expect(email.html).not.toContain(">Retry<");
  });

  it("says the webhook was paused when the endpoint is gone", async () => {
    const { webhookDeliveryFailedEmail } = await import("@/lib/email/email");
    const email = await webhookDeliveryFailedEmail(
      "en",
      "https://hooks.example.dev",
      {
        ...base,
        firstStatus: 410,
        retryStatus: null,
        retried: false,
        pauseAfter: 5,
        paused: true,
      },
    );
    expect(email.text).toContain("paused this webhook");
    expect(email.text).toContain("HTTP 410");
  });
});

describe("webhookModifiedEmail", () => {
  const details = { ipAddress: "203.0.113.9", userAgent: "Mozilla/5.0" };

  it("names what changed, the masked endpoint, and where it came from", async () => {
    const { webhookModifiedEmail } = await import("@/lib/email/email");
    const email = await webhookModifiedEmail(
      "en",
      "Ops <b>",
      ["address", "paused"],
      "https://discord.com/api/webhooks/1234567/abcDEFsecret",
      details,
    );
    expect(email.template).toBe("webhookModified");
    expect(email.subject).toContain("A webhook was changed");
    expect(email.text).toContain("Changed: address and paused");
    expect(email.text).toContain("discord.com/api/webhooks/…");
    expect(email.text).toContain("203.0.113.9");
    for (const part of [email.html, email.text, email.preheader]) {
      expect(part).not.toContain("abcDEFsecret");
    }
    expect(email.html).toContain("Ops &lt;b&gt;");
    expect(email.html).not.toContain("Ops <b>");
  });

  it("says a teammate made the change when one did", async () => {
    const { webhookModifiedEmail } = await import("@/lib/email/email");
    const own = await webhookModifiedEmail(
      "en",
      "Ops",
      ["team"],
      "https://a.example",
      details,
    );
    const theirs = await webhookModifiedEmail(
      "en",
      "Ops",
      ["team"],
      "https://a.example",
      {
        ...details,
        byTeammate: true,
      },
    );
    expect(own.text).toMatch(/^Someone signed in to your account/);
    expect(theirs.text).toMatch(/^A teammate/);
  });
});

describe("apiKeyExpiringEmail", () => {
  it("names the key and the date in the subject, and links to the key settings", async () => {
    const { apiKeyExpiringEmail } = await import("@/lib/email/email");
    const email = await apiKeyExpiringEmail(
      "en",
      "CI <pipeline>",
      new Date("2026-12-13T12:00:00Z"),
      "https://scan.example.org/profile?tab=developer&dtab=api-keys",
    );
    expect(email.template).toBe("apiKeyExpiring");
    expect(email.subject).toBe(
      "Your API key CI <pipeline> expires on Dec 13, 2026",
    );
    expect(email.text).toContain("Calls made with it fail after that date");
    expect(email.text).toContain("Profile > Developer > API Keys");
    expect(email.text).toContain(
      "https://scan.example.org/profile?tab=developer&dtab=api-keys",
    );
    expect(email.html).toContain("CI &lt;pipeline&gt;");
    expect(email.html).not.toContain("CI <pipeline>");
    expect(email.html).toContain(
      "https://scan.example.org/profile?tab=developer&amp;dtab=api-keys",
    );
  });

  it("reads a date given as an ISO string the same way", async () => {
    const { apiKeyExpiringEmail } = await import("@/lib/email/email");
    const email = await apiKeyExpiringEmail(
      "en",
      "k",
      "2027-01-02T12:00:00.000Z",
      "https://x.example",
    );
    expect(email.subject).toBe("Your API key k expires on Jan 2, 2027");
  });
});
