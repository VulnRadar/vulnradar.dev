/**
 * The layout gate lets an element marked data-skeleton-varies differ in
 * height. These prove that allowance hides nothing else: only the marked
 * element may grow, and only what is below it moves, by exactly that much.
 */
import { describe, expect, it } from "vitest";
import { countByFile } from "../repo/_source-files";
import { compareSkeleton } from "./lib/skeleton-compare.mjs";

const ROW = 40;
const LEAD = 50;

function box(top: number, height: number, left = 0, width = 300) {
  return { top, height, left, width };
}

/** A page: a banner, a list of `rows`, the panel beside it, a footer. */
function page({
  rows = 3,
  rowHeight = ROW,
  wraps = false,
  marked = true,
  footer = 0,
  aside = 0,
  banner = 0,
} = {}) {
  const heights = Array.from({ length: rows }, (_, i) =>
    i === 0 ? rowHeight : ROW,
  );
  const tall = heights.reduce((a, b) => a + b, 0);
  let top = 100 + LEAD;
  const drawn = heights.map((h) => {
    const row = { ...box(top, h), wraps: h !== ROW && wraps };
    top += h;
    return row;
  });
  return {
    sections: {
      banner: box(banner, 80),
      list: box(100, LEAD + tall + 10),
      aside: box(100 + aside, 200, 320),
      footer: box(100 + LEAD + tall + 30 + footer, 60),
    },
    marks: marked
      ? [
          {
            ...box(100 + LEAD, tall),
            kind: "rows",
            section: "list",
            inside: ["list"],
            nested: false,
            scrolls: false,
            lines: 1,
            lineHeight: 20,
            rows: drawn,
          },
        ]
      : [],
  };
}

/** One section holding one marked paragraph of `lines` lines. */
function prose(lines: number, height = lines * 20) {
  return {
    sections: { note: box(0, height + 20), below: box(height + 40, 30) },
    marks: [
      {
        ...box(10, height),
        kind: "text",
        section: "note",
        inside: ["note"],
        nested: false,
        scrolls: false,
        lines,
        lineHeight: 20,
        rows: [],
      },
    ],
  };
}

describe("a skeleton against its page", () => {
  it("passes when nothing moved, marked or not", () => {
    expect(compareSkeleton(page(), page())).toEqual([]);
    expect(
      compareSkeleton(page({ marked: false }), page({ marked: false })),
    ).toEqual([]);
  });

  it("passes when a marked list has more or fewer rows", () => {
    expect(compareSkeleton(page(), page({ rows: 7 }))).toEqual([]);
    expect(compareSkeleton(page(), page({ rows: 1 }))).toEqual([]);
  });

  it("fails on the same growth without a marker", () => {
    expect(
      compareSkeleton(
        page({ marked: false }),
        page({ rows: 7, marked: false }),
      ),
    ).toEqual([
      '"list" moved 0.0px and changed height by 160.0px',
      '"footer" moved 160.0px and changed height by 0.0px',
    ]);
  });

  it.each([5, -5])(
    "fails when content below moves by the difference and %ipx",
    (footer) => {
      expect(
        compareSkeleton(page(), page({ rows: 7, footer })).join(),
      ).toContain('"footer" moved');
    },
  );

  it("fails when what is below did not move though the list grew", () => {
    expect(
      compareSkeleton(page(), page({ rows: 7, footer: -160 })).join(),
    ).toContain('"footer" moved 0.0px');
  });

  it("fails when a sibling beside the list or above it moves", () => {
    expect(
      compareSkeleton(page(), page({ rows: 7, aside: 160 })).join(),
    ).toContain('"aside" moved');
    expect(
      compareSkeleton(page(), page({ rows: 7, banner: 5 })).join(),
    ).toContain('"banner" moved');
  });

  it("fails when the section grows by more than the rows in it", () => {
    const loaded = page({ rows: 7 });
    loaded.sections.list.height += 12;
    expect(compareSkeleton(page(), loaded).join()).toContain('"list" moved');
  });

  it("fails on a row of the wrong height, unless its own text wrapped", () => {
    expect(compareSkeleton(page(), page({ rowHeight: 60 })).join()).toContain(
      "row is 60.0px tall",
    );
    expect(
      compareSkeleton(page(), page({ rowHeight: 60, wraps: true })),
    ).toEqual([]);
    expect(
      compareSkeleton(page(), page({ rowHeight: 30, wraps: true })).join(),
    ).toContain("row is 30.0px tall");
  });

  it("fails when a marked list changes width or place", () => {
    const loaded = page({ rows: 7 });
    loaded.marks[0].left += 10;
    expect(compareSkeleton(page(), loaded).join()).toContain(
      "changed place or width",
    );
  });

  it("lets marked text take more lines, but nothing else", () => {
    expect(compareSkeleton(prose(1), prose(3))).toEqual([]);
    expect(compareSkeleton(prose(1), prose(1, 34)).join()).toContain(
      "its lines account for 0.0px",
    );
  });

  it("fails when only one side is marked, or the kinds differ", () => {
    expect(
      compareSkeleton(page(), page({ rows: 7, marked: false })).join(),
    ).toContain("marks rows in the skeleton and none once loaded");
    const loaded = page();
    loaded.marks[0].kind = "text";
    expect(compareSkeleton(page(), loaded).join()).toContain(
      "marks rows in the skeleton and text once loaded",
    );
  });

  it("fails on a mark outside every section, and on an unknown kind", () => {
    const outside = page();
    outside.marks[0].section = null as unknown as string;
    expect(compareSkeleton(outside, page()).join()).toContain(
      "in no skeleton section",
    );
    const odd = page();
    odd.marks[0].kind = "anything";
    expect(compareSkeleton(odd, odd).join()).toContain('as "anything"');
  });

  it("fails when a skeleton section never loads", () => {
    const loaded = page();
    delete (loaded.sections as Partial<typeof loaded.sections>).footer;
    expect(compareSkeleton(page(), loaded)).toEqual([
      'skeleton section "footer" has no loaded section',
    ]);
  });
});

