import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

import { editProblem } from "@/components/admin/features/check-research/edit-check-dialog";
import { checkEditSchema, editCheck } from "@/lib/check-research/admin";
import { FIELD_LIMITS, MAX_FIX_STEPS } from "@/lib/check-research/limits";

const ok = {
  title: "A title",
  description: "A description.",
  riskImpact: "A risk.",
  explanation: "An explanation.",
  fixSteps: ["Update it."],
  severity: "high" as const,
  references: [],
};

describe("the Edit dialog holds an edit to the limits the edit route holds", () => {
  it("accepts every field at its limit", () => {
    expect(
      editProblem({
        ...ok,
        title: "t".repeat(FIELD_LIMITS.title),
        description: "d".repeat(FIELD_LIMITS.description),
        riskImpact: "r".repeat(FIELD_LIMITS.riskImpact),
        explanation: "e".repeat(FIELD_LIMITS.explanation),
        fixSteps: Array(MAX_FIX_STEPS).fill("s".repeat(FIELD_LIMITS.fixStep)),
      }),
    ).toBeNull();
  });

  it("refuses one character over each limit", () => {
    expect(
      editProblem({ ...ok, title: "t".repeat(FIELD_LIMITS.title + 1) }),
    ).toMatch(/title/i);
    expect(
      editProblem({
        ...ok,
        description: "d".repeat(FIELD_LIMITS.description + 1),
      }),
    ).toMatch(/description/i);
    expect(
      editProblem({
        ...ok,
        riskImpact: "r".repeat(FIELD_LIMITS.riskImpact + 1),
      }),
    ).toMatch(/risk/i);
    expect(
      editProblem({
        ...ok,
        explanation: "e".repeat(FIELD_LIMITS.explanation + 1),
      }),
    ).toMatch(/explanation/i);
    expect(
      editProblem({
        ...ok,
        fixSteps: ["s".repeat(FIELD_LIMITS.fixStep + 1)],
      }),
    ).toMatch(/fix step/i);
    expect(
      editProblem({ ...ok, fixSteps: Array(MAX_FIX_STEPS + 1).fill("Step.") }),
    ).toMatch(/fix steps/i);
  });

  it("pins the limits the route's schema takes", () => {
    expect(FIELD_LIMITS.title).toBe(90);
    expect(MAX_FIX_STEPS).toBe(5);
    expect(
      checkEditSchema.safeParse({ fixSteps: Array(MAX_FIX_STEPS).fill("x") })
        .success,
    ).toBe(true);
    expect(
      checkEditSchema.safeParse({
        fixSteps: Array(MAX_FIX_STEPS + 1).fill("x"),
      }).success,
    ).toBe(false);
  });
});
