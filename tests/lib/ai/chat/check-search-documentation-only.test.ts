/**
 * A write-up no scan reports is left out of a topic search and found by its
 * exact id. Every entry that carried documentationOnly has since been retired
 * with a redirect, so no real entry exercises the rule: this marks one real
 * check as documentation only and runs the rule against it.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/scanner/check-emission", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/lib/scanner/check-emission")>();
  return {
    ...real,
    getCheckEmission: (id: string) =>
      id === "x-frame-options-allowall"
        ? { emitted: false, emittedAs: [], documentationOnly: true }
        : real.getCheckEmission(id),
  };
});

const { findChecks } = await import("@/lib/ai/chat/check-search");

describe("findChecks and documentation-only write-ups", () => {
  const id = "x-frame-options-allowall";

  it("leaves one out of a topic search", () => {
    expect(findChecks({ query: id.replace(/-/g, " ") }, 15)).not.toContainEqual(
      expect.objectContaining({ id }),
    );
  });

  it("finds it when the query names the id", () => {
    expect(findChecks({ query: id }, 15)[0]?.id).toBe(id);
  });
});
