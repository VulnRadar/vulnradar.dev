import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/config/brand";
import {
  BADGE_LABELS,
  BADGE_PARTS,
  BADGE_PRESETS,
  BADGE_SIZES,
  BADGE_STYLES,
  BADGE_THEMES,
  type BadgeOptions,
} from "@/lib/badge/options";
import {
  BADGE_STATE_FILLS,
  badgeLabelText,
  badgeValueText,
  renderBadgeSvg,
  renderLegacyBadge,
  type BadgeData,
} from "@/lib/badge/svg";

const golden = (name: string) =>
  readFileSync(
    resolve(process.cwd(), "tests/lib/badge/legacy-golden", `${name}.svg`),
    "utf8",
  );

const DATA: BadgeData = {
  status: "caution",
  grade: "B",
  scannedAt: "2026-11-29T23:30:00.000Z",
  dangerScore: 5,
  checksRun: 312,
  host: "shop.example.com",
};

const ALL_PARTS: BadgeOptions = {
  ...BADGE_PRESETS.status,
  parts: [...BADGE_PARTS],
};

const COMBOS: BadgeOptions[] = BADGE_STYLES.flatMap((style) =>
  BADGE_SIZES.flatMap((size) =>
    BADGE_THEMES.map((theme) => ({
      ...BADGE_PRESETS["grade-date"],
      style,
      size,
      theme,
    })),
  ),
).filter((o) => !(o.style === "compact" && o.size === "large"));

describe("renderLegacyBadge", () => {
  // The bytes every badge embedded before options existed has to keep.
  it.each([
    ["safe", "A", BRAND.success],
    ["caution", "C", BRAND.severity.medium],
    ["unsafe", "F", BRAND.severity.critical],
  ])("draws the %s golden byte for byte", (state, grade, color) => {
    expect(renderLegacyBadge(state, `${grade} - Nov 29, 2026`, color)).toBe(
      golden(state),
    );
  });

  it.each([
    ["invalid", "Invalid Link"],
    ["expired", "Link Expired"],
    ["busy", "Busy, retry later"],
  ])("draws the %s golden byte for byte", (name, text) => {
    expect(renderLegacyBadge(name, text, "#6b7280")).toBe(golden(name));
  });
});

describe("renderBadgeSvg snapshots", () => {
  it.each(Object.entries(BADGE_PRESETS))(
    "pins the %s preset",
    async (name, preset) => {
      await expect(renderBadgeSvg(preset, DATA)).toMatchFileSnapshot(
        `./__snapshots__/preset-${name}.svg`,
      );
    },
  );

  it.each(COMBOS.map((o) => [`${o.style}-${o.size}-${o.theme}`, o] as const))(
    "pins %s",
    async (name, options) => {
      await expect(renderBadgeSvg(options, DATA)).toMatchFileSnapshot(
        `./__snapshots__/${name}.svg`,
      );
    },
  );
});

describe("renderBadgeSvg text", () => {
  it("renders each label", () => {
    expect(BADGE_LABELS.map((l) => badgeLabelText(l, DATA.host))).toEqual([
      "Secured by VulnRadar",
      "VulnRadar",
      "shop.example.com",
      "VulnRadar Baseline 1.0",
    ]);
  });

  it("falls back to the full label when there is no host, and cuts a long one to 40", () => {
    expect(badgeLabelText("host", null)).toBe("Secured by VulnRadar");
    const long = `${"a".repeat(60)}.example.com`;
    const cut = badgeLabelText("host", long);
    expect(cut).toHaveLength(40);
    expect(cut.endsWith("...")).toBe(true);
  });

  it("renders every part in the fixed order", () => {
    expect(badgeValueText(ALL_PARTS, DATA)).toBe(
      "Caution - B - Nov 29, 2026 - Risk 5/10 - 312 checks",
    );
    expect(badgeValueText({ ...ALL_PARTS, date: "iso" }, DATA)).toBe(
      "Caution - B - 2026-11-29 - Risk 5/10 - 312 checks",
    );
  });

  it("formats the date in UTC whatever the clock's zone", () => {
    // 23:30 UTC is already the next day east of it.
    expect(badgeValueText({ ...ALL_PARTS, parts: ["date"] }, DATA)).toBe(
      "Nov 29, 2026",
    );
  });

  it("keeps one decimal of risk and says check for one", () => {
    expect(
      badgeValueText(
        { ...ALL_PARTS, parts: ["risk", "checks"] },
        { ...DATA, dangerScore: 3.24, checksRun: 1 },
      ),
    ).toBe("Risk 3.2/10 - 1 check");
  });

  it("leaves out a part with no value", () => {
    expect(
      badgeValueText(ALL_PARTS, {
        ...DATA,
        grade: null,
        dangerScore: null,
        checksRun: null,
      }),
    ).toBe("Caution - Nov 29, 2026");
  });

  it("shows the status word when every chosen part is missing", () => {
    const opts = { ...ALL_PARTS, parts: ["grade", "risk"] as const };
    const bare = { ...DATA, grade: null, dangerScore: null };
    expect(badgeValueText(opts, bare)).toBe("Caution");
    expect(badgeValueText(opts, { ...bare, status: null })).toBe("Unknown");
  });

  it("puts the label and the value in the title and aria-label", () => {
    const svg = renderBadgeSvg(BADGE_PRESETS.status, DATA);
    expect(svg).toContain('aria-label="Secured by VulnRadar: Caution"');
    expect(svg).toContain("<title>Secured by VulnRadar: Caution</title>");
  });
});

