/**
 * The credits and checkout pages in German.
 *
 * One render per surface through a real provider: the words on the page have
 * to be the catalog's German and none of the English they used to be written
 * in. No DOM in this suite, like the footer's: renderToStaticMarkup.
 */
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { textOf } from "../../lib/i18n/_chrome";
import type { CreditSnapshot } from "@/components/billing/credit-usage";

vi.mock("@stripe/stripe-js", () => ({ loadStripe: () => null }));
vi.mock("@/app/actions/trial", () => ({
  getTrialOffer: async () => null,
  getTrialNotice: async () => null,
}));
vi.mock("@/app/actions/stripe", () => ({
  createSubscription: vi.fn(),
  confirmSubscription: vi.fn(),
  createAiCreditPaymentIntent: vi.fn(),
  confirmAiCreditPurchase: vi.fn(),
  createGithubCreditPaymentIntent: vi.fn(),
  confirmGithubCreditPurchase: vi.fn(),
  createBrowserbaseCreditPaymentIntent: vi.fn(),
  confirmBrowserbaseCreditPurchase: vi.fn(),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ isStaff: false }),
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
const search = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.query),
}));
vi.mock("@/hooks/use-verify-subscription", () => ({
  useVerifySubscription: () => ({
    verifying: false,
    pending: false,
    planName: "Pro Supporter",
  }),
}));

const { CreditsOverview } =
  await import("@/components/billing/credits-overview");
const { CreditTopUp } = await import("@/components/billing/credit-topup");
const { CheckoutShell } = await import("@/components/billing/checkout-shell");
const { CheckoutSkeleton } =
  await import("@/components/billing/checkout-skeleton");
const { CreditTopUpSkeleton, CreditsHubSkeleton } =
  await import("@/components/billing/credits-skeleton");
const { CheckoutReturningMessage } =
  await import("@/components/billing/checkout-message");
const { StripeCheckout } = await import("@/components/billing/stripe-checkout");
const { default: CheckoutPage } =
  await import("@/app/checkout/[productId]/page");
const { CheckoutSuccessContent } =
  await import("@/app/checkout/success/checkout-success-content");
const { default: CheckoutError } = await import("@/app/checkout/error");

const de = CATALOG.de.billing;
const en = CATALOG.en.billing;

function render(locale: Locale, node: ReactNode): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>,
  );
}

const snapshot = (over: Partial<CreditSnapshot>): CreditSnapshot => ({
  kindId: "ai",
  purchased: 1_000_000,
  freeLimit: 400_000,
  freeUsed: 100_000,
  resetsAt: "2026-12-14T09:30:00.000Z",
  windowHours: 5,
  usingOwnKey: false,
  ...over,
});

/** Whole sentences, so the check does not trip on a name both languages share. */
function expectGerman(html: string, german: string[], english: string[]) {
  const text = textOf(html);
  for (const sentence of german) expect(text).toContain(sentence);
  for (const sentence of english) expect(text).not.toContain(sentence);
}

describe("the credits hub in German", () => {
  const html = render(
    "de",
    <CreditsOverview
      snapshots={{
        ai: snapshot({}),
        github: snapshot({ kindId: "github", freeLimit: 0 }),
        browser: snapshot({
          kindId: "browser",
          purchased: 90.5,
          freeLimit: 60,
          freeUsed: 12.5,
          resetsAt: "2026-12-31T23:00:00.000Z",
          windowHours: 0,
        }),
      }}
    />,
  );

  it("reads every sentence from the catalog", () => {
    expectGerman(
      html,
      [
        de.overview.heading,
        de.overview.lead,
        de.kinds.ai.name,
        de.kinds.github.buys,
        de.kinds.browser.name,
        "gekaufte Tokens",
        "gekaufte Minuten",
        "Tokens kaufen",
        "Minuten kaufen",
      ],
      [en.overview.lead, en.kinds.ai.name, en.kinds.browser.buys, "Buy tokens"],
    );
  });

  it("writes the allowance, its reset and the numbers in German", () => {
    const text = textOf(html);
    expect(text).toContain("300.000 von 400.000 kostenlosen Tokens");
    expect(text).toContain("in diesem 5-Stunden-Fenster");
    expect(text).toContain("keine kostenlosen Tokens");
    // The monthly one resets on a date alone, in the language's own order.
    expect(text).toContain("in diesem Monat");
    expect(text).toContain("31. Dez.");
    expect(text).toContain("UTC");
    expect(text).toContain("90,5");
  });

  it("names the hint and the profile link from the catalog", () => {
    expect(html).toContain(`aria-label="${de.overview.hintLabel}"`);
    expect(textOf(html)).toContain("Profil, Abrechnung");
    expect(html).not.toContain(en.overview.hintLabel);
  });
});

