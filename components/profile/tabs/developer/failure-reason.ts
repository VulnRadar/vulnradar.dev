import type { ScheduleRefusal } from "@/lib/scanner/schedule-service";
import type { DevTranslator } from "./types";

/**
 * Why a request failed, in the reader's language, when the status alone says
 * so. The server's own sentence is never shown: it is English, and the Alerts,
 * Schedules and Developer panels read in the account's language. null means the
 * status tells nothing more than the caller's own specific message already does.
 * A schedule's refusal also names its cause, which says more than its status.
 */
export function statusReason(
  status: number,
  t: DevTranslator,
  cause?: ScheduleRefusal,
): string | null {
  if (cause === "url") return t("reason.url");
  if (cause === "unverified") return t("reason.unverified");
  if (cause === "plan") return t("reason.plan");
  if (status === 401) return t("reason.signedOut");
  if (status === 403) return t("reason.forbidden");
  if (status === 429) return t("reason.rateLimited");
  if (status === 400 || status === 422) return t("reason.invalid");
  return null;
}
