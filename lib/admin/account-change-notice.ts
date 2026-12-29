/**
 * Telling someone that staff changed their account.
 *
 * Most admin actions on a user changed the account and told nobody: a plan
 * gifted, credits removed, scans or webhooks deleted, the AI assistant turned
 * off, the address marked unverified. The account owner found out by noticing.
 * Every such action now leaves a notice in the bell, and the ones that change
 * how they get in or what they keep also send the mail
 * (adminAccountNoticeEmail). Both say what changed and that our staff did it,
 * never who: no staff name, no address, and never an internal note or reason.
 *
 * The bell row is keyed (`accountChange` in the notifications catalog), so it
 * renders in the reader's language when they open it. Values that read
 * differently by language, such as a date, are formatted for the recipient
 * before they are stored.
 */
import { ROUTES } from "@/lib/config/constants";
import { createUserNotification } from "@/lib/notifications/user-notifications";
import { getTranslator } from "@/lib/i18n/translate";
import { logError } from "@/lib/logging/log";

/** The branches of `accountChange.message`. */
export type AccountChange =
  | "role"
  | "plan"
  | "name"
  | "nameCleared"
  | "email"
  | "passwordSet"
  | "passwordReset"
  | "sessionsRevoked"
  | "apiKeyRevoked"
  | "apiKeysRevoked"
  | "enabled"
  | "badgeAwarded"
  /** The same, for a badge this account could also show as a Discord role. */
  | "badgeAwardedRole"
  | "badgeRevoked"
  | "recoveryCode"
  | "scansDeleted"
  | "webhooksDeleted"
  | "schedulesDeleted"
  | "rateLimitsCleared"
  | "dailyLimitReset"
  | "aiUsageReset"
  | "githubReviewReset"
  | "githubTrialReset"
  | "aiBanned"
  | "aiUnbanned"
  | "emailVerified"
  | "emailUnverified"
  | "avatarCleared"
  | "giftGranted"
  | "giftRevoked"
  | "creditsGranted"
  | "creditsRemoved"
  | "trialAllowed";

export type AccountChangeValues = Record<string, string | number>;

/**
 * Puts one notice in the account's bell. Never throws: the change it reports
 * has already been made and audited, and a failed notice must not turn that
 * into an error for the staff member who made it.
 */
export async function noticeAccountChange(
  userId: number,
  change: AccountChange,
  values: AccountChangeValues = {},
): Promise<void> {
  try {
    const params = { ...values, change };
    // The English is stored as well, for a client from before keyed rows.
    const t = await getTranslator("en");
    await createUserNotification({
      userId,
      type: "account_change",
      title: t("notifications.accountChange.title"),
      message: t("notifications.accountChange.message", params),
      key: "accountChange",
      params,
      actionLabel: t("notifications.accountChange.action"),
      actionUrl:
        change === "badgeAwardedRole"
          ? `${ROUTES.PROFILE}?tab=social`
          : ROUTES.PROFILE,
    });
  } catch (err) {
    logError("admin", "could not notify an account of a staff change", err, {
      userId,
      change,
    });
  }
}
