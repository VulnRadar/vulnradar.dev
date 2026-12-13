// @vitest-environment jsdom
/**
 * The upgrade modal, as the dashboard's scan-limit prompt and as the gate in
 * front of the re-runnable result panels.
 *
 * It used to read "you've used all your free scans" to a Pro subscriber and
 * offer them Core, and every closed copy of it on a scan result fetched the
 * plan limits anyway, so one result sent four to six identical requests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { screen, waitFor } from "@testing-library/react";
import { IntlDe, modalsT, render } from "../auth/_intl";
import "../../_helpers/dom";
import {
  PremiumUpgradeModal,
  PREMIUM_FEATURES,
  scanLimitDescription,
  upgradeTarget,
} from "@/components/modals/premium-upgrade-modal";
import { resetPlanLimitsCache } from "@/lib/hooks/use-plan-limits";
import { PLANS } from "@/lib/billing/catalog";

const limitsBody = Object.fromEntries(PLANS.map((p) => [p.id, p.limits]));

function stubFetch() {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => limitsBody,
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  resetPlanLimitsCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function limitModal(currentPlan: string, open = true) {
  return (
    <PremiumUpgradeModal
      open={open}
      onOpenChange={() => {}}
      feature={PREMIUM_FEATURES.scan_limit}
      currentPlan={currentPlan}
    />
  );
}

describe("upgradeTarget", () => {
  it("offers the plan above the current one for the scan limit", () => {
    expect(upgradeTarget("free", "core_supporter")).toBe("core_supporter");
    expect(upgradeTarget("core_supporter", "core_supporter")).toBe(
      "pro_supporter",
    );
    expect(upgradeTarget("pro_supporter", "core_supporter")).toBe(
      "elite_supporter",
    );
  });

  it("never offers a plan that would not unlock a Pro feature", () => {
    expect(upgradeTarget("free", "pro_supporter")).toBe("pro_supporter");
    expect(upgradeTarget("core_supporter", "pro_supporter")).toBe(
      "pro_supporter",
    );
  });

  it("offers nothing on the top plan", () => {
    expect(upgradeTarget("elite_supporter", "core_supporter")).toBeNull();
  });
});

describe("the scan-limit wording", () => {
  it("says free scans only to the free plan", () => {
    render(limitModal("free"));
    expect(document.body.textContent).toContain("free scans");
    expect(
      screen.getByText("Upgrade to Core Supporter for more scans a day"),
    ).toBeTruthy();
  });

  it("does not tell a Pro subscriber they used free scans or offer Core", () => {
    render(limitModal("pro_supporter"));
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("free scans");
    expect(text).not.toContain("Upgrade to Core");
    expect(text).toContain("Upgrade to Elite Supporter for more scans a day");
    expect(text).toContain("midnight UTC");
  });

  it("labels the badge as the daily limit", () => {
    render(limitModal("core_supporter"));
    expect(screen.getByText("Daily limit")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Premium Feature");
  });

  it("tells the top plan when the limit resets and sells nothing", () => {
    render(limitModal("elite_supporter"));
    const text = document.body.textContent ?? "";
    expect(text).toContain(
      `You have used today's ${PLANS[3].limits.dailyScans} scans. The limit resets at midnight UTC.`,
    );
    expect(screen.queryByRole("link", { name: /Upgrade/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBe(2);
  });

  it("builds the sentence from the numbers it is given", () => {
    expect(
      scanLimitDescription(
        "core_supporter",
        100,
        {
          name: "Pro Supporter",
          dailyScans: 150,
        },
        modalsT() as never,
      ),
    ).toBe(
      "You have used today's 100 scans. Pro Supporter allows 150 scans a day, or the limit resets at midnight UTC.",
    );
  });

  it("keeps the feature wording for a gated feature", () => {
    render(
      <PremiumUpgradeModal
        open
        onOpenChange={() => {}}
        feature={PREMIUM_FEATURES.dns_refetch}
        currentPlan="free"
      />,
    );
    expect(screen.getByText("Premium Feature")).toBeTruthy();
    expect(
      screen.getByText(
        "Upgrade to Pro Supporter or higher to unlock this feature",
      ),
    ).toBeTruthy();
  });
});

describe("the words come from the catalog", () => {
  it("reads in German, with the plan name left alone", () => {
    stubFetch();
    render(limitModal("pro_supporter"), { wrapper: IntlDe });
    const text = document.body.textContent ?? "";
    expect(text).toContain("Tageslimit");
    expect(text).toContain(
      "Wechsle auf Elite Supporter für mehr Scans pro Tag",
    );
    expect(text).toContain("Mitternacht UTC");
    expect(text).not.toContain("Upgrade to");
  });

  it("translates a gated feature by its id", () => {
    stubFetch();
    render(
      <PremiumUpgradeModal
        open
        onOpenChange={() => {}}
        feature={PREMIUM_FEATURES.subdomain_discovery}
        currentPlan="free"
      />,
      { wrapper: IntlDe },
    );
    expect(screen.getByText("Subdomain-Erkennung")).toBeTruthy();
    expect(document.body.textContent).toContain("Premium-Funktion");
  });

  it("falls back to the feature's own English for an id the catalog lacks", () => {
    stubFetch();
    render(
      <PremiumUpgradeModal
        open
        onOpenChange={() => {}}
        feature={{
          id: "something_new",
          name: "Something New",
          description: "A feature added before its words.",
          requiredPlan: "pro_supporter",
        }}
        currentPlan="free"
      />,
      { wrapper: IntlDe },
    );
    expect(screen.getByText("Something New")).toBeTruthy();
  });
});

describe("the plan-limits request", () => {
  it("is not made while the modal is closed", async () => {
    const fetchMock = stubFetch();
    render(
      <>
        {limitModal("free", false)}
        {limitModal("free", false)}
        {limitModal("free", false)}
      </>,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is made once when several copies open together", async () => {
    const fetchMock = stubFetch();
    render(
      <>
        {limitModal("free")}
        {limitModal("free")}
        {limitModal("free")}
      </>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
