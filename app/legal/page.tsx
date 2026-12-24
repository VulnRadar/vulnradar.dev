import Link from "next/link";
import { APP_NAME } from "@/lib/config/constants";
import { OPERATOR } from "@/lib/config/operator";
import { getSettings } from "@/lib/config/runtime-config";
import { LegalLanguageNotice } from "@/components/legal";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { InlineLink } from "@/components/shared/inline-link";
import { CONFIG_PRIVACY_UPDATED_AT } from "@/lib/config/config-values";
import { termsShownDate } from "@/lib/auth/terms-revision";

const legalPages = [
  {
    href: "/legal/terms",
    title: "Terms of Service",
    description:
      "What you're agreeing to by using an account: authorized scanning only, account responsibilities, API limits, and liability.",
  },
  {
    href: "/legal/privacy",
    title: "Privacy Policy",
    description:
      "What we collect, how passwords and API keys are hashed and encrypted, retention windows, GDPR and CCPA rights.",
  },
  {
    href: "/legal/acceptable-use",
    title: "Acceptable Use Policy",
    description:
      "The authorization requirement in plain terms: what you may and may not scan, and what happens if you don't.",
  },
  {
    href: "/legal/disclaimer",
    title: "Disclaimer",
    description:
      "Scan results are informational, not a warranty or a penetration test. No warranty, liability caps, legal compliance.",
  },
  {
    href: "/legal/accessibility",
    title: "Accessibility Statement",
    description:
      "Conformance target, what's built in today, and how to report a barrier we missed.",
  },
  {
    href: "/legal/dmca",
    title: "DMCA & Copyright Policy",
    description:
      "How to file a copyright notice or a counter-notification, and where it goes.",
  },
  {
    href: "/legal/refunds",
    title: "Refund Policy",
    description:
      "14 days on your first paid purchase, how renewals and credit packs are treated, and how to cancel.",
  },
  {
    href: "/legal/support",
    title: "Support Terms",
    description:
      "How quickly support replies, which hours it covers, and where security reports go instead.",
  },
  {
    href: "/legal/referral-program",
    title: "Referral Program Terms",
    description:
      "Who can join, how a referral is counted, what each side gets and when, and when credit is taken back. Versioned and dated on its own.",
  },
];

export default async function LegalIndexPage() {
  const { TERMS_UPDATED_AT: termsUpdatedAt, TERMS_REVISED_AT: termsRevisedAt } =
    await getSettings(["TERMS_UPDATED_AT", "TERMS_REVISED_AT"] as const);
  // The documents no longer share one date (the privacy policy and the terms
  // each carry their own), so this names the most recent change rather than
  // claiming all six moved together.
  const lastRevised = termsShownDate(
    termsShownDate(termsUpdatedAt, termsRevisedAt),
    CONFIG_PRIVACY_UPDATED_AT,
  );
  const lastUpdatedDisplay = new Date(
    `${lastRevised}T00:00:00Z`,
  ).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <div className="space-y-8">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Legal", path: "/legal" },
        ]}
      />
      <div>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
          Legal
        </h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          The documents that govern using {APP_NAME}, {OPERATOR.operatedBy}. The
          most recent change was on{" "}
          <time dateTime={lastRevised}>{lastUpdatedDisplay}</time>.
        </p>
        <LegalLanguageNotice className="mt-5" />
      </div>

      <dl className="divide-y divide-border/50 border-y border-border/50">
        {legalPages.map((page) => (
          <div
            key={page.href}
            className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-6"
          >
            <dt>
              <Link
                href={page.href}
                // block + py, pulled back by the negative margin: the row is
                // py-4 but the tappable part was the 20px of text inside it,
                // under WCAG 2.2's 24px minimum. Same fix as the /docs index.
                className="-my-1.5 block rounded-sm py-1.5 text-sm font-medium text-foreground hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {page.title}
              </Link>
            </dt>
            <dd className="max-w-prose text-sm leading-relaxed text-muted-foreground">
              {page.description}
            </dd>
          </div>
        ))}
      </dl>

      <p className="max-w-prose text-xs text-muted-foreground">
        Looking for the technical side instead? The{" "}
        <InlineLink href="/docs">documentation</InlineLink> covers the API,
        self-hosting, and rate limits. Questions about any of the above go
        through <InlineLink href="/contact">contact</InlineLink>.
      </p>
    </div>
  );
}
