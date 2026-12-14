import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { PoolClient } from "pg";
import {
  referralHash,
  setHold,
  transition,
  type ReferralMove,
} from "@/lib/referrals/ledger";
import {
  REFERRAL_STATES,
  canTransition,
  type ReferralState,
} from "@/lib/referrals/states";

/**
 * The SQL itself (the row lock, the UNIQUE that stops a replay) is proven in
 * tests/integration/referral-ledger.test.ts. Here: which statements run, in
 * which order, and what each refusal leaves untouched.
 */

type Row = { state: ReferralState; on_hold?: boolean } | null;

function fakeClient(
  row: Row,
  opts: { seen?: boolean; conflict?: boolean } = {},
) {
  const query = vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.startsWith("SELECT state")) {
      return { rows: row ? [{ on_hold: false, ...row }] : [] };
    }
    if (sql.startsWith("SELECT 1 FROM referral_events")) {
      return { rows: opts.seen ? [{}] : [] };
    }
    if (sql.includes("INSERT INTO referral_events")) {
      return { rows: opts.conflict ? [] : [{ id: 1 }] };
    }
    return { rows: [] };
  });
  return { client: { query } as unknown as PoolClient, query };
}

const sqls = (query: ReturnType<typeof fakeClient>["query"]) =>
  query.mock.calls.map(([sql]) => sql.trim());
const wrote = (query: ReturnType<typeof fakeClient>["query"]) =>
  sqls(query).some((s) => /^(UPDATE|INSERT)/.test(s));

const SYSTEM = { kind: "system" } as const;

describe("transition", () => {
  it.each(
    REFERRAL_STATES.flatMap((from) =>
      REFERRAL_STATES.map((to) => [from, to] as const),
    ),
  )("%s to %s", async (from, to) => {
    const { client, query } = fakeClient({ state: from });
    const result = await transition(client, 5, { from, to, actor: SYSTEM });
    if (canTransition(from, to)) {
      expect(result).toBe("moved");
      expect(wrote(query)).toBe(true);
    } else {
      expect(result).toBe("illegal");
      expect(query).not.toHaveBeenCalled();
    }
  });

  it("locks the row, writes the event, then moves the state", async () => {
    const { client, query } = fakeClient({ state: "pending_payout" });
    await transition(client, 5, {
      from: "pending_payout",
      to: "paid",
      actor: { kind: "stripe" },
      stripeEventId: "evt_1",
      amountCents: 500,
    });
    const run = sqls(query);
    expect(run[0]).toBe("SELECT state FROM referrals WHERE id = $1 FOR UPDATE");
    expect(run[1]).toMatch(/^SELECT 1 FROM referral_events/);
    expect(run[2]).toMatch(/^INSERT INTO referral_events/);
    expect(run[2]).toMatch(
      /ON CONFLICT \(stripe_event_id, referral_id\) DO NOTHING/,
    );
    expect(run[3]).toMatch(/^UPDATE referrals/);
    expect(query.mock.calls[2][1]).toEqual([
      5,
      "pending_payout",
      "paid",
      "stripe",
      null,
      "evt_1",
      null,
      500,
    ]);
    expect(query.mock.calls[3][1]).toEqual([5, "paid", null]);
  });

  it("records the staff member who moved it, and the reason", async () => {
    const { client, query } = fakeClient({ state: "converted" });
    const move: ReferralMove = {
      from: "converted",
      to: "rejected",
      actor: { kind: "staff", userId: 9 },
      reason: "staff_rejected",
    };
    expect(await transition(client, 5, move)).toBe("moved");
    const insert = query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO referral_events"),
    )!;
    expect(insert[1]).toEqual([
      5,
      "converted",
      "rejected",
      "staff",
      9,
      null,
      "staff_rejected",
      null,
    ]);
  });

  it("answers duplicate for a Stripe event this referral already took, and writes nothing", async () => {
    // Already moved by the first delivery, so the row is past `from`: the
    // replay must still read as a replay, not as a stale race.
    const { client, query } = fakeClient({ state: "paid" }, { seen: true });
    const result = await transition(client, 5, {
      from: "pending_payout",
      to: "paid",
      actor: { kind: "stripe" },
      stripeEventId: "evt_1",
    });
    expect(result).toBe("duplicate");
    expect(wrote(query)).toBe(false);
  });

  it("answers duplicate and leaves the state alone when the UNIQUE refuses the event", async () => {
    const { client, query } = fakeClient(
      { state: "pending_payout" },
      { conflict: true },
    );
    const result = await transition(client, 5, {
      from: "pending_payout",
      to: "reversed",
      actor: { kind: "stripe" },
      stripeEventId: "evt_2",
    });
    expect(result).toBe("duplicate");
    expect(sqls(query).some((s) => s.startsWith("UPDATE"))).toBe(false);
  });

  it("answers stale when another writer moved the row first", async () => {
    const { client, query } = fakeClient({ state: "paid" });
    const result = await transition(client, 5, {
      from: "pending_payout",
      to: "reversed",
      actor: { kind: "stripe" },
    });
    expect(result).toBe("stale");
    expect(wrote(query)).toBe(false);
  });

  it("answers missing for an id that is not there", async () => {
    const { client, query } = fakeClient(null);
    expect(
      await transition(client, 5, {
        from: "signed_up",
        to: "converted",
        actor: SYSTEM,
      }),
    ).toBe("missing");
    expect(wrote(query)).toBe(false);
  });
});

