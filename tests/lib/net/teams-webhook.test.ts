import { describe, it, expect } from "vitest";
import { isTeamsWorkflowHost, teamsCardMessage } from "@/lib/net/teams-webhook";

/**
 * A Teams channel webhook is a Workflows URL on a Logic Apps or Power Platform
 * host. The host rule is a whole name or a whole-label suffix, because a
 * substring match would send a Teams card, and the test button's per-webhook
 * limiter key, to anyone who named their host after Microsoft's.
 */
describe("isTeamsWorkflowHost", () => {
  it.each([
    "prod-27.westus.logic.azure.com",
    "PROD-27.WESTUS.LOGIC.AZURE.COM",
    "default1234.56.environment.api.powerplatform.com",
    "logic.azure.com",
  ])("takes %s", (host) => {
    expect(isTeamsWorkflowHost(host)).toBe(true);
  });

  it.each([
    "logic.azure.com.evil.test",
    "notlogic.azure.com",
    "azure.com",
    "evilapi.powerplatform.com",
    "powerplatform.com",
    "contoso.webhook.office.com",
  ])("refuses %s", (host) => {
    expect(isTeamsWorkflowHost(host)).toBe(false);
  });
});

describe("teamsCardMessage", () => {
  it("wraps the body in the one Adaptive Card attachment the template reads", () => {
    const body = [{ type: "TextBlock", text: "hi" }];
    expect(teamsCardMessage(body)).toEqual({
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
          },
        },
      ],
    });
  });

  it("adds actions only when there are some", () => {
    const action = { type: "Action.OpenUrl", title: "Open", url: "https://x" };
    const withAction = teamsCardMessage([], [action]) as {
      attachments: { content: Record<string, unknown> }[];
    };
    expect(withAction.attachments[0].content.actions).toEqual([action]);
  });
});
