import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
const invalidate = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));
vi.mock("@/lib/check-research/loader", () => ({
  invalidateInstanceChecksCache: () => invalidate(),
}));

const {
  ADVISORY_STATES,
  INSTANCE_CHECK_PROPOSALS,
  INSTANCE_CHECK_STATUSES,
  TRANSITIONS,
  canTransition,
  transition,
} = await import("@/lib/check-research/store");
const schema = await import("@/lib/database/schema/08-check-research.mjs");

beforeEach(() => {
  mockQuery.mockReset();
  invalidate.mockReset();
});

describe("the value lists", () => {
  it("match the CHECKs in the boot schema", () => {
    expect([...INSTANCE_CHECK_STATUSES]).toEqual([
      ...schema.INSTANCE_CHECK_STATUS_VALUES,
    ]);
    expect([...INSTANCE_CHECK_PROPOSALS]).toEqual([
      ...schema.INSTANCE_CHECK_PROPOSAL_VALUES,
    ]);
    expect([...ADVISORY_STATES]).toEqual([...schema.ADVISORY_STATE_VALUES]);
  });
});

describe("the transition table", () => {
  const moves = Object.entries(TRANSITIONS).flatMap(([from, tos]) =>
    Object.entries(tos).map(([to, who]) => `${from} -> ${to} (${who})`),
  );

  it("allows exactly the moves the lifecycle names", () => {
    expect(moves.sort()).toEqual(
      [
        "draft -> approved (staff)",
        "draft -> rejected (staff)",
        "draft -> needs_review (system)",
        "approved -> enabled (staff)",
        "approved -> rejected (staff)",
        "approved -> superseded (system)",
        "approved -> needs_review (system)",
        "enabled -> disabled (staff)",
        "enabled -> superseded (system)",
        "enabled -> needs_review (system)",
        "disabled -> enabled (staff)",
        "disabled -> superseded (system)",
        "disabled -> needs_review (system)",
        "needs_review -> draft (staff)",
      ].sort(),
    );
  });

  it("keeps superseded and needs_review to the system, and everything else to staff", () => {
    expect(canTransition("enabled", "superseded", "staff")).toBe(false);
    expect(canTransition("enabled", "needs_review", "staff")).toBe(false);
    expect(canTransition("draft", "approved", "system")).toBe(false);
    expect(canTransition("approved", "enabled", "system")).toBe(false);
  });

  it("never enables a draft without approval, or brings back a rejected or superseded row", () => {
    expect(canTransition("draft", "enabled", "staff")).toBe(false);
    for (const to of INSTANCE_CHECK_STATUSES) {
      expect(canTransition("rejected", to, "staff")).toBe(false);
      expect(canTransition("superseded", to, "staff")).toBe(false);
      expect(canTransition("superseded", to, "system")).toBe(false);
    }
  });
});

describe("transition", () => {
  const staff = { kind: "staff", userId: 7 } as const;

  it("refuses a move outside the table without touching the database", async () => {
    const result = await transition(1, "draft", "enabled", staff);
    expect(result).toEqual({ ok: false, reason: "not_allowed" });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("updates only where the status is still the one the caller saw, and returns both sides", async () => {
    const before = { id: 1, status: "approved" };
    const after = { id: 1, status: "enabled", enabled_by: 7 };
    mockQuery.mockResolvedValueOnce({ rows: [{ before, after }] });

    const result = await transition(1, "approved", "enabled", staff);

    expect(result).toEqual({ ok: true, before, after });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/WHERE id = \$1 AND status = \$2 FOR UPDATE/);
    expect(sql).toMatch(/t\.gate_hash = t\.definition_hash/);
    expect(params.slice(0, 4)).toEqual([1, "approved", "enabled", 7]);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("says stale when another admin moved the row first", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ status: "enabled" }] });
    const result = await transition(1, "approved", "enabled", staff);
    expect(result).toEqual({ ok: false, reason: "stale" });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("says gate when the row is where the caller saw it but the gate does not match", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ status: "approved" }] });
    const result = await transition(1, "approved", "enabled", staff);
    expect(result).toEqual({ ok: false, reason: "gate" });
  });

  it("says not_found for a row deleted meanwhile", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await transition(1, "approved", "enabled", staff);
    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  it("runs on the executor it is given, so the boot pass keeps it in its transaction", async () => {
    const client = { query: vi.fn().mockResolvedValue({ rows: [{}] }) };
    await transition(
      1,
      "enabled",
      "superseded",
      { kind: "system" },
      { supersededBy: "nginx-cve", supersededIn: "4.0.0", notice: "n" },
      client as never,
    );
    expect(mockQuery).not.toHaveBeenCalled();
    const params = client.query.mock.calls[0][1];
    expect(params).toEqual([
      1,
      "enabled",
      "superseded",
      null,
      true,
      "n",
      "nginx-cve",
      "4.0.0",
    ]);
  });
});