describe("a top-up page in German", () => {
  const html = render(
    "de",
    <CreditTopUp kindId="browser" snapshot={snapshot({ purchased: 1 })} />,
  );

  it("reads the heading, the ladder and the small print from the catalog", () => {
    expectGerman(
      html,
      [
        de.kinds.browser.name,
        de.topup.allCredits,
        de.topup.pickAmount,
        de.oneTime,
        "Minuten pro Dollar",
      ],
      [
        en.topup.pickAmount,
        "one-time",
        "per dollar",
        "All credits",
        en.kinds.browser.name,
      ],
    );
  });

  it("prints prices the way German does", () => {
    expect(textOf(html)).toMatch(/\d+ \$/);
    expect(textOf(html)).not.toMatch(/\$\d/);
  });
});

describe("the checkout page in German", () => {
  const params = Object.assign(
    Promise.resolve({ productId: "pro_supporter_yearly" }),
    {
      status: "fulfilled" as const,
      value: { productId: "pro_supporter_yearly" },
    },
  );
  const html = render("de", <CheckoutPage params={params} />);

  it("reads the heading, the order summary and the terms from the catalog", () => {
    expectGerman(
      html,
      [
        de.checkout.headingYearly,
        de.checkout.yearlySubscription,
        de.checkout.discountIncluded,
        de.checkout.whatsIncluded,
        de.paymentDetails,
        de.totalToday,
        "Jahresrabatt (20 %)",
        "Nutzungsbedingungen",
        "Datenschutzerklärung",
        de.backToPlans,
      ],
      [
        en.checkout.headingYearly,
        en.checkout.whatsIncluded,
        "Payment details",
        "Total today",
        "Back to plans",
        "Terms of Service",
      ],
    );
  });

  it("names the payment column's placeholder in German", () => {
    expect(html).toContain(`>${de.skeleton.payment}</span>`);
    expect(html).not.toContain("Loading payment form");
  });

  it("states the scans a day as a German plural", () => {
    expect(textOf(html)).toMatch(/erlaubt \d+ Scans pro Tag/);
  });
});

describe("the plan switch panel in German", () => {
  const html = render(
    "de",
    <StripeCheckout
      productId="pro_supporter_monthly"
      planName="Pro Supporter"
      amountCents={1000}
      hasActiveSubscription
    />,
  );

  it("reads the explanation and the button from the catalog", () => {
    expectGerman(
      html,
      [de.subscription.switchBody, "Zu Pro Supporter wechseln"],
      ["You already have a subscription", "Switch to"],
    );
  });
});

describe("the success page in German", () => {
  it("says a credit top-up arrived, in the kind's own words", () => {
    search.query = "kind=browser-credits";
    const html = render("de", <CheckoutSuccessContent />);
    expectGerman(
      html,
      [de.success.creditTitle, "Live-Browser-Minuten", de.success.viewBalance],
      [en.success.creditTitle, "Payment received"],
    );
  });

  it("says a bank refusal in German", () => {
    search.query = "redirect_status=failed";
    const html = render("de", <CheckoutSuccessContent />);
    expectGerman(
      html,
      [de.success.failedTitle, de.success.failedBody, de.backToPlans],
      [en.success.failedTitle, "Back to plans"],
    );
  });

  it("names the plan the reader is on", () => {
    search.query = "session_id=cs_test";
    const html = render("de", <CheckoutSuccessContent />);
    expectGerman(
      html,
      ["Du bist jetzt im Tarif Pro Supporter", de.startScanning],
      ["You are on", "Start scanning"],
    );
  });
});

