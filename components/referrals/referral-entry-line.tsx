"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import { useReferralStatus } from "@/components/referrals/use-referral-status";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

const LINK_CLASS = cn(
  "-my-1.5 block rounded-sm py-1.5 text-sm text-primary underline-offset-4 hover:underline",
  focus.ring,
);

/**
 * The one line that points at the Referrals section: under the plan on the
 * billing tab (`onOpen` switches the section in place) and on the pricing
 * page. Drawn only for a signed-in member while the program is on and the
 * route has said what the discount is; never for a visitor and never when
 * billing is off, since the percent is read from the program, not typed here.
 */
export function ReferralEntryLine({
  variant,
  signedIn = true,
  onOpen,
  className,
}: {
  variant: "billing" | "pricing";
  signedIn?: boolean;
  onOpen?: () => void;
  className?: string;
}) {
  const tReferrals = useTranslations("referrals");
  const tPricing = useTranslations("pricing");
  const { status } = useReferralStatus(signedIn);
  if (status.kind !== "ready" || !status.data.program) return null;
  const values = { percent: status.data.program.discountPercent };
  const href = `${ROUTES.PROFILE}?tab=referrals`;

  if (variant === "billing" && onOpen) {
    return (
      <p className={className}>
        <button
          type="button"
          onClick={onOpen}
          className={cn(LINK_CLASS, "text-left")}
        >
          {tReferrals("entry.billing", values)}
        </button>
      </p>
    );
  }
  return (
    <p className={className}>
      <Link href={href} className={LINK_CLASS}>
        {variant === "billing"
          ? tReferrals("entry.billing", values)
          : tPricing("referralLine", values)}
      </Link>
    </p>
  );
}
