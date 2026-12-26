import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/lib/i18n/messages/en/adminContent.json";

const MESSAGES = en.revenue;

const ROOT = process.cwd();
const REVENUE_DIR = "components/admin/features/revenue";
/** Everything under the heading, which the loading picture draws too. */
const PANELS = `${REVENUE_DIR}/revenue-panels.tsx`;
const MANAGER = "components/admin/features/billing-overview-manager.tsx";

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const REVENUE_FILES = fs
  .readdirSync(path.join(ROOT, REVENUE_DIR))
  .filter((f) => /\.(ts|tsx)$/.test(f))
  .map((f) => `${REVENUE_DIR}/${f}`);
const ALL_FILES = [MANAGER, ...REVENUE_FILES];

/** Source with comments removed, so a rule about shipped text ignores prose. */
function code(rel: string): string {
  return read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

describe("Revenue copy punctuation", () => {
  it("has files to check", () => {
    expect(REVENUE_FILES.length).toBeGreaterThanOrEqual(10);
  });

  it.each(ALL_FILES)("%s has no em dash, en dash or middle dot", (rel) => {
    const src = code(rel);
    expect(src).not.toMatch(/[–—·]/);
    expect(src).not.toMatch(/&middot;|&mdash;|&ndash;/);
  });

  it.each(ALL_FILES)("%s uses no long-form jargon in copy", (rel) => {
    const src = code(rel);
    expect(src).not.toContain("invoice.payment_failed");
    expect(src).not.toContain("BILLING_ENABLED");
    expect(src).not.toContain("Est. MRR");
  });

  it("never says no account is past due", () => {
    for (const rel of ALL_FILES) {
      expect(code(rel)).not.toMatch(/No accounts? (is|are) past due/i);
    }
  });
});

describe("Revenue 390px contract", () => {
  // The usage table keeps its columns readable by scrolling inside
  // TableScrollArea, like every admin table; it is the only wide thing here.
  const SCROLLS_INSIDE_ITS_OWN_AREA = new Set([
    `${REVENUE_DIR}/ai-usage-panel.tsx`,
  ]);

  it.each(
    REVENUE_FILES.filter(
      (f) => f.endsWith(".tsx") && !SCROLLS_INSIDE_ITS_OWN_AREA.has(f),
    ),
  )("%s fixes no width of 320px or more", (rel) => {
    const widths = [...code(rel).matchAll(/(?:min-)?w-\[(\d+)px\]/g)].map((m) =>
      Number(m[1]),
    );
    expect(widths.filter((w) => w >= 320)).toEqual([]);
  });

  it("wide tables stay inside a scroll area", () => {
    const src = code(`${REVENUE_DIR}/ai-usage-panel.tsx`);
    expect(src).toContain("<TableScrollArea");
  });

  it("stacks its rows below sm and lets emails wrap", () => {
    const parts = code(`${REVENUE_DIR}/revenue-parts.tsx`);
    expect(parts).toContain("flex-col");
    expect(parts).toContain("sm:flex-row");
    expect(parts).toContain("min-w-0");
    expect(parts).toContain("wrap-anywhere");
  });

  it("keeps the header stack the mobile-layout invariant pins", () => {
    expect(code(MANAGER)).toContain("sm:flex-row");
  });

  it("holds the chart to h-40 inside a labelled image", () => {
    expect(code(`${REVENUE_DIR}/trend-chart.tsx`)).toContain("h-40");
    const panel = code(`${REVENUE_DIR}/trend-panel.tsx`);
    expect(panel).toContain('role="img"');
    expect(panel).toContain("<details");
  });

  it("loads the chart library on demand, client only", () => {
    const panel = code(`${REVENUE_DIR}/trend-panel.tsx`);
    expect(panel).toMatch(/dynamic\(/);
    expect(panel).toContain("ssr: false");
    expect(code(`${REVENUE_DIR}/trend-panel.tsx`)).not.toMatch(
      /from "recharts"/,
    );
  });

  it("gives every account link a target of at least 24px", () => {
    // The padding sits on the link and a negative margin pulls it back.
    const parts = code(`${REVENUE_DIR}/revenue-parts.tsx`);
    expect(parts).toContain("-my-1 inline-block");
    expect(parts).toContain("py-1");
  });
});

describe("Revenue links", () => {
  it("routes every account link through AdminLink, never a bare admin anchor", () => {
    for (const rel of ALL_FILES) {
      expect(code(rel)).not.toMatch(/<a\s[^>]*href=\{?[`"]\/admin/);
    }
  });

  it("opens Stripe in a new tab with noopener noreferrer", () => {
    for (const rel of ALL_FILES) {
      const src = code(rel);
      const anchors = src.match(/<a\b[\s\S]*?>/g) ?? [];
      for (const anchor of anchors) {
        if (anchor.includes('target="_blank"')) {
          expect(anchor).toContain('rel="noopener noreferrer"');
        }
      }
    }
  });
});

describe("Revenue states", () => {
  it("renders a failed load as an error state with Retry", () => {
    const src = code(MANAGER);
    expect(src).toContain('tone="error"');
    expect(src).toContain('tc("retry")');
  });

  it("swaps the whole page for a Billing is off panel", () => {
    expect(code(PANELS)).toContain('t("off.title")');
    expect(MESSAGES.off.title).toBe("Billing is off on this deployment");
  });

  it("shows the test mode pill and the no-webhook-history banner", () => {
    const src = code(MANAGER);
    expect(src).toContain('t("testMode")');
    expect(MESSAGES.testMode).toBe("Stripe test mode");
    expect(code(PANELS)).toContain('t("noWebhooks")');
    expect(MESSAGES.noWebhooks).toContain(
      "No Stripe webhook events have been received",
    );
  });

  it("says the chart includes payments from deleted accounts", () => {
    expect(code(`${REVENUE_DIR}/trend-panel.tsx`)).toContain(
      "t(`trend.caption.${mode}`)",
    );
    expect(MESSAGES.trend.caption.cash).toContain(
      "Includes payments from deleted accounts",
    );
  });
});

describe("Revenue hints", () => {
  const SENTENCE = /[^.!?]+[.!?]+/g;

  it("gives the headline its four hints, at most three sentences each", () => {
    const src = code(`${REVENUE_DIR}/revenue-headline.tsx`);
    for (const key of [
      "aboutMrr",
      "aboutAtRisk",
      "aboutLeaving",
      "aboutCatalog",
    ]) {
      expect(src).toContain(`t("headline.${key}")`);
    }
    expect([...src.matchAll(/<InfoHint\b/g)]).toHaveLength(4);
    const { mrrHint, atRiskHint, atRiskHintNoPolicy, leavingHint } =
      MESSAGES.headline;
    // The catalog hint is one plural message; each branch is read on its own.
    const catalog = [
      ...MESSAGES.headline.catalogHint.matchAll(/(?:one|other) \{([^{}]+)\}/g),
    ].map((m) => m[1]);
    expect(catalog).toHaveLength(2);
    for (const text of [
      mrrHint,
      atRiskHint.replace(/\{attempts,.*?\}\}/, "second"),
      atRiskHintNoPolicy,
      leavingHint,
      ...catalog,
    ]) {
      expect((text.match(SENTENCE) ?? []).length).toBeLessThanOrEqual(3);
    }
  });

  it("keeps every panel hint to three sentences", () => {
    const hints = [
      MESSAGES.attention.hint.replace(/\{attempts,.*?\}\}/, "second"),
      MESSAGES.payments.hint,
      MESSAGES.renewals.hint,
      MESSAGES.planMix.hint,
      MESSAGES.trend.hint,
      MESSAGES.ai.hint,
    ];
    for (const text of hints) {
      expect((text.match(SENTENCE) ?? []).length).toBeLessThanOrEqual(3);
    }
  });
});

describe("Revenue skeleton matches the loaded page", () => {
  const skeleton = read("components/admin/panel-skeletons.tsx");

  it("reserves the five-cell headline strip", () => {
    const keys = [
      ...code(`${REVENUE_DIR}/revenue-headline.tsx`).matchAll(
        /\blabel: t\("headline\.(\w+)"\)/g,
      ),
    ].map((m) => m[1]);
    expect(keys).toHaveLength(5);
    // The skeleton reads the same five messages, by the same keys.
    expect(skeleton).toContain(
      'useTranslations("adminContent.revenue.headline")',
    );
    for (const key of keys) expect(skeleton).toContain(`"${key}"`);
  });

  it("reserves the panels in the order the page draws them", () => {
    const jsx = [
      ...code(PANELS).matchAll(/<(\w+Panel)\s+(?:data|report)=/g),
    ].map((m) => m[1]);
    expect(jsx).toEqual([
      "AttentionPanel",
      "TrendPanel",
      "PaymentsPanel",
      "RenewalsPanel",
      "PlanMixPanel",
      "AiUsagePanel",
    ]);
    const body = skeleton.slice(
      skeleton.indexOf("function RevenueBones"),
      skeleton.indexOf("export function RevenueSkeleton"),
    );
    const sections = [...body.matchAll(/section="([a-z-]+)"/g)].map(
      (m) => m[1],
    );
    expect(sections).toEqual([
      "headline",
      "attention",
      "trend",
      "payments",
      "renewals",
      "plan-mix",
      "ai-usage",
    ]);
  });

  it("draws the chart block at the chart's own height", () => {
    expect(skeleton).toContain('<SkeletonBlock width="100%" height={160} />');
    expect(code(`${REVENUE_DIR}/trend-panel.tsx`)).toContain("height={160}");
  });
});
