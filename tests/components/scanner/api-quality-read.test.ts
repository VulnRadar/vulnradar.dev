/**
 * readApiQuality takes its statuses, grades and grading floor from the grader
 * (lib/scanner/api-quality/grade.ts) rather than from copies of its own, so a
 * change to the grader cannot leave the result hiding grades it wrote.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scanner/api-quality/grade", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/api-quality/grade")>()),
  MIN_CHECKED_ITEMS: 3,
}));

const { readApiQuality } = await import("@/components/scanner/api-quality");

const item = (id: string) => ({ id, title: id, status: "pass", evidence: [] });

describe("readApiQuality", () => {
  it("shows a stored grade at the grader's own floor", () => {
    const report = readApiQuality({
      apiQuality: {
        grade: "A",
        score: 100,
        version: 1,
        items: ["a", "b", "c"].map(item),
      },
    });
    expect(report?.checked).toBe(3);
    expect(report?.grade).toBe("A");
  });

  it("reads every status the grader writes", () => {
    const report = readApiQuality({
      apiQuality: {
        grade: null,
        version: 1,
        items: ["pass", "warn", "fail", "not_checked", "not_applicable"].map(
          (status) => ({ ...item(status), status }),
        ),
      },
    });
    expect(report?.items.map((i) => i.state)).toEqual([
      "pass",
      "warn",
      "fail",
      "not_checked",
      "not_applicable",
    ]);
  });
});
