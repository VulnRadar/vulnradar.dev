/**
 * The report the API quality result suite seeds is one the pass could write:
 * every id is a real item, each once, and the stored grade and score are what
 * the grader gives those statuses.
 */
import { describe, expect, it } from "vitest";
import { API_QUALITY } from "./lib/api-quality-report.mjs";
import {
  API_QUALITY_WEIGHTS,
  gradeApiQuality,
  type ApiQualityItemId,
  type ApiQualityStatus,
} from "@/lib/scanner/api-quality/grade";

const items = API_QUALITY.items as {
  id: ApiQualityItemId;
  status: ApiQualityStatus;
}[];

describe("the seeded API quality report", () => {
  it("names every real item once", () => {
    expect(items.map((i) => i.id).sort()).toEqual(
      Object.keys(API_QUALITY_WEIGHTS).sort(),
    );
  });

  it("stores the grade and score the grader gives it", () => {
    const { grade, score } = gradeApiQuality(items);
    expect({ grade: API_QUALITY.grade, score: API_QUALITY.score }).toEqual({
      grade,
      score,
    });
  });
});
