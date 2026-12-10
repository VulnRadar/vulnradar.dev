import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { makeCookieStore, makeHeaderStore } from "../_test-harness";

/**
 * ATK-8: a full per-address bucket must not keep the real owner out.
 *
 * The account bucket (login-fail:<sha256(address)>) fills from failures sent
 * from anywhere, so anyone who knows an address can fill it from a handful of
 * source addresses and refill it every window. While it was a hard gate, the
 * owner's correct password was refused for as long as someone kept doing
 * that, and nothing but a successful sign-in (which the gate prevented)
 * emptied it.
 *
 * Two ways back in now, and nothing else changes:
 *   - the right password from a browser this account already trusts
 *     (a device_trust row, set when a two-factor sign-in chose "remember");
 *   - a password reset, which proves the mailbox and empties the bucket.
 *
 * Both routes run for real against one stateful fake of the tables they
 * touch, so the reset's effect is observed through the login route the way
 * the owner would meet it.
 */

process.env.API_KEY_ENCRYPTION_KEY = "d".repeat(64);

type UserRow = {
  id: number;
  email: string;
  password_hash: string | null;
  name: string;
  plan: string;
  role: string;
  disabled_at: string | null;
  email_verified_at: string | null;
  totp_secret: string | null;
  totp_enabled: boolean;
  two_factor_method: string | null;
  tos_accepted_at: string | null;
  auth_provider: string | null;
};

const users: UserRow[] = [];
const rateLimits = new Map<string, number>();
const deviceTrust = new Set<string>();
const resetTokens = new Map<
  string,
  { id: number; user_id: number; expires_at: string; used_at: string | null }
>();
let sessionInserts: unknown[][] = [];
// What the route did to the account bucket and the password check, in order.
const events: string[] = [];
// The burst below comes from one attacker with as many source addresses as
// it needs, so the per-IP gate is set aside there to measure the account
// bucket on its own.
let ipBucketsOpen = false;

const userById = (id: unknown) => users.find((u) => u.id === Number(id));

async function fakeQuery(sql: string, params: unknown[] = []) {
  const s = sql.trim();

  if (s.startsWith("INSERT INTO rate_limits")) {
    const key = params[0] as string;
    const cap = params[2] as number;
    if (ipBucketsOpen && key.startsWith("login:")) {
      return { rows: [{ count: "1" }] };
    }
    if (key.startsWith("login-fail:")) events.push(`spend:${key}`);
    const current = rateLimits.get(key) ?? 0;
    if (current >= cap) return { rows: [] };
    rateLimits.set(key, current + 1);
    return { rows: [{ count: String(current + 1) }] };
  }
  if (s.startsWith('SELECT "count" FROM rate_limits')) {
    const count = rateLimits.get(params[0] as string);
    return { rows: count === undefined ? [] : [{ count: String(count) }] };
  }
  if (s.startsWith("DELETE FROM rate_limits WHERE key = $1 AND window_start")) {
    return { rows: [] };
  }
  if (s.startsWith("DELETE FROM rate_limits WHERE key = $1")) {
    rateLimits.delete(params[0] as string);
    return { rows: [], rowCount: 1 };
  }

  if (s.includes("FROM users WHERE LOWER(email) = $1")) {
    const u = users.find((row) => row.email.toLowerCase() === params[0]);
    return { rows: u ? [u] : [] };
  }
  if (
    s.includes(
      "SELECT totp_enabled, two_factor_method, disabled_at, email_verified_at, role FROM users",
    )
  ) {
    const u = userById(params[0]);
    return { rows: u ? [u] : [] };
  }
  if (s.startsWith("UPDATE users SET password_hash = $1 WHERE id = $2")) {
    const u = userById(params[1]);
    if (u) u.password_hash = params[0] as string;
    return { rows: [], rowCount: u ? 1 : 0 };
  }

  if (s.startsWith("SELECT 1 FROM device_trust")) {
    return deviceTrust.has(`${params[0]}:${params[1]}`)
      ? { rows: [{ "?column?": 1 }] }
      : { rows: [] };
  }
  if (s.startsWith("DELETE FROM device_trust WHERE user_id = $1")) {
    for (const row of deviceTrust) {
      if (row.startsWith(`${params[0]}:`)) deviceTrust.delete(row);
    }
    return { rows: [] };
  }

  if (s.includes("FROM password_reset_tokens prt")) {
    const hashes = params[0] as string[];
    for (const hash of hashes) {
      const t = resetTokens.get(hash);
      const u = t ? userById(t.user_id) : undefined;
      if (t && u && t.used_at === null) {
        return {
          rows: [
            {
              id: t.id,
              user_id: t.user_id,
              expires_at: t.expires_at,
              email: u.email,
              name: u.name,
              totp_enabled: u.totp_enabled,
              auth_provider: u.auth_provider,
            },
          ],
        };
      }
    }
    return { rows: [] };
  }
  if (s.startsWith("UPDATE password_reset_tokens SET used_at = NOW()")) {
    for (const t of resetTokens.values()) {
      if (t.id === params[0]) t.used_at = new Date().toISOString();
    }
    return { rows: [] };
  }

  if (s.startsWith("INSERT INTO sessions")) {
    sessionInserts.push(params);
    return { rows: [] };
  }
  if (s.startsWith("SELECT unsubscribe_token FROM users WHERE id")) {
    return { rows: [{ unsubscribe_token: null }] };
  }
  return { rows: [] };
}

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => fakeQuery(sql, params),
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => fakeQuery(sql, params),
      release: () => {},
    }),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore, state: headerState } = makeHeaderStore();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

