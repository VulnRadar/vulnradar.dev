import { requireAdmin } from "@/lib/auth/authorization";
import { ROUTES } from "@/lib/config/constants";
import type { AccessRuleCheckResult } from "./access-rules";
import {
  ACCESS_REFUSAL_TEXT,
  type AccessRefusalCode,
} from "./access-refusal-codes";

export { ACCESS_REFUSAL_TEXT, type AccessRefusalCode };

/**
 * The description blockDomain gives the rule a verified owner creates. The
 * only mark of an owner's block, so the admin access-rules route refuses to
 * write it on a staff rule or to rewrite it on an owner's.
 */
export const OWNER_BLOCK_DESCRIPTION_PREFIX =
  "Blocked by the verified owner of ";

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
