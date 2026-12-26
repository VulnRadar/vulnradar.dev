import Link from "next/link";
import { useTranslations } from "next-intl";

import { APP_NAME } from "@/lib/config/constants";
import { OPERATOR } from "@/lib/config/operator";
import { getSettings } from "@/lib/config/runtime-config";
import { LegalLanguageNotice } from "@/components/legal";
import { useFormatters } from "@/lib/i18n/hooks";

import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { InlineLink } from "@/components/shared/inline-link";
import { CONFIG_PRIVACY_UPDATED_AT } from "@/lib/config/config-values";
import { termsShownDate } from "@/lib/auth/terms-revision";

const legalPages = [
  { href: "/legal/terms", key: "terms" },
  { href: "/legal/privacy", key: "privacy" },
  { href: "/legal/acceptable-use", key: "acceptable-use" },
  { href: "/legal/disclaimer", key: "disclaimer" },
  { href: "/legal/accessibility", key: "accessibility" },
  { href: "/legal/dmca", key: "dmca" },
  { href: "/legal/refunds", key: "refunds" },
  { href: "/legal/support", key: "support" },
  { href: "/legal/referral-program", key: "referral-program" },
] as const;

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
  return <LegalIndex lastRevised={lastRevised} />;
}

function LegalIndex({ lastRevised }: { lastRevised: string }) {
  const t = useTranslations("legal");
  const fmt = useFormatters({ timeZone: "UTC" });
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
          {t("title")}
        </h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          {t.rich(OPERATOR.name ? "introNamed" : "introUnnamed", {
            app: APP_NAME,
            operator: OPERATOR.legalParty,
            date: fmt.longDate(lastRevised) ?? lastRevised,
            time: (chunks) => <time dateTime={lastRevised}>{chunks}</time>,
          })}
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
                {t(`pages.${page.key}.title`)}
              </Link>
            </dt>
            <dd className="max-w-prose text-sm leading-relaxed text-muted-foreground">
              {t(`pages.${page.key}.description`)}
            </dd>
          </div>
        ))}
      </dl>

      <p className="max-w-prose text-xs text-muted-foreground">
        {t.rich("technical", {
          docs: (chunks) => <InlineLink href="/docs">{chunks}</InlineLink>,
          contact: (chunks) => (
            <InlineLink href="/contact">{chunks}</InlineLink>
          ),
        })}
      </p>
    </div>
  );
}
