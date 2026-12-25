import { beforeEach, describe, expect, it, vi } from "vitest";

let programOn = true;
let owner: Record<string, unknown> | null = null;
let refereeRole = "user";
let insertThrows = false;
const queries: { sql: string; params: unknown[] }[] = [];

vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: vi.fn(async () => programOn),
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: string) =>
    key === "REFERRAL_DISCOUNT_PERCENT" ? 50 : 20,
  ),
}));
vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM referral_codes rc")) {
        return { rows: owner ? [owner] : [] };
      }
      if (sql.startsWith("SELECT role FROM users")) {
        return { rows: [{ role: refereeRole }] };
      }
      if (sql.includes("INSERT INTO referrals")) {
        if (insertThrows) throw new Error("connection reset");
        return { rows: [] };
      }
      if (sql.includes("FROM referrals")) return { rows: [{ n: "0" }] };
      return { rows: [] };
    }),
  },
}));

const errors = vi.spyOn(console, "error").mockImplementation(() => {});

const { attachReferral, pickReferralCode, referralCookieName, signupReferral } =
  await import("@/lib/referrals/attribution");
const { referralHash } = await import("@/lib/referrals/ledger");

const input = {
  userId: 20,
  email: "Sam+promo@example.org",
  code: "ABCD2345",
  ip: "203.0.113.9",
  source: "link" as const,
};

beforeEach(() => {
  programOn = true;
  refereeRole = "user";
  insertThrows = false;
  queries.length = 0;
  errors.mockClear();
  process.env.API_KEY_ENCRYPTION_KEY = "b".repeat(64);
  owner = {
    user_id: 10,
    email: "riley@example.com",
    email_verified_at: new Date(),
    disabled_at: null,
    role: "user",
  };
});

const insert = () =>
  queries.find((q) => q.sql.includes("INSERT INTO referrals"));

describe("pickReferralCode", () => {
  it("uses the form's value when the body has one", () => {
    expect(pickReferralCode("wxyz6789", "ABCD2345")).toEqual({
      code: "WXYZ6789",
      source: "form",
    });
    expect(pickReferralCode("ABCD2345", "ABCD2345")).toEqual({
      code: "ABCD2345",
      source: "link",
    });
  });

  it("treats an empty value as the visitor removing the code", () => {
    expect(pickReferralCode("", "ABCD2345").code).toBeNull();
  });

  it("falls back to the cookie when the body says nothing", () => {
    expect(pickReferralCode(undefined, "ABCD2345")).toEqual({
      code: "ABCD2345",
      source: "link",
    });
    expect(pickReferralCode(undefined, "not-a-code").code).toBeNull();
  });
});

describe("referralCookieName", () => {
  it("is __Host- prefixed exactly when cookies must be Secure", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
    expect(referralCookieName()).toBe("__Host-vr_ref");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "1");
    expect(referralCookieName()).toBe("vr_ref");
    vi.unstubAllEnvs();
  });
});

describe("signupReferral", () => {
  it("offers the link's code with the discount percent", async () => {
    expect(await signupReferral("abcd2345", "WXYZ6789")).toEqual({
      code: "ABCD2345",
      discountPercent: 50,
    });
  });

  it("falls back to the cookie the link set", async () => {
    expect(await signupReferral(undefined, "WXYZ6789")).toMatchObject({
      code: "WXYZ6789",
    });
    expect(await signupReferral("not a code", "WXYZ6789")).toMatchObject({
      code: "WXYZ6789",
    });
  });

  it("offers nothing without a code or while the program is off", async () => {
    expect(await signupReferral(undefined, undefined)).toBeNull();
    programOn = false;
    expect(await signupReferral("ABCD2345", "WXYZ6789")).toBeNull();
  });

  // Shape only: a lookup here would let anyone test codes without the /r
  // link's rate limit.
  it("never looks the code up", async () => {
    await signupReferral("ABCD2345", undefined);
    expect(queries).toHaveLength(0);
  });
});

describe("attachReferral", () => {
  it("writes a signed_up row with keyed hashes and its first event", async () => {
    await attachReferral(input);
    const row = insert()!;
    expect(row.sql).toMatch(/INSERT INTO referral_events/);
    expect(row.sql).toMatch(/ON CONFLICT DO NOTHING/);
    const [
      referrer,
      referee,
      emailHash,
      code,
      state,
      onHold,
      hold,
      reject,
      source,
      network,
    ] = row.params;
    expect([
      referrer,
      referee,
      code,
      state,
      onHold,
      hold,
      reject,
      source,
    ]).toEqual([10, 20, "ABCD2345", "signed_up", false, null, null, "link"]);
    expect(emailHash).toBe(referralHash("sam@example.org"));
    expect(network).toBe(referralHash("203.0.113.0/24"));
  });

  it("writes a rejected row with its reason for the referrer's own mailbox", async () => {
    await attachReferral({ ...input, email: "Riley+again@example.com" });
    const params = insert()!.params;
    expect(params[4]).toBe("rejected");
    expect(params[7]).toBe("same_email");
    expect(params[5]).toBe(false);
  });

  it("writes a disposable sign-up as rejected and still lets the account be", async () => {
    await attachReferral({ ...input, email: "x@mailinator.com" });
    expect(insert()!.params[7]).toBe("disposable_email");
  });

  it("writes nothing without a code, with the program off, or for an inactive code", async () => {
    await attachReferral({ ...input, code: null });
    programOn = false;
    await attachReferral(input);
    programOn = true;
    owner = null;
    await attachReferral(input);
    expect(insert()).toBeUndefined();
  });

  it("writes nothing when the code's owner no longer passes canJoin", async () => {
    owner = { ...owner, disabled_at: new Date() };
    await attachReferral(input);
    owner = { ...owner, disabled_at: null, role: "admin" };
    await attachReferral(input);
    expect(insert()).toBeUndefined();
  });

  it("looks the code up as live only", async () => {
    await attachReferral(input);
    const lookup = queries.find((q) =>
      q.sql.includes("FROM referral_codes rc"),
    )!;
    expect(lookup.sql).toMatch(
      /rc\.disabled_at IS NULL AND rc\.left_at IS NULL/,
    );
  });

  it("never throws: a failure is logged and the sign-up goes on", async () => {
    insertThrows = true;
    await expect(attachReferral(input)).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    expect(String(errors.mock.calls[0][0])).toContain("[referrals]");
  });
});
