import type { ConfirmAction } from "./types";

/**
 * What each destructive Developer action asks before it runs. One table for the
 * API keys tab and the Alerts and Schedules pages, so a webhook delete says the
 * same thing wherever it was started.
 */
export function getConfirmCopy(action: ConfirmAction) {
  switch (action.kind) {
    case "rotate-key":
      return {
        title: `Rotate "${action.label}"?`,
        description:
          "The current secret stops working the moment you confirm. You'll get a new key to copy, so update it anywhere the old one is used.",
        confirmLabel: "Rotate key",
        destructive: false,
      };
    case "revoke-key":
      return {
        title: `Revoke "${action.label}"?`,
        description:
          "This key stops authenticating immediately and there is no replacement. Anything still calling the API with it will start failing.",
        confirmLabel: "Revoke key",
        destructive: true,
      };
    case "delete-webhook":
      return {
        title: `Delete the "${action.label}" webhook?`,
        description:
          "Finished scans stop posting here right away. You can add the same URL again later if you change your mind.",
        confirmLabel: "Delete webhook",
        destructive: true,
      };
    case "rotate-webhook-secret":
      return {
        title: `Rotate the signing secret for "${action.label}"?`,
        description:
          "Every receiver checking signatures starts rejecting deliveries the moment you confirm, until you paste the new secret into it. You will see the new one once, on this page.",
        confirmLabel: "Rotate secret",
        destructive: true,
      };
    case "delete-schedule":
      return {
        title: "Remove this recurring scan?",
        description: `${action.label} will no longer be re-scanned automatically. You can schedule it again any time.`,
        confirmLabel: "Remove schedule",
        destructive: true,
      };
  }
}
