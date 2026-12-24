/**
 * The four plans on /pricing (owner spec, 2026-12-20): the headline is
 * monitored sites with their cadence, history reads in months and years, the
 * gated features sit on the plan the routes gate them on, and no retired plan
 * name or unbuilt feature is on the page.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PricingFaq } from "@/components/pricing/pricing-faq";
import { cadenceLabel, historyLabel } from "@/components/pricing/plan-words";
import { PLANS } from "@/lib/billing/catalog";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { Intl } from "../../_helpers/intl";

const t = (key: string, values?: Record<string, string | number>) =>
  values ? `${key}:${Object.values(values).join(",")}` : key;

describe("plan words", () => {
  it("names the cadence from the shortest interval the plan allows", () => {
    expect(cadenceLabel(168, t)).toBe("cadenceWeekly");
    expect(cadenceLabel(24, t)).toBe("cadenceDaily");
    expect(cadenceLabel(6, t)).toBe("cadenceEvery:6");
    expect(cadenceLabel(1, t)).toBe("cadenceHourly");
  });

  it("reads a history window in months below a year and years above it", () => {
    expect(historyLabel(183, t)).toBe("historyMonths:6");
    expect(historyLabel(730, t)).toBe("historyYears:2");
    expect(historyLabel(1095, t)).toBe("historyYears:3");
    expect(historyLabel(2555, t)).toBe("historyYears:7");
    expect(historyLabel(-1, t)).toBe("unlimited");
  });
});

describe("the comparison table", () => {
  const html = renderToStaticMarkup(
    <Intl>
      <PricingFeatures selectedPlanId="pro" onSelectPlan={() => {}} />
    </Intl>,
  );
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("leads with monitored sites and their cadence on every plan", () => {
    for (const [count, cadence] of [
      ["2", "weekly"],
      ["10", "daily"],
      ["30", "every 6 hours"],
      ["100", "hourly"],
    ]) {
      expect(text).toContain(`${count}, ${cadence}`);
    }
  });

  it("shows history as months and years, never as days", () => {
    for (const span of ["6 months", "2 years", "3 years", "7 years"]) {
      expect(text).toContain(span);
    }
    expect(text).not.toContain("183 days");
  });

  it("puts a gated feature on its plan and above, and says nothing about unbuilt ones", () => {
    // Slack/Discord/Teams alerts: Pro and up, so one dash (Free) and three ticks.
    const row =
      /Slack, Discord and Microsoft Teams alerts<\/th>(.*?)<\/tr>/.exec(
        html,
      )![1];
    expect(row.match(/: included/g)).toHaveLength(PLANS.length - 1);
    expect(row.match(/: not included/g)).toHaveLength(1);
    for (const unbuilt of [
      "SSO",
      "Jira",
      "Linear",
      "PagerDuty",
      "Vanta",
      "white-label",
      "audit log",
      "SLA",
    ]) {
      expect(text).not.toContain(unbuilt);
    }
  });

  it("names no retired plan", () => {
    expect(text).not.toMatch(/Supporter|Elite|Core\b/);
  });
});

describe("the pricing catalog", () => {
  it("names no retired plan in any language", () => {
    for (const locale of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      const words = JSON.stringify(CATALOG[locale].pricing);
      expect(words, locale).not.toMatch(/Supporter|Elite|\bCore\b/);
    }
  });

  it("answers the downgrade question with the history window, not days", () => {
    const html = renderToStaticMarkup(
      <Intl>
        <PricingFaq />
      </Intl>,
    );
    expect(html).toContain("older than 6 months");
  });
});
