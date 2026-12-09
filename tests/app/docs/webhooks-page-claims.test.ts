/**
 * What /docs/webhooks tells a receiver has to match what a delivery sends.
 * Header names are read off the module that sets them, so renaming one here
 * without the page turns this red.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const {
  ATTEMPT_HEADER,
  DELIVERY_HEADER,
  DELIVERY_TIMEOUT_MS,
  EVENT_HEADER,
  RETRY_DELAY_MS,
  SIGNATURE_HEADER,
  SIGNATURE_V2_HEADER,
  TIMESTAMP_HEADER,
} = await import("@/lib/webhooks/delivery-contract");

const { TEAM_ROLES, hasTeamPermission } =
  await import("@/lib/config/client-constants");

const PAGE = fs.readFileSync(
  path.resolve(__dirname, "../../../app/docs/webhooks/page.tsx"),
  "utf8",
);

/** The page's prose as a reader meets it: JSX line wraps collapsed. */
const PROSE = PAGE.replace(/\s+/g, " ");

describe("/docs/webhooks", () => {
  it.each([
    DELIVERY_HEADER,
    EVENT_HEADER,
    ATTEMPT_HEADER,
    TIMESTAMP_HEADER,
    SIGNATURE_HEADER,
    SIGNATURE_V2_HEADER,
  ])("documents %s", (header) => {
    expect(PAGE).toContain(header);
  });

  it("puts the receiver's section directly after the overview", () => {
    const ids = [...PAGE.matchAll(/<DocsSection\s+id="([a-z-]+)"/g)].map(
      (m) => m[1],
    );
    expect(ids.slice(0, 2)).toEqual(["overview", "receive-and-verify"]);
  });

  it("states the deadline and the retry from the code's own numbers", () => {
    expect(DELIVERY_TIMEOUT_MS).toBe(10000);
    expect(RETRY_DELAY_MS).toBe(5000);
    expect(PAGE).toContain("DELIVERY_TIMEOUT_MS / 1000");
    expect(PAGE).toContain("RETRY_DELAY_MS / 1000");
  });

  it("verifies with the secret as the string it is, in constant time", () => {
    expect(PAGE).toContain("express.raw");
    expect(PAGE).toContain("timingSafeEqual");
    expect(PAGE).toContain("hmac.compare_digest");
    expect(PAGE).not.toMatch(/Buffer\.from\(secret, "hex"\)/);
    expect(PAGE).not.toContain("bytes.fromhex");
  });

  it("no longer says the test is unsigned", () => {
    expect(PROSE).not.toContain("NOT signed");
    expect(PROSE).not.toMatch(/delivery is unsigned/);
    expect(PROSE).toContain("signed with the stored secret");
  });

  it("documents the test event and what never fires", () => {
    expect(PAGE).toContain('event: "test"');
    expect(PROSE).toContain("no data key");
    expect(PROSE).toMatch(/failed, cancelled and timed-out scans never fire/i);
  });

  it("names the real controls", () => {
    // The label chain is rendered from lib/docs/ui-paths.ts, not typed here.
    expect(PAGE).toContain('<DocsUiPath to="profile.developer.webhooks" />');
    expect(PAGE).not.toMatch(/Profile\s*(&gt;|>)\s*Developer/);
    expect(PROSE).toContain("Send test webhook");
    expect(PROSE).toContain("paper-plane");
    expect(PROSE).not.toMatch(/Click <strong[^>]*>Test<\/strong>/);
  });

  it("no longer claims a DELETE of an unknown id succeeds", () => {
    expect(PROSE).not.toContain(
      "returns { success: true } with a 200, not a 404",
    );
  });

  it("states who can see and change what", () => {
    expect(PROSE).not.toContain("All team roles can read them");
    expect(PROSE).toContain("old signatures stop matching at once");
    expect(PROSE).toContain("changing the URL or type, rotating the secret");
  });

  it("names the roles the code gives the address, a manager included", () => {
    const roles = Object.values(TEAM_ROLES);
    const canWrite = roles.filter((r) => hasTeamPermission(r, "manage_scans"));
    const readOnly = roles.filter((r) => !hasTeamPermission(r, "manage_scans"));

    expect(canWrite).toEqual(["owner", "admin", "operator", "member"]);
    expect(readOnly).toEqual(["manager", "viewer"]);
    expect(PROSE).toContain(
      "Teammates whose role manages scans (owner, admin, operator, member)",
    );
    expect(PROSE).toContain("A manager or viewer sees the name and the host");
  });

  it("gives receivers something to deduplicate and date a delivery by", () => {
    expect(PROSE).toContain("data.scan_id");
    expect(PROSE).toContain("scanned_at");
    expect(PROSE).toMatch(/no timestamp is signed/i);
  });

  it("writes no em or en dash in the new copy", () => {
    expect(PAGE).not.toMatch(/[–—]/);
  });
});

