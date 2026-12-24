// @vitest-environment jsdom
/**
 * The Developer surfaces read their words from the profileDeveloper catalog:
 * rendered in German, every line is the German one and none is the English
 * that used to be written into the component.
 *
 * The expected text is looked up in the catalog (devT), so the suite proves
 * where the words come from without restating them. A key is checked against
 * its English twin as well, so a surface that fell back to English fails.
 */
import "../../../../_helpers/dom";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Intl, devT } from "./_intl";

vi.mock("@/components/shared/route-error", () => ({
  RouteError: (props: { title: string; description: string }) => (
    <div>
      <h1>{props.title}</h1>
      <p>{props.description}</p>
    </div>
  ),
}));
vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 7, plan: "business", scheduleMinIntervalHours: 1 },
    isStaff: false,
    isLoading: false,
  }),
}));
vi.mock("@/lib/hooks/use-assignable-teams", () => ({
  useAssignableTeams: () => ({ all: [], assignable: [], loaded: true }),
}));
const flags = vi.hoisted(() => ({
  loaded: true,
  featureWebhooks: false,
  featureScheduledScans: false,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => flags,
}));

const de = devT("de");
const en = devT("en");

function inDe(ui: ReactNode) {
  return render(<Intl locale="de">{ui}</Intl>);
}
const text = () => document.body.textContent ?? "";

/** Every key is German and differs from its English twin. */
function expectGerman(...keys: string[]) {
  for (const key of keys) {
    expect(de(key), key).not.toBe(en(key));
    expect(text(), key).toContain(de(key));
  }
}

