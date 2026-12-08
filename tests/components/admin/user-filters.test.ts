import { describe, it, expect } from "vitest";
import {
  billingChipLabel,
  EMPTY_USER_FILTERS,
  hasActiveUserFilters,
  userFilterParams,
} from "@/components/admin/users/user-filters";

describe("userFilterParams", () => {
  it("sends nothing for the empty filter", () => {
    expect(userFilterParams(EMPTY_USER_FILTERS).toString()).toBe("");
  });

  it("sends only the controls that are set, under the names the route reads", () => {
    expect(
      userFilterParams({
        status: "no2fa",
        role: "staff",
        plan: "free",
        billing: "past_due",
      }).toString(),
    ).toBe("status=no2fa&role=staff&plan=free&billing=past_due");
    expect(
      userFilterParams({
        ...EMPTY_USER_FILTERS,
        plan: "pro_supporter",
      }).toString(),
    ).toBe("plan=pro_supporter");
  });
});

describe("hasActiveUserFilters", () => {
  it("is false only when every control is at 'all'", () => {
    expect(hasActiveUserFilters(EMPTY_USER_FILTERS)).toBe(false);
    expect(
      hasActiveUserFilters({ ...EMPTY_USER_FILTERS, status: "disabled" }),
    ).toBe(true);
    expect(hasActiveUserFilters({ ...EMPTY_USER_FILTERS, role: "ops" })).toBe(
      true,
    );
    expect(hasActiveUserFilters({ ...EMPTY_USER_FILTERS, plan: "free" })).toBe(
      true,
    );
    expect(
      hasActiveUserFilters({ ...EMPTY_USER_FILTERS, billing: "comped" }),
    ).toBe(true);
  });
});

describe("billingChipLabel", () => {
  it("names a past-due account, and one that is leaving however it is recorded", () => {
    expect(billingChipLabel({ subscription_status: "past_due" })).toBe(
      "Past due",
    );
    expect(billingChipLabel({ subscription_status: "canceling" })).toBe(
      "Leaving",
    );
    expect(
      billingChipLabel({
        subscription_status: "active",
        cancel_at_period_end: true,
      }),
    ).toBe("Leaving");
  });

  it("says nothing for an ordinary subscriber or a free account", () => {
    expect(billingChipLabel({ subscription_status: "active" })).toBeNull();
    expect(billingChipLabel({ subscription_status: null })).toBeNull();
    expect(
      billingChipLabel({
        subscription_status: "canceled",
        cancel_at_period_end: true,
      }),
    ).toBeNull();
  });
});
