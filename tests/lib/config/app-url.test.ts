/**
 * The published image is compiled with NEXT_PUBLIC_APP_URL set to
 * vulnradar.dev, so a link built from that value on somebody else's server
 * hands a live token to us. Each token link has its own assertion in its
 * route's suite; the rest of what builds a link from APP_URL is here.
 */
import { BUILD_URL, OPERATOR_URL } from "@/tests/_published-image";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn(async (sql: string) => ({
  rows: sql.includes("system_settings")
    ? [{ key: "BILLING_ENABLED", value: "true" }]
    : [],
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (sql: string) => mockQuery(sql) },
}));

const mockSendEmail = vi.fn(async (_mail: { text: string }) => {});
vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: (mail: { text: string }) => mockSendEmail(mail),
}));

const createWebhook = vi.fn(async (params: { url: string }) => ({
  id: "we_1",
  secret: "whsec_test",
  ...params,
}));
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => ({
    webhookEndpoints: {
      list: async () => ({ data: [] }),
      create: createWebhook,
    },
  }),
}));

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a published image started with the operator's own URL", () => {
  it("puts it in the resend and email-change verification link", async () => {
    const { sendEmailVerification } =
      await import("@/lib/auth/email-verification");
    await sendEmailVerification(7, "Alex", "alex@example.com");
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockSendEmail.mock.calls[0][0].text).toContain(
      `${OPERATOR_URL}/verify-email?token=`,
    );
  });

  it("puts it in APP_URL, the logo URL, robots.txt and the sitemap", async () => {
    const { APP_URL, LOGO_URL } = await import("@/lib/config/constants");
    expect(APP_URL).toBe(OPERATOR_URL);
    expect(LOGO_URL.startsWith(`${OPERATOR_URL}/`)).toBe(true);

    const robots = await import("@/app/robots");
    const sitemap = await import("@/app/sitemap");
    expect(robots.default().sitemap).toBe(`${OPERATOR_URL}/sitemap.xml`);
    expect(
      sitemap.default().every(({ url }) => url.startsWith(OPERATOR_URL)),
    ).toBe(true);
    // Prerendered at `next build`, they would keep the build's address.
    for (const file of [
      "robots.ts",
      "sitemap.ts",
      "llms.txt/route.ts",
      "llms-full.txt/route.ts",
    ]) {
      expect(readFileSync(join("app", file), "utf8"), file).toContain(
        'export const dynamic = "force-dynamic";',
      );
    }
  });

  it("sends OAuth sign-ins back to it", async () => {
    const { resolveAppUrl } = await import("@/lib/config/runtime-config");
    expect(await resolveAppUrl(new Request("https://evil.example/x"))).toBe(
      OPERATOR_URL,
    );
  });

  it("registers the Stripe webhook at it", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
    const { ensureStripeWebhook } =
      await import("@/lib/billing/stripe-webhook-setup");
    expect((await ensureStripeWebhook()).success).toBe(true);
    expect(createWebhook.mock.calls[0][0].url).toBe(
      `${OPERATOR_URL}/api/v3/webhooks/stripe`,
    );
  });

  it("gives the browser the server's value, so both render the same text", async () => {
    // Next.js leaves nothing in process.env for the browser.
    vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
    vi.stubGlobal("document", {
      documentElement: { dataset: { appUrl: OPERATOR_URL } },
    });
    const { APP_URL } = await import("@/lib/config/client-constants");
    expect(APP_URL).toBe(OPERATOR_URL);

    const layout = readFileSync(join("app", "layout.tsx"), "utf8");
    expect(layout.match(/<html\n/g)).toHaveLength(2);
    expect(layout.match(/data-app-url=\{APP_URL\}/g)).toHaveLength(2);
  });
});

describe("an install started with no URL", () => {
  it.each([undefined, ""])("fails at boot (%j)", async (url) => {
    vi.stubEnv("DATABASE_URL", "postgresql://x");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "a".repeat(64));
    vi.stubEnv("NEXT_PUBLIC_APP_URL", url);
    const { validateEnv } = await import("@/lib/config/env");
    expect(() => validateEnv()).toThrow(/NEXT_PUBLIC_APP_URL/);
  });
});

it("vulnradar.dev itself is unchanged", async () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", BUILD_URL);
  const { APP_URL } = await import("@/lib/config/constants");
  expect(APP_URL).toBe("https://vulnradar.dev");
});