// What the routes ask the audit log to record; the writer has its own suite.
const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
  recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return { ...actual, sendEmail: vi.fn(async () => {}) };
});

// The real verify, watched, so a test can tell whether the account's own
// hash was consulted at all.
vi.mock("@/lib/auth/password-hash", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/password-hash")>();
  return {
    ...actual,
    verifyPassword: vi.fn(
      async (...args: Parameters<typeof actual.verifyPassword>) => {
        events.push("verify");
        return actual.verifyPassword(...args);
      },
    ),
  };
});

const { hashPassword, verifyPassword } =
  await import("@/lib/auth/password-hash");
const { sendEmail } = await import("@/lib/email/email");
const { hashDeviceFingerprint } = await import("@/lib/auth/device-trust");
const { hashAuthToken } = await import("@/lib/auth/token-hash");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { DEVICE_TRUST_COOKIE_NAME } = await import("@/lib/config/constants");
const { POST: login } = await import("@/app/api/internal/auth/login/route");
const { POST: resetPassword } =
  await import("@/app/api/internal/auth/reset-password/route");

const OWNER_EMAIL = "owner@example.com";
const OWNER_PASSWORD = "Correct-Horse-Battery-92!";
const NEW_PASSWORD = "Nx8&Qvrmpz3Ldk-later";
// The per-IP login cap is 5 per 15 minutes; the account bucket is five of
// those over four windows.
const PER_IP_CAP = 5;
const ACCOUNT_CAP = 25;

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const accountKey = (email: string) =>
  `login-fail:${sha256(email.trim().toLowerCase())}`;
// The trusted-device way past a full bucket has its own small bucket per
// address and device.
const deviceKey = (email: string, device: string) =>
  `login-device:${sha256(email.trim().toLowerCase())}:${sha256(device)}`;
const DEVICE_CAP = 5;

let ownerHash: string;
let otherHash: string;
const ownerDevice = randomBytes(32).toString("hex");
const ownerLaptop = randomBytes(32).toString("hex");
const otherDevice = randomBytes(32).toString("hex");

beforeAll(async () => {
  ownerHash = await hashPassword(OWNER_PASSWORD);
  otherHash = await hashPassword("Another-Account-Password-7");
}, 20_000);

function account(overrides: Partial<UserRow>): UserRow {
  return {
    id: 1,
    email: OWNER_EMAIL,
    password_hash: ownerHash,
    name: "Owner",
    plan: "free",
    role: "user",
    disabled_at: null,
    email_verified_at: "2026-01-01T00:00:00.000Z",
    totp_secret: null,
    totp_enabled: true,
    two_factor_method: "app",
    tos_accepted_at: null,
    auth_provider: "password",
    ...overrides,
  };
}

