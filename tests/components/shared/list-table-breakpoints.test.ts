import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The /shares and /history grids switched to fixed tracks at sm (640px), where
 * there was no room for them: shares needed 600px of fixed tracks plus gaps in
 * a 558px row, so the Target column got nothing and Actions was clipped, and
 * history left its Target 74px. They now drop the lowest-value columns until
 * lg, and this prices each template against the viewport the browser would
 * give it. Nothing here can lay a page out (vitest runs `node`), so it is the
 * arithmetic, not a measurement: the same one the research did offline.
 */
const ROOT = path.resolve(__dirname, "../../..");

/** At least 12rem for the one column people scan the row by. */
const MIN_FLEX_PX = 192;
/** AppPageShell px-6 on each side of the card at sm and up. */
const PAGE_PADDING_PX = 48;
/** Row px-4 on each side plus the 2px severity rail. */
const ROW_PADDING_PX = 34;

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/**
 * What the flexible (`1fr` or `minmax(0,1fr)`) track gets at `viewport`, or
 * null if the template has none. `autoWidths` are the explicit widths of the
 * `auto` tracks in order (a template cannot say, the cells' w-* classes do).
 */
function flexSpace(
  template: string,
  autoWidths: number[],
  gap: number,
  viewport: number,
): number | null {
  const tracks = template.split("_");
  const autos = [...autoWidths];
  let fixed = 0;
  let flex = 0;
  for (const t of tracks) {
    const px = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(t);
    if (px) fixed += Number(px[1]) * (px[2] === "rem" ? 16 : 1);
    else if (t === "auto") fixed += autos.shift() ?? 0;
    else if (t === "1fr" || t === "minmax(0,1fr)") flex += 1;
    else throw new Error(`unpriced track "${t}" in ${template}`);
  }
  if (flex === 0) return null;
  const row = viewport - PAGE_PADDING_PX - ROW_PADDING_PX;
  return (row - fixed - gap * (tracks.length - 1)) / flex;
}

/**
 * The templates a file declares at a breakpoint, e.g. `sm` or `lg`, each with
 * the row gap that goes with it. A header that is `hidden` below sm writes its
 * grid-cols unprefixed, so those count as sm.
 */
