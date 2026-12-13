/** The dashboard's edge with the v4 contract: what a scan create refuses with. */
import { readErrorEnvelope } from "@/lib/api/client";
import type { AccessRuleDetail } from "@/components/scanner/dashboard-error-state";

/** What a refused scan create comes to, read from the v4 error envelope. */
export type CreateRefusal =
  /** The plan's scans for the day are spent: the only refusal an upgrade fixes. */
  | { kind: "daily_limit" }
  /** The login in an authenticated scan could not sign in; nothing ran. */
  | { kind: "auth_failed"; reason: string }
  | {
      kind: "error";
      message: string;
      /** Why a blocked target is blocked (details.reason). */
      reason: string | null;
      status: number;
      code: string | null;
      /** Which kind of access rule refused (details.reasonCode). */
      reasonCode: string | null;
      /** The rule itself (details.rule), sent to admins only. */
      rule: AccessRuleDetail | null;
    };

function isRule(value: unknown): value is AccessRuleDetail {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { adminUrl?: unknown }).adminUrl === "string"
  );
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Decide what a non-2xx answer to a scan create means. Branches on `code`,
 * never on the English in `error`. The authenticated route reports a login
 * that did not work as a 422 with its `authReport` in `details`, so that is
 * read as well as the AUTH_FAILED code the crawl discovery sends.
 */
export function readCreateRefusal(
  status: number,
  body: unknown,
  fallbackMessage = "An unexpected error occurred.",
): CreateRefusal {
  const envelope = readErrorEnvelope(body);
  const details = envelope.details ?? {};
  if (envelope.code === "DAILY_LIMIT") return { kind: "daily_limit" };

  const authReport = details.authReport as { reason?: unknown } | undefined;
  if (status === 422 && (envelope.code === "AUTH_FAILED" || authReport)) {
    return {
      kind: "auth_failed",
      reason:
        stringOrNull(authReport?.reason) ??
        stringOrNull(envelope.error) ??
        "The login could not sign in.",
    };
  }

  return {
    kind: "error",
    message: stringOrNull(envelope.error) ?? fallbackMessage,
    reason: stringOrNull(details.reason),
    status,
    code: stringOrNull(envelope.code),
    reasonCode: stringOrNull(details.reasonCode),
    rule: isRule(details.rule) ? details.rule : null,
  };
}
