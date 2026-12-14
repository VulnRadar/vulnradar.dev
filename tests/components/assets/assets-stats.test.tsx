// @vitest-environment jsdom
/**
 * Assets (ledger 6k19): Clean, Caution and Exploitable partition the hosts, so
 * they are a StatSummary and not three numbers.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { AssetsStats } from "@/components/assets/assets-stats";
import type { AssetRow } from "@/components/assets/assets-types";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

function asset(host: string, safetyRating: AssetRow["safetyRating"]): AssetRow {
  return {
    host,
    scanCount: 1,
    latestScanId: 1,
    latestUrl: `https://${host}`,
    latestScannedAt: "2026-12-01T00:00:00.000Z",
    findingsCount: 0,
    summary: {},
    safetyRating,
    isPublic: true,
  };
}

describe("AssetsStats", () => {
  it("shows the total as text, a bar and the three parts", () => {
    const { container } = render(
      <AssetsStats
        assets={[
          asset("a.test", "safe"),
          asset("b.test", "safe"),
          asset("c.test", "caution"),
          asset("d.test", "unsafe"),
        ]}
      />,
    );
    expect(container.textContent).toContain("4");
    expect(container.textContent).toContain("hosts");
    const parts = [...container.querySelectorAll("li[data-part]")];
    expect(parts.map((p) => p.getAttribute("data-part"))).toEqual([
      "clean",
      "caution",
      "exploitable",
    ]);
    expect(parts.map((p) => p.querySelector("b")?.textContent)).toEqual([
      "2",
      "1",
      "1",
    ]);
  });

  it("renders nothing for an account with no hosts", () => {
    const { container } = render(<AssetsStats assets={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("is the shared StatSummary, with no StatCards and no coloured big number", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../../components/assets/assets-stats.tsx"),
      "utf8",
    );
    expect(src).toContain("StatSummary");
    expect(src).not.toContain("StatCards");
    expect(src).not.toMatch(/text-(?:lg|xl|2xl)/);
  });
});
