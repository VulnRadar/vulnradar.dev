import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  SoftwareStructuredData,
  WebPageStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME, BILLING_ENABLED } from "@/lib/config/constants";
import { getFreePlan, getPaidPlans } from "@/lib/billing/catalog";
import { getTrialOffer } from "@/app/actions/trial";
import { loadPricingViewer } from "@/lib/billing/pricing-viewer";
import { firstPaint } from "@/lib/database/first-paint";
import { PricingViewerProvider } from "@/components/pricing/pricing-viewer";
import { TrialOfferProvider } from "@/components/pricing/trial-offer-hint";

// Cheapest paid plan, derived so the copy never drifts from the catalog.
const CHEAPEST_PAID =
  Math.min(...getPaidPlans().map((p) => p.priceInCents)) / 100;

// The price in the title is derived for the same reason the one in the
// description below it is: a title is the single most-read string this page
// publishes, and it read "From $5/mo" as a literal while the sentence under
// it computed the same figure from the catalog. Two renderings of one number,
// one of which cannot follow a price change.
const TITLE = `Pricing: Free Tier and Plans From $${CHEAPEST_PAID}/mo`;
const DESCRIPTION = `${APP_NAME} pricing: a free tier that watches ${getFreePlan().limits.scheduledScans} sites every week with no card, then paid plans from $${CHEAPEST_PAID} a month. Every check runs on every plan.`;

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: "/pricing",
  keywords: [
    "vulnerability scanner pricing",
    "vulnerability assessment pricing",
    "vulnerability assessment cost",
    "vulnerability management pricing",
    "vulnerability scanning service pricing",
    "web application scanning pricing",
    "free security scanner",
    "web security scanner cost",
  ],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  const [trial, viewer] = await Promise.all([
    BILLING_ENABLED ? firstPaint("trial offer", getTrialOffer, null) : null,
    firstPaint("pricing viewer", loadPricingViewer, null),
  ]);
  return (
    <SectionWords section="pricing">
      <>
        {/* A first visit with a session has no cached sign-in yet, and the header
          swapped its buttons once /auth/me answered. */}
        {viewer?.me && (
          <script
            nonce={nonce}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{
              __html:
                'document.documentElement.setAttribute("data-vr-auth","1")',
            }}
          />
        )}
        <WebPageStructuredData
          path="/pricing"
          name={TITLE}
          description={DESCRIPTION}
          nonce={nonce}
        />
        {/* SoftwareStructuredData has taken an `offers` prop since it was
          written and not one of its five call sites passed anything, so the
          branch that emits prices was dead and no page was eligible for the
          software rich result's price line. This is the page whose prices
          are the point, and the offers below are the same catalog the cards
          on it render, so the structured data cannot advertise a price the
          page does not show. Gated on BILLING_ENABLED: with billing off,
          nothing is for sale and publishing prices would be a lie. */}
        {BILLING_ENABLED && (
          <SoftwareStructuredData
            offers={getPaidPlans().map((p) => ({
              name: p.name,
              priceInCents: p.priceInCents,
            }))}
            nonce={nonce}
          />
        )}
        <TrialOfferProvider value={trial?.eligible ? trial : null}>
          <PricingViewerProvider value={viewer}>
            {children}
          </PricingViewerProvider>
        </TrialOfferProvider>
      </>
    </SectionWords>
  );
}
