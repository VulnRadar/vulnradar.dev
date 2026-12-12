import type { DevTranslator } from "./types";

/**
 * Why a request failed, in the reader's language, when the status alone says
 * so. The server's own sentence is never shown: it is English, and the Alerts,
 * Schedules and Developer panels read in the account's language. null means the
 * status tells nothing more than the caller's own specific message already does.
 */
export function statusReason(status: number, t: DevTranslator): string | null {
  if (status === 401) return t("reason.signedOut");
  if (status === 403) return t("reason.forbidden");
  if (status === 429) return t("reason.rateLimited");
  if (status === 400 || status === 422) return t("reason.invalid");
  return null;
}