function templates(
  src: string,
  bp: string,
): { template: string; gap: number }[] {
  const prefix = bp === "sm" ? String.raw`(?:sm:|(?<![:\w-]))` : bp + ":";
  const found = new Map<string, number>();
  for (const m of src.matchAll(
    new RegExp(prefix + String.raw`grid-cols-\[([^\]]+)\]`, "g"),
  )) {
    // The gap is in the same class string; a skeleton that keeps the template
    // in a const has it in the class string that uses the const, further down.
    const start = Math.max(
      ...[`"`, "'", "`"].map((q) => src.lastIndexOf(q, m.index)),
    );
    const end = src.indexOf(String.fromCharCode(10), m.index);
    const local = /(?:^|[\s:])gap-(\d+)(?=[\s"'`])/.exec(src.slice(start, end));
    const after = /(?:^|[\s:])gap-(\d+)(?=[\s"'`])/.exec(src.slice(m.index));
    const px = Number((local ?? after)![1]) * 4;
    found.set(m[1], Math.max(found.get(m[1]) ?? 0, px));
  }
  return [...found].map(([template, gap]) => ({ template, gap }));
}

const SHARES = [
  "components/shares/shares-table.tsx",
  "components/shares/shares-row.tsx",
  "components/shares/shares-skeleton.tsx",
];
const HISTORY = [
  "components/history/history-scan-list.tsx",
  "components/history/history-scan-row.tsx",
  "components/history/history-skeleton.tsx",
];

// Icon chip (w-9), Findings (w-32 below lg, w-40 from it), Scanned (w-20),
// Actions (w-12) and, from lg, the Source cell (w-20).
const HISTORY_AUTOS = {
  sm: [36, 128, 80],
  lg: [36, 80, 160, 80, 48],
};

describe("the fixed-track arithmetic", () => {
  it("fails the grids that shipped, at 640px (the fixture this test exists for)", () => {
    expect(
      flexSpace("1fr_110px_100px_110px_120px_80px", [], 16, 640),
    ).toBeLessThan(0);
    expect(
      flexSpace("auto_1fr_auto_auto_auto_auto", [36, 80, 160, 80, 48], 16, 640),
    ).toBeLessThan(MIN_FLEX_PX);
  });

  it("matches the offline measurement of the fixed grids", () => {
    expect(
      flexSpace("minmax(0,1fr)_100px_120px_80px", [], 16, 640),
    ).toBeGreaterThanOrEqual(210);
    expect(
      flexSpace("auto_minmax(0,1fr)_auto_auto_48px", HISTORY_AUTOS.sm, 16, 640),
    ).toBeGreaterThanOrEqual(202);
  });
});

describe.each([
  ["shares", SHARES, [] as number[], [] as number[]],
  ["history", HISTORY, HISTORY_AUTOS.sm, HISTORY_AUTOS.lg],
])("%s grid", (_name, files, smAutos, lgAutos) => {
  for (const file of files) {
    describe(file, () => {
      const src = read(file);

      it("keeps the Target column at 12rem or more at 640px", () => {
        const sm = templates(src, "sm");
        expect(sm.length).toBeGreaterThan(0);
        for (const { template, gap } of sm) {
          expect(flexSpace(template, smAutos, gap, 640)).toBeGreaterThanOrEqual(
            MIN_FLEX_PX,
          );
        }
      });

      it("keeps the Target column at 12rem or more from lg", () => {
        for (const { template, gap } of templates(src, "lg")) {
          expect(
            flexSpace(template, lgAutos, gap, 1024),
          ).toBeGreaterThanOrEqual(MIN_FLEX_PX);
        }
      });
    });
  }

  it("uses the same track lists in the header, the row and the skeleton", () => {
    const sets = files.map((f) => {
      const src = read(f);
      const names = (bp: string) =>
        templates(src, bp)
          .map((t) => t.template)
          .sort();
      return JSON.stringify([names("sm"), names("lg")]);
    });
    // The list owns header + (no rows), the row owns rows: only the files that
    // declare a template take part.
    const declared = sets.filter((s) => s !== JSON.stringify([[], []]));
    expect(new Set(declared).size).toBe(1);
  });
});

describe("the dropped cells", () => {
  it("shares moves the verdict under the report and drops Scanned between sm and lg, in header, row and skeleton", () => {
    const table = read(SHARES[0]);
    expect(table).toContain('hidden lg:block">{t("colVerdict")}');
    expect(table).toContain('hidden lg:block">{t("colScanned")}');
    const row = read(SHARES[1]);
    // The verdict sits on the report's second line from sm, in its own column from lg.
    expect(row).toContain(
      "sm:col-start-2 sm:row-start-2 lg:col-start-3 lg:row-start-1",
    );
    expect(row).toContain("sm:hidden lg:block");
    const skeleton = read(SHARES[2]);
    expect(skeleton).toContain("sm:hidden lg:block");
    expect(skeleton.match(/hidden lg:block/g)).toHaveLength(3);
  });

  it("history hides Source until lg and narrows Findings to w-32 below it", () => {
    const list = read(HISTORY[0]);
    expect(list).toContain("hidden lg:block text-center w-20");
    expect(list).toContain("text-center w-32 lg:w-40");
    const row = read(HISTORY[1]);
    expect(row).toContain("hidden lg:flex items-center justify-center w-20");
    expect(row).toContain("w-32 lg:w-40");
    const skeleton = read(HISTORY[2]);
    expect(skeleton).toContain(
      "hidden w-20 items-center justify-center lg:flex",
    );
    expect(skeleton).toContain(
      "hidden w-32 items-center justify-center gap-1 sm:flex lg:w-40",
    );
  });
});
