import { logAction } from "@/lib/auth/authorization";
import { auditFacts, auditSubject, type CheckAction } from "./admin";
import type { InstanceCheckRow } from "./store";

/**
 * One audit row for a move that landed, each name a literal the audit tests
 * read. `after` ends the sentence when something other than the admin's own
 * click decided it (ai-review.ts).
 */
export async function auditMove(
  adminId: number,
  action: CheckAction,
  row: InstanceCheckRow,
  ip: string,
  after = "",
): Promise<void> {
  const subject = auditSubject(row);
  const facts = auditFacts(row);
  switch (action) {
    case "approve": {
      // An update or retire proposal changes its target at once, so the row
      // names the target: the proposal row can be deleted later.
      const target =
        (row.proposal === "update" || row.proposal === "retire") &&
        row.target_check_id
          ? row.target_check_id
          : null;
      return logAction(
        adminId,
        null,
        "check_research.approved",
        target
          ? `Approved ${subject}, which ${row.proposal === "retire" ? "turned off" : "replaced"} ${target}`
          : `Approved ${subject}${after}`,
        ip,
        target ? { ...facts, targetCheckId: target } : facts,
      );
    }
    case "enable":
      return logAction(
        adminId,
        null,
        "check_research.enabled",
        `Enabled ${subject} for every scan on this server${after}`,
        ip,
        facts,
      );
    case "disable":
      return logAction(
        adminId,
        null,
        "check_research.disabled",
        `Disabled ${subject}`,
        ip,
        facts,
      );
    case "reject":
      return logAction(
        adminId,
        null,
        "check_research.rejected",
        `Rejected ${subject}`,
        ip,
        facts,
      );
  }
}