beforeEach(() => {
  flags.featureWebhooks = false;
  flags.featureScheduledScans = false;
  window.matchMedia = ((query: string) => ({
    matches: !query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

describe("the Alerts and Schedules pages", () => {
  it("title and describe the Alerts page from the catalog", async () => {
    const { AlertsPageHeader } =
      await import("@/components/profile/tabs/developer/developer-page-header");
    inDe(<AlertsPageHeader />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      de("alertsPage.title"),
    );
    expect(screen.getByRole("link").textContent).toBe(
      "Benachrichtigungseinstellungen",
    );
  });

  it("title and describe the Schedules page from the catalog", async () => {
    const { SchedulesPageHeader } =
      await import("@/components/profile/tabs/developer/developer-page-header");
    inDe(<SchedulesPageHeader />);
    expectGerman("schedulesPage.title", "schedulesPage.intro");
  });

  it("say so in German when the deployment turned the feature off", async () => {
    vi.doMock(
      "@/components/profile/tabs/developer/use-webhooks-manager",
      () => ({
        useWebhooksManager: () => ({
          loading: false,
          sectionProps: {},
          confirmDialog: null,
        }),
      }),
    );
    vi.doMock(
      "@/components/profile/tabs/developer/use-schedules-manager",
      () => ({
        useSchedulesManager: () => ({
          loading: false,
          sectionProps: {},
          confirmDialog: null,
        }),
      }),
    );
    const { default: AlertsPage } = await import("@/app/alerts/page");
    const { unmount } = inDe(<AlertsPage />);
    expectGerman("alertsPage.offTitle", "alertsPage.offBody");
    unmount();
    const { default: SchedulesPage } = await import("@/app/schedules/page");
    inDe(<SchedulesPage />);
    expectGerman("schedulesPage.offTitle", "schedulesPage.offBody");
  });

  it("word the route error boundaries from the catalog", async () => {
    const { default: AlertsError } = await import("@/app/alerts/error");
    const first = inDe(
      <AlertsError error={new Error("x")} reset={() => undefined} />,
    );
    expectGerman("alertsPage.errorTitle", "alertsPage.errorBody");
    first.unmount();
    const { default: SchedulesError } = await import("@/app/schedules/error");
    inDe(<SchedulesError error={new Error("x")} reset={() => undefined} />);
    expectGerman("schedulesPage.errorTitle", "schedulesPage.errorBody");
  });

  it("label the loading skeletons from the catalog", async () => {
    const { WebhooksPanelSkeleton, SchedulesPanelSkeleton } =
      await import("@/components/profile/tabs/developer/developer-panel-skeletons");
    const { DeveloperTabSkeleton } =
      await import("@/components/profile/tabs/developer/developer-tab-skeleton");
    inDe(
      <>
        <WebhooksPanelSkeleton />
        <SchedulesPanelSkeleton />
        <DeveloperTabSkeleton />
      </>,
    );
    const html = document.body.innerHTML;
    for (const key of [
      "skeleton.webhooks",
      "skeleton.schedules",
      "skeleton.tab",
    ]) {
      expect(html).toContain(de(key));
    }
  });
});

describe("API keys", () => {
  it("reads in German, down to the card and the dialogs", async () => {
    const { ApiKeysSection } =
      await import("@/components/profile/tabs/developer/api-keys-section");
    const key = {
      id: 1,
      key_prefix: "vr_live_aaaaaaaa",
      name: "CI",
      daily_limit: 100,
      created_at: "2026-11-01T00:00:00Z",
      last_used_at: null,
      revoked_at: null,
      usage_today: 95,
      scopes: ["scan:read"],
      expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    } as never;
    const props = {
      apiKeys: [key],
      maxActiveKeys: 3,
      newKeyName: "",
      onNewKeyNameChange: () => undefined,
      newKeyScopes: ["scan:read"],
      onToggleScope: () => undefined,
      generatingKey: false,
      onGenerateKey: async () => null,
      newlyCreatedKey: null,
      showKey: true,
      onToggleShowKey: () => undefined,
      copiedKey: false,
      onCopyKey: () => undefined,
      onDismissNewKey: () => undefined,
      keyActionPending: null,
      onRequestConfirm: () => undefined,
      formatDate: (d: string | null) => d ?? "",
    } as unknown as React.ComponentProps<typeof ApiKeysSection>;
    const card = inDe(<ApiKeysSection {...props} />);

    expectGerman(
      "keys.heading",
      "keys.intro",
      "keys.requestsToday",
      "keys.ciTitle",
    );
    expect(
      screen.getByRole("button", {
        name: de("keys.rotateAria", { name: "CI" }),
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: de("keys.revokeAria", { name: "CI" }),
      }),
    ).toBeTruthy();
    expect(text()).toContain(de("keys.nearLimit", { used: 95, limit: 100 }));
    expect(text()).toContain(de("keys.scopeRead"));
    expect(text()).not.toContain(en("keys.heading"));
    card.unmount();

    // The one-time reveal is a modal, so it is read on its own.
    inDe(
      <ApiKeysSection
        {...props}
        newlyCreatedKey={"vr_live_" + "a".repeat(64)}
      />,
    );
    const dialog = await screen.findByRole("dialog");
    for (const key of [
      "keys.revealTitle",
      "keys.revealBody",
      "keys.revealWarning",
      "keys.revealDone",
      "keys.copyKey",
    ]) {
      expect(de(key), key).not.toBe(en(key));
      expect(dialog.textContent, key).toContain(de(key));
    }
  });
});

describe("webhooks", () => {
  it("reads in German: the panel, a card and the delivery log", async () => {
    const { WebhooksSection } =
      await import("@/components/profile/tabs/developer/webhooks-section");
    const row = {
      id: 12,
      url: "https://discord.com/api/webhooks/1/secret",
      url_host: "discord.com",
      name: "Alerts",
      type: "discord",
      active: true,
      created_at: "2026-11-01T00:00:00.000Z",
      user_id: 7,
      team_id: null,
      events: ["scan.regressed"],
      consecutive_failures: 2,
    };
    const props = {
      webhooks: [row],
      webhookEvents: null,
      onWebhookEventsChange: vi.fn(),
      webhookName: "",
      onWebhookNameChange: vi.fn(),
      webhookUrl: "",
      onWebhookUrlChange: vi.fn(),
      addingWebhook: false,
      onAddWebhook: vi.fn(),
      testingWebhookId: null,
      onTestWebhook: vi.fn(),
      onRequestConfirm: vi.fn(),
      newlyCreatedWebhookSecret: null,
      onDismissNewWebhookSecret: vi.fn(),
      togglingWebhookId: null,
      onToggleWebhookActive: vi.fn(),
      onSaveWebhookEdit: vi.fn(async () => null),
      rotatingWebhookId: null,
      onRotateWebhookSecret: vi.fn(),
      openDeliveriesId: null,
      onToggleDeliveries: vi.fn(),
      deliveries: [
        {
          id: 1,
          event_type: "scan.completed",
          http_status: null,
          response_snippet: null,
          attempted_at: "2026-12-01T10:00:00Z",
        },
        {
          id: 2,
          event_type: "scan.completed",
          http_status: 500,
          response_snippet: null,
          attempted_at: "2026-12-01T09:00:00Z",
        },
      ],
      loadingDeliveries: false,
      deliveriesError: null,
      currentUserId: 7,
      teams: { assignable: [], all: [], loaded: true },
      assigningTeamWebhookId: null,
      onAssignWebhookTeam: vi.fn(async () => null),
    } as unknown as React.ComponentProps<typeof WebhooksSection>;
    const panel = inDe(<WebhooksSection {...props} />);

    expectGerman(
      "webhooks.heading",
      "webhooks.intro",
      "webhooks.eventEvery",
      "webhooks.summaryRegressed",
      "presets.setUp",
    );
    expect(text()).toContain(
      de("webhooks.lastFailed", { count: 2, threshold: 5 }).split(".")[0],
    );
    expect(
      screen.getByRole("button", {
        name: de("webhooks.editAria", { name: "Alerts" }),
      }),
    ).toBeTruthy();
    panel.unmount();

    // The delivery log is a modal sheet, so it is read on its own.
    inDe(<WebhooksSection {...props} openDeliveriesId={12} />);
    const sheet = await screen.findByRole("dialog");
    expect(sheet.textContent).toContain(
      de("deliveries.title", { name: "Alerts" }),
    );
    expect(sheet.textContent).toContain(de("deliveries.noResponse"));
    expect(sheet.textContent).toContain(
      de("deliveries.failed", { status: 500 }),
    );
    expect(sheet.textContent).not.toContain("No response");
  });

  it("words the three presets and their steps from the catalog", async () => {
    // ?preset= is what opens a preset dialog on load.
    window.history.replaceState(null, "", "/alerts?preset=slack");
    const { WebhookPresets } =
      await import("@/components/profile/tabs/developer/webhook-presets");
    inDe(<WebhookPresets />);
    const dialog = await screen.findByRole("dialog");
    for (const key of [
      "presets.dialogBody",
      "presets.slack.step1",
      "presets.slack.step2",
      "presets.slack.step3",
      "presets.save",
    ]) {
      expect(de(key), key).not.toBe(en(key));
      expect(dialog.textContent, key).toContain(de(key));
    }
    window.history.replaceState(null, "", "/");
  });
});

describe("scheduled scans", () => {
  it("reads in German: the form, the category list and a row", async () => {
    const { SchedulesSection } =
      await import("@/components/profile/tabs/developer/schedules-section");
    const props = {
      schedules: [
        {
          id: 5,
          url: "https://example.com",
          frequency: "weekly",
          active: false,
          created_at: "2026-11-01T00:00:00.000Z",
          last_run: null,
          next_run: "2026-12-20T10:00:00.000Z",
          preferred_hour_utc: 9,
          preferred_day_of_week: 1,
          preferred_day_of_month: 12,
          user_id: 7,
          team_id: null,
          is_public: true,
          mode: "deep",
          last_outcome: "failed",
          last_outcome_reason: null,
          consecutive_failures: 3,
        },
      ],
      scheduleUrl: "",
      onScheduleUrlChange: () => undefined,
      scheduleFreq: "weekly",
      onScheduleFreqChange: () => undefined,
      scheduleHourLocal: 9,
      onScheduleHourLocalChange: () => undefined,
      scheduleDayOfWeekLocal: 1,
      onScheduleDayOfWeekLocalChange: () => undefined,
      scheduleDayOfMonthLocal: 1,
      onScheduleDayOfMonthLocalChange: () => undefined,
      addingSchedule: false,
      onAddSchedule: () => undefined,
      onSaveScheduleEdit: async () => null,
      onRequestConfirm: () => undefined,
      scheduleTimestamp: (s: { next_run: string | null }, which: string) =>
        which === "next_run" ? s.next_run : null,
      userPlan: "business",
      minIntervalHours: 1,
      onToggleSchedule: () => undefined,
      togglingScheduleId: null,
      currentUserId: 7,
      teams: { all: [], assignable: [], loaded: true },
      assigningTeamScheduleId: null,
      onAssignScheduleTeam: async () => null,
    } as unknown as React.ComponentProps<typeof SchedulesSection>;
    inDe(<SchedulesSection {...props} />);

    expectGerman(
      "schedules.heading",
      "schedules.intro",
      "schedules.visibility",
      "schedules.modeQuick",
      "schedules.categories",
      "schedules.paused",
      "schedules.crawls",
      "schedules.public",
    );
    expect(text()).toContain(
      de("status.failedStreak", {
        reason: de("status.didNotFinish"),
        streak: 3,
      }),
    );
    expect(text()).toContain(de("categories.headers"));
    // Weekday names come from Intl in the page's language, not from a table.
    expect(screen.getByRole("option", { name: "Montag" })).toBeTruthy();
    expect(
      screen.getByRole("option", { name: de("frequency.6hourly") }),
    ).toBeTruthy();
    expect(text()).not.toContain("Monday");
    expect(text()).not.toContain("Every 6 hours");
  });
});

describe("confirmations", () => {
  it("word every destructive action from the catalog", async () => {
    const { getConfirmCopy } =
      await import("@/components/profile/tabs/developer/confirm-copy");
    const actions = [
      { kind: "rotate-key", id: 1, label: "CI" },
      { kind: "revoke-key", id: 1, label: "CI" },
      { kind: "delete-webhook", id: 1, label: "Alerts" },
      { kind: "rotate-webhook-secret", id: 1, label: "Alerts" },
      { kind: "delete-schedule", id: 1, label: "https://example.com" },
    ] as const;
    for (const action of actions) {
      const copy = getConfirmCopy(action, de);
      const english = getConfirmCopy(action, en);
      expect(copy.description).not.toBe(english.description);
      expect(copy.confirmLabel).not.toBe(english.confirmLabel);
    }
    expect(getConfirmCopy(actions[0], de).title).toBe("„CI“ rotieren?");
    // A caller that has not moved to passing a translator keeps its English.
    expect(getConfirmCopy(actions[1]).confirmLabel).toBe("Revoke key");
  });
});

describe("verified domains", () => {
  it("reads in German, with the verification record explained", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              domains: [
                {
                  id: 3,
                  domain: "example.com",
                  user_id: 7,
                  team_id: null,
                  status: "pending",
                  verification_method: "dns_txt",
                  created_at: "2026-11-01T00:00:00Z",
                  verified_at: null,
                  last_checked_at: null,
                  last_check_error: null,
                  verificationRecordName: "_vulnradar.example.com",
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const { DomainsSection } =
      await import("@/components/profile/tabs/developer/domains-section");
    inDe(<DomainsSection setError={vi.fn()} setSuccess={vi.fn()} />);
    expectGerman("domains.heading", "domains.intro", "domains.add");
    const toggle = await screen.findByRole("button", {
      name: de("domains.dnsRecord"),
    });
    expect(text()).toContain(de("domains.statusPending"));
    fireEvent.click(toggle);
    await waitFor(() => expect(text()).toContain(de("domains.recordIntro")));
    // No value on this row, as for a teammate's domain.
    expect(text()).toContain(de("domains.valueOwnerOnly"));
    expect(text()).toContain(de("domains.propagation"));
    expect(text()).not.toContain("Add a TXT record");
  });
});
