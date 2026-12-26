import { API, type SeverityName } from "@/lib/config/client-constants";
import type { CheckOverrideAction } from "@/lib/scanner/check-override-limits";
import type { Formatters } from "@/lib/i18n/format";

/**
 * Pure helpers behind the Promoted rules panel (promoted-rules-panel.tsx).
 * They live in a plain .ts sibling because this project has no DOM test setup,
 * and the two things worth testing there (how a rule reads, and what removing
 * one sends) do not need a DOM.
 */

/** A translator scoped to `adminContent.feedback`. */
export type FeedbackTranslator = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** One row of GET API.ADMIN_PROMOTED_TAGS (lib/tags/promoted-rules.ts). */
export interface PromotedRuleEntry {
  id: number;
  tag: string;
  cwes: string[];
  categories: string[];
  requireBoth: boolean;
  minSeverity: string;
  minCount: number;
  createdBy: string | null;
  createdAt: string;
}

/**
 * What a rule matches, in a sentence an admin can check against what they
 * meant. Each list is any-of; whether a finding needs a hit in both lists or
 * either is the rule's require_both flag.
 *
 * A "both" rule with only one list can never match (a finding cannot have a
 * CWE the rule does not list), and the promote form lets an admin save one.
 * Saying so here is cheaper than a rule that sits in the list doing nothing.
 */
export function describeRuleMatch(
  rule: Pick<PromotedRuleEntry, "cwes" | "categories" | "requireBoth">,
  t: FeedbackTranslator,
): string {
  const parts: string[] = [];
  if (rule.cwes.length > 0) parts.push(rule.cwes.join(", "));
  if (rule.categories.length > 0) {
    parts.push(
      t("rules.categories", {
        count: rule.categories.length,
        list: rule.categories.join(", "),
      }),
    );
  }
  if (parts.length === 0) return t("rules.nothing");
  const [first, second] = parts;
  const match = second
    ? t(rule.requireBoth ? "rules.both" : "rules.either", { first, second })
    : first;
  return rule.requireBoth && !second
    ? t("rules.neverMatches", { match })
    : match;
}

/** The severity floor and how many matching findings it takes. */
export function describeRuleThreshold(
  rule: Pick<PromotedRuleEntry, "minSeverity" | "minCount">,
  t: FeedbackTranslator,
  severityLabel: (severity: SeverityName) => string,
): string {
  return t("rules.thresholdValue", {
    severity: severityLabel(rule.minSeverity as SeverityName),
    count: rule.minCount,
  });
}

/**
 * DELETE one rule. Throws with the server's own message on a refusal, because
 * the confirm dialog (components/shared/use-confirm.tsx) stays open and shows
 * whatever a rejected onConfirm throws, so a failed removal can never look
 * like a finished one.
 */
export async function removePromotedRule(
  id: number,
  fallback = "Failed to remove the rule.",
): Promise<void> {
  const res = await fetch(`${API.ADMIN_PROMOTED_TAGS}?id=${id}`, {
    method: "DELETE",
  });
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: unknown };
  throw new Error(
    typeof data.error === "string" && data.error ? data.error : fallback,
  );
}

/** The admin override in force on one check (GET .../engine-feedback/checks). */
export interface CheckOverride {
  action: CheckOverrideAction;
  reason: string;
  /** ISO timestamp. */
  expiresAt: string;
  /** Null once the account that set it is deleted. */
  setBy: string | null;
}

const CHECKS_URL = `${API.ADMIN}/engine-feedback/checks`;

async function failure(res: Response, fallback: string): Promise<Error> {
  const data = (await res.json().catch(() => ({}))) as { error?: unknown };
  return new Error(
    typeof data.error === "string" && data.error ? data.error : fallback,
  );
}

/** "Hidden until Jan 7, 2027" or "Shown as info until Jan 7, 2027". */
export function describeOverride(
  override: Pick<CheckOverride, "action" | "expiresAt">,
  t: FeedbackTranslator,
  fmt: Pick<Formatters, "date">,
): string {
  const date = fmt.date(override.expiresAt) ?? t("unknownDate");
  return t(
    override.action === "suppress"
      ? "override.hiddenUntil"
      : "override.infoUntil",
    { date },
  );
}

/**
 * PUT an override. Throws with the server's own message on a refusal: it runs
 * as a confirm dialog's onConfirm, which stays open and shows what a rejected
 * onConfirm throws.
 */
export async function setCheckOverride(
  input: {
    checkId: string;
    action: CheckOverrideAction;
    reason: string;
    expiresInDays: number;
  },
  fallback = "Failed to set the override.",
): Promise<void> {
  const res = await fetch(CHECKS_URL, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await failure(res, fallback);
}

/** DELETE an override. Throws like setCheckOverride. */
export async function clearCheckOverride(
  checkId: string,
  fallback = "Failed to clear the override.",
): Promise<void> {
  const res = await fetch(CHECKS_URL, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ checkId }),
  });
  if (!res.ok) throw await failure(res, fallback);
}
