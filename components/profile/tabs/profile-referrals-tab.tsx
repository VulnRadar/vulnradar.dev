"use client";

import type { ProfileTabProps } from "@/components/profile/types";
import { ReferralsSection } from "@/components/referrals/referrals-section";
import type { ReferralStatus } from "@/components/referrals/referral-status";

/**
 * Account settings > Referrals. The page owns the request (it also decides
 * whether the section is listed at all), so the status comes down as a prop.
 */
export function ProfileReferralsTab({
  onTabChange,
  referral,
  reloadReferral,
}: ProfileTabProps & {
  referral: ReferralStatus;
  reloadReferral: () => void;
}) {
  return (
    <ReferralsSection
      status={referral}
      reload={reloadReferral}
      onGoToGeneral={() => onTabChange("general")}
    />
  );
}
