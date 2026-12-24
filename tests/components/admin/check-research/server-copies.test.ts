/**
 * Two values the panel repeats from the server because it cannot import the
 * code that holds them. These keep each copy equal to its source.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

import { MODEL_SKIP_PREFIX as PANEL_PREFIX } from "@/components/admin/features/check-research/format";
import { toAdvisory } from "@/components/admin/features/check-research/wire";
import { advisorySeverity } from "@/lib/check-research/advisory";
import { MODEL_SKIP_PREFIX } from "@/lib/check-research/run";
import { wireAdvisory, advisory } from "./_fixtures";

describe("copies of server values in the panel", () => {
  it("reads a model skip by the prefix the run writes", () => {
    expect(PANEL_PREFIX).toBe(MODEL_SKIP_PREFIX);
  });

  it("gives an advisory the severity the server gives it", () => {
    const cvss = [null, 2.1, 5.0, 7.5, 9.8].map((score) =>
      score === null
        ? null
        : { version: "3.1" as const, vector: "CVSS:3.1/AV:N", score },
    );
    for (const c of cvss) {
      for (const dbSeverity of [null, "low", "medium", "high", "critical"]) {
        for (const kevDate of [null, "2025-01-01"]) {
          const raw = {
            ...wireAdvisory(advisory()),
            cvss: c,
            dbSeverity,
            kevDate,
          };
          expect(toAdvisory(raw as never).severity, JSON.stringify(raw)).toBe(
            advisorySeverity({
              cvss: c,
              dbSeverity: dbSeverity as never,
              kev: kevDate !== null,
            } as never),
          );
        }
      }
    }
  });
});
