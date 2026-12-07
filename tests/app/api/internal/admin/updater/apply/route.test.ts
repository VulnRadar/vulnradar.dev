/**
 * Route-level tests for POST /api/v3/admin/updater/apply: the re-auth gate
 * and the second factor behind it.
 *
 * A super admin created through Google, GitHub or Discord has no password,
 * and lib/auth/reauth.ts asks such an account for the code mailed to its
 * address. This route answered that refusal with `{ error }` alone, so the
 * update dialog had no `stepUp` to switch on and could only show a password
 * field the account had nothing to type into.
 *
 * The password was also all it took: ENFORCE_STAFF_2FA ships off, so one
 * stolen super admin password installed a release on the host.
 * lib/auth/staff-step-up.ts now asks for a second factor whatever that
 * setting says, and no job is created without one.
 *
 * The route installs code on the host, so the gates in front of the password
 * are pinned too, in order: admin, super admin, a deployment that can update,
 * no job already running, the rate limit, then the password, the second
 * factor and the job. A loosened role check or a dropped re-auth would
 * otherwise ship green.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

process.env.API_KEY_ENCRYPTION_KEY = "d".repeat(64);

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  })),
  headers: vi.fn(async () => ({ get: () => null })),
}));

let passwordHash: string | null = null;
let totpEnabled = false;
let totpSecret: string | null = null;
let lastCounter: string | null = null;
const dbQueries: string[] = [];
vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string) => {
      dbQueries.push(sql);
      if (sql.includes("SELECT password_hash FROM users")) {
        return { rows: [{ password_hash: passwordHash }] };
      }
      if (sql.includes("totp_enabled") && sql.includes("FROM users")) {
        return {
          rows: [
            {
              password_hash: passwordHash,
              totp_enabled: totpEnabled,
              totp_secret: totpSecret,
              two_factor_method: totpEnabled ? "app" : null,
            },
          ],
        };
      }
      return { rows: [] };
    }),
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

const mockLogAction = vi.fn();
let admin: { userId: number; role: string } | null = null;
vi.mock("@/lib/auth/authorization", () => ({
  requireAdmin: async () => admin,
  isSuperAdminRole: (role: string) => role === "super_admin",
  logAction: (...args: unknown[]) => mockLogAction(...args),
}));

let rateLimited = false;
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: async () =>
    rateLimited
      ? { allowed: false, remaining: 0, retryAfterSeconds: 600 }
      : { allowed: true, remaining: 9, retryAfterSeconds: 0 },
  RATE_LIMITS: { adminReauth: { maxAttempts: 10, windowSeconds: 900 } },
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
}));

let support: { supported: boolean; reason?: string } = { supported: true };
vi.mock("@/lib/updater/environment", () => ({
  isUpdaterSupported: () => support,
}));

const mockCreateJob = vi.fn();
let activeJobId: string | null = null;
vi.mock("@/lib/updater/job-store", () => ({
  createJob: (...args: unknown[]) => mockCreateJob(...args),
  getActiveJobId: () => activeJobId,
  getJob: () => null,
}));

const mockRunUpdateJob = vi.fn();
vi.mock("@/lib/updater/apply", () => ({
  runUpdateJob: (...args: unknown[]) => mockRunUpdateJob(...args),
}));

const { POST } = await import("@/app/api/internal/admin/updater/apply/route");
const { hashPassword } = await import("@/lib/auth/password-hash");
const { encryptApiKey } = await import("@/lib/auth/crypto");
const { generateSecret, generateTOTP } = await import("@/lib/auth/totp");

const PASSWORD = "the-right-password";
const SECRET = generateSecret();
let rightHash: string | undefined;

function apply(body: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost/api/v3/admin/updater/apply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(async () => {
  rightHash ??= await hashPassword(PASSWORD);
  passwordHash = null;
  totpEnabled = false;
  totpSecret = null;
  lastCounter = null;
  admin = { userId: 1, role: "super_admin" };
  rateLimited = false;
  support = { supported: true };
  activeJobId = null;
  dbQueries.length = 0;
  mockCreateJob.mockReset();
  mockCreateJob.mockReturnValue({ id: "job-1" });
  mockLogAction.mockReset();
  mockRunUpdateJob.mockReset();
  mockRunUpdateJob.mockResolvedValue(undefined);
}, 20000);

/** A super admin with a password and an authenticator, sending both. */
function readyToApply() {
  passwordHash = rightHash ?? null;
  totpEnabled = true;
  totpSecret = encryptApiKey(SECRET);
  return { currentAdminPassword: PASSWORD, totpCode: generateTOTP(SECRET) };
}

const readsAUser = () => dbQueries.some((sql) => /FROM users/.test(sql));

