/**
 * The user directory's filter state and the query string it becomes.
 *
 * The names mirror lib/admin/users-query.ts, which is the whitelist the route
 * enforces; anything else is a 400 there. Kept apart from the component so the
 * page that owns the fetch and the tab that draws the controls agree on one
 * shape, and so a unit test can pin it.
 */

export type UserStatusFilter =
  "all" | "disabled" | "unverified" | "no2fa" | "google_removed";

export type UserBillingFilter =
  "all" | "past_due" | "canceling" | "subscribed" | "comped";

export interface UserListFilters {
  status: UserStatusFilter;
  /** "all", "staff" (any staff role), or one role id. */
  role: string;
  /** "all" or a plan id. */
  plan: string;
  billing: UserBillingFilter;
}

export const EMPTY_USER_FILTERS: UserListFilters = {
  status: "all",
  role: "all",
  plan: "all",
  billing: "all",
};

export function userFilterParams(filters: UserListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.role !== "all") params.set("role", filters.role);
  if (filters.plan !== "all") params.set("plan", filters.plan);
  if (filters.billing !== "all") params.set("billing", filters.billing);
  return params;
}

export function hasActiveUserFilters(filters: UserListFilters): boolean {
  return (
    filters.status !== "all" ||
    filters.role !== "all" ||
    filters.plan !== "all" ||
    filters.billing !== "all"
  );
}

/**
 * The small chip beside a row's plan: the billing fact a directory scan needs
 * that the plan name alone hides. A gift is already marked on the plan badge.
 * Null for an ordinary paying or free account.
 */
export function billingChipLabel(user: {
  subscription_status: string | null;
  cancel_at_period_end?: boolean | null;
}): "Past due" | "Leaving" | null {
  if (user.subscription_status === "past_due") return "Past due";
  if (
    user.subscription_status === "canceling" ||
    (user.subscription_status === "active" && user.cancel_at_period_end)
  ) {
    return "Leaving";
  }
  return null;
}