let addressCounter = 0;
function fromAddress(ip: string) {
  headerState.set("x-forwarded-for", ip);
}
function freshAddress() {
  addressCounter += 1;
  fromAddress(`198.51.100.${addressCounter}`);
}

function loginRequest(
  email: string,
  password: string,
  cookies: Record<string, string> = {},
) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest("http://localhost/api/v3/auth/login", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ email, password }),
  });
}

// What the caller can observe, minus the per-response request id.
async function observable(res: Response) {
  const { requestId, ...body } = await res.json();
  expect(typeof requestId).toBe("string");
  return {
    status: res.status,
    body,
    retryAfter: res.headers.get("retry-after"),
    setCookie: res.headers.getSetCookie(),
  };
}

beforeEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  users.length = 0;
  users.push(
    account({}),
    account({ id: 2, email: "other@example.com", password_hash: otherHash }),
    account({
      id: 3,
      email: "social@example.com",
      password_hash: null,
      auth_provider: "google",
    }),
  );
  rateLimits.clear();
  deviceTrust.clear();
  deviceTrust.add(`1:${hashDeviceFingerprint(ownerDevice)}`);
  deviceTrust.add(`1:${hashDeviceFingerprint(ownerLaptop)}`);
  deviceTrust.add(`2:${hashDeviceFingerprint(otherDevice)}`);
  vi.mocked(verifyPassword).mockClear();
  resetTokens.clear();
  sessionInserts = [];
  events.length = 0;
  ipBucketsOpen = false;
  cookieState.clear();
  headerState.clear();
  headerState.set("user-agent", "vitest-agent");
  invalidateSettingsCache();
  // One clock for every request, so two refusals compared below are
  // computed from the same instant and their Retry-After cannot drift.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-21T10:20:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function fillOwnerBucket() {
  rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP);
}

