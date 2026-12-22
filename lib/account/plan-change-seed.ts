import { cookies } from "next/headers";
import { planChangeNotice } from "@/lib/billing/plan-limits";
import { PLAN_CHANGE_DISMISSED_COOKIE } from "@/lib/config/client-constants";
import { getUserPlan } from "@/lib/rate-limiting/daily-limits";

/** The plan-change notice for the first HTML: null once this browser has
 *  dismissed it. */
export async function seededNotice(userId: number) {
  const notice = await planChangeNotice(await getUserPlan(userId));
  const jar = await cookies();
  return jar.get(PLAN_CHANGE_DISMISSED_COOKIE)?.value === notice?.effectiveDate
    ? null
    : notice;
}
