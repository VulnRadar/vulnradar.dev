// @vitest-environment jsdom
/**
 * The referral sign-ups switch belongs to a program that is off on most
 * instances (billing off, or REFERRALS_ENABLED off). The member's referrals
 * route answers 404 while it is, so the tab draws the switch only after that
 * route says yes.
 */
import "../../../_helpers/dom";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureEmailNotifications: true }),
}));

import { render, screen, waitFor } from "@testing-library/react";
import { ProfileNotificationsTab } from "@/components/profile/tabs/profile-notifications-tab";
import { API } from "@/lib/config/client-constants";
import { DEFAULT_PREFERENCES } from "@/lib/notifications/columns";

type Props = ComponentProps<typeof ProfileNotificationsTab>;

function mount(status: number) {
  const fetchMock = vi.fn(async () => new Response("{}", { status }));
  vi.stubGlobal("fetch", fetchMock);
  const props = {
    setPendingChanges: () => undefined,
    pendingChanges: {},
    discardKey: 0,
    saveKey: 0,
    preloadedNotifPrefs: { ...DEFAULT_PREFERENCES },
    preloadedDigestEmailEnabled: true,
  } as unknown as Props;
  render(<ProfileNotificationsTab {...props} />);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("the referral sign-ups switch", () => {
  it("appears once the referrals route answers", async () => {
    const fetchMock = mount(200);
    expect(
      await screen.findByRole("switch", { name: "Referral sign-ups" }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(API.REFERRALS);
  });

  it("stays out while the program is off", async () => {
    const fetchMock = mount(404);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      screen.queryByRole("switch", { name: "Referral sign-ups" }),
    ).toBeNull();
    expect(screen.getByRole("switch", { name: "Reminders" })).toBeTruthy();
  });
});