// The bucket used to be read before the password check and filled only after
// it, so every request of a burst that landed inside one scrypt verify read an
// open bucket and had its password weighed. The cap then held only up to the
// per-IP cap times the attacker's addresses.
describe("the account bucket is spent before the password is weighed", () => {
  const ownerHashChecks = () =>
    vi
      .mocked(verifyPassword)
      .mock.calls.filter(([, hash]) => hash === ownerHash).length;

  it("lets at most the cap of a parallel burst reach the password check", async () => {
    ipBucketsOpen = true;
    freshAddress();
    const BURST = 40;

    const statuses = await Promise.all(
      Array.from({ length: BURST }, (_, n) =>
        login(loginRequest(OWNER_EMAIL, `wrong-burst-${n}`)).then(
          (res) => res.status,
        ),
      ),
    );

    expect(ownerHashChecks()).toBeLessThanOrEqual(ACCOUNT_CAP);
    expect(statuses.filter((s) => s === 401)).toHaveLength(ACCOUNT_CAP);
    expect(statuses.filter((s) => s === 429)).toHaveLength(BURST - ACCOUNT_CAP);
    expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(ACCOUNT_CAP);
    expect(sessionInserts).toHaveLength(0);
  }, 120_000);

  it("spends the try before verifyPassword runs, and a wrong password counts once", async () => {
    freshAddress();

    const res = await login(loginRequest(OWNER_EMAIL, "wrong-once"));

    expect(res.status).toBe(401);
    const spend = `spend:${accountKey(OWNER_EMAIL)}`;
    expect(events.filter((e) => e === spend)).toHaveLength(1);
    expect(events.indexOf(spend)).toBeGreaterThanOrEqual(0);
    expect(events.indexOf(spend)).toBeLessThan(events.indexOf("verify"));
    expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(1);
  });

  it("still forgives a correct password, emptying the try it spent", async () => {
    rateLimits.set(accountKey(OWNER_EMAIL), 3);
    freshAddress();

    const res = await login(loginRequest(OWNER_EMAIL, OWNER_PASSWORD));

    expect(res.status).toBe(200);
    expect(rateLimits.has(accountKey(OWNER_EMAIL))).toBe(false);
  });

  it("at a full bucket, weighs the account's own hash only for a device with tries left", async () => {
    fillOwnerBucket();
    freshAddress();

    const res = await login(loginRequest(OWNER_EMAIL, OWNER_PASSWORD));

    expect(res.status).toBe(429);
    // The form opens the account-lock dialog on this flag, not on the per-IP 429.
    expect((await res.clone().json()).accountLocked).toBe(true);
    expect(ownerHashChecks()).toBe(0);
    // One scrypt all the same, so the refusal takes as long as a check.
    expect(vi.mocked(verifyPassword)).toHaveBeenCalledTimes(1);
  });

  describe("the lock alert", () => {
    const alertKey = `login-fail-alert:${sha256(OWNER_EMAIL)}`;
    const mailedOwner = () =>
      vi
        .mocked(sendEmail)
        .mock.calls.filter(
          ([msg]) => (msg as { to: string }).to === OWNER_EMAIL,
        ).length;
    const ownerAlerts = () =>
      vi
        .mocked(sendEmail)
        .mock.calls.map(([msg]) => msg as { to: string; text: string })
        .filter((msg) => msg.to === OWNER_EMAIL);

    beforeEach(() => {
      vi.mocked(sendEmail).mockClear();
    });

    it("comes from the wrong password that fills the bucket, naming that address, after the response", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      fromAddress("203.0.113.7");

      const res = await login(loginRequest(OWNER_EMAIL, "fills-the-bucket"));

      expect(res.status).toBe(401);
      // The gate and the send run after the response, so this 401 took no
      // longer than any other.
      expect(rateLimits.has(alertKey)).toBe(false);
      expect(mailedOwner()).toBe(0);

      await vi.waitFor(() => expect(mailedOwner()).toBe(1));
      const [alert] = ownerAlerts();
      // It reports the account bucket's size, not the smaller per-IP cap.
      expect(alert.text).toContain(`Failed attempts: ${ACCOUNT_CAP}\n`);
      expect(alert.text).toContain("203.0.113.7");
    });

    it("is not held back by an attacker who stops at exactly the cap", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      freshAddress();

      expect(
        (await login(loginRequest(OWNER_EMAIL, "last-try-of-the-attacker")))
          .status,
      ).toBe(401);

      await vi.waitFor(() => expect(mailedOwner()).toBe(1));
    });

    it("is sent nothing for a try below the cap", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 2);
      freshAddress();

      expect((await login(loginRequest(OWNER_EMAIL, "one-short"))).status).toBe(
        401,
      );
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mailedOwner()).toBe(0);
      expect(rateLimits.has(alertKey)).toBe(false);
    });

    it("is never sent from a refused try, the owner's own included", async () => {
      fillOwnerBucket();

      for (const password of ["over-1", OWNER_PASSWORD, "over-2"]) {
        freshAddress();
        expect((await login(loginRequest(OWNER_EMAIL, password))).status).toBe(
          429,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(mailedOwner()).toBe(0);
      expect(rateLimits.has(alertKey)).toBe(false);
    });

    it("is sent once for the burst that fills the bucket", async () => {
      ipBucketsOpen = true;
      freshAddress();
      const BURST = ACCOUNT_CAP + 10;

      await Promise.all(
        Array.from({ length: BURST }, (_, n) =>
          login(loginRequest(OWNER_EMAIL, `wrong-burst-${n}`)),
        ),
      );
      await vi.waitFor(() => expect(mailedOwner()).toBe(1));
      // Give a wrongly sent second alert time to arrive before calling it one.
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(mailedOwner()).toBe(1);
      expect(rateLimits.get(alertKey)).toBe(1);
    }, 120_000);

    it("is not sent when the correct password uses the last try", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      freshAddress();

      const res = await login(loginRequest(OWNER_EMAIL, OWNER_PASSWORD));
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(res.status).toBe(200);
      expect(
        ownerAlerts().filter((m) => m.text.includes("Failed attempts")),
      ).toHaveLength(0);
    });

    it("is not sent for an address with no account", async () => {
      rateLimits.set(accountKey("nobody@example.com"), ACCOUNT_CAP - 1);
      freshAddress();

      expect(
        (await login(loginRequest("nobody@example.com", "whatever"))).status,
      ).toBe(401);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
    });
  });

  describe("the lock's audit row", () => {
    const alertKey = `login-fail-alert:${sha256(OWNER_EMAIL)}`;
    const lockRows = () =>
      mockEmitAuditEvent.mock.calls
        .map(([input]) => input as { event: string })
        .filter((input) => input.event === "security.login_locked");

    beforeEach(() => {
      mockEmitAuditEvent.mockClear();
      vi.mocked(sendEmail).mockClear();
    });

    it("is written once, for the account, naming the address that filled it", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      fromAddress("203.0.113.7");

      await login(loginRequest(OWNER_EMAIL, "fills-the-bucket"));

      await vi.waitFor(() => expect(lockRows()).toHaveLength(1));
      expect(lockRows()[0]).toEqual({
        event: "security.login_locked",
        targetUserId: 1,
        ip: "203.0.113.7",
        // Four login windows of 15 minutes.
        metadata: { window: "60 minutes" },
      });
    });

    it("is one row for a burst past the cap", async () => {
      ipBucketsOpen = true;
      freshAddress();

      await Promise.all(
        Array.from({ length: ACCOUNT_CAP + 15 }, (_, n) =>
          login(loginRequest(OWNER_EMAIL, `wrong-burst-${n}`)),
        ),
      );
      await vi.waitFor(() => expect(lockRows()).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(lockRows()).toHaveLength(1);
    }, 120_000);

    it("is written again only once the hour's alert gate has opened", async () => {
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      freshAddress();
      await login(loginRequest(OWNER_EMAIL, "first-lock"));
      await vi.waitFor(() => expect(lockRows()).toHaveLength(1));

      // Filled again inside the hour: the gate is still shut.
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      freshAddress();
      await login(loginRequest(OWNER_EMAIL, "second-lock"));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(lockRows()).toHaveLength(1);

      // The hour is up: the gate's bucket has rolled over.
      rateLimits.delete(alertKey);
      rateLimits.set(accountKey(OWNER_EMAIL), ACCOUNT_CAP - 1);
      freshAddress();
      await login(loginRequest(OWNER_EMAIL, "third-lock"));
      await vi.waitFor(() => expect(lockRows()).toHaveLength(2));
    });

    it("is never written for an address with no account, however full its bucket", async () => {
      ipBucketsOpen = true;
      rateLimits.set(accountKey("nobody@example.com"), ACCOUNT_CAP - 1);
      freshAddress();

      for (let n = 0; n < 5; n += 1) {
        await login(loginRequest("nobody@example.com", `guess-${n}`));
      }
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(lockRows()).toHaveLength(0);
      // The answers are the ones a real account gets, so nothing else tells.
      expect(mockEmitAuditEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ targetUserId: expect.anything() }),
      );
    });
  });
});

