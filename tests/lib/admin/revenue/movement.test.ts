import { describe, it, expect, vi } from "vitest";
import fixture from "@/tests/fixtures/billing/revenue-movement.json";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const { computeMovement } = await import("@/lib/admin/revenue/movement");

const sums = {
  newCents: fixture.expected.newCents,
  expansionCents: fixture.expected.expansionCents,
  contractionCents: fixture.expected.contractionCents,
  churnCents: fixture.expected.churnCents,
};

function identityHolds(m: ReturnType<typeof computeMovement>) {
  return (
    m.startCents +
      m.newCents +
      m.expansionCents -
      m.contractionCents -
      m.churnCents +
      m.unattributedCents ===
    m.endCents
  );
}

describe("computeMovement", () => {
  it("explains every cent when the ledger saw every change (F3)", () => {
    const m = computeMovement(5000, 6200, sums);
    expect(m).toEqual(fixture.expected);
    expect(identityHolds(m)).toBe(true);
  });

  it("shows a change with no event as unattributed instead of hiding it (F3b)", () => {
    const m = computeMovement(5000, fixture.variantB.endCents, sums);
    expect(m.unattributedCents).toBe(fixture.variantB.unattributedCents);
    expect(identityHolds(m)).toBe(true);
  });

  it("can be negative, when MRR fell with no event", () => {
    const m = computeMovement(5000, 5800, sums);
    expect(m.unattributedCents).toBe(-400);
    expect(identityHolds(m)).toBe(true);
  });
});