describe("/docs/webhooks after the reorder", () => {
  const ids = [...PAGE.matchAll(/<DocsSection\s+id="([a-z-]+)"/g)].map(
    (m) => m[1],
  );

  it("reads overview, receiver, events, payloads, security, example, next", () => {
    expect(ids).toEqual([
      "overview",
      "receive-and-verify",
      "events",
      "payloads",
      "security",
      "examples",
      "next",
    ]);
  });

  it("keeps the two sections that left out of the page and the table of contents", async () => {
    const { toc } = await import("@/components/docs/toc/webhooks");
    for (const id of ["supported-platforms", "endpoints"]) {
      expect(PAGE).not.toContain(`id="${id}"`);
      expect(toc.map((item) => item.id)).not.toContain(id);
    }
    expect(toc.map((item) => item.id)).toEqual(ids);
  });

  it("puts the management sentence in a two sentence overview, with the UI path", () => {
    const overview = PAGE.slice(
      PAGE.indexOf('id="overview"'),
      PAGE.indexOf('id="receive-and-verify"'),
    );
    expect(overview).toContain("Managed in the app at");
    expect(overview).toContain(
      '<DocsUiPath to="profile.developer.webhooks" />',
    );
    expect(overview).toContain('href="/docs/alerts"');
    const sentences = overview
      .replace(/<[^>]+>/g, " ")
      .replace(/\{[^}]*\}/g, " ")
      .split(/\.\s/)
      .filter((part) => part.trim().length > 40);
    expect(sentences.length).toBeLessThanOrEqual(2);
  });

  it("leaves the Discord and Slack setup to the alerts guide", () => {
    expect(PROSE).not.toContain("Server Settings");
    expect(PROSE).not.toContain("Creating a Discord webhook");
    expect(PROSE).not.toContain("Supported Platforms");
  });

  it("sends the two retired anchors to a section that exists", async () => {
    const { MOVED_ANCHORS, resolveMovedAnchor } =
      await import("@/lib/docs/moved-anchors");
    expect(resolveMovedAnchor("/docs/webhooks", "#supported-platforms")).toBe(
      "/docs/alerts#discord",
    );
    expect(resolveMovedAnchor("/docs/webhooks", "#endpoints")).toBe(
      "/docs/webhooks#overview",
    );
    expect(MOVED_ANCHORS["/docs/webhooks"]).toBeDefined();
    const alerts = fs.readFileSync(
      path.resolve(__dirname, "../../../app/docs/alerts/page.tsx"),
      "utf8",
    );
    expect(alerts).toContain('id="discord"');
  });
});

describe("/docs/webhooks, Microsoft Teams payloads", () => {
  it("names the two Teams hosts the detector recognises", async () => {
    const { detectWebhookType } = await import("@/lib/webhooks/detect-type");
    for (const host of ["logic.azure.com", "api.powerplatform.com"]) {
      expect(PROSE).toContain(`<InlineCode>${host}</InlineCode>`);
      expect(detectWebhookType(`https://prod-1.${host}/workflows/x`)).toBe(
        "teams",
      );
    }
  });

  it("shows a Teams card and counts four formats, not three", () => {
    expect(PAGE).toContain("application/vnd.microsoft.card.adaptive");
    expect(PROSE).toContain("the same in all four");
    expect(PROSE).not.toContain("the same in all three");
  });

  it("says a Logic App used as a plain receiver needs type generic", () => {
    expect(PROSE.replace(/\{" "\}/g, "")).toContain(
      "<InlineCode>type</InlineCode> set to <InlineCode>generic</InlineCode>",
    );
  });
});