/**
 * Every place that may differ in height, and why the account decides it.
 * Adding one is a decision: fix the skeleton first if it can be fixed. Each
 * file must hold as many marks as it lists.
 */
const MARKED: Record<string, string[]> = {
  "components/admin/features/referrals/referral-members.tsx": [
    "the member list's bones",
    "how many members there are",
  ],
  "components/admin/features/referrals/referral-totals.tsx": [
    "one line per reason a referral was refused",
  ],
  "components/admin/features/referrals/referrals-manager.tsx": [
    "how many referrals there are",
  ],
  "components/admin/shared/panel-skeleton.tsx": ["the referral list's bones"],
  "components/admin/users/users-tab.tsx": [
    "on a phone, a badge on an account makes its row taller",
  ],
  "components/badge/badge-scan-list.tsx": ["how many scans can carry a badge"],
  "components/badge/badge-skeleton.tsx": ["the scan list's bones"],
  "components/compare/compare-findings-list.tsx": [
    "how many findings are new, fixed or changed",
  ],
  "components/compare/compare-skeleton.tsx": [
    "the verdict's bones",
    "the findings' bones",
  ],
  "components/compare/compare-verdict.tsx": [
    "the verdict names the counts, so it wraps by them",
  ],
  "components/history/history-scan-list.tsx": ["how many scans were run"],
  "components/history/history-skeleton.tsx": ["the scan list's bones"],
  "components/scanner/dashboard.tsx": [
    "the bones of the most common findings",
    "the names of the most common findings wrap",
  ],
  "components/scanner/results-list.tsx": ["how many findings the scan has"],
  "components/scanner/scan-detail-skeleton.tsx": ["the findings' bones"],
  "components/support/support-skeletons.tsx": ["the messages' bones"],
  "components/support/support-tickets.tsx": [
    "how many messages the ticket has, and how long they are",
  ],
};

it("marks only the places on this list", () => {
  const found = countByFile(
    ["app", "components"],
    (src) => src.split("data-skeleton-varies=").length - 1,
  );
  expect(found).toEqual(
    Object.fromEntries(
      Object.entries(MARKED).map(([file, why]) => [file, why.length]),
    ),
  );
});
