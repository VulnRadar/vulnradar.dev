/**
 * /pricing on a phone (UI audit #7). A four-column rail and a five-column
 * table cannot fit 375px, so the old table slid sideways and left most plans'
 * values behind a gesture nobody finds. A phone now gets a segmented switcher
 * and one plan at a time; sm and up keep every plan side by side.
 *
 * Both layouts are in the markup, and what is checked here is that nothing is
 * lost: for every plan, the phone list shows exactly the value the table shows
 * in that plan's column.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PricingCards, type Plan } from "@/components/pricing/pricing-cards";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PlanSwitcher } from "@/components/pricing/plan-switcher";
import { PRICING_FAQ_IDS, PricingFaq } from "@/components/pricing/pricing-faq";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { PLANS } from "@/lib/billing/catalog";
import { Intl } from "../../_helpers/intl";
import { loadLocale } from "../../lib/i18n/_messages";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

type Pricing = {
  currentPlan: string;
  giftedPlan: string;
  includedStaff: string;
  startFree: string;
  goToScanner: string;
  startFreeLater: string;
  switchYearly: string;
  freeForever: string;
  billedAnnually: string;
  monthly: string;
  yearly: string;
  ctaTitle: string;
  faq: Record<string, { q: string }>;
};
const pricing = loadLocale("en").pricing as unknown as Pricing;

/** What React writes into markup for a catalog sentence. */
const escaped = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");

const planName = (p: { name: string }) => p.name;

