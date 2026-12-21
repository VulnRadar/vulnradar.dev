import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

import {
  CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
  CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
  CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
} from "@/lib/config/config-values";
import { getDangerScore, getSafetyRating } from "@/lib/scanner/safety-rating";
import {
  CONFIDENCE_GRADE_WEIGHT,
  CONFIDENCE_THRESHOLDS,
  confidenceLabel,
} from "@/lib/scanner/confidence";
import { CLASS_BASE } from "@/lib/scanner/evidence-class";
import { SCORE_VERSION } from "@/lib/scanner/score-findings";
import { GRADE_THRESHOLDS, SITE_GRADE_SUMMARY } from "@/lib/scanner/site-grade";
import { SAFETY_RATING_LABEL } from "@/components/public-scans/public-scans-types";
import {
  EXPLOITABLE_EXAMPLE,
  HARDENING_EXAMPLE,
  VERDICT_ORDER,
  VERDICT_THRESHOLDS,
  VERDICT_WORD,
  WORKED_EXAMPLE,
  FIXED_EXAMPLE,
  gradeRows,
  scenarioRows,
  scoreOf,
} from "@/app/docs/results/results-data";
import {
  EVIDENCE_ORDER,
  LABEL_ORDER,
  UNSURE_CONFIDENCE,
  UNSURE_EXAMPLE,
  evidenceRows,
  labelRange,
  labelWeight,
} from "@/app/docs/results/confidence-data";
import {
  TYPE_SIGNAL,
  targetTypeRows,
} from "@/app/docs/results/target-type-data";
import {
  FULL_PROFILE,
  profileFor,
  splitNotApplicable,
} from "@/lib/scanner/scan-profile";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { ALL_CATEGORIES, type Vulnerability } from "@/lib/scanner/types";
import { toc } from "@/components/docs/toc/results";
import {
  API_QUALITY_ITEM_DOCS,
  CAPPING_NAMES,
  LETTER_STARTS,
  activeItems,
  apiQualityRows,
  laterProbeItems,
} from "@/app/docs/results/api-quality-data";
import {
  API_QUALITY_WEIGHTS,
  API_TARGET_TYPES,
  CAPPED_GRADE,
  GRADE_CAPPING_ITEMS,
  GRADE_THRESHOLDS as API_GRADE_THRESHOLDS,
  MIN_CHECKED_ITEMS,
  gradeApiQuality,
} from "@/lib/scanner/api-quality/grade";
import { API_QUALITY_ITEMS } from "@/lib/scanner/api-quality/items";
import { API_QUALITY_DOCS_ANCHOR } from "@/components/scanner/api-quality";
import {
  ACTIVE_PROBE_OPTIONS,
  activeProbeScanner,
  resolveSelectedActiveProbes,
} from "@/lib/scanner/active-probe-catalog";
import enResult from "@/lib/i18n/messages/en/result.json";

vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/results",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/results/page.tsx");
const code = page.replace(/\/\*[\s\S]*?\*\//g, "");
const flat = code.replace(/\s+/g, " ");

describe("/docs/results renders the thresholds, it does not restate them", () => {
  it("has no literal comparison against a number", () => {
    expect(code).not.toMatch(/(>=|<=)\s*\d/);
    expect(code).not.toMatch(/\bat least \d|\b(two|three|five) or more\b/i);
  });

  it("names every CONFIG_SAFETY constant the verdict reads", () => {
    for (const name of [
      "CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT",
      "CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT",
    ]) {
      expect(code, name).toContain(name);
    }
    expect(Object.values(VERDICT_THRESHOLDS)).toEqual([
      CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT,
      CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT,
    ]);
  });

  it("uses the verdict thresholds in the table", () => {
    for (const key of Object.keys(VERDICT_THRESHOLDS)) {
      expect(code).toContain(`VERDICT_THRESHOLDS.${key}`);
    }
  });

  it("has every section the concept template and the spec name", () => {
    for (const id of [
      "model",
      "severity",
      "exploitable",
      "verdict",
      "danger-score",
      "grade",
      "confidence",
      "ai",
      "feedback",
      "target-type",
      "api-quality",
      "example",
      "for-you",
      "next",
    ]) {
      expect(code, id).toContain(`id="${id}"`);
    }
    expect(code).toContain("/docs/troubleshooting#incomplete");
    expect(code).toContain("/docs/triage#false-positives");
  });
});

describe("the grade table", () => {
  it("has one row per threshold, in order, covering 0 to 10 with no gap", () => {
    const rows = gradeRows();
    expect(rows.map((r) => r.grade)).toEqual(
      GRADE_THRESHOLDS.map((t) => t.grade),
    );
    let next = 0;
    for (const [i, row] of rows.entries()) {
      const top = GRADE_THRESHOLDS[i].maxScore;
      expect(row.range).toBe(next === top ? String(top) : `${next} to ${top}`);
      next = top + 1;
    }
    expect(next).toBe(11);
    for (const row of rows) {
      expect(row.meaning).toBe(
        SITE_GRADE_SUMMARY[row.grade as keyof typeof SITE_GRADE_SUMMARY],
      );
    }
  });

  it("says in one sentence that a less sure finding weighs less", () => {
    expect(flat).toMatch(/less sure of weighs less/);
  });
});

describe("the confidence section", () => {
  it("prints each evidence class's start from the evidence table", () => {
    const rows = evidenceRows();
    expect(rows.map((r) => r.evidenceClass)).toEqual([...EVIDENCE_ORDER]);
    expect(EVIDENCE_ORDER).toHaveLength(4);
    for (const row of rows) {
      expect(row.start).toBe(CLASS_BASE[row.evidenceClass]);
      expect(row.example.length).toBeGreaterThan(10);
    }
  });

  it("prints each label's range and weight from the confidence thresholds", () => {
    expect(LABEL_ORDER).toEqual(["high", "medium", "low"]);
    for (const label of LABEL_ORDER) {
      expect(labelWeight(label)).toBe(
        `${CONFIDENCE_GRADE_WEIGHT[label] * 100}%`,
      );
    }
    expect(labelRange("high")).toContain(String(CONFIDENCE_THRESHOLDS.high));
    expect(labelRange("medium")).toContain(
      String(CONFIDENCE_THRESHOLDS.medium),
    );
    expect(labelRange("low")).toContain(String(CONFIDENCE_THRESHOLDS.medium));
    // Every score lands in the label whose printed range names it.
    expect(confidenceLabel(CONFIDENCE_THRESHOLDS.high)).toBe("high");
    expect(confidenceLabel(CONFIDENCE_THRESHOLDS.high - 1)).toBe("medium");
    expect(confidenceLabel(CONFIDENCE_THRESHOLDS.medium - 1)).toBe("low");
  });

  it("describes the verdict rule the scorer applies to each label", () => {
    const exploitable = (confidence: number) => ({
      id: "open-redirect-location-confirmed--sample",
      severity: "high",
      confidence,
    });
    // High counts as what it is, medium as hardening, low not at all.
    expect(getSafetyRating([exploitable(CONFIDENCE_THRESHOLDS.high)])).toBe(
      "caution",
    );
    expect(getSafetyRating([exploitable(CONFIDENCE_THRESHOLDS.medium)])).toBe(
      "safe",
    );
    expect(
      getSafetyRating([exploitable(CONFIDENCE_THRESHOLDS.medium - 1)]),
    ).toBe("safe");
    expect(
      getDangerScore([exploitable(CONFIDENCE_THRESHOLDS.medium - 1)]),
    ).toBeLessThan(getDangerScore([exploitable(CONFIDENCE_THRESHOLDS.medium)]));
    expect(
      getDangerScore([exploitable(CONFIDENCE_THRESHOLDS.medium)]),
    ).toBeLessThan(getDangerScore([exploitable(CONFIDENCE_THRESHOLDS.high)]));
  });

  it("names the five sources and says the AI and a re-check never move the grade", () => {
    const html = flat;
    for (const source of ["Evidence", "History", "Re-check", "AI", "You"]) {
      expect(html, source).toContain(`source: "${source}"`);
    }
    expect(html).toMatch(/AI verdict and a re-check change the score shown/);
    expect(html).toContain("never the grade");
  });

  it("scores the unsure example at the confidence the page prints, and lower than the sure one", () => {
    expect(UNSURE_CONFIDENCE).toBeGreaterThanOrEqual(
      CONFIDENCE_THRESHOLDS.medium,
    );
    expect(UNSURE_CONFIDENCE).toBeLessThan(CONFIDENCE_THRESHOLDS.high);
    expect(scoreOf(UNSURE_EXAMPLE).verdict).toBe("safe");
    expect(scoreOf(UNSURE_EXAMPLE).score).toBeLessThan(
      scoreOf(WORKED_EXAMPLE).score,
    );
  });

  it("says scans from before 4.0 were scored on the old curve", () => {
    expect(flat).toMatch(/curve changed in 4\.0/);
    expect(flat).toMatch(/before 4\.0 keeps the score it was given/);
    expect(SCORE_VERSION).toBeGreaterThan(1);
  });
});

describe("the target type section", () => {
  it("is the anchor the result's type chip links to, and is in the contents", () => {
    expect(read("components/scanner/target-type-chip.tsx")).toContain(
      "/results#target-type",
    );
    expect(code).toContain('id="target-type"');
    expect(toc.map((item) => item.id)).toContain("target-type");
    expect(read("app/docs/scanning/page.tsx")).toContain(
      "/docs/results#target-type",
    );
  });

  it("has one row per type, named as the result names it", () => {
    const rows = targetTypeRows();
    expect(rows.map((r) => r.id)).toEqual(TARGET_TYPES);
    for (const row of rows) {
      const key = row.id
        .split("-")
        .map((p) => p[0].toUpperCase() + p.slice(1))
        .join("");
      expect(row.name).toBe(
        (enResult as Record<string, string>)[`targetType${key}`],
      );
      expect(TYPE_SIGNAL[row.id].length).toBeGreaterThan(20);
    }
  });

  it("states what each sure or chosen type runs and sets aside, from the profile table", () => {
    for (const row of targetTypeRows()) {
      const profile = profileFor(row.id, "high");
      const skip = profile.skipCategories;
      if (skip.length === 0) {
        expect(row.runs, row.id).toBe("Every category");
      } else {
        const runs = ALL_CATEGORIES.filter((c) => !skip.includes(c));
        const named = row.runs.startsWith("Only ") ? runs : skip;
        for (const c of named) {
          expect(row.runs, `${row.id} ${c}`).toContain(CATEGORY_META[c].label);
        }
      }
      const count = profile.notApplicableIds.size;
      expect(row.notApplicable, row.id).toBe(
        count === 0 ? "None" : `${count} browser-only checks`,
      );
    }
  });

  it("says only a sure detection or a chosen type changes anything, which the profile table holds to", () => {
    expect(flat).toMatch(/A medium or low one runs every category/);
    for (const type of TARGET_TYPES) {
      expect(profileFor(type, "medium")).toBe(FULL_PROFILE);
      expect(profileFor(type, "low")).toBe(FULL_PROFILE);
    }
  });

  it("says a set-aside finding is never deleted, which the split holds to", () => {
    expect(flat).toMatch(/It is never deleted either/);
    const findings = ["csp-missing", "hsts-missing", "clickjack-missing"].map(
      (id) =>
        ({ id: `${id}--x`, title: id, severity: "medium" }) as Vulnerability,
    );
    const split = splitNotApplicable(findings, profileFor("rest-api", "high"));
    expect(split.findings.length + split.notApplicable.length).toBe(
      findings.length,
    );
    expect(split.notApplicable.length).toBeGreaterThan(0);
  });

  it("names targetType where the scan endpoints take it, and carries the abuse note", () => {
    expect(code).toContain("targetType");
    for (const route of [
      "app/api/v4/scan/route.ts",
      "app/api/v4/scan/crawl/route.ts",
    ]) {
      expect(read(route), route).toContain("targetType");
    }
    expect(flat).toMatch(
      /only moves findings into a list you can see, never deletes them/,
    );
    expect(flat).toMatch(/last scan that graded the whole site/);
  });
});

describe("the API quality section", () => {
  it("is the anchor the API grade links to, and is in the contents", () => {
    expect(API_QUALITY_DOCS_ANCHOR).toBe("api-quality");
    expect(code).toContain(`id="${API_QUALITY_DOCS_ANCHOR}"`);
    expect(toc.map((item) => item.id)).toContain(API_QUALITY_DOCS_ANCHOR);
    expect(read("app/docs/api/page.tsx")).toContain(
      `/docs/results#${API_QUALITY_DOCS_ANCHOR}`,
    );
  });

  it("has one row per item, named as the result names it, with its weight", () => {
    const rows = apiQualityRows();
    expect(rows.map((r) => r.id)).toEqual(API_QUALITY_ITEMS.map((i) => i.id));
    for (const row of rows) {
      const item = API_QUALITY_ITEMS.find((i) => i.id === row.id)!;
      expect(row.name, row.id).toBe(item.title);
      expect(row.weight, row.id).toBe(String(API_QUALITY_WEIGHTS[row.id]));
    }
  });

  it("states the caps, the letters and the floor from the grader", () => {
    expect(code).toContain("{CAPPED_GRADE}");
    expect(code).toContain("{MIN_CHECKED_ITEMS}");
    expect(code).toContain("{CAPPING_NAMES}");
    expect(CAPPING_NAMES.split(/, | or /)).toEqual(
      GRADE_CAPPING_ITEMS.map((id) => API_QUALITY_ITEM_DOCS[id].name),
    );
    for (const [grade, min] of API_GRADE_THRESHOLDS.filter(([, m]) => m > 0))
      expect(LETTER_STARTS).toContain(`${grade} from ${min}`);
    // The grader does what the page says: a capping fail holds an otherwise
    // perfect report at the cap, and too few checked items give no grade.
    const all = Object.keys(
      API_QUALITY_WEIGHTS,
    ) as (keyof typeof API_QUALITY_WEIGHTS)[];
    const capped = gradeApiQuality(
      all.map((id) => ({
        id,
        status: id === GRADE_CAPPING_ITEMS[0] ? "fail" : "pass",
      })),
    );
    expect(capped.grade).toBe(CAPPED_GRADE);
    expect(
      gradeApiQuality(
        all
          .slice(0, MIN_CHECKED_ITEMS - 1)
          .map((id) => ({ id, status: "pass" })),
      ).grade,
    ).toBeNull();
  });

  it("names the selector of every item that needs an active probe", () => {
    const needs = API_QUALITY_ITEMS.filter((i) =>
      /active probes/i.test(
        JSON.stringify(
          i.evaluate({
            url: "https://api.example.test/",
            targetType: "graphql",
            main: null,
            notFound: null,
            openapi: { document: null, asked: [], matches: [], answers: [] },
            methods: { selected: false },
            graphqlDepth: { selected: false },
            introspectionProbed: false,
            findingIds: new Set(),
          }),
        ),
      ),
    ).map((i) => i.id);
    expect(activeItems().map((i) => i.id)).toEqual(needs);
    // The bare selector runs the original probes, and the page names the
    // items it leaves out.
    const bare = resolveSelectedActiveProbes(["active-probes"]);
    expect(bare).toHaveLength(ACTIVE_PROBE_OPTIONS.length);
    for (const item of activeItems()) {
      const legacy = bare.some(
        (id) => activeProbeScanner(id) === item.selector,
      );
      expect(laterProbeItems().includes(item.name), item.id).toBe(!legacy);
    }
  });

  it("names every API type, and says the report never moves the security grade", async () => {
    const mod = await import("@/app/docs/results/page");
    const html = renderToStaticMarkup(createElement(mod.default)).replace(
      /<[^>]+>/g,
      "",
    );
    for (const type of API_TARGET_TYPES) {
      const key = type
        .split("-")
        .map((p) => p[0].toUpperCase() + p.slice(1))
        .join("");
      expect(html, type).toContain(
        (enResult as Record<string, string>)[`targetType${key}`],
      );
    }
    expect(html).toContain(`caps the grade at ${CAPPED_GRADE}`);
    expect(html).toContain(`Fewer than ${MIN_CHECKED_ITEMS} checked items`);
    expect(html).toMatch(/The report never changes the security grade/);
  });
});

describe("the verdict wording", () => {
  it("is the word the badge and the lists use", () => {
    expect(VERDICT_WORD).toEqual(SAFETY_RATING_LABEL);
    expect(VERDICT_ORDER).toEqual(["safe", "caution", "unsafe"]);
  });

  it("classes the example titles the way the page says", () => {
    const sample = (title: string) =>
      WORKED_EXAMPLE.find((f) => f.title === title)!;
    expect(getSafetyRating([sample(EXPLOITABLE_EXAMPLE)])).toBe("caution");
    expect(
      getSafetyRating([{ ...sample(HARDENING_EXAMPLE), severity: "high" }]),
    ).toBe("safe");
  });
});

describe("the scored examples", () => {
  it("the worked example is Caution, and a sure high exploitable finding grades D", () => {
    const { verdict, grade } = scoreOf(WORKED_EXAMPLE);
    expect(verdict).toBe("caution");
    expect(grade).toBe("D");
    expect(scoreOf(WORKED_EXAMPLE).score).toBe(getDangerScore(WORKED_EXAMPLE));
  });

  it("fixing the exploitable finding leaves a Clean verdict", () => {
    expect(scoreOf(FIXED_EXAMPLE).verdict).toBe("safe");
    expect(scoreOf(FIXED_EXAMPLE).score).toBeLessThan(
      scoreOf(WORKED_EXAMPLE).score,
    );
  });

  it("a Clean site grades no worse than B, Caution C or D, Exploitable D or F", () => {
    const allowed = {
      safe: ["A+", "A", "B"],
      caution: ["C", "D"],
      unsafe: ["D", "F"],
    } as const;
    const rows = scenarioRows();
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows) {
      expect(allowed[row.verdict], row.label).toContain(row.grade);
    }
    expect(new Set(rows.map((r) => r.verdict)).size).toBe(3);
  });
});

describe("the API fields the page names exist", () => {
  const types = read("lib/scanner/types.ts");
  it.each([
    "dangerScore",
    "engineConfidence",
    "incomplete",
    "siteGrade",
    "aiVerdict",
    "aiConfidence",
  ])("%s", (field) => {
    expect(types).toMatch(new RegExp(`\\b${field}\\??:`));
    expect(code).toContain(field);
  });
});

describe("the page renders", () => {
  it("shows the verdict words and the worked numbers", async () => {
    const mod = await import("@/app/docs/results/page");
    const html = renderToStaticMarkup(createElement(mod.default));
    for (const word of Object.values(VERDICT_WORD)) {
      expect(html).toContain(word);
    }
    expect(html).toContain("How a scan is scored");
    expect(html).not.toMatch(/[–—·]/);
  });
});