describe("setHold", () => {
  it("puts a pending reward on hold and records an event that keeps the state", async () => {
    const { client, query } = fakeClient({ state: "pending_payout" });
    expect(await setHold(client, 5, true, "same_network", SYSTEM)).toBe(
      "moved",
    );
    const run = query.mock.calls.map(([sql, params]) => [sql.trim(), params]);
    expect(run[0][0]).toMatch(/FOR UPDATE$/);
    expect(run[1][0]).toMatch(/^UPDATE referrals/);
    expect(run[1][1]).toEqual([5, true, "same_network"]);
    expect(run[2][0]).toMatch(/VALUES \(\$1, \$2, \$2, \$3, \$4, \$5\)/);
    expect(run[2][1]).toEqual([
      5,
      "pending_payout",
      "system",
      null,
      "same_network",
    ]);
  });

  it("releases a hold for the staff member who reviewed it", async () => {
    const { client, query } = fakeClient({ state: "converted", on_hold: true });
    expect(
      await setHold(client, 5, false, "hold_released", {
        kind: "staff",
        userId: 3,
      }),
    ).toBe("moved");
    expect(query.mock.calls[2][1]).toEqual([
      5,
      "converted",
      "staff",
      3,
      "hold_released",
    ]);
  });

  it("does nothing when the flag already says so", async () => {
    const { client, query } = fakeClient({ state: "converted", on_hold: true });
    expect(await setHold(client, 5, true, "staff_hold", SYSTEM)).toBe(
      "unchanged",
    );
    expect(wrote(query)).toBe(false);
  });

  it.each(["paid", "reversed", "rejected"] as const)(
    "refuses to hold a %s referral, which can no longer be paid",
    async (state) => {
      const { client, query } = fakeClient({ state });
      expect(await setHold(client, 5, true, "staff_hold", SYSTEM)).toBe(
        "illegal",
      );
      expect(wrote(query)).toBe(false);
    },
  );

  it("answers missing for an id that is not there", async () => {
    const { client } = fakeClient(null);
    expect(await setHold(client, 5, true, "staff_hold", SYSTEM)).toBe(
      "missing",
    );
  });
});

describe("referralHash", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.AUTH_SECRET;
    delete process.env.API_KEY_ENCRYPTION_KEY;
  });
  afterEach(() => {
    process.env.AUTH_SECRET = saved.AUTH_SECRET;
    process.env.API_KEY_ENCRYPTION_KEY = saved.API_KEY_ENCRYPTION_KEY;
    if (saved.AUTH_SECRET === undefined) delete process.env.AUTH_SECRET;
    if (saved.API_KEY_ENCRYPTION_KEY === undefined)
      delete process.env.API_KEY_ENCRYPTION_KEY;
  });

  it("is a stable 64-character digest that depends on the server secret", () => {
    process.env.AUTH_SECRET = "first-secret";
    const a = referralHash("someone@example.com");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(referralHash("someone@example.com")).toBe(a);
    expect(referralHash("other@example.com")).not.toBe(a);
    process.env.AUTH_SECRET = "second-secret";
    expect(referralHash("someone@example.com")).not.toBe(a);
  });

  it("refuses to store an unkeyed digest of an address", () => {
    expect(() => referralHash("someone@example.com")).toThrow(/AUTH_SECRET/);
  });
});