describe("renderBadgeSvg safety", () => {
  const HOSTILE = `a&b<c>"d'e`;

  it.each(BADGE_STYLES)(
    "escapes a hostile host and grade everywhere in the %s style",
    (style) => {
      const svg = renderBadgeSvg(
        {
          ...BADGE_PRESETS["grade-date"],
          style,
          label: "host",
        },
        { ...DATA, host: HOSTILE, grade: HOSTILE },
      );
      expect(svg).not.toContain(HOSTILE);
      expect(svg).not.toContain("<c>");
      expect(svg).not.toContain(`"d`);
      expect(svg).not.toContain(`'e`);
      expect(svg).toContain("a&amp;b&lt;c&gt;&quot;d&#39;e");
      // Label and value, each in the title, the aria-label and a <text>.
      expect(svg.split("a&amp;b&lt;c&gt;&quot;d&#39;e")).toHaveLength(7);
    },
  );

  it.each([
    ...COMBOS,
    ...COMBOS.map((o) => ({ ...o, parts: [...BADGE_PARTS] })),
  ])(
    "is never narrower than its text: $style $size $theme $parts",
    (options) => {
      const svg = renderBadgeSvg(options, DATA);
      const width = Number(svg.match(/^<svg[^>]* width="([\d.]+)"/)![1]);
      const scale =
        options.style === "compact"
          ? 10 / 11
          : options.size === "large"
            ? 14.5 / 11
            : 1;
      const label = badgeLabelText(options.label, DATA.host);
      const value = badgeValueText(options, DATA);
      expect(width).toBeGreaterThanOrEqual(
        (label.length * 6.5 + value.length * 6.2) * scale,
      );
    },
  );

  it.each(COMBOS)(
    "references nothing outside the document: $style $size $theme",
    (options) => {
      const svg = renderBadgeSvg(options, DATA);
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/href/i);
      expect(svg).not.toMatch(/@import/i);
      expect(svg).not.toMatch(/url\((?!#)/);
      const media = svg.match(/prefers-color-scheme/g) ?? [];
      // minimal is one segment in the status colour, which no theme changes.
      const expected =
        options.theme === "auto" && options.style !== "minimal" ? 1 : 0;
      expect(media).toHaveLength(expected);
    },
  );
});

describe("the baseline badge", () => {
  const draw = (baseline?: BadgeData["baseline"]) =>
    renderBadgeSvg(BADGE_PRESETS.baseline, { ...DATA, baseline });

  it("names the rules' version, the grade and the date, in the grade's colour", () => {
    const svg = draw({ grade: "D" });
    expect(svg).toContain("Baseline 1.0");
    expect(svg).toMatch(/>D - \w{3} \d+, \d{4}</);
    expect(svg).toContain(BADGE_STATE_FILLS.unsafe);
    expect(draw({ grade: "A+" })).toContain(BADGE_STATE_FILLS.safe);
  });

  it.each([
    ["unverified", "Domain not verified"],
    ["outdated", "Out of date"],
    ["ungraded", "Not graded"],
  ] as const)("prints no grade and no date when %s", (refused, words) => {
    const svg = draw({ refused });
    expect(svg).toContain(`>${words}<`);
    expect(svg).not.toMatch(/\d{4}</);
    expect(svg).toContain(BADGE_STATE_FILLS.neutral);
  });

  it("never falls back to the scan's own grade", () => {
    expect(draw()).toContain(">Not graded<");
  });
});
