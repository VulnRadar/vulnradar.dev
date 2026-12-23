import { getAiUsageReport } from "@/lib/admin/ai-usage-report";
import { getRevenueReadModel } from "@/lib/admin/revenue/read-model";
import type { RevenueOverview } from "@/lib/admin/revenue/types";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { atNoonUtc } from "@/lib/ui/first-paint-dates";

/**
 * The Revenue page's records for its loading picture, behind the permission
 * its route asks for. A payment goes without its time of day, which the server
 * and the browser would print in different zones.
 */
export async function loadRevenueShape(): Promise<RevenueOverview | null> {
  if (!(await requirePermission(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW)))
    return null;
  const model = await getRevenueReadModel();
  const aiUsage = await getAiUsageReport().catch(() => null);
  const shape: RevenueOverview = atNoonUtc({ ...model, aiUsage });
  for (const row of shape.payments?.recent ?? []) row.at = "";
  return shape;
}