describe("the small checkout pieces in German", () => {
  it("translates the shell's way back and every skeleton's name", () => {
    const shell = render("de", <CheckoutShell>x</CheckoutShell>);
    expectGerman(shell, [de.backToPlans], ["Back to plans"]);

    const skeletons = render(
      "de",
      <>
        <CheckoutSkeleton />
        <CreditTopUpSkeleton />
        <CreditsHubSkeleton />
      </>,
    );
    for (const label of [
      de.skeleton.checkout,
      de.skeleton.creditOptions,
      de.skeleton.credits,
    ]) {
      expect(skeletons).toContain(`>${label}</span>`);
    }
    expect(skeletons).not.toContain("Loading ");
    // The payment column's own placeholder is one region of its own, and the
    // order page's skeleton draws its blocks inside its region, not a second one.
    expect(skeletons).not.toContain(de.skeleton.payment);
  });

  it("translates the screen shown on the way back from Stripe", () => {
    expectGerman(
      render("de", <CheckoutReturningMessage />),
      [de.returning.title, de.returning.body],
      [en.returning.title],
    );
  });

  it("translates the route's error boundary", () => {
    expectGerman(
      render("de", <CheckoutError error={new Error("x")} reset={() => {}} />),
      [de.error.title, de.error.description],
      [en.error.title],
    );
  });
});

describe("the same pages in English", () => {
  it("still read as they did", () => {
    search.query = "";
    const text = textOf(
      render(
        "en",
        <CreditTopUp kindId="ai" snapshot={snapshot({ purchased: 1 })} />,
      ),
    );
    expect(text).toContain("AI credits");
    expect(text).toContain("Pick an amount");
    expect(text).toContain("tokens per dollar");
    expect(text).toContain(
      "300,000 of 400,000 free tokens left this 5-hour window",
    );
    expect(text).toContain("$10");
  });
});

describe("every billing message formats in every language", () => {
  type Tree = { [key: string]: string | Tree };
  const leaves = (tree: Tree, prefix = ""): [string, string][] =>
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === "string"
        ? [[`${prefix}${key}`, value] as [string, string]]
        : leaves(value, `${prefix}${key}.`),
    );

  // Every argument any message takes, with a value of the right kind: a
  // message that throws for one of them is one the page would throw on.
  const args = {
    count: 3,
    amount: "3",
    price: "$10",
    unit: "tokens",
    units: "3 tokens",
    left: "2",
    limit: "5",
    resets: "Dec 14",
    hours: 5,
    app: "VulnRadar",
    meter: "AI verification",
    plan: "Pro",
    product: "Pro",
    pro: "Pro",
    elite: "Elite",
    percent: "20%",
    rate: "4",
    days: 7,
    today: "$0.00",
    date: "Dec 21, 2026",
    interval: "monthly",
    reason: "Free trials are not available right now.",
  };
  const tags = Object.fromEntries(
    ["strong", "link", "terms", "privacy", "support"].map((tag) => [
      tag,
      (chunks: unknown) => String(chunks),
    ]),
  );

  it.each(LOCALES)("%s has well-formed ICU for every key", (locale) => {
    const t = createTranslator({
      locale,
      messages: CATALOG[locale],
      namespace: "billing",
      onError: (error) => {
        throw error;
      },
    });
    // The keys come from the files, so the typed signature has nothing to say.
    const rich = t.rich as unknown as (key: string, values: object) => unknown;
    for (const [key] of leaves(CATALOG[locale].billing as Tree)) {
      expect(() => rich(key, { ...args, ...tags }), key).not.toThrow();
    }
  });

  it("says a million tokens the way Spanish does", () => {
    const t = createTranslator({
      locale: "es",
      messages: CATALOG.es,
      namespace: "billing",
    });
    expect(t("units.tokens", { count: 1_000_000, amount: "1.000.000" })).toBe(
      "1.000.000 de tokens",
    );
    expect(t("units.tokens", { count: 1, amount: "1" })).toBe("1 token");
  });
});
