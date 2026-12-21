/**
 * Tests for POST /api/internal/stripe/setup-webhook.
 *
 * It used to be a GET, which a top-level navigation from any site could
 * trigger with the admin's lax session cookie and no Origin check, and it
 * answered a freshly created endpoint with its signing secret. Now it is a
 * POST behind the password and a second factor (lib/auth/staff-step-up.ts),
 * and no answer ever carries a whsec_ value: the admin reads the secret from
 * the Stripe dashboard.
 *
 * The database and session are mocked (network/DB boundary). The route calls
 * lib/billing/stripe-webhook-setup's ensureStripeWebhook() as its one unit of
 * business logic; that function has its own suite against the getStripe()
 * boundary, so here it is mocked one layer up from the route.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import { externalUrl } from "@/tests/_helpers/external-urls";

process.env.API_KEY_ENCRYPTION_KEY = "d".repeat(64);

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  })),
  headers: vi.fn(async () => ({ get: () => null })),
}));

// Query mock routes by SQL text rather than call order: requireAdmin's role
// read, the re-auth password read, the second factor's read and the settings
// resolver all go through pool.query().
let roleRow: { role: string } | null = { role: "admin" };
let settingsRows: { key: string; value: string }[] = [];
let passwordHash: string | null = null;
let totpSecret: string | null = null;
let lastCounter: string | null = null;
const mockQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
  const s = String(sql).trim();
  if (
    s.startsWith("SELECT id, role, totp_enabled FROM users") ||
    s.startsWith("SELECT role, totp_enabled FROM users")
  ) {
    return {
      rows: roleRow ? [{ id: 1, totp_enabled: true, ...roleRow }] : [],
    };
  }
  if (s.startsWith("SELECT password_hash FROM users")) {
    return { rows: [{ password_hash: passwordHash }] };
  }
  if (s.startsWith("SELECT password_hash, totp_enabled")) {
    return {
      rows: [
        {
          password_hash: passwordHash,
          totp_enabled: true,
          totp_secret: totpSecret,
          two_factor_method: "app",
        },
      ],
    };
  }
  if (s.startsWith("SELECT key, value FROM system_settings")) {
    return { rows: settingsRows };
  }
  return { rows: [] };
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
    connect: vi.fn(async () => ({
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("SELECT totp_last_counter")) {
          return { rows: [{ totp_last_counter: lastCounter }] };
        }
        if (sql.includes("UPDATE users SET totp_last_counter")) {
          lastCounter = String(params[0]);
        }
        return { rows: [] };
      }),
      release: () => {},
    })),
  },
}));

vi.mock("@/lib/email/email", () => ({ isEmailConfigured: () => true }));

vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: async () => ({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  }),
  RATE_LIMITS: {
    adminReauth: { maxAttempts: 10, windowSeconds: 900 },
    twoFactorVerify: { maxAttempts: 5, windowSeconds: 900 },
  },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockEnsureStripeWebhook = vi.fn();
vi.mock("@/lib/billing/stripe-webhook-setup", () => ({
  ensureStripeWebhook: (...args: unknown[]) => mockEnsureStripeWebhook(...args),
}));

const route = await import("@/app/api/internal/stripe/setup-webhook/route");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { hashPassword } = await import("@/lib/auth/password-hash");
const { encryptApiKey } = await import("@/lib/auth/crypto");
const { generateSecret, generateTOTP } = await import("@/lib/auth/totp");

const PASSWORD = "the-right-password";
const SECRET = generateSecret();
let rightHash = "";

const ENV_KEYS = [
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_APP_URL",
  "APP_URL",
] as const;
const savedEnv = new Map<string, string | undefined>();

beforeAll(async () => {
  rightHash = await hashPassword(PASSWORD);
}, 20000);

beforeEach(() => {
  mockQuery.mockClear();
  roleRow = { role: "admin" };
  settingsRows = []; // empty -> BILLING_ENABLED resolves to its shipped default (true)
  passwordHash = rightHash;
  totpSecret = encryptApiKey(SECRET);
  lastCounter = null;
  invalidateSettingsCache();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 1 });
  mockEnsureStripeWebhook.mockReset();
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

function confirmed() {
  return { currentAdminPassword: PASSWORD, totpCode: generateTOTP(SECRET) };
}

function post(body: Record<string, unknown> = confirmed()) {
  return route.POST(
    new NextRequest("http://localhost/api/internal/stripe/setup-webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function readyToCreate() {
  process.env.STRIPE_SECRET_KEY = "sk_test_123";
  process.env.NEXT_PUBLIC_APP_URL = "https://vulnradar.example";
}

describe("POST /api/internal/stripe/setup-webhook", () => {
  it("has no GET handler, so a navigation from another site cannot run it", () => {
    expect((route as Record<string, unknown>).GET).toBeUndefined();
    expect(typeof route.POST).toBe("function");
  });

  // 403 rather than 401: requireAdmin collapses "no session" and "not an
  // admin" into null, so the route answers the same to both.
  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await post();
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-admin caller with 403", async () => {
    roleRow = { role: "user" };
    const res = await post();
    expect(res.status).toBe(403);
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("rejects a moderator, who is staff but not an admin", async () => {
    roleRow = { role: "moderator" };
    const res = await post();
    expect(res.status).toBe(403);
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("refuses an admin who sends no password", async () => {
    readyToCreate();
    const res = await post({ totpCode: generateTOTP(SECRET) });
    expect(res.status).toBe(403);
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("refuses an admin whose password is right but who sends no second factor", async () => {
    readyToCreate();
    const res = await post({ currentAdminPassword: PASSWORD });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("SECOND_FACTOR_REQUIRED");
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("short-circuits to configured:true when STRIPE_WEBHOOK_SECRET is already set, never echoing it", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_already_set";

    const res = await post();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("whsec_");
    expect(JSON.parse(text)).toEqual({
      success: true,
      message: "Webhook is configured",
      configured: true,
    });
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("returns billingEnabled: false and skips setup when billing is disabled", async () => {
    settingsRows = [{ key: "BILLING_ENABLED", value: "false" }];

    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      message: "Billing is disabled in config.yaml - webhook setup skipped",
      billingEnabled: false,
    });
    expect(mockEnsureStripeWebhook).not.toHaveBeenCalled();
  });

  it("returns 500 when STRIPE_SECRET_KEY is not set", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://vulnradar.example";
    const res = await post();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/STRIPE_SECRET_KEY/);
  });

  it("returns 500 when NEXT_PUBLIC_APP_URL is not set", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    const res = await post();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/NEXT_PUBLIC_APP_URL/);
  });

  it("takes the origin from APP_URL when that is the only one set", async () => {
    // The published image is built with NEXT_PUBLIC_APP_URL empty, so a literal
    // read of it is "" there however the container was started.
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    process.env.APP_URL = "https://vulnradar.example";
    mockEnsureStripeWebhook.mockResolvedValue({
      success: true,
      webhookId: "we_1",
      alreadyExists: true,
    });

    const res = await post();
    expect(res.status).toBe(200);
    expect(mockEnsureStripeWebhook).toHaveBeenCalledTimes(1);
  });

  it("surfaces the error when ensureStripeWebhook fails", async () => {
    readyToCreate();
    mockEnsureStripeWebhook.mockResolvedValue({
      success: false,
      error: "boom",
    });

    const res = await post();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe("boom");
    expect(json.billingEnabled).toBe(true);
  });

  it("never returns the signing secret of a freshly created endpoint, and says where to find it", async () => {
    readyToCreate();
    // Even if the setup routine ever handed one back, the route must not
    // pass it on.
    mockEnsureStripeWebhook.mockResolvedValue({
      success: true,
      webhookId: "we_1",
      webhookSecret: "whsec_new",
      alreadyExists: false,
    });

    const res = await post();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("whsec_");
    const json = JSON.parse(text);
    expect(json.success).toBe(true);
    expect(json.webhookId).toBe("we_1");
    expect(json).not.toHaveProperty("webhookSecret");
    expect(json.webhookSecretConfigured).toBe(false);
    expect(json.message).toMatch(/^Created the webhook endpoint/);
    expect(json.message).toContain("Developers > Webhooks");
    expect(json.message).toContain("STRIPE_WEBHOOK_SECRET");
    expect(json.webhookUrl).toBe(
      `https://vulnradar.example${externalUrl("STRIPE_WEBHOOK")}`,
    );
  });

  it("points at the dashboard for an endpoint that already exists", async () => {
    readyToCreate();
    mockEnsureStripeWebhook.mockResolvedValue({
      success: true,
      webhookId: "we_1",
      alreadyExists: true,
    });

    const res = await post();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).not.toHaveProperty("webhookSecret");
    expect(json.message).toMatch(/already exists/);
    expect(json.message).toContain("Signing secret");
  });
});
