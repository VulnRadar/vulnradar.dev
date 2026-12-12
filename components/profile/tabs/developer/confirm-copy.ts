import { englishDevT } from "./english-translator";
import type { ConfirmAction, DevTranslator } from "./types";

/**
 * What each destructive Developer action asks before it runs. One table for the
 * API keys tab and the Alerts and Schedules pages, so a webhook delete says the
 * same thing wherever it was started. `t` is the `profileDeveloper` translator.
 */
export function getConfirmCopy(
  action: ConfirmAction,
  t: DevTranslator = englishDevT,
) {
  const values = { label: action.label };
  switch (action.kind) {
    case "rotate-key":
      return {
        title: t("confirm.rotateKeyTitle", values),
        description: t("confirm.rotateKeyBody"),
        confirmLabel: t("confirm.rotateKeyConfirm"),
        destructive: false,
      };
    case "revoke-key":
      return {
        title: t("confirm.revokeKeyTitle", values),
        description: t("confirm.revokeKeyBody"),
        confirmLabel: t("confirm.revokeKeyConfirm"),
        destructive: true,
      };
    case "delete-webhook":
      return {
        title: t("confirm.deleteWebhookTitle", values),
        description: t("confirm.deleteWebhookBody"),
        confirmLabel: t("confirm.deleteWebhookConfirm"),
        destructive: true,
      };
    case "rotate-webhook-secret":
      return {
        title: t("confirm.rotateSecretTitle", values),
        description: t("confirm.rotateSecretBody"),
        confirmLabel: t("confirm.rotateSecretConfirm"),
        destructive: true,
      };
    case "delete-schedule":
      return {
        title: t("confirm.deleteScheduleTitle"),
        description: t("confirm.deleteScheduleBody", values),
        confirmLabel: t("confirm.deleteScheduleConfirm"),
        destructive: true,
      };
  }
}
