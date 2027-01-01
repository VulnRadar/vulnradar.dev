// @vitest-environment jsdom
/**
 * The shared-reports refresh (ledger 6k10, 6k18): the summary is a StatSummary
 * and not four big coloured numbers, the status filter is a dot and not a
 * shield, the row menu is the shared ActionMenu with every action it had, and
 * the loading picture has the loaded page's sections.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { SharesStats } from "@/components/shares/shares-stats";
import type { Share } from "@/components/shares/shares-types";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function share(id: number): Share {
  return {
    id,
    url: `https://site-${id}.example.test`,
    scannedAt: "2026-12-01T00:00:00.000Z",
    token: "t".repeat(64),
    expiresAt: null,
    publiclyListed: false,
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    siteGrade: "B" as const,
    findings: [],
    findingsCount: 0,
  };
}

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

describe("the summary", () => {
  it("is a StatSummary: the total as text, a bar and a dot legend", () => {
    const { container } = render(
      <SharesStats shares={[share(1), share(2), share(3)]} />,
    );
    expect(screen.getByRole("group", { name: /by verdict/i })).toBeTruthy();
    expect(container.textContent).toContain("3");
    expect(container.textContent).toContain("links live");
    for (const part of ["clean", "have warnings", "exploitable"]) {
      expect(container.querySelector(`li[data-part]`)).toBeTruthy();
      expect(container.textContent).toContain(part);
    }
    expect(container.querySelectorAll("li[data-part]")).toHaveLength(3);
    expect(container.querySelector("[aria-hidden].rounded-full")).toBeTruthy();
  });

  it("singular for one link", () => {
    const { container } = render(<SharesStats shares={[share(1)]} />);
    expect(container.textContent).toContain("link live");
    expect(container.textContent).not.toContain("links live");
  });

  it("does not use StatCards and carries no coloured big number", () => {
    const src = read("components/shares/shares-stats.tsx");
    expect(src).toContain("StatSummary");
    expect(src).not.toContain("StatCards");
    expect(src).not.toMatch(/text-(?:lg|xl|2xl)[^"]*text-\[hsl/);
  });
});

describe("the filters", () => {
  const src = read("components/shares/shares-filters.tsx");

  it("marks the status filter with a status dot, not a shield", () => {
    expect(src).toContain("CircleDot");
    expect(src).not.toMatch(/Shield/);
  });

  it("keeps the three verdicts and the three sorts", () => {
    // The words are catalog keys; each one has to exist in English.
    for (const key of [
      "statusAny",
      "statusSafe",
      "statusCaution",
      "statusUnsafe",
      "sortNewest",
      "sortOldest",
      "sortExpiring",
    ]) {
      expect(src).toContain(`"${key}"`);
      expect(CATALOG.en.shares).toHaveProperty(key);
    }
    expect(CATALOG.en.shares.statusCaution).toBe("Have warnings");
    expect(CATALOG.en.shares.sortExpiring).toBe("Expiring soonest");
  });
});

describe("no shield anywhere on the shared reports surface", () => {
  it.each([
    "components/shares/shares-types.ts",
    "components/shares/shares-row.tsx",
    "components/shares/shares-filters.tsx",
    "app/shares/page.tsx",
  ])("%s", (file) => {
    expect(read(file)).not.toMatch(/Shield[A-Z]\w*|\bShield\b/);
  });
});

describe("the row menu", () => {
  const src = read("components/shares/shares-row.tsx");

  it("is the shared ActionMenu, not a hand-rolled dropdown", () => {
    expect(src).toContain("ActionMenu");
    expect(src).not.toContain("DropdownMenu");
  });

  it("keeps Share, View report, List or Unlist, and Revoke", () => {
    for (const key of ["share", "view", "list", "revoke"]) {
      expect(src).toContain(`key: "${key}"`);
    }
    expect(src).toContain('t("rowList")');
    expect(src).toContain('t("rowUnlist")');
    expect(src).toContain('t("rowRevoke")');
    expect(CATALOG.en.shares.rowList).toBe("List publicly");
    expect(CATALOG.en.shares.rowUnlist).toBe("Unlist");
    expect(CATALOG.en.shares.rowRevoke).toBe("Revoke link");
  });

  it("marks Revoke as the dangerous row", () => {
    expect(src).toMatch(/key: "revoke"[\s\S]*danger: true/);
  });

  it("shows the grade the scan carries, and a dash when it has none", () => {
    expect(src).toContain('share.siteGrade ?? "–"');
  });
});

describe("the page", () => {
  const src = read("app/shares/page.tsx");

  it("revokes through useConfirm, with the one dangerous confirm label", () => {
    expect(src).toContain("useConfirm");
    expect(src).not.toContain("ConfirmDialog");
    expect(src).toMatch(/confirmLabel: t\("revokeConfirm"\),\s*danger: true/);
  });

  it("puts the long explanation behind an InfoHint beside the heading", () => {
    expect(src).toMatch(/<InfoHint label=\{t\("hintLabel"\)\}/);
    expect(CATALOG.en.shares.hintLabel).toBe("About shared reports");
    const h1 = src.slice(src.indexOf("<h1"), src.indexOf("</h1>"));
    expect(h1).not.toContain("InfoHint");
  });

  it("makes the page's one action a full-width 44px target on a phone", () => {
    expect(src).toContain("data-primary-action");
    expect(src).toContain("max-sm:h-11 max-sm:w-full");
  });
});

describe("the loading picture", () => {
  const skeleton = read("components/shares/shares-skeleton.tsx");

  it("is built from the skeleton primitives, in an aria-busy region", () => {
    expect(skeleton).toContain('from "@/components/shared/skeleton"');
    expect(skeleton).toContain("SkeletonRegion");
    expect(skeleton).not.toContain("@/components/ui/skeleton");
  });

  it.each([
    ["summary", "components/shares/shares-stats.tsx"],
    ["filters", "app/shares/page.tsx"],
    ["table", "components/shares/shares-table.tsx"],
  ])(
    "has the %s section the loaded page has, in the same order",
    (name, loadedFile) => {
      expect(skeleton).toContain(`data-skeleton-section="${name}"`);
      expect(read(loadedFile)).toContain(`data-skeleton-section="${name}"`);
    },
  );

  it("lists the sections in the same order as the data skeleton draws them", () => {
    const order = [...skeleton.matchAll(/data-skeleton-section="(\w+)"/g)].map(
      (m) => m[1],
    );
    expect(order).toEqual(["summary", "filters", "table"]);
  });
});
