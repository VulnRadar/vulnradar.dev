import { describe, expect, it } from "vitest";
import {
  defaultWebhookEvents,
  eventsForNewWebhook,
  meetsMinSeverity,
  parseWebhookEvents,
} from "@/lib/webhooks/events";

describe("defaultWebhookEvents", () => {
  it("sends chat services regressions only, and a generic receiver everything", () => {
    expect(defaultWebhookEvents("discord")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("slack")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("teams")).toEqual(["scan.regressed"]);
    expect(defaultWebhookEvents("generic")).toEqual([
      "scan.completed",
      "scan.regressed",
    ]);
  });
});

describe("eventsForNewWebhook", () => {
  it("follows the pasted address until a box is touched, then the choice", () => {
    expect(
      eventsForNewWebhook(null, "https://discord.com/api/webhooks/1/token"),
    ).toEqual(["scan.regressed"]);
    expect(
      eventsForNewWebhook(
        null,
        "https://prod-27.westus.logic.azure.com/workflows/a/triggers/manual/paths/invoke",
      ),
    ).toEqual(["scan.regressed"]);
    expect(eventsForNewWebhook(null, "https://example.com/hook")).toEqual([
      "scan.completed",
      "scan.regressed",
    ]);
    expect(
      eventsForNewWebhook(
        ["scan.completed"],
        "https://discord.com/api/webhooks/1/token",
      ),
    ).toEqual(["scan.completed"]);
  });

  it("keeps an emptied choice empty rather than falling back to the default", () => {
    expect(eventsForNewWebhook([], "https://example.com/hook")).toEqual([]);
  });
});

describe("parseWebhookEvents", () => {
  it("accepts a non-empty list of known events, once each, in a fixed order", () => {
    expect(
      parseWebhookEvents([
        "scan.regressed",
        "scan.completed",
        "scan.regressed",
      ]),
    ).toEqual(["scan.completed", "scan.regressed"]);
  });

  it.each([undefined, null, "scan.completed", [], ["scan.started"], [7]])(
    "refuses %j",
    (value) => {
      expect(parseWebhookEvents(value)).toBeNull();
    },
  );
});

describe("meetsMinSeverity", () => {
  it("lets everything through when there is no floor", () => {
    expect(meetsMinSeverity("info", null)).toBe(true);
    expect(meetsMinSeverity("info", undefined)).toBe(true);
  });

  it("is at or above the floor", () => {
    expect(meetsMinSeverity("critical", "high")).toBe(true);
    expect(meetsMinSeverity("high", "high")).toBe(true);
    expect(meetsMinSeverity("medium", "high")).toBe(false);
  });

  it("does not let an unknown severity through a floor", () => {
    expect(meetsMinSeverity("urgent", "low")).toBe(false);
  });
});