describe("POST /api/v3/admin/updater/apply gates before the password", () => {
  it("refuses a request with no admin session", async () => {
    admin = null;
    const res = await apply(readyToApply());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Admin access required.");
    expect(mockCreateJob).not.toHaveBeenCalled();
    expect(readsAUser()).toBe(false);
  });

  it("refuses an admin who is not the super admin, whatever they send", async () => {
    admin = { userId: 2, role: "admin" };
    const res = await apply(readyToApply());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/^Only the super admin/);
    expect(mockCreateJob).not.toHaveBeenCalled();
    expect(readsAUser()).toBe(false);
  });

  it("answers 400 with the reason on a deployment that cannot update", async () => {
    support = { supported: false, reason: "Read-only filesystem." };
    const res = await apply(readyToApply());
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Read-only filesystem.");
    expect(mockCreateJob).not.toHaveBeenCalled();
  });

  it("answers 409 while a job runs, before reading any password", async () => {
    activeJobId = "job-0";
    const res = await apply(readyToApply());
    expect(res.status).toBe(409);
    expect(readsAUser()).toBe(false);
    expect(mockCreateJob).not.toHaveBeenCalled();
  });

  it("answers 429 when rate limited, before any users query", async () => {
    rateLimited = true;
    const res = await apply(readyToApply());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/Try again in 10 minute/);
    expect(readsAUser()).toBe(false);
    expect(mockCreateJob).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/admin/updater/apply success", () => {
  it("creates the job once, audit-logs it and starts the update for the requested version", async () => {
    const res = await apply({ ...readyToApply(), targetVersion: " v9.9.9 " });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ jobId: "job-1" });
    expect(mockCreateJob).toHaveBeenCalledTimes(1);
    expect(mockCreateJob).toHaveBeenCalledWith("v9.9.9", 1);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "updater_apply_started",
      expect.stringContaining("job-1"),
      "203.0.113.9",
    );
    expect(mockRunUpdateJob).toHaveBeenCalledWith("job-1", "v9.9.9");
  }, 20000);

  it("still starts the update when the audit write throws, so the slot is never wedged", async () => {
    mockLogAction.mockImplementation(async () => {
      throw new Error("connection terminated");
    });
    const res = await apply(readyToApply());
    expect(res.status).toBe(202);
    // runUpdateJob is what releases the job slot when it finishes.
    expect(mockRunUpdateJob).toHaveBeenCalledWith("job-1", "latest");
  }, 20000);

  it("answers 409 when another request took the slot first", async () => {
    mockCreateJob.mockReturnValue(null);
    const res = await apply(readyToApply());
    expect(res.status).toBe(409);
    expect(mockRunUpdateJob).not.toHaveBeenCalled();
  }, 20000);
});

describe("POST /api/v3/admin/updater/apply re-auth", () => {
  it("asks a super admin with no password for the mailed code, with stepUp", async () => {
    const res = await apply({});
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.stepUp).toBe(true);
    expect(json.error).toMatch(/code from your email/);
    expect(mockCreateJob).not.toHaveBeenCalled();
  });

  it("keeps 403 without stepUp for a missing or wrong password", async () => {
    passwordHash = rightHash ?? null;
    for (const body of [{}, { currentAdminPassword: "not-it" }]) {
      const res = await apply(body);
      expect(res.status).toBe(403);
      expect((await res.json()).stepUp).toBeUndefined();
    }
    expect(mockCreateJob).not.toHaveBeenCalled();
  }, 20000);
});

describe("POST /api/v3/admin/updater/apply second factor", () => {
  it("refuses a super admin without two-factor, right password and all, and creates no job", async () => {
    passwordHash = rightHash ?? null;
    const res = await apply({ currentAdminPassword: PASSWORD });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("SECOND_FACTOR_REQUIRED");
    expect(json.secondFactor).toBe("none");
    expect(mockCreateJob).not.toHaveBeenCalled();
  }, 20000);

  it("checks the password before the second factor", async () => {
    passwordHash = rightHash ?? null;
    const res = await apply({ currentAdminPassword: "not-it" });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe("Password is incorrect.");
    expect(json.secondFactor).toBeUndefined();
    expect(mockCreateJob).not.toHaveBeenCalled();
  }, 20000);

  it("refuses a wrong or replayed authenticator code and creates no job", async () => {
    passwordHash = rightHash ?? null;
    totpEnabled = true;
    totpSecret = encryptApiKey(SECRET);
    const code = generateTOTP(SECRET);
    const wrong = code === "000000" ? "111111" : "000000";

    const bad = await apply({
      currentAdminPassword: PASSWORD,
      totpCode: wrong,
    });
    expect(bad.status).toBe(403);
    expect((await bad.json()).secondFactor).toBe("totp");
    expect(mockCreateJob).not.toHaveBeenCalled();

    // The step this code belongs to was already spent at sign-in.
    lastCounter = String(Math.floor(Date.now() / 1000 / 30));
    const replayed = await apply({
      currentAdminPassword: PASSWORD,
      totpCode: code,
    });
    expect(replayed.status).toBe(403);
    expect((await replayed.json()).secondFactor).toBe("totp");
    expect(mockCreateJob).not.toHaveBeenCalled();
  }, 20000);

  it("creates the job once on a valid code", async () => {
    passwordHash = rightHash ?? null;
    totpEnabled = true;
    totpSecret = encryptApiKey(SECRET);
    const res = await apply({
      currentAdminPassword: PASSWORD,
      totpCode: generateTOTP(SECRET),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ jobId: "job-1" });
    expect(mockCreateJob).toHaveBeenCalledTimes(1);
  }, 20000);
});
