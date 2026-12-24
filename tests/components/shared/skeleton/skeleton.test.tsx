import { describe, it, expect, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../_intl")).englishIntl(await importOriginal()),
);

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SkeletonAvatarLine,
  SkeletonBlock,
  SkeletonChart,
  SkeletonPanel,
  SkeletonRegion,
  SkeletonRow,
  SkeletonStatCell,
  SkeletonTableRow,
} from "@/components/shared/skeleton";

const DIR = path.resolve(__dirname, "../../../../components/shared/skeleton");

describe("SkeletonRegion", () => {
  const out = renderToStaticMarkup(
    <SkeletonRegion label="Loading scan history">
      <SkeletonBlock width={40} height={19} />
    </SkeletonRegion>,
  );

  it("is a busy status with a hidden label", () => {
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('<span class="sr-only">Loading scan history</span>');
  });

  it("hides the drawing from assistive tech", () => {
    expect(out).toMatch(
      /<div aria-hidden="true" inert=""><span aria-hidden="true"/,
    );
  });
});

describe("heights come from props", () => {
  it("sets the height and width a caller passes, in px for numbers", () => {
    const out = renderToStaticMarkup(<SkeletonBlock width={32} height={19} />);
    expect(out).toContain("width:32px");
    expect(out).toContain("height:19px");
  });

  it("passes a CSS length through unchanged", () => {
    expect(renderToStaticMarkup(<SkeletonBlock width="60%" />)).toContain(
      "width:60%",
    );
  });

  it("sizes every line of a row from lineHeight", () => {
    const out = renderToStaticMarkup(
      <SkeletonRow lineHeight={21} lines={["70%", "40%"]} trailing={[48]} />,
    );
    expect((out.match(/height:21px/g) ?? []).length).toBe(3);
  });

  it("uses the loaded stat line's heights by default and takes overrides", () => {
    const d = renderToStaticMarkup(<SkeletonStatCell />);
    expect(d).toContain("height:19px");
    expect(d).toContain("height:18px");
    expect(
      renderToStaticMarkup(<SkeletonStatCell valueHeight={28} />),
    ).toContain("height:28px");
  });

  it("gives a chart its plot height", () => {
    expect(renderToStaticMarkup(<SkeletonChart height={180} />)).toContain(
      "height:180px",
    );
  });

  it("gives an avatar line a round block of its size", () => {
    const out = renderToStaticMarkup(
      <SkeletonAvatarLine size={40} lineHeight={20} />,
    );
    expect(out).toContain("width:40px");
    expect(out).toContain("rounded-full");
  });
});

describe("SkeletonPanel", () => {
  it("has the panel tone, radius and padding of the real panel", () => {
    const out = renderToStaticMarkup(<SkeletonPanel />);
    expect(out).toContain("rounded-xl border p-4 sm:p-5");
    expect(out).toContain("border-border bg-card");
  });

  it("has the quieter tone when nested", () => {
    expect(renderToStaticMarkup(<SkeletonPanel nested />)).toContain(
      "border-border/50 bg-card/50",
    );
  });
});

describe("SkeletonTableRow", () => {
  const out = renderToStaticMarkup(
    <SkeletonTableRow
      lineHeight={20}
      columns={[
        { width: "70%" },
        { width: 64 },
        { width: 80, hideOnPhone: true },
        { width: 40 },
      ]}
    />,
  );

  it("stacks on a phone: the first two columns stay, the rest drop", () => {
    expect((out.match(/hidden sm:block/g) ?? []).length).toBe(2);
    expect(out.match(/<div class="min-w-0 flex-1"/g)).toHaveLength(1);
  });
});

describe("the skeleton folder", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".tsx"));

  it("has its source to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s never pulses without motion-safe", (file) => {
    const src = readFileSync(path.join(DIR, file), "utf8");
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of code.matchAll(/animate-pulse/g)) {
      const before = code.slice(
        Math.max(0, (m.index ?? 0) - "motion-safe:".length),
        m.index,
      );
      expect(before, "animate-pulse needs the motion-safe: prefix").toBe(
        "motion-safe:",
      );
    }
    expect(code).not.toMatch(/\bh-4\b/);
  });
});
