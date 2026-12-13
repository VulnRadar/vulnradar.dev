import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Wave 8f7's structure test compares each loaded component with its skeleton by
 * data-skeleton-section, in order. These pin the pairs this cluster owns.
 */
const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const sections = (src: string) =>
  [...src.matchAll(/data-skeleton-section="(\w+)"/g)].map((m) => m[1]);

describe("the risk-over-time chart", () => {
  const src = read("components/host/danger-score-trend.tsx");
  const loading = src.slice(
    src.indexOf("if (!points) {"),
    src.indexOf("points.length < 2"),
  );
  const loaded = src.slice(src.indexOf("const latest ="));

  it("draws its loading state from the primitives in an aria-busy region", () => {
    expect(loading).toContain("<SkeletonRegion");
    expect(loading).toContain("<SkeletonPanel");
    expect(loading).not.toContain("animate-pulse");
  });

  it("has the loaded chart's sections, in order", () => {
    expect(sections(loading)).toEqual(["header", "chart"]);
    expect(sections(loaded)).toEqual(["header", "chart"]);
  });

  it("reserves the chart's real plot height at both widths", () => {
    expect(loading).toContain("h-36");
    expect(loading).toContain("sm:h-40");
    expect(loaded).toContain("h-36 w-full sm:h-40");
  });
});

describe("the public report skeleton", () => {
  const skeleton = read("components/scanner/shared-scan-skeleton.tsx");

  it("uses the primitives and carries the head and the sign-up band", () => {
    expect(skeleton).toContain('from "@/components/shared/skeleton"');
    expect(sections(skeleton)).toEqual(["head", "cta"]);
  });

  it("matches the loaded page's head and sign-up band", () => {
    expect(read("components/host/report-head.tsx")).toContain(
      'data-skeleton-section="head"',
    );
    expect(read("app/shared/[token]/page.tsx")).toContain(
      'data-skeleton-section="cta"',
    );
    expect(read("app/host/[hostname]/page.tsx")).toContain(
      'data-skeleton-section="cta"',
    );
  });
});

describe("the share dialog's loading state", () => {
  it("has the body the loaded dialog has", () => {
    expect(read("components/scanner/share-modal.tsx")).toContain(
      'data-skeleton-section="body"',
    );
    expect(read("components/scanner/scan-actions-menu.tsx")).toContain(
      'data-skeleton-section="body"',
    );
  });
});