function plainText(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function renderFeatures(selectedPlanId: string): string {
  return renderToStaticMarkup(
    <Intl>
      <PricingFeatures
        selectedPlanId={selectedPlanId}
        onSelectPlan={() => {}}
      />
    </Intl>,
  );
}

/** [label, value] for every row of the phone list. */
function phoneRows(html: string): [string, string][] {
  const phone = html.slice(
    html.indexOf("sm:hidden overflow-hidden"),
    html.indexOf('role="region"'),
  );
  return [...phone.matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(
    (m) => [plainText(m[1]), plainText(m[2])],
  );
}

/** [label, value per plan] for every row of the table. */
function tableRows(html: string): [string, string[]][] {
  const table = html.slice(html.indexOf('role="region"'));
  const rows: [string, string[]][] = [];
  for (const tr of table.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)) {
    const label = /<th scope="row"[^>]*>(.*?)<\/th>/.exec(tr[1]);
    if (!label) continue;
    const cells = [...tr[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => {
      const value = plainText(m[1]);
      // A tick or a dash carries its meaning as screen-reader text.
      if (value.endsWith(": not included")) return "Not included";
      if (value.endsWith(": included")) return "Included";
      return value;
    });
    rows.push([plainText(label[1]), cells]);
  }
  return rows;
}

describe("the line-by-line list on a phone", () => {
  it("has the table's rows, in its order, for every plan", () => {
    const tableHtml = renderFeatures(PLANS[0].id);
    const table = tableRows(tableHtml);
    expect(table.length).toBeGreaterThan(10);

    PLANS.forEach((plan, column) => {
      const phone = phoneRows(renderFeatures(plan.id));
      expect(
        phone.map(([label]) => label),
        planName(plan),
      ).toEqual(table.map(([label]) => label));
      expect(
        phone.map(([, value]) => value),
        `${planName(plan)} values`,
      ).toEqual(table.map(([, values]) => values[column]));
    });
  });

  it("changes with the plan: every plan's values are reachable without scrolling", () => {
    const seen = new Set(
      PLANS.map((plan) =>
        phoneRows(renderFeatures(plan.id))
          .map(([, value]) => value)
          .join("|"),
      ),
    );
    expect(seen.size).toBe(PLANS.length);
  });

  it("marks the shown plan as pressed in the switcher, and only that one", () => {
    for (const plan of PLANS) {
      const html = renderFeatures(plan.id);
      const pressed = [
        ...html.matchAll(
          /<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g,
        ),
      ].map((m) => plainText(m[1]));
      expect(pressed).toEqual([planName(plan)]);
    }
  });

  it("keeps the explanation behind an InfoHint beside the heading", () => {
    const html = renderFeatures(PLANS[0].id);
    expect(html).toContain("About these limits");
    expect(plainText(html)).toContain(
      "Every limit that changes between plans, and nothing that does not.",
    );
  });
});

describe("the plan switcher", () => {
  const plans = PLANS.map((p) => ({ id: p.id, name: planName(p) }));
  const html = renderToStaticMarkup(
    <PlanSwitcher
      label="Plan shown"
      plans={plans}
      value={PLANS[2].id}
      onChange={() => {}}
    />,
  );

  it("offers every plan as a button, 44px tall", () => {
    expect(html.match(/<button/g)).toHaveLength(PLANS.length);
    for (const plan of plans) expect(html).toContain(`>${plan.name}</button>`);
    expect(html.match(/min-h-11/g)).toHaveLength(PLANS.length);
  });

  it("is a phone control: gone from sm up, where every plan is on screen", () => {
    expect(html).toMatch(/class="[^"]*\bsm:hidden\b/);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Plan shown"');
  });
});

describe("the plan rail on a phone", () => {
  const plans: Plan[] = PLANS.map((p) => ({
    id: p.id,
    stripeId: p.id === "free" ? null : p.id,
    name: planName(p),
    positioning: "",
    price: p.priceInCents / 100,
    interval: "month",
    monitoredSites: p.limits.scheduledScans,
    popular: p.id === DEFAULT_PHONE_PLAN_ID,
    specs: [
      { label: "Monitored sites", value: String(p.limits.scheduledScans) },
    ],
  }));

  function rail(selectedPlanId: string): string {
    return renderToStaticMarkup(
      <Intl>
        <PricingCards
          plans={plans}
          billing="monthly"
          currentPlan="free"
          isGifted={false}
          isLoggedIn={false}
          isStaff={false}
          universal="Same engine on every plan."
          selectedPlanId={selectedPlanId}
          onSelectPlan={() => {}}
          changesEffectiveDate="2027-03-02"
        />
      </Intl>,
    );
  }

  it("shows the picked plan and hides the other three below sm, keeping all four in the HTML", () => {
    for (const picked of PLANS) {
      const html = rail(picked.id);
      // Each plan's block is the element carrying its heading id.
      const blocks = html.split(/(?=<div class="flex flex-col gap-5)/).slice(1);
      expect(blocks).toHaveLength(PLANS.length);
      for (const block of blocks) {
        const id = /id="plan-([a-z]+)"/.exec(block)![1];
        const hiddenOnPhone = /^<div class="[^"]*\bmax-sm:hidden\b/.test(block);
        expect(hiddenOnPhone, `${id} with ${picked.id} picked`).toBe(
          id !== picked.id,
        );
      }
    }
  });

  it("carries the switcher above the rail and the every-plan note under it", () => {
    const html = rail(PLANS[1].id);
    expect(html).toContain('aria-label="Plan shown"');
    expect(html.indexOf("Plan shown")).toBeLessThan(html.indexOf("plan-free"));
    expect(plainText(html)).toContain("On every plan, free included");
    expect(plainText(html)).toContain("Same engine on every plan.");
  });
});

describe("the page wiring", () => {
  const page = read("app/pricing/page.tsx");

  it("drives the rail and the list from one selection", () => {
    expect(page).toContain("useState(DEFAULT_PHONE_PLAN_ID)");
    expect(page.match(/selectedPlanId={selectedPlanId}/g)).toHaveLength(2);
    expect(page.match(/onSelectPlan={setSelectedPlanId}/g)).toHaveLength(2);
  });

  it("keeps the desktop table: five columns under a scroller with a focus ring", () => {
    const features = read("components/pricing/pricing-features.tsx");
    expect(features).toContain("max-sm:hidden");
    expect(features).toContain("<table");
    expect(features).toContain("min-w-[560px]");
  });

  it("starts the shared selection on a plan that exists", () => {
    expect(PLANS.map((p) => p.id)).toContain(DEFAULT_PHONE_PLAN_ID);
  });
});

describe("the pricing keep-list", () => {
  it("keeps the billing toggle, the every-plan line, the FAQ and the closing CTA", () => {
    // The words live in the catalog now; the components must still read each
    // of them, and the discount badge is a number, not a sentence.
    const hero = read("components/pricing/pricing-hero.tsx");
    for (const key of ["monthly", "yearly"]) expect(hero).toContain(`"${key}"`);
    expect(hero).toContain("twoMonthsFree");
    expect(pricing.monthly).toBe("Monthly");
    expect(pricing.yearly).toBe("Yearly");

    const cards = read("components/pricing/pricing-cards.tsx");
    for (const key of [
      "currentPlan",
      "giftedPlan",
      "includedStaff",
      "startFree",
      "goToScanner",
      "startFreeLater",
      "switchYearly",
      "freeForever",
      "billedAnnually",
    ] as const) {
      expect(cards, key).toContain(`"${key}"`);
      expect(pricing[key], key).toBeTruthy();
    }

    // Every question stays, collapsed, with its answer in the HTML.
    const faq = renderToStaticMarkup(
      <Intl>
        <PricingFaq />
      </Intl>,
    );
    expect(faq.match(/<details/g)).toHaveLength(PRICING_FAQ_IDS.length);
    for (const id of PRICING_FAQ_IDS) {
      expect(faq).toContain(escaped(pricing.faq[id].q));
    }

    const cta = read("components/pricing/pricing-cta.tsx");
    expect(cta).toContain('"ctaTitle"');
    expect(pricing.ctaTitle).toBe("Paste a URL. Get a report. Decide later.");
    expect(cta).not.toContain("ArrowRight");
  });
});
