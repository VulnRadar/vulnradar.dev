/**
 * The Developer tab's save for a webhook edit. Source-text, as the other
 * profile wiring tests are: the shell needs a whole session to mount, and the
 * thing that matters is what goes in the PATCH body.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SHELL = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../../../components/profile/tabs/developer/use-webhooks-manager.ts",
  ),
  "utf8",
);

const start = SHELL.indexOf("async function handleSaveWebhookEdit");
const save = SHELL.slice(start, start + 1000);

describe("handleSaveWebhookEdit", () => {
  it("takes the dialog's draft, whose URL and events are optional", () => {
    expect(save).toContain("draft: WebhookEditDraft");
  });

  it("sends url and type only when the draft has a URL", () => {
    // A co-member's rename must not carry either key: PATCH answers 403 to a
    // non-owner who sends them, even unchanged.
    expect(save).toContain(
      '...(draft.url !== undefined && { url: draft.url, type: "auto" })',
    );
  });

  it("sends events only when the draft changed them", () => {
    expect(save).toContain(
      "...(draft.events !== undefined && { events: draft.events })",
    );
  });
});

describe("handleToggleDeliveries", () => {
  const toggle = SHELL.slice(
    SHELL.indexOf("async function handleToggleDeliveries"),
    SHELL.indexOf("async function handleSaveWebhookEdit"),
  );

  it("takes a ticket per open or close and lets only the newest write", () => {
    expect(toggle).toContain("++deliveriesTicket.current");
    expect(toggle).toContain("ticket === deliveriesTicket.current");
    // Every write after the await sits behind the ticket check.
    const afterAwait = toggle.slice(toggle.indexOf("await res.json()"));
    expect(afterAwait).toContain("if (!current()) return;");
    expect(afterAwait).toContain("if (current()) setLoadingDeliveries(false)");
  });
});

describe("handleToggleWebhookActive", () => {
  const toggle = SHELL.slice(
    SHELL.indexOf("async function handleToggleWebhookActive"),
    SHELL.indexOf("/** Hand a webhook to a team"),
  );

  it("takes the cleared streak and system mark from the answer", () => {
    // PATCH active resets both server side. Keeping the old values would show
    // "Paused: failing" on a webhook the owner just paused by hand, or a
    // failure count on one just resumed.
    expect(toggle).toContain("consecutive_failures: data.consecutive_failures");
    expect(toggle).toContain("paused_by_system: data.paused_by_system");
  });
});
