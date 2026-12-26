import type { ApiKeyScope } from "@/lib/config/client-constants";
import type { DevTranslator } from "./types";

// Its own file so the loading state can word a key card without the keys
// section behind it.
/** Where each scope's name lives in the catalog. */
export const SCOPE_KEYS: Record<ApiKeyScope, string> = {
  "scan:write": "keys.scopeWrite",
  "scan:read": "keys.scopeRead",
  "scan:delete": "keys.scopeDelete",
  "badge:read": "keys.scopeBadgeRead",
  "badge:write": "keys.scopeBadgeWrite",
  "schedule:read": "keys.scopeScheduleRead",
  "schedule:write": "keys.scopeScheduleWrite",
  "finding:write": "keys.scopeFindingWrite",
  "webhook:read": "keys.scopeWebhookRead",
  "webhook:write": "keys.scopeWebhookWrite",
  "share:write": "keys.scopeShareWrite",
  "tag:write": "keys.scopeTagWrite",
  "domain:read": "keys.scopeDomainRead",
  "domain:write": "keys.scopeDomainWrite",
};

const EXPIRY_WARNING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "expires in 12 days", "expires today" or "expired", for the card's meta line. */
export function expiryText(
  expiresAt: string,
  t: DevTranslator,
  now: number = Date.now(),
): string {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left <= 0) return t("keys.expiredShort");
  const days = Math.floor(left / DAY_MS);
  return days === 0
    ? t("keys.expiresToday")
    : t("keys.expiresIn", { count: days });
}

/** Whether a key has run out, or will within the warning window. */
export function expiryState(
  expiresAt: string | null | undefined,
  now: number = Date.now(),
): { expired: boolean; expiringSoon: boolean } {
  if (!expiresAt) return { expired: false, expiringSoon: false };
  const msLeft = new Date(expiresAt).getTime() - now;
  return {
    expired: msLeft <= 0,
    expiringSoon: msLeft > 0 && msLeft <= EXPIRY_WARNING_DAYS * DAY_MS,
  };
}

/** A key this close to its daily budget says so on the card. */
export const NEAR_LIMIT = 0.9;
