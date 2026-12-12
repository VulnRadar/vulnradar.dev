import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import { defaultWebhookEvents } from "@/lib/webhooks/events";
import {
  DEFAULT_PREFERENCES,
  PREFERENCE_COPY,
} from "@/lib/notifications/columns";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/alerts/page.tsx");
const flat = page.replace(/\s+/g, " ");
// The labels live in the English catalog now, not in the component.
const webhookUi =
  read("components/profile/tabs/developer/webhooks-section.tsx") +
  read("lib/i18n/messages/en/profileDeveloper.json");

describe("/docs/alerts", () => {
  const entry = DOCS_PAGES.find((item) => item.href === "/docs/alerts");

  it("is a guide in the Use VulnRadar guides whose label is the page title", () => {
    const section = DOCS_NAV.find((s) => s.id === "use-guides");
    expect(section?.items.map((i) => i.href)).toContain("/docs/alerts");
    expect(entry?.template).toBe("guide");
    expect(entry?.label).toBe("Alerts: email, Discord, Slack, Teams");
    expect(flat).toContain('title="Alerts: email, Discord, Slack, Teams"');
  });

  it("opens with Discord, then Slack, then Teams, then a generic endpoint", () => {
    expect(entry?.toc.slice(0, 4).map((item) => item.id)).toEqual([
      "discord",
      "slack",
      "teams",
      "generic",
    ]);
    expect(entry?.toc[0].label).toBe("Send scan alerts to Discord");
  });

  it("gives the Discord section four steps and the webhooks deep link", () => {
    const discord = page.slice(
      page.indexOf('id="discord"'),
      page.indexOf('id="slack"'),
    );
    expect(discord.match(/<DocsStep\b/g)).toHaveLength(4);
    expect(discord).toContain('<DocsUiPath to="profile.developer.webhooks" />');
  });

  it("names controls the webhooks form really has", () => {
    for (const label of [
      "Every completed scan",
      "Only new critical or high findings",
      "Send test webhook",
      "Recent deliveries",
      "Name (e.g. Discord Alerts)",
    ]) {
      expect(webhookUi).toContain(label);
    }
    expect(flat).toContain("Every completed scan");
    expect(flat).toContain("Only new critical or high findings");
    expect(flat).toContain("Send test webhook");
    expect(flat).toContain("Discord Alerts");
  });

  it("says what each service starts with, as the code does", () => {
    expect(defaultWebhookEvents("discord")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("slack")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("teams")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("generic")).toEqual([
      "scan.completed",
      "scan.regressed",
    ]);
    expect(flat).toContain(
      "Discord, Slack and Microsoft Teams start with only the second",
    );
    expect(flat).toContain("starts with both events");
  });

  it("does not claim every webhook receives both events", () => {
    expect(flat).not.toMatch(/every webhook receives both/i);
  });

  it("lists the scan emails by the names the notifications tab uses", () => {
    for (const key of [
      "email_scan_complete",
      "email_critical_findings",
      "email_regression_alert",
      "email_schedules",
    ] as const) {
      expect(PREFERENCE_COPY[key].label.length).toBeGreaterThan(0);
      expect(page).toContain(`"${key}"`);
    }
    expect(flat).toContain("PREFERENCE_COPY.email_posture_digest");
    expect(flat).toContain("DEFAULT_PREFERENCES[key]");
    expect(DEFAULT_PREFERENCES.email_critical_findings).toBe(true);
  });

  it("reads its limits from the code", () => {
    for (const name of [
      "DELIVERY_TIMEOUT_MS",
      "RETRY_DELAY_MS",
      "FAILURE_PAUSE_THRESHOLD",
      "TEST_SEND_USER_LIMIT",
      "TEST_SEND_TARGET_LIMIT",
    ]) {
      expect(page).toContain(name);
    }
    expect(page).not.toMatch(/Profile\s*(&gt;|>)\s*[A-Z]/);
  });

  it("links the pages it hands over to", () => {
    for (const href of [
      "/docs/webhooks",
      "/docs/account-security#notifications",
      "/docs/scheduled-scans#delivery",
    ]) {
      expect(flat).toContain(href);
    }
    expect(read("app/docs/account-security/page.tsx")).toContain(
      'id="notifications"',
    );
    expect(read("app/docs/scheduled-scans/page.tsx")).toContain(
      'id="delivery"',
    );
  });
});

describe("the alerts guide title names every channel it covers", () => {
  const TITLE = "Alerts: email, Discord, Slack, Teams";
  const files = [
    "app/docs/alerts/layout.tsx",
    "app/docs/scheduled-scans/page.tsx",
    "app/docs/teams/page.tsx",
    "app/docs/webhooks/page.tsx",
    "components/docs/docs-nav.ts",
  ];

  it.each(files)("%s uses the full title", (file) => {
    expect(read(file)).toContain(TITLE);
    expect(read(file)).not.toContain('Alerts: email, Discord, Slack"');
  });
});
