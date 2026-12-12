// @vitest-environment jsdom
/**
 * Ledger 6k6: alerts and webhooks on a phone. A card per webhook with the
 * destination masked, a labelled On/Off switch that applies at once, one More
 * menu, the delivery log in a bottom sheet with fixed-width status chips, and
 * a paused-after-failures notice with Resume on the card.
 *
 * The phone is simulated by matchMedia; the Radix sheet is the real one.
 */
import "../../../../_helpers/dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("./_mock-next-intl")).mockNextIntl(
    await importOriginal<typeof import("next-intl")>(),
  ),
);
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  WebhooksSection,
  type WebhooksSectionProps,
} from "@/components/profile/tabs/developer/webhooks-section";
import { devT } from "./_intl";
import { WebhookDeliveriesSheet } from "@/components/profile/tabs/developer/webhook-deliveries-sheet";
import {
  deliveryChip,
  maskWebhookDestination,
} from "@/components/profile/tabs/developer/webhook-display";

function setViewport(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    // "(max-width: 639px)" is the ActionMenu's phone query and
    // "(min-width: 640px)" is the section's wide one.
    matches: query.includes("max-width") ? phone : !phone,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const SECRET_PATH = "api/webhooks/1234/very-secret-token";
const ROW = {
  id: 12,
  url: `https://discord.com/${SECRET_PATH}`,
  url_host: "discord.com",
  name: "Discord Alerts",
  type: "discord",
  active: true,
  created_at: "2026-11-01T00:00:00.000Z",
  user_id: 7,
  team_id: null,
  events: ["scan.regressed"],
};

function props(over: Partial<WebhooksSectionProps> = {}): WebhooksSectionProps {
  return {
    webhooks: [ROW],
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
    deliveries: [],
    loadingDeliveries: false,
    deliveriesError: null,
    currentUserId: 7,
    teams: { assignable: [], all: [], loaded: true },
    assigningTeamWebhookId: null,
    onAssignWebhookTeam: vi.fn(async () => null),
    ...over,
  } as WebhooksSectionProps;
}

beforeEach(() => setViewport(true));

describe("the destination on a card", () => {
  it("shows the scheme and host and hides the path, which is the credential", () => {
    render(<WebhooksSection {...props()} />);
    const card = document.querySelector("[data-webhook-card]") as HTMLElement;
    expect(card.textContent).toContain("https://discord.com/…");
    expect(card.textContent).not.toContain("very-secret-token");
    expect(card.innerHTML).not.toContain("very-secret-token");
  });

  it("masks by rule: host only for a bare address, the host the server sent for a withheld one", () => {
    const t = devT();
    expect(maskWebhookDestination("https://hooks.example.test/", null, t)).toBe(
      "https://hooks.example.test",
    );
    expect(maskWebhookDestination("https://a.test/x?y=1", null, t)).toBe(
      "https://a.test/…",
    );
    expect(maskWebhookDestination(null, "discord.com", t)).toBe("discord.com");
    expect(maskWebhookDestination("not a url", "h.test", t)).toBe("h.test");
    expect(maskWebhookDestination(null, null, t)).toBe("Address hidden");
  });
});

describe("the On and Off switch", () => {
  it("is labelled, and flips straight away with no confirmation", () => {
    const p = props();
    render(<WebhooksSection {...p} />);
    const sw = screen.getByRole("switch", { name: "Discord Alerts: On" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByText("On").length).toBeGreaterThan(0);

    fireEvent.click(sw);
    expect(p.onToggleWebhookActive).toHaveBeenCalledWith(12, false);
    expect(p.onRequestConfirm).not.toHaveBeenCalled();
  });

  it("says Off in words for a webhook that is paused", () => {
    render(
      <WebhooksSection {...props({ webhooks: [{ ...ROW, active: false }] })} />,
    );
    expect(
      screen.getByRole("switch", { name: "Discord Alerts: Off" }),
    ).toBeTruthy();
  });
});

describe("the More menu on a phone", () => {
  it("holds Edit, Send test, Deliveries and Delete, and Delete confirms", async () => {
    const p = props();
    render(<WebhooksSection {...p} />);
    fireEvent.click(
      screen.getByRole("button", { name: "More actions for Discord Alerts" }),
    );
    const dialog = await screen.findByRole("dialog");
    for (const name of ["Edit", "Send test", "Deliveries", "Delete"]) {
      expect(
        Array.from(dialog.querySelectorAll("button")).some(
          (b) => b.textContent?.trim() === name,
        ),
        name,
      ).toBe(true);
    }
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Delete",
      ) as HTMLElement,
    );
    // Delete asks first: the section hands the action to the confirm, and
    // nothing has been deleted by this click.
    expect(p.onRequestConfirm).toHaveBeenCalledWith({
      kind: "delete-webhook",
      id: 12,
      label: "Discord Alerts",
    });
  });

  it("leaves rotate to the person who created the webhook", async () => {
    render(
      <WebhooksSection
        {...props({
          currentUserId: 99,
          webhooks: [{ ...ROW, team_id: 4 }],
          teams: {
            assignable: [{ id: 4, name: "Ops", role: "member" }],
            all: [{ id: 4, name: "Ops", role: "member" }],
            loaded: true,
          },
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "More actions for Discord Alerts" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).not.toContain("Rotate signing secret");
    expect(dialog.textContent).toContain("Delete");
  });
});

describe("a webhook the system paused", () => {
  const PAUSED = {
    ...ROW,
    active: false,
    paused_by_system: true,
    consecutive_failures: 5,
  };

  it("warns on the card, with Resume, and Resume switches it back on", () => {
    const p = props({ webhooks: [PAUSED] });
    render(<WebhooksSection {...p} />);
    expect(screen.getByRole("alert").textContent).toContain(
      "Paused after 5 failed deliveries",
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(p.onToggleWebhookActive).toHaveBeenCalledWith(12, true);
    expect(p.onRequestConfirm).not.toHaveBeenCalled();
  });

  it("offers no Resume to someone who may not write to it", () => {
    render(
      <WebhooksSection
        {...props({ webhooks: [{ ...PAUSED, url: null }], currentUserId: 99 })}
      />,
    );
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
});

describe("the deliveries sheet", () => {
  const LOG = [
    {
      id: 1,
      event_type: "scan.regressed",
      http_status: 204,
      response_snippet: null,
      attempted_at: "2026-12-08T10:00:00.000Z",
    },
    {
      id: 2,
      event_type: "scan.completed",
      http_status: null,
      response_snippet: "Connection timed out",
      attempted_at: "2026-12-07T10:00:00.000Z",
    },
    {
      id: 3,
      event_type: "scan.completed",
      http_status: 500,
      response_snippet: "Internal Server Error",
      attempted_at: "2026-12-06T10:00:00.000Z",
    },
  ];

  function sheet(
    over: Partial<Parameters<typeof WebhookDeliveriesSheet>[0]> = {},
  ) {
    return (
      <WebhookDeliveriesSheet
        open
        onOpenChange={() => {}}
        webhookName="Discord Alerts"
        deliveries={LOG}
        loading={false}
        error={null}
        {...over}
      />
    );
  }

  it("is a bottom sheet titled with the webhook", async () => {
    render(sheet());
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Deliveries: Discord Alerts");
    expect(dialog.className).toContain("bottom-0");
  });

  it("gives every status the same chip width, whatever the status says", async () => {
    render(sheet());
    const dialog = await screen.findByRole("dialog");
    const chips = Array.from(dialog.querySelectorAll("li")).map(
      (li) => li.querySelector("span") as HTMLElement,
    );
    expect(chips.map((c) => c.textContent)).toEqual([
      "OK 204",
      "No response",
      "Failed 500",
    ]);
    for (const chip of chips) expect(chip.className).toContain("w-[6.5rem]");
  });

  it("tells no response from a failing endpoint", () => {
    const t = devT();
    expect(deliveryChip(null, t)).toEqual({
      label: "No response",
      tone: "none",
    });
    expect(deliveryChip(503, t).tone).toBe("failed");
    expect(deliveryChip(200, t).tone).toBe("ok");
  });

  it("announces loading and an error inside one live region", async () => {
    const { rerender } = render(sheet({ loading: true, deliveries: [] }));
    const dialog = await screen.findByRole("dialog");
    const region = dialog.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(region.getAttribute("aria-busy")).toBe("true");
    expect(region.textContent).toContain("Loading recent deliveries");

    rerender(
      sheet({ deliveries: [], error: "Could not load recent deliveries." }),
    );
    await waitFor(() =>
      expect((screen.getByRole("alert") as HTMLElement).textContent).toContain(
        "Could not load",
      ),
    );
  });

  it("opens from the card's Deliveries control and closes through the same toggle", async () => {
    const p = props({ openDeliveriesId: 12, deliveries: LOG });
    render(<WebhooksSection {...p} />);
    const dialog = await screen.findByRole("dialog", {
      name: /Deliveries: Discord Alerts/,
    });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(p.onToggleDeliveries).toHaveBeenCalledWith(12));
  });
});
