import { getTranslations } from "next-intl/server";
import { DonateForm } from "@/components/billing/donate-form";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { Button } from "@/components/ui/button";
import { takesDonations } from "@/lib/billing/donation";
import { isStripeEnabled } from "@/lib/billing/stripe";
import { APP_NAME, APP_URL } from "@/lib/config/constants";

/** Where a self-hosted copy sends a donor: the project's own page. */
const PROJECT_DONATE_URL = "https://vulnradar.dev/donate";

export default async function DonatePage({
  searchParams,
}: {
  searchParams: Promise<{ redirect_status?: string | string[] }>;
}) {
  const t = await getTranslations("marketing.donate");
  // Stripe adds this when a payment method had to leave the page to confirm.
  const { redirect_status: returned } = await searchParams;
  const ownPage = takesDonations(APP_URL);
  const open =
    ownPage &&
    isStripeEnabled() &&
    !!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;

  return (
    <PublicPageShell maxWidth="max-w-5xl" padding="py-12 sm:py-16">
      <div className="grid gap-8 lg:grid-cols-[2fr_3fr] lg:gap-14">
        <div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
            {t("title", { app: APP_NAME })}
          </h1>
          <p className="text-muted-foreground leading-relaxed">
            {t("body", { app: APP_NAME })}
          </p>
          <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
            {t("oneTime")}
          </p>
        </div>

        <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
          {open ? (
            <DonateForm
              returned={typeof returned === "string" ? returned : null}
            />
          ) : ownPage ? (
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t("closed")}
            </p>
          ) : (
            <>
              <p className="mb-5 text-sm text-muted-foreground leading-relaxed">
                {t("elsewhere")}
              </p>
              <Button asChild size="lg" className="h-11 px-6">
                <a href={PROJECT_DONATE_URL}>{t("elsewhereLink")}</a>
              </Button>
            </>
          )}
        </section>
      </div>
    </PublicPageShell>
  );
}
