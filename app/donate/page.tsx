"use client";

import { useEffect } from "react";
import { Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { APP_NAME } from "@/lib/config/client-constants";

const STRIPE_DONATE_URL = "https://buy.stripe.com/eVq5kEciX75B9y3eIG2Ji04";

export default function DonatePage() {
  const t = useTranslations("marketing.donate");
  useEffect(() => {
    // location.replace, not location.href: href left /donate in the history
    // stack, so pressing Back from Stripe returned here and re-fired the
    // redirect 100ms later, trapping the user in a loop.
    const timeout = setTimeout(() => {
      window.location.replace(STRIPE_DONATE_URL);
    }, 100);

    return () => clearTimeout(timeout);
  }, []);

  return (
    <PublicPageShell maxWidth="max-w-sm" padding="py-16 sm:py-24">
      <div className="text-center">
        <Heart
          className="h-9 w-9 text-primary mx-auto mb-6"
          fill="currentColor"
          aria-hidden="true"
        />

        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance text-foreground">
          {t("title", { app: APP_NAME })}
        </h1>
        <p className="text-muted-foreground leading-relaxed mb-8">
          {t("body", { app: APP_NAME })}
        </p>

        <p
          className="flex items-center justify-center gap-2 text-sm text-muted-foreground mb-6"
          role="status"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin"
          />
          {t("redirecting")}
        </p>

        {/* Rendered unconditionally. The old version hid this button the moment
            the redirect fired, which is exactly the moment it is needed: if the
            automatic redirect is blocked, this is the only way through, and it
            was replaced by a thank-you for a donation that had not happened. */}
        <Button asChild size="lg" className="h-11 px-6">
          <a href={STRIPE_DONATE_URL}>{t("continue")}</a>
        </Button>
        {/* Full-strength --muted-foreground: the token is tuned to 5.84:1 in
            light and 5.90:1 in dark, and a /70 variant took 12px text under
            AA in both. */}
        <p className="text-xs text-muted-foreground mt-4 leading-relaxed">
          {t("fallback")}
        </p>
      </div>
    </PublicPageShell>
  );
}
