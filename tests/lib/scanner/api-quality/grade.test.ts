import { describe, expect, it } from "vitest";
import {
  API_QUALITY_WEIGHTS,
  GRADE_CAPPING_ITEMS,
  MIN_CHECKED_ITEMS,
  NOT_ENOUGH_TO_GRADE,
  gradeApiQuality,
  type ApiQualityItemId,
  type ApiQualityStatus,
} from "@/lib/scanner/api-quality/grade";
import { API_QUALITY_ITEMS } from "@/lib/scanner/api-quality/items";

const ids = Object.keys(API_QUALITY_WEIGHTS) as ApiQualityItemId[];

const all = (
  status: ApiQualityStatus,
  overrides: Partial<Record<ApiQualityItemId, ApiQualityStatus>> = {},
) => ids.map((id) => ({ id, status: overrides[id] ?? status }));

describe("the API quality grade", () => {
  it("weighs exactly the fourteen items the report declares", () => {
    expect(ids).toHaveLength(14);
    expect(API_QUALITY_ITEMS.map((i) => i.id).sort()).toEqual([...ids].sort());
    for (const id of GRADE_CAPPING_ITEMS) expect(ids).toContain(id);
  });

  it("is A when everything passes and F when everything fails", () => {
    expect(gradeApiQuality(all("pass"))).toEqual({ grade: "A", score: 100 });
    expect(gradeApiQuality(all("fail"))).toMatchObject({
      grade: "F",
      score: 0,
    });
  });

  it("counts a warning as half", () => {
    expect(gradeApiQuality(all("warn"))).toEqual({ grade: "F", score: 50 });
  });

  it("leaves not_checked and not_applicable items out of the denominator", () => {
    const report = all("not_checked", {
      "api-quality-authentication": "pass",
      "api-quality-https": "pass",
      "api-quality-cors": "pass",
      "api-quality-status-codes": "pass",
      "api-quality-versioning": "pass",
      "api-quality-graphql-depth": "not_applicable",
    });
    expect(gradeApiQuality(report)).toEqual({ grade: "A", score: 100 });
  });

  it("gives no grade with fewer than five checked items", () => {
    expect(MIN_CHECKED_ITEMS).toBe(5);
    const four = all("not_checked", {
      "api-quality-authentication": "pass",
      "api-quality-https": "pass",
      "api-quality-cors": "pass",
      "api-quality-versioning": "pass",
    });
    expect(gradeApiQuality(four)).toEqual({
      grade: null,
      score: null,
      note: NOT_ENOUGH_TO_GRADE,
    });
  });

  it.each(GRADE_CAPPING_ITEMS)("caps the grade at C when %s fails", (id) => {
    const outcome = gradeApiQuality(all("pass", { [id]: "fail" }));
    expect(outcome.score).toBeGreaterThanOrEqual(80);
    expect(outcome.grade).toBe("C");
    expect(outcome.note).toContain(id);
  });

  it("does not raise a grade that is already below the cap", () => {
    const outcome = gradeApiQuality(
      all("fail", { "api-quality-versioning": "pass" }),
    );
    expect(outcome.grade).toBe("F");
    expect(outcome.note).toBeUndefined();
  });

  it("does not cap on a fail outside the capping items", () => {
    expect(
      gradeApiQuality(all("pass", { "api-quality-pagination": "fail" })).grade,
    ).toBe("A");
  });
});
