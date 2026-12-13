import { pluralize } from "@/lib/ui/plural";

/**
 * How long a new API key may live, shared by POST /keys, which validates the
 * choice, and the create form, which offers it. No server import, so the
 * profile screen can read it.
 */
export const API_KEY_LIFETIME_DAYS = [30, 90, 365] as const;
export type ApiKeyLifetimeDays = (typeof API_KEY_LIFETIME_DAYS)[number];

/** The form's choice: a number of days, or a key that never expires. */
export type ApiKeyLifetime = ApiKeyLifetimeDays | "never";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The request body's expiresInDays as days, or null for a key that never
 * expires. Absent, null and "never" all mean never, which is what every
 * caller written before expiry existed sends. Anything else is undefined, an
 * invalid request rather than a quietly immortal key.
 */
export function parseApiKeyLifetime(
  value: unknown,
): ApiKeyLifetimeDays | null | undefined {
  if (value === undefined || value === null || value === "never") return null;
  return (API_KEY_LIFETIME_DAYS as readonly unknown[]).includes(value)
    ? (value as ApiKeyLifetimeDays)
    : undefined;
}

/** "expires in 12 days", "expires today", or "expired", for a key's row. */
export function describeKeyExpiry(
  expiresAt: string | Date,
  now: number = Date.now(),
): string {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left <= 0) return "expired";
  const days = Math.floor(left / DAY_MS);
  return days === 0 ? "expires today" : `expires in ${pluralize(days, "day")}`;
}
