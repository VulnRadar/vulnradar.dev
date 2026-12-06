/**
 * What the webhook section shows about events, failures and its own loading:
 * the two scan-event checkboxes in the add form and the edit dialog, the state
 * of a webhook that keeps failing or was paused for it, a failed load that
 * must not read as an empty list, and the delivery log's live region.
 */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const { WebhooksSection, WebhookEditDialog, webhookEditState } =
  await import("@/components/profile/tabs/developer/webhooks-section");
type SectionProps = Parameters<typeof WebhooksSection>[0];
type Row = SectionProps["webhooks"][number];

const ROW: Row = {
  id: 12,
  url: "https://example.com/hook",
  name: "Alerts",
  type: "generic",
  active: true,
  created_at: "2026-11-01T00:00:00.000Z",
  user_id: 7,
  team_id: null,
};

function html(overrides: Partial<SectionProps> = {}): string {
  const props = {
    webhooks: [ROW],
    webhookEvents: null,
    onWebhookEventsChange: () => {},
    webhookName: "",
    onWebhookNameChange: () => {},
    webhookUrl: "",
    onWebhookUrlChange: () => {},
    addingWebhook: false,
    onAddWebhook: () => {},
    testingWebhookId: null,
    onTestWebhook: () => {},
    onRequestConfirm: () => {},
    newlyCreatedWebhookSecret: null,
    onDismissNewWebhookSecret: () => {},
    togglingWebhookId: null,
    onToggleWebhookActive: () => {},
    onSaveWebhookEdit: async () => null,
    rotatingWebhookId: null,
    onRotateWebhookSecret: () => {},
    openDeliveriesId: null,
    onToggleDeliveries: () => {},
    deliveries: [],
    loadingDeliveries: false,
    deliveriesError: null,
    currentUserId: 7,
    teams: { assignable: [], all: [], loaded: true },
    assigningTeamWebhookId: null,
    onAssignWebhookTeam: async () => null,
    ...overrides,
  } as unknown as SectionProps;
  return renderToStaticMarkup(<WebhooksSection {...props} />);
}

/** The data-state of the checkbox with this id. */
function checkboxState(markup: string, id: string): string | null {
  const tag = new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(markup)?.[0];
  return tag ? (/data-state="(\w+)"/.exec(tag)?.[1] ?? null) : null;
}

describe("the add form's events", () => {
  it("offers both choices by their names", () => {
    const out = html();
    expect(out).toContain("Every completed scan");
    expect(out).toContain("Only new critical or high findings");
  });

  it("ticks both for a generic address", () => {
    const out = html({ webhookUrl: "https://example.com/hook" });
    expect(checkboxState(out, "new-webhook-event-scan.completed")).toBe(
      "checked",
    );
    expect(checkboxState(out, "new-webhook-event-scan.regressed")).toBe(
      "checked",
    );
  });

  it("ticks only regressions for a Discord address", () => {
    const out = html({
      webhookUrl: "https://discord.com/api/webhooks/1/token",
    });
    expect(checkboxState(out, "new-webhook-event-scan.completed")).toBe(
      "unchecked",
    );
    expect(checkboxState(out, "new-webhook-event-scan.regressed")).toBe(
      "checked",
    );
  });

  it("shows what was ticked, not the default, once the choice is made", () => {
    const out = html({
      webhookUrl: "https://discord.com/api/webhooks/1/token",
      webhookEvents: ["scan.completed"],
    });
    expect(checkboxState(out, "new-webhook-event-scan.completed")).toBe(
      "checked",
    );
    expect(checkboxState(out, "new-webhook-event-scan.regressed")).toBe(
      "unchecked",
    );
  });

  it("will not add a webhook with nothing ticked", () => {
    const out = html({
      webhookUrl: "https://example.com/hook",
      webhookEvents: [],
    });
    expect(out).toContain("Pick at least one.");
    expect(
      /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add</s.test(out),
    ).toBe(true);
  });
});

