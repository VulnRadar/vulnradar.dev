/**
 * Which events a webhook is sent, and the severity floor that goes with them.
 * No server imports, so the profile form and the routes read the same list and
 * the same defaults.
 */
import {
  SEVERITY_ORDER,
  SEVERITY_PRIORITY,
  type SeverityName,
} from "@/lib/config/client-constants";
import { detectWebhookType } from "@/lib/webhooks/detect-type";

/**
 * Failed events in a row, each after its retry, after which a webhook pauses
 * itself. One event is one delivery, so an hourly schedule reaches this after
 * five hours of an endpoint being down, not after five bad packets.
 */
export const FAILURE_PAUSE_THRESHOLD = 5;

/** Webhook event names the scan notification tail can emit. */
export const SCAN_COMPLETED_EVENT = "scan.completed";
export const SCAN_REGRESSED_EVENT = "scan.regressed";

export const WEBHOOK_EVENTS = [SCAN_COMPLETED_EVENT, SCAN_REGRESSED_EVENT];

export const WEBHOOK_EVENTS_ERROR = `events must be a non-empty list drawn from ${WEBHOOK_EVENTS.map(
  (e) => `"${e}"`,
).join(" and ")}.`;

export const WEBHOOK_MIN_SEVERITY_ERROR = `min_severity must be null or one of ${SEVERITY_ORDER.map(
  (s) => `"${s}"`,
).join(", ")}.`;

/**
 * What a new webhook is sent when the caller does not say. Discord, Slack and
 * Teams post into a channel people read, so one scheduled scan an hour became
 * 24 messages a day and the channel got muted; they start with regressions
 * only.
 * A generic receiver is a program and gets everything, as every webhook did
 * before events existed.
 */
export function defaultWebhookEvents(format: string): string[] {
  return format === "discord" || format === "slack" || format === "teams"
    ? [SCAN_REGRESSED_EVENT]
    : [...WEBHOOK_EVENTS];
}

/**
 * What the add form sends: the boxes the person ticked, or, while they have
 * not touched them, the default for the service the pasted address belongs to.
 */
export function eventsForNewWebhook(
  chosen: string[] | null,
  url: string,
): string[] {
  return chosen ?? defaultWebhookEvents(detectWebhookType(url));
}

/** The de-duplicated event list, or null when it is not a usable one. */
export function parseWebhookEvents(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (!value.every((e) => WEBHOOK_EVENTS.includes(e))) return null;
  return WEBHOOK_EVENTS.filter((e) => value.includes(e));
}

export function isSeverityName(value: unknown): value is SeverityName {
  return (SEVERITY_ORDER as readonly unknown[]).includes(value);
}

/** True when `severity` is at or above the floor; a null floor lets all through. */
export function meetsMinSeverity(
  severity: string,
  floor: string | null | undefined,
): boolean {
  if (!isSeverityName(floor)) return true;
  return (
    isSeverityName(severity) &&
    SEVERITY_PRIORITY[severity] >= SEVERITY_PRIORITY[floor]
  );
}
