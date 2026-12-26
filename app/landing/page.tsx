import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { groupNumbers } from "@/lib/i18n/format";
import { Footer } from "@/components/scanner/footer";
import { LandingNav } from "@/components/landing/landing-nav";
import { LandingHero } from "@/components/landing/landing-hero";
import { LandingReadout } from "@/components/landing/landing-readout";
import { LandingSampleFinding } from "@/components/landing/landing-sample-finding";
import { LandingHowItWorks } from "@/components/landing/landing-how-it-works";
import { LandingCategories } from "@/components/landing/landing-categories";
import { LandingFeatures } from "@/components/landing/landing-features";
import { LandingUseCases } from "@/components/landing/landing-use-cases";
import { LandingApiExample } from "@/components/landing/landing-api-example";
import { LandingOpenSource } from "@/components/landing/landing-open-source";
import { LandingRoadmap } from "@/components/landing/landing-roadmap";
import { LandingFaq, type FaqItem } from "@/components/landing/landing-faq";
import { LandingCta } from "@/components/landing/landing-cta";
import { LandingSocialPrompt } from "@/components/landing/landing-social-prompt";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  SoftwareStructuredData,
  SourceCodeStructuredData,
  WebSiteStructuredData,
} from "@/components/seo/structured-data";
import {
  APP_NAME,
  BILLING_ENABLED,
  BILLING_HISTORY_RETENTION,
  BILLING_PLAN_LIMITS,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/constants";
import {
  EXACT_DETERMINISTIC_CHECK_COUNT,
  EXACT_HEURISTIC_CHECK_COUNT,
} from "@/lib/config/check-stats.generated";
import { getCategoryCounts } from "@/lib/scanner/registry";

export const metadata: Metadata = pageMetadata({
  // Brand first on the home page, then the category people search for.
  title: `${APP_NAME}: Open-Source Website Security Scanner`,
  absoluteTitle: true,
  description: `Paste a URL and get ${TOTAL_CHECKS_LABEL} security checks back, from headers, CSP, TLS and cookies to exposed .env files and leaked API keys, each with evidence and a fix.`,
  // Canonicalised to the ROOT. This page is served at "/" (app/page.tsx
  // re-exports it) and still answers at /landing, where browsers that cached
  // the old redirect from "/" end up; both name "/" as the one to index, and
  // the sitemap lists "/" to match.
  path: "/",
});

const FREE_SCANS = BILLING_PLAN_LIMITS.free;
const FREE_RETENTION = BILLING_HISTORY_RETENTION.free;

type Translate = Awaited<ReturnType<typeof getTranslations>>;

// Questions people actually type into search, rendered as text on the page.
// (They are no longer marked up as an FAQPage: Google stopped showing FAQ
// results for every site in 2026.) The first item leads with a crisp,
// self-contained definition an answer engine can quote directly.
function buildFaq(t: Translate, checks: string, categories: number): FaqItem[] {
  const app = APP_NAME;
  // Retention is stored as -1 for "unlimited" (see CONFIG_BILLING_*_RETENTION
  // in lib/config/config-values.ts). It is a different sentence, never the raw
  // number: this FAQ shipped "keeps results for -1 days" to the live site.
  // Same guard components/pricing/pricing-faq.tsx and app/pricing/page.tsx
  // already apply. Only claim paid plans extend retention when retention is
  // actually finite.
  const free = !BILLING_ENABLED
    ? t("faq.free.aNoBilling")
    : FREE_RETENTION === -1
      ? t("faq.free.aUnlimitedHistory", { scans: FREE_SCANS })
      : t("faq.free.aLimited", {
          scans: FREE_SCANS,
          months: Math.max(1, Math.round(FREE_RETENTION / 30.4)),
        });

  return [
    {
      question: t("faq.what.q", { app }),
      answer: t("faq.what.a", {
        app,
        checks,
        categories,
        deterministic: EXACT_DETERMINISTIC_CHECK_COUNT,
        heuristic: EXACT_HEURISTIC_CHECK_COUNT,
      }),
    },
    {
      question: t("faq.openSource.q", { app }),
      answer: t("faq.openSource.a", { app }),
    },
    { question: t("faq.free.q"), answer: free },
    { question: t("faq.install.q"), answer: t("faq.install.a") },
    { question: t("faq.duration.q"), answer: t("faq.duration.a") },
    { question: t("faq.selfHost.q"), answer: t("faq.selfHost.a") },
    { question: t("faq.checks.q"), answer: t("faq.checks.a", { categories }) },
    {
      question: t("faq.injection.q", { app }),
      answer: t("faq.injection.a", { app }),
    },
    { question: t("faq.api.q"), answer: t("faq.api.a") },
    // The comparison pages carry the same objection in English
    // (AGENTIC_PENTEST_FAQ in lib/seo/alternatives.ts). Every vendor there
    // shipped an agentic AI pentest in 2026, so "why not just buy one of
    // those" is a live objection that belongs here too, where most people
    // arrive. It is written out in the catalog so it reads in the visitor's
    // language; tests/components/landing/landing-faq-agentic.test.ts keeps the
    // English one from drifting away from the shared text.
    {
      question: t("faq.agentic.q", { app }),
      answer: t("faq.agentic.a", { app }),
    },
  ];
}

export default async function LandingPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  const t = await getTranslations("landing");
  const counts = getCategoryCounts();
  // Display uses the rounded label, never the live exact total: the owner
  // wants the non-exact form everywhere. The label rounds down, so it is
  // always a number we can back up.
  const checkCount = groupNumbers(TOTAL_CHECKS_LABEL, await getLocale());
  const categoryCount = Object.keys(counts).length;
  const faq = buildFaq(t, checkCount, categoryCount);

  return (
    <SectionWords section="landing">
      <div className="min-h-screen flex flex-col bg-background">
        <WebSiteStructuredData nonce={nonce} />
        <SoftwareStructuredData nonce={nonce} />
        <SourceCodeStructuredData nonce={nonce} />
        <LandingNav />
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0">
          <LandingHero checkCount={checkCount} categoryCount={categoryCount} />
          <LandingReadout checkCount={checkCount} />
          <LandingSampleFinding />
          <LandingHowItWorks categoryCount={categoryCount} />
          <LandingFeatures />
          <LandingCategories />
          <LandingUseCases />
          <LandingApiExample checkCount={checkCount} />
          <LandingOpenSource />
          <LandingRoadmap />
          <LandingFaq items={faq} />
          <LandingCta freeScansPerDay={FREE_SCANS} />
        </main>
        <Footer />
        {/* Last, and fixed, so it paints over the footer rather than pushing
          the page taller. It reveals itself on scroll and only ever once. */}
        <LandingSocialPrompt />
      </div>
    </SectionWords>
  );
}