describe("a full account bucket", () => {
  it("fills after 25 failures from five addresses and refuses the 26th from a sixth", async () => {
    for (let ip = 0; ip < 5; ip++) {
      freshAddress();
      for (let n = 0; n < PER_IP_CAP; n++) {
        const res = await login(loginRequest(OWNER_EMAIL, `wrong-${ip}-${n}`));
        expect(res.status).toBe(401);
      }
    }
    expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(ACCOUNT_CAP);

    freshAddress();
    const sixth = await login(loginRequest(OWNER_EMAIL, "wrong-sixth"));
    expect(sixth.status).toBe(429);

    // And the owner, from a seventh address with no trusted device, is
    // refused with the right password: that much of the lock stays.
    freshAddress();
    const owner = await login(loginRequest(OWNER_EMAIL, OWNER_PASSWORD));
    expect(owner.status).toBe(429);
    expect(sessionInserts).toHaveLength(0);
  }, 60_000);

  it("lets the owner in with the right password from a device the account trusts, and empties the bucket", async () => {
    fillOwnerBucket();
    freshAddress();

    const res = await login(
      loginRequest(OWNER_EMAIL, OWNER_PASSWORD, {
        [DEVICE_TRUST_COOKIE_NAME]: ownerDevice,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    // Down the normal path: a trusted device on a two-factor account goes
    // straight to a session.
    expect(json.user.email).toBe(OWNER_EMAIL);
    expect(json.requires2FA).toBeUndefined();
    expect(sessionInserts).toHaveLength(1);
    expect(rateLimits.has(accountKey(OWNER_EMAIL))).toBe(false);
  });

  it("still refuses a suspended account that passes the lock", async () => {
    users[0].disabled_at = "2026-11-01T00:00:00.000Z";
    fillOwnerBucket();
    freshAddress();

    const res = await login(
      loginRequest(OWNER_EMAIL, OWNER_PASSWORD, {
        [DEVICE_TRUST_COOKIE_NAME]: ownerDevice,
      }),
    );

    expect(res.status).toBe(403);
    expect(sessionInserts).toHaveLength(0);
  });

  describe("answers every other combination with the one refusal", () => {
    let baseline: Awaited<ReturnType<typeof observable>>;

    beforeEach(async () => {
      fillOwnerBucket();
      freshAddress();
      baseline = await observable(
        await login(loginRequest(OWNER_EMAIL, "definitely-wrong")),
      );
    });

    it("a wrong password, which is a 429 that names no account", () => {
      expect(baseline.status).toBe(429);
      expect(baseline.retryAfter).toMatch(/^\d+$/);
      expect(baseline.body.error).not.toMatch(/account/i);
      expect(baseline.setCookie).toEqual([]);
    });

    it.each([
      ["the right password and no device cookie", OWNER_PASSWORD, undefined],
      [
        "the right password and another account's trusted device",
        OWNER_PASSWORD,
        otherDevice,
      ],
      [
        "the right password and a device cookie nobody trusts",
        OWNER_PASSWORD,
        randomBytes(32).toString("hex"),
      ],
      ["a wrong password from the owner's trusted device", "nope", ownerDevice],
    ])("%s", async (_label, password, device) => {
      freshAddress();
      const res = await login(
        loginRequest(
          OWNER_EMAIL,
          password,
          device ? { [DEVICE_TRUST_COOKIE_NAME]: device } : {},
        ),
      );

      expect(await observable(res)).toEqual(baseline);
      expect(sessionInserts).toHaveLength(0);
      expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(ACCOUNT_CAP);
    });

    it("the right password from a device whose trust was revoked", async () => {
      deviceTrust.delete(`1:${hashDeviceFingerprint(ownerDevice)}`);
      freshAddress();

      const res = await login(
        loginRequest(OWNER_EMAIL, OWNER_PASSWORD, {
          [DEVICE_TRUST_COOKIE_NAME]: ownerDevice,
        }),
      );

      expect(await observable(res)).toEqual(baseline);
      expect(sessionInserts).toHaveLength(0);
    });

    it("an unknown address and an OAuth-only account, each with a full bucket", async () => {
      for (const email of ["nobody@example.com", "social@example.com"]) {
        rateLimits.set(accountKey(email), ACCOUNT_CAP);
        freshAddress();
        const res = await login(
          loginRequest(email, "definitely-wrong", {
            [DEVICE_TRUST_COOKIE_NAME]: ownerDevice,
          }),
        );
        expect(await observable(res)).toEqual(baseline);
      }
      expect(sessionInserts).toHaveLength(0);
    });
  });
});

// The trusted-device cookie is the one thing that gets a request past a full
// bucket, so a stolen one must not become unlimited password guesses with
// "locked" as the answer to every wrong one.
describe("the trusted-device way past a full bucket", () => {
  let baseline: Awaited<ReturnType<typeof observable>>;

  beforeEach(async () => {
    fillOwnerBucket();
    freshAddress();
    baseline = await observable(
      await login(loginRequest(OWNER_EMAIL, "definitely-wrong")),
    );
  });

  async function fromDevice(password: string, device = ownerDevice) {
    freshAddress();
    return login(
      loginRequest(OWNER_EMAIL, password, {
        [DEVICE_TRUST_COOKIE_NAME]: device,
      }),
    );
  }

  it("refuses the right password like the lock once that device has spent its tries, without weighing it", async () => {
    for (let n = 0; n < DEVICE_CAP; n++) {
      expect(await observable(await fromDevice(`wrong-${n}`))).toEqual(
        baseline,
      );
    }
    expect(rateLimits.get(deviceKey(OWNER_EMAIL, ownerDevice))).toBe(
      DEVICE_CAP,
    );

    vi.mocked(verifyPassword).mockClear();
    const res = await fromDevice(OWNER_PASSWORD);

    // The same status, body, Retry-After and cookies as the account lock,
    // so a refusal never says which of the two buckets gave it.
    expect(await observable(res)).toEqual(baseline);
    expect(sessionInserts).toHaveLength(0);
    expect(
      vi
        .mocked(verifyPassword)
        .mock.calls.some(([, hash]) => hash === ownerHash),
    ).toBe(false);
    expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(ACCOUNT_CAP);
  }, 30_000);

  it("gives each trusted device of the account its own tries", async () => {
    for (let n = 0; n < DEVICE_CAP; n++) await fromDevice(`wrong-${n}`);

    const res = await fromDevice(OWNER_PASSWORD, ownerLaptop);

    expect(res.status).toBe(200);
    expect(sessionInserts).toHaveLength(1);
  }, 30_000);

  it("spends a try only while the account bucket is full", async () => {
    rateLimits.delete(accountKey(OWNER_EMAIL));

    const res = await fromDevice("wrong-while-open");

    expect(res.status).toBe(401);
    expect(rateLimits.has(deviceKey(OWNER_EMAIL, ownerDevice))).toBe(false);
  });

  it("is emptied by the sign-in it lets through", async () => {
    await fromDevice("a-typo");
    expect(rateLimits.get(deviceKey(OWNER_EMAIL, ownerDevice))).toBe(1);

    const res = await fromDevice(OWNER_PASSWORD);

    expect(res.status).toBe(200);
    expect(rateLimits.has(deviceKey(OWNER_EMAIL, ownerDevice))).toBe(false);
  });
});

describe("a password reset", () => {
  it("empties the bucket, so the new password signs in from a device nobody trusts", async () => {
    users[0].totp_enabled = false;
    fillOwnerBucket();
    const rawToken = randomBytes(32).toString("hex");
    resetTokens.set(hashAuthToken(rawToken), {
      id: 11,
      user_id: 1,
      expires_at: "2026-11-21T11:00:00.000Z",
      used_at: null,
    });

    freshAddress();
    const before = await login(loginRequest(OWNER_EMAIL, OWNER_PASSWORD));
    expect(before.status).toBe(429);

    const reset = await resetPassword(
      new NextRequest("http://localhost/api/v3/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: rawToken, password: NEW_PASSWORD }),
      }) as never,
    );
    expect(reset.status).toBe(200);
    expect(rateLimits.has(accountKey(OWNER_EMAIL))).toBe(false);

    freshAddress();
    const after = await login(loginRequest(OWNER_EMAIL, NEW_PASSWORD));
    const json = await after.json();
    expect(after.status).toBe(200);
    expect(json.user.email).toBe(OWNER_EMAIL);
    expect(sessionInserts).toHaveLength(1);
  }, 30_000);

  it("empties the bucket of a mixed-case stored address under the key login uses", async () => {
    users[0].email = "Owner@Example.com";
    fillOwnerBucket();
    const rawToken = randomBytes(32).toString("hex");
    resetTokens.set(hashAuthToken(rawToken), {
      id: 12,
      user_id: 1,
      expires_at: "2026-11-21T11:00:00.000Z",
      used_at: null,
    });

    const reset = await resetPassword(
      new NextRequest("http://localhost/api/v3/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: rawToken, password: NEW_PASSWORD }),
      }) as never,
    );

    expect(reset.status).toBe(200);
    expect(rateLimits.has(accountKey(OWNER_EMAIL))).toBe(false);
  }, 30_000);

  it("leaves the bucket alone when the token is wrong", async () => {
    fillOwnerBucket();

    const reset = await resetPassword(
      new NextRequest("http://localhost/api/v3/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "not-a-token", password: NEW_PASSWORD }),
      }) as never,
    );

    expect(reset.status).toBe(400);
    expect(rateLimits.get(accountKey(OWNER_EMAIL))).toBe(ACCOUNT_CAP);
  });
});
