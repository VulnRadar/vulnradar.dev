import { beforeEach, describe, expect, it, vi } from "vitest";

let sessionIps: (string | null)[] = [];
let signupsToday = 0;
let dailyLimit = 20;
const queries: { sql: string; params: unknown[] }[] = [];

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM sessions")) {
        return { rows: sessionIps.map((ip_address) => ({ ip_address })) };
      }
      if (sql.includes("FROM referrals")) {
        return { rows: [{ n: String(signupsToday) }] };
      }
      return { rows: [] };
    }),
  },
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async () => dailyLimit),
}));

const {
  normaliseEmail,
  networkPrefix,
  referralHash,
  signupRejection,
  judgeSignup,
} = await import("@/lib/referrals/abuse");
const { isDisposableDomain } =
  await import("@/lib/referrals/disposable-domains");

const facts = {
  code: "ABCD2345",
  referrerId: 1,
  referrerEmail: "riley@example.com",
  refereeId: 2,
  refereeEmail: "sam@example.org",
  refereeRole: "user",
  refereeIp: "203.0.113.9",
};

beforeEach(() => {
  sessionIps = [];
  signupsToday = 0;
  dailyLimit = 20;
  queries.length = 0;
  process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
});

describe("normaliseEmail", () => {
  it("folds case and drops a plus-tag on any domain", () => {
    expect(normaliseEmail(" Riley+Ref@Example.COM ")).toBe("riley@example.com");
  });

  it("drops Gmail dots and folds googlemail.com into gmail.com", () => {
    expect(normaliseEmail("r.i.ley+x@gmail.com")).toBe("riley@gmail.com");
    expect(normaliseEmail("Ri.Ley@googlemail.com")).toBe("riley@gmail.com");
  });

  it("keeps dots on every other domain, where they are a different mailbox", () => {
    expect(normaliseEmail("r.iley@example.com")).toBe("r.iley@example.com");
  });
});

describe("isDisposableDomain", () => {
  it("matches a listed domain and its subdomains", () => {
    expect(isDisposableDomain("mailinator.com")).toBe(true);
    expect(isDisposableDomain("Inbox.Mailinator.com")).toBe(true);
  });

  it("does not match an ordinary domain or one that only ends the same way", () => {
    expect(isDisposableDomain("example.com")).toBe(false);
    expect(isDisposableDomain("notmailinator.com")).toBe(false);
  });
});

describe("networkPrefix", () => {
  it("keeps the /24 of an IPv4 address and the /48 of an IPv6 one", () => {
    expect(networkPrefix("203.0.113.9")).toBe("203.0.113.0/24");
    expect(networkPrefix("2001:db8:abcd:12::1")).toBe("20010db8abcd::/48");
    expect(networkPrefix("unknown")).toBeNull();
  });
});

describe("referralHash", () => {
  it("is keyed: the bare SHA-256 of the value is not what is stored", async () => {
    const { createHash } = await import("node:crypto");
    const hash = referralHash("riley@example.com");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(
      createHash("sha256").update("riley@example.com").digest("hex"),
    );
  });

  it("refuses without a server secret rather than storing an unkeyed hash", () => {
    const saved = {
      a: process.env.AUTH_SECRET,
      k: process.env.API_KEY_ENCRYPTION_KEY,
    };
    delete process.env.AUTH_SECRET;
    delete process.env.API_KEY_ENCRYPTION_KEY;
    try {
      expect(() => referralHash("x")).toThrow();
    } finally {
      if (saved.a !== undefined) process.env.AUTH_SECRET = saved.a;
      if (saved.k !== undefined) process.env.API_KEY_ENCRYPTION_KEY = saved.k;
    }
  });
});

describe("the sign-up rules", () => {
  it("rejects the same account", () => {
    expect(signupRejection({ ...facts, refereeId: 1 })).toBe("self");
  });

  it("rejects the referrer's own mailbox under another spelling", () => {
    expect(
      signupRejection({
        ...facts,
        referrerEmail: "riley@gmail.com",
        refereeEmail: "R.iley+second@googlemail.com",
      }),
    ).toBe("same_email");
  });

  it("rejects a disposable address", () => {
    expect(signupRejection({ ...facts, refereeEmail: "x@yopmail.com" })).toBe(
      "disposable_email",
    );
  });

  it("rejects a staff referee", () => {
    expect(signupRejection({ ...facts, refereeRole: "admin" })).toBe(
      "staff_referee",
    );
  });

  it("passes an ordinary sign-up", async () => {
    expect(signupRejection(facts)).toBeNull();
    expect(await judgeSignup(facts)).toEqual({
      state: "signed_up",
      hold: null,
    });
  });

  it("a rejection wins over a hold, and is decided without reading anything", async () => {
    sessionIps = ["203.0.113.50"];
    expect(await judgeSignup({ ...facts, refereeRole: "admin" })).toEqual({
      state: "rejected",
      reason: "staff_referee",
    });
    expect(queries).toHaveLength(0);
  });

  it("holds a sign-up from a network the referrer signed in from", async () => {
    sessionIps = [null, "198.51.100.4", "203.0.113.50"];
    expect(await judgeSignup(facts)).toEqual({
      state: "signed_up",
      hold: "same_network",
    });
    const sessions = queries.find((q) => q.sql.includes("FROM sessions"))!;
    expect(sessions.params).toEqual([1, 30]);
    expect(sessions.sql).toMatch(/impersonated_by IS NULL/);
  });

  it("does not hold for a different /24", async () => {
    sessionIps = ["203.0.114.9"];
    expect(await judgeSignup(facts)).toEqual({
      state: "signed_up",
      hold: null,
    });
  });

  it("holds the sign-up past the daily limit on one code", async () => {
    signupsToday = 20;
    expect(await judgeSignup(facts)).toEqual({
      state: "signed_up",
      hold: "daily_limit",
    });
    signupsToday = 19;
    expect(await judgeSignup(facts)).toEqual({
      state: "signed_up",
      hold: null,
    });
  });

  it("reads the daily limit from its setting", async () => {
    dailyLimit = 3;
    signupsToday = 3;
    expect(await judgeSignup(facts)).toMatchObject({ hold: "daily_limit" });
  });
});
