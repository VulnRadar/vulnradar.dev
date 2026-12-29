"use client";

import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROUTES, APP_NAME } from "@/lib/config/client-constants";
import { useVerifySubscription } from "@/hooks/use-verify-subscription";
import { CheckoutMessage } from "@/components/billing/checkout-message";
import { DiscordRoleOffer } from "@/components/billing/discord-role-offer";
import { creditKindBySuccessKind } from "@/components/billing/credit-kinds";
import { EmailLink } from "@/components/shared/email-link";
import { supportEmail } from "@/lib/config/support-email";

export function CheckoutSuccessContent() {
  const t = useTranslations("billing");
  const searchParams = useSearchParams();
  const sessionId = searchParams.get("session_id");
  // This page is the return_url for all four checkout flows, but it only ever
  // knew how to confirm a subscription: a redirect-method credit top-up polled
  // verify-subscription for 22 seconds and then warned that a payment which had
  // actually succeeded could not be confirmed. ?kind= says which flow came back
  // (absent on older links, which were all subscriptions).
  const creditKind = creditKindBySuccessKind(searchParams.get("kind"));
  // Stripe appends this on a redirect-based confirmation. It was ignored
  // entirely, so a genuinely failed payment landed on a page implying success
  // was merely pending.
  const redirectStatus = searchParams.get("redirect_status");
  const paymentFailed =
    redirectStatus === "failed" || redirectStatus === "canceled";

  // Written out verbatim on four of the five screens this component renders,
  // which meant four places to edit if the support address ever moved.
  const supportFootnote = t.rich("success.support", {
    support: (chunks) => (
      <EmailLink
        address={supportEmail()}
        reveal
        className="underline hover:text-foreground"
      >
        {chunks}
      </EmailLink>
    ),
  });

  const { verifying, pending, planName } = useVerifySubscription({
    sessionId,
    autoStart: !creditKind && !paymentFailed,
  });

  if (paymentFailed) {
    return (
      <CheckoutMessage
        tone="error"
        title={t("success.failedTitle")}
        description={t("success.failedBody")}
        action={
          <>
            <Button size="lg" className="h-11 px-6 gap-2" asChild>
              <Link href={ROUTES.PRICING}>{t("backToPlans")}</Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11 px-6 gap-2"
              asChild
            >
              <Link href={ROUTES.DASHBOARD}>{t("backToDashboard")}</Link>
            </Button>
          </>
        }
        footnote={supportFootnote}
      />
    );
  }

  if (creditKind) {
    return (
      <CheckoutMessage
        tone="success"
        title={t("success.creditTitle")}
        description={t(`success.creditBody.${creditKind.id}`, {
          app: APP_NAME,
        })}
        action={
          <>
            <Button size="lg" className="h-11 px-6 gap-2" asChild>
              <Link href={`${ROUTES.PROFILE}?tab=billing`}>
                {t("success.viewBalance")}
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11 px-6 gap-2"
              asChild
            >
              <Link href={ROUTES.DASHBOARD}>{t("backToDashboard")}</Link>
            </Button>
          </>
        }
        footnote={supportFootnote}
      />
    );
  }

  if (verifying) {
    // This screen had no h1 at all, only an h2, on a page whose entire content
    // it is. It gets the same Tier A title as the four states beside it.
    return (
      <CheckoutMessage
        tone="progress"
        title={t("subscription.confirmingTitle")}
        description={t("success.verifyingBody")}
      />
    );
  }

  // Payment succeeded but the plan never confirmed; don't show the success screen.
  if (pending) {
    return (
      <CheckoutMessage
        tone="warning"
        title={t("stillConfirming")}
        description={t("success.pendingBody")}
        action={
          <>
            <Button size="lg" className="h-11 px-6 gap-2" asChild>
              <Link href={`${ROUTES.PROFILE}?tab=billing`}>
                {t("goToBilling")}
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11 px-6 gap-2"
              asChild
            >
              <Link href={ROUTES.DASHBOARD}>{t("backToDashboard")}</Link>
            </Button>
          </>
        }
        footnote={supportFootnote}
      />
    );
  }

  return (
    <CheckoutMessage
      tone="success"
      title={
        planName
          ? t("success.planTitle", { plan: planName })
          : t("success.planTitleFallback")
      }
      description={t("success.planBody", { app: APP_NAME })}
      action={
        <>
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.DASHBOARD}>{t("startScanning")}</Link>
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-11 px-6 gap-2"
            asChild
          >
            <Link href={`${ROUTES.PROFILE}?tab=billing`}>
              {t("success.viewBilling")}
            </Link>
          </Button>
        </>
      }
      footnote={supportFootnote}
    >
      <DiscordRoleOffer />
    </CheckoutMessage>
  );
}
