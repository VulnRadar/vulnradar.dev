import { describe, it, expect } from "vitest";
import { listViewState } from "@/components/admin/shared/list-state";

describe("listViewState", () => {
  it("is loading while the first request is out and nothing is on screen", () => {
    expect(listViewState({ loading: true, error: null, count: 0 })).toBe(
      "loading",
    );
  });

  it("is an error whenever a failure is recorded, and never empty", () => {
    expect(listViewState({ loading: false, error: "boom", count: 0 })).toBe(
      "error",
    );
    expect(listViewState({ loading: false, error: "boom", count: 3 })).toBe(
      "error",
    );
  });

  it("is empty only for a list that genuinely has nothing and no error", () => {
    expect(listViewState({ loading: false, error: null, count: 0 })).toBe(
      "empty",
    );
    expect(listViewState({ loading: false, error: undefined, count: 0 })).toBe(
      "empty",
    );
  });

  it("keeps showing rows while a refetch is out", () => {
    expect(listViewState({ loading: true, error: null, count: 4 })).toBe(
      "rows",
    );
  });
});
