"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { getTrialNotice } from "@/app/actions/trial";
import { ROUTES } from "@/lib/config/client-constants";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";

interface Notice {
  planName: string;
  endsAt: string;
  amountCents: number;
  interval: "month" | "year";
}

const HOUR_MS = 3_600_000;

/** The Billing section with the cancel confirm already open (TR6): one click there. */
export const TRIAL_CANCEL_HREF = `${ROUTES.PROFILE}?tab=billing&cancel=1`;

/**
 * The reminder the server decides on: shown only inside TRIAL_REMINDER_HOURS of
 * the end of a trial that is still going to charge. It says when and how much,
 * and its one action is the signed-in Billing section, never a link that
 * cancels by itself.
 */
export function TrialEndingNotice({
  initial,
}: {
  /** The notice the server already read for the first paint. */
  initial?: Notice | null;
}) {
  const t = useTranslations("dashboard");
  const fmt = useFormatters();
  const now = useNow();
  const [notice, setNotice] = useState<Notice | null>(initial ?? null);

  useEffect(() => {
    if (initial !== undefined) return;
    let cancelled = false;
    getTrialNotice()
      .then((n) => {
        if (!cancelled) setNotice(n);
      })
      .catch(() => {
        /* no notice is the safe answer */
      });
    return () => {
      cancelled = true;
    };
  }, [initial]);

  if (!notice) return null;
  const left = new Date(notice.endsAt).getTime() - now;
  // The server filtered on the window; a tab left open past the end says nothing.
  if (left <= 0) return null;

  const title =
    left >= 24 * HOUR_MS
      ? t("trialEndingTitleDays", {
          plan: notice.planName,
          days: Math.ceil(left / (24 * HOUR_MS)),
        })
      : t("trialEndingTitleHours", {
          plan: notice.planName,
          hours: Math.max(1, Math.ceil(left / HOUR_MS)),
        });
  const amount =
    fmt.number(notice.amountCents / 100, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) ?? `$${(notice.amountCents / 100).toFixed(2)}`;

  return (
    <InlineAlert
      tone="warning"
      live="off"
      title={title}
      actions={
        <Button size="sm" className="h-8" asChild>
          <Link href={TRIAL_CANCEL_HREF}>{t("trialEndingAction")}</Link>
        </Button>
      }
    >
      <span data-qa="trial-ending-notice">
        {t("trialEndingBody", {
          date: fmt.date(notice.endsAt) ?? "",
          amount,
          plan: notice.planName,
          interval: t(
            notice.interval === "year"
              ? "trialIntervalYearly"
              : "trialIntervalMonthly",
          ),
        })}
      </span>
    </InlineAlert>
  );
}
