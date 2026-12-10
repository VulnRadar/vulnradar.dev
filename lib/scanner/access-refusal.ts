import { requireAdmin } from "@/lib/auth/authorization";
import { ROUTES } from "@/lib/config/constants";
import type { AccessRuleCheckResult } from "./access-rules";

/**
 * Which kind of access rule refused a target. Safe to show anyone: it names
 * the kind of rule, never the rule. The client maps it to translated text
 * (scan.refusal.* in lib/i18n/messages).
 */
export type AccessRefusalCode =
  | "BLOCKED_BY_ADMIN"
  | "BLOCKED_BY_OWNER"
  | "NOT_ON_ALLOWLIST"
  | "RULES_UNAVAILABLE";

/** The description blockDomain gives the rule a verified owner creates. */
export const OWNER_BLOCK_DESCRIPTION_PREFIX =
  "Blocked by the verified owner of ";

export const ACCESS_REFUSAL_TEXT: Record<AccessRefusalCode, string> = {
  BLOCKED_BY_ADMIN:
    "An admin of this server has blocked scans of this site. If you think that is a mistake, contact support.",
  BLOCKED_BY_OWNER:
    "This site's owner has blocked scans of it. Only the owner can lift that.",
  NOT_ON_ALLOWLIST:
    "Scanning is limited to an approved list of sites on this server, and this one is not on it. Ask an admin to add it.",
  RULES_UNAVAILABLE:
    "Scanning is paused because the scanner cannot check its rules right now. Try again in a minute.",
};

/**
 * Whether this request may see the rule itself: its type, value and the
 * admin's reason. The same gate as the admin access-rules panel (requireAdmin,
 * in app/api/internal/admin/features), so nobody learns more here than they
 * could already read there. A blacklist reason can name an abuse report or a
 * person. Session only: an API key caller gets the public answer.
 */
export async function canSeeAccessRule(): Promise<boolean> {
  try {
    return (await requireAdmin()) !== null;
  } catch {
    return false;
  }
}

/**
 * The fields every refusal by checkAccessRules answers with. `error` and
 * `statusCode` are what they always were (v3 changes only by addition);
 * `details` says which kind of rule refused and what to do, and `reasonCode`
 * is the same fact for a client to translate. `rule` is added for staff only.
 */
export function accessRefusalFields(
  check: AccessRuleCheckResult,
  staff: boolean,
) {
  const reasonCode: AccessRefusalCode = check.refusal ?? "BLOCKED_BY_ADMIN";
  return {
    error: "This target cannot be scanned.",
    details: ACCESS_REFUSAL_TEXT[reasonCode],
    statusCode: "BLOCKED" as const,
    reasonCode,
    ...(staff
      ? {
          rule: {
            type: check.ruleType ?? null,
            value: check.matchedValue ?? null,
            reason: check.reason ?? null,
            adminUrl: `${ROUTES.ADMIN}?tab=access-rules`,
          },
        }
      : {}),
  };
}

/** accessRefusalFields for the person making this request. */
export async function accessRefusalBody(check: AccessRuleCheckResult) {
  return accessRefusalFields(check, await canSeeAccessRule());
}
