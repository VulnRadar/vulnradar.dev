import { isStaffRole } from "@/lib/auth/permissions-client";
import { isReferralProgramOn } from "@/lib/referrals/program";

export type JoinRefusal =
  "program_off" | "unverified" | "disabled" | "staff" | "impersonating";

export const JOIN_REFUSAL_TEXT: Record<JoinRefusal, string> = {
  program_off: "The referral program is not running right now.",
  unverified:
    "Verify your email address first. Only verified accounts can refer people.",
  disabled: "This account is disabled, so it cannot refer anyone.",
  staff:
    "Staff accounts cannot join, because staff can see and change the referrals they would be paid for.",
  impersonating:
    "You are signed in as this user from the admin panel. Joining or leaving the referral program is not available through an impersonation session.",
};

export interface JoinCandidate {
  emailVerifiedAt: Date | string | null;
  disabledAt: Date | string | null;
  role: string | null;
  impersonatedBy?: number;
}

export type JoinCheck =
  { ok: true } | { ok: false; reason: JoinRefusal; message: string };

/**
 * RF1: who may hold a referral code. Also asked of a code's owner at every
 * sign-up (lib/referrals/attribution.ts), so a code stops attributing the
 * moment its owner is disabled or made staff, without anyone disabling it.
 */
export async function canJoin(user: JoinCandidate): Promise<JoinCheck> {
  const refuse = (reason: JoinRefusal): JoinCheck => ({
    ok: false,
    reason,
    message: JOIN_REFUSAL_TEXT[reason],
  });
  if (!(await isReferralProgramOn())) return refuse("program_off");
  if (user.impersonatedBy) return refuse("impersonating");
  if (user.disabledAt) return refuse("disabled");
  if (isStaffRole(user.role)) return refuse("staff");
  if (!user.emailVerifiedAt) return refuse("unverified");
  return { ok: true };
}