describe("a row's events and failures", () => {
  it("says what the webhook is sent", () => {
    expect(html()).toContain("Every completed scan, plus new critical or high");
    expect(
      html({ webhooks: [{ ...ROW, events: ["scan.regressed"] }] }),
    ).toContain("New critical or high findings only");
    expect(
      html({ webhooks: [{ ...ROW, events: ["scan.completed"] }] }),
    ).toContain(">Every completed scan<");
  });

  it("shows a streak that has started, and when it will pause", () => {
    const out = html({ webhooks: [{ ...ROW, consecutive_failures: 3 }] });
    expect(out).toContain("The last 3 deliveries failed.");
    expect(out).toContain("pauses itself after 5 in a row");
  });

  it("shows a webhook the system paused as failing, not as the owner's pause", () => {
    const out = html({
      webhooks: [
        {
          ...ROW,
          active: false,
          paused_by_system: true,
          consecutive_failures: 5,
        },
      ],
    });
    expect(out).toContain("Paused: failing");
    expect(out).toContain("Paused automatically after the endpoint failed");
  });

  it("keeps the owner's own pause as a plain pause", () => {
    const out = html({ webhooks: [{ ...ROW, active: false }] });
    expect(out).toContain(">Paused<");
    expect(out).not.toContain("Paused: failing");
  });
});

describe("a webhooks request that failed", () => {
  it("shows the failure with Retry instead of the empty state, and no list", () => {
    const out = html({
      webhooks: [],
      loadFailed: true,
      onRetryLoad: () => {},
    });
    expect(out).toContain("could not be loaded");
    expect(out).toContain(">Retry<");
    expect(out).not.toContain("Nothing is listening yet");
  });

  it("does not let anything be added on top of it", () => {
    const out = html({
      webhooks: [],
      loadFailed: true,
      webhookUrl: "https://example.com/hook",
    });
    expect(
      /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Add</s.test(out),
    ).toBe(true);
  });

  it("is an ordinary empty list when nothing failed", () => {
    expect(html({ webhooks: [] })).toContain("Nothing is listening yet");
  });
});

describe("the delivery log region", () => {
  it("is mounted for a row whose log is closed, so opening it is announced", () => {
    const out = html();
    expect(out).toContain('aria-live="polite"');
    expect(out).not.toContain("Loading recent deliveries");
  });

  it("keeps the button that opened it while it loads", () => {
    const out = html({ openDeliveriesId: 12, loadingDeliveries: true });
    expect(out).toContain("Loading recent deliveries");
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('aria-expanded="true"');
  });

  it("announces an error as an alert", () => {
    const out = html({
      openDeliveriesId: 12,
      deliveriesError: "Could not load recent deliveries.",
    });
    expect(out).toMatch(/<p role="alert"[^>]*>Could not load recent/);
  });
});

describe("the edit dialog's events", () => {
  const SAVED = { ...ROW, events: ["scan.completed", "scan.regressed"] };

  it("shows the saved events ticked", () => {
    const out = renderToStaticMarkup(
      <WebhookEditDialog
        webhook={SAVED}
        canEditUrl
        onSave={async () => null}
        onClose={() => {}}
      />,
    );
    expect(checkboxState(out, "edit-webhook-event-scan.completed")).toBe(
      "checked",
    );
    expect(checkboxState(out, "edit-webhook-event-scan.regressed")).toBe(
      "checked",
    );
  });

  it("treats a row with no events as having both", () => {
    const out = renderToStaticMarkup(
      <WebhookEditDialog
        webhook={ROW}
        canEditUrl={false}
        onSave={async () => null}
        onClose={() => {}}
      />,
    );
    expect(checkboxState(out, "edit-webhook-event-scan.regressed")).toBe(
      "checked",
    );
  });
});

describe("webhookEditState with events", () => {
  const saved = { name: "Alerts", url: "https://example.com/hook" };

  it("counts a changed event list as an edit", () => {
    expect(
      webhookEditState(ROW, { ...saved, events: ["scan.regressed"] }),
    ).toEqual({ dirty: true, canSave: true });
  });

  it("asks before discarding an emptied list but will not save it", () => {
    expect(webhookEditState(ROW, { ...saved, events: [] })).toEqual({
      dirty: true,
      canSave: false,
    });
  });
});
