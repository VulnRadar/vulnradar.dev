/**
 * What makes a URL a Microsoft Teams webhook, and the envelope Teams reads.
 *
 * Microsoft retired the Office 365 connector webhooks (*.webhook.office.com).
 * A Teams channel now takes webhooks through a Workflows flow, "Post to a
 * channel when a webhook request is received", and the URL that flow hands out
 * is on a Logic Apps host (prod-NN.<region>.logic.azure.com) or, for flows
 * created since Power Automate moved them, a Power Platform environment host
 * (<env>.environment.api.powerplatform.com). Both are matched as a whole name
 * or a whole-label suffix, so logic.azure.com.evil.test and
 * notlogic.azure.com are not Teams.
 */

import { hostMatches, type HostSpec } from "@/lib/net/host-match";

export const TEAMS_WORKFLOW_HOSTS: readonly HostSpec[] = [
  { host: "logic.azure.com", subdomains: true },
  { host: "api.powerplatform.com", subdomains: true },
];

/** True when `host` is a Workflows host a Teams channel webhook lives on. */
export function isTeamsWorkflowHost(host: string): boolean {
  return TEAMS_WORKFLOW_HOSTS.some((spec) => hostMatches(host, spec));
}

/**
 * The message body the Workflows template posts to the channel: one Adaptive
 * Card attachment. The template posts each `attachments[].content` as a card
 * and reads nothing else from the body, so Slack or Discord JSON posts nothing.
 */
export function teamsCardMessage(
  body: object[],
  actions: object[] = [],
): object {
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body,
          ...(actions.length > 0 ? { actions } : {}),
        },
      },
    ],
  };
}
