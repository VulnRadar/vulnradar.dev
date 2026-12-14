"use client";

import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { useReferralStatus } from "@/components/referrals/use-referral-status";
import { formatCreditAmount } from "@/components/referrals/referral-status";

/**
 * One line in the delete-account dialog: unpaid referral credit goes with the
 * account. Mounted with the dialog, so the request is made only for someone
 * who is about to read it; nothing when the program is off or nothing is
 * pending.
 */
export function ForfeitedCreditNotice() {
  const t = useTranslations("referrals");
  const fmt = useFormatters();
  const { status } = useReferralStatus();
  if (status.kind !== "ready" || status.data.stats.pendingCents <= 0) {
    return null;
  }
  return (
    <p className="text-sm text-foreground">
      {t("forfeit", {
        amount: formatCreditAmount(fmt, status.data.stats.pendingCents),
      })}
    </p>
  );
}
