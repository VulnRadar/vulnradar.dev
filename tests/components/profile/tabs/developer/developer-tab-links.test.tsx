// @vitest-environment jsdom
/**
 * Profile > Developer keeps API keys and one row linking to each of the pages
 * webhooks and scheduled scans moved to, with how many there are ("Also in
 * Developer", profile-api-keys.html). A link written before the move
 * (?dtab=webhooks, ?dtab=schedules) is sent on by app/profile/page.tsx, which
 * tests/app/profile/page-state.test.tsx covers.
 */
import "../../../../_helpers/dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../../../_helpers/intl-hooks")).intlHooks(
    await importOriginal(),
  ),
);

import { render, screen } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { setIntlLocale } from "../../../../_helpers/intl-hooks";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 7, plan: "pro", apiKeys: 5 },
    isStaff: false,
    isLoading: false,
  }),
}));
const flags = vi.hoisted(() => ({
  featureApiKeys: true,
  featureWebhooks: true,
  featureScheduledScans: true,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ loaded: true, ...flags }),
}));
vi.mock("@/components/profile/tabs/developer/api-keys-section", () => ({
  ApiKeysSection: () => <div>api keys panel</div>,
}));

import {
  ProfileDeveloperTab,
  countMoved,
  describeMovedCount,
} from "@/components/profile/tabs/profile-developer-tab";

const fetchMock = vi.fn();
function lists(webhooks: unknown, schedules: unknown) {
  fetchMock.mockImplementation(async (url: string) => {
    const body = url.includes("webhooks") ? webhooks : schedules;
    return body === null
      ? new Response("{}", { status: 500 })
      : new Response(JSON.stringify(body), { status: 200 });
  });
}

function mount() {
  const props = {
    setError: vi.fn(),
    setSuccess: vi.fn(),
    loading: false,
    preloadedApiKeys: [],
  };
  render(
    <ProfileDeveloperTab
      {...(props as unknown as Parameters<typeof ProfileDeveloperTab>[0])}
    />,
  );
}

beforeEach(() => {
  router.replace.mockClear();
  fetchMock.mockReset();
  lists({ webhooks: [] }, { schedules: [] });
  vi.stubGlobal("fetch", fetchMock);
  flags.featureApiKeys = true;
  flags.featureWebhooks = true;
  flags.featureScheduledScans = true;
  window.history.replaceState(null, "", "/profile?tab=developer");
});

describe("the Developer tab", () => {
  it("shows API keys and one link line to each moved page", () => {
    mount();
    expect(screen.getByText("api keys panel")).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /Webhooks and alerts/ })
        .getAttribute("href"),
    ).toBe("/alerts");
    expect(
      screen
        .getByRole("link", { name: /Scheduled scans/ })
        .getAttribute("href"),
    ).toBe("/schedules");
    // The sections themselves are not here any more.
    expect(screen.queryByText("Where results get posted")).toBeNull();
    expect(screen.queryByLabelText("URL to scan on a schedule")).toBeNull();
  });

  it("leaves out the link for a feature this deployment has turned off", () => {
    flags.featureWebhooks = false;
    mount();
    expect(
      screen.queryByRole("link", { name: /Webhooks and alerts/ }),
    ).toBeNull();
    expect(screen.getByRole("link", { name: /Scheduled scans/ })).toBeTruthy();
  });

  it("counts what is on each page, paused ones too", async () => {
    lists(
      { webhooks: [{ active: true }, { active: false }] },
      { schedules: [{ active: true }, { active: true }, { active: false }] },
    );
    mount();
    expect(await screen.findByText("2 webhooks, 1 paused")).toBeTruthy();
    expect(await screen.findByText("3 schedules, 1 paused")).toBeTruthy();
  });

  it("keeps the row, without a count, when a list does not load", async () => {
    lists(null, { schedules: [] });
    mount();
    expect(await screen.findByText("No schedules yet")).toBeTruthy();
    expect(
      screen.getByText(
        "Post finished scans to Discord, Slack, Teams or any endpoint.",
      ),
    ).toBeTruthy();
  });

  it("does not redirect a visit to the tab itself", () => {
    mount();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

const rowsOf = (...active: boolean[]) => active.map((a) => ({ active: a }));
function translator(locale: "en" | "de") {
  return createTranslator({
    locale,
    messages: CATALOG[locale],
    namespace: "profileDeveloper",
  }) as unknown as Parameters<typeof describeMovedCount>[2];
}

describe("describeMovedCount", () => {
  it("says none, a plain count, or a count with the paused ones", () => {
    const t = translator("en");
    expect(describeMovedCount(countMoved([]), "webhooks", t)).toBe(
      "No webhooks yet",
    );
    expect(describeMovedCount(countMoved(rowsOf(true)), "schedules", t)).toBe(
      "1 schedule",
    );
    expect(
      describeMovedCount(countMoved(rowsOf(true, false)), "webhooks", t),
    ).toBe("2 webhooks, 1 paused");
  });

  it("says it in the reader's language", () => {
    const t = translator("de");
    expect(describeMovedCount(countMoved([]), "webhooks", t)).toBe(
      "Noch keine Webhooks",
    );
    expect(
      describeMovedCount(countMoved(rowsOf(true, false)), "schedules", t),
    ).toBe("2 Zeitpläne, 1 pausiert");
  });
});

describe("the Developer tab in German", () => {
  it("translates the rows under the Also in Developer heading", async () => {
    setIntlLocale("de");
    try {
      mount();
      expect(
        await screen.findByRole("link", {
          name: /Webhooks und Benachrichtigungen/,
        }),
      ).toBeTruthy();
      expect(screen.queryByText("Webhooks and alerts")).toBeNull();
      expect(screen.queryByText("Scheduled scans")).toBeNull();
    } finally {
      setIntlLocale("en");
    }
  });
});
