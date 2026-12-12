/**
 * Two webhook endpoints existed, were documented, and had no way to reach them
 * without curl: POST /webhooks/{id}/rotate-secret and GET
 * /webhooks/{id}/deliveries. That is the gap this project keeps finding, most
 * memorably when share links could be given a custom lifetime over the API and
 * the UI offered one fixed duration.
 *
 * Source-text assertions, because this Vitest config runs plain node with no
 * jsdom and a `.tsx` cannot be rendered. What matters here is the wiring: that
 * the buttons exist, call the right endpoints, name themselves for a screen
 * reader, and route the destructive one through the shared confirmation.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { withCatalog } from "./tabs/developer/_catalog-source";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// The handlers moved from the Profile developer tab to the Alerts page's hook.
const SHELL = read("components/profile/tabs/developer/use-webhooks-manager.ts");
const SECTION_SOURCE = read(
  "components/profile/tabs/developer/webhooks-section.tsx",
);
// The words live in the profileDeveloper catalog; withCatalog puts the English back.
const SECTION = withCatalog(SECTION_SOURCE);
const SHEET = read(
  "components/profile/tabs/developer/webhook-deliveries-sheet.tsx",
);
const DISPLAY = withCatalog(
  read("components/profile/tabs/developer/webhook-display.ts"),
);
const COPY = read("components/profile/tabs/developer/confirm-copy.ts");
const TYPES = read("components/profile/tabs/developer/types.ts");

describe("every webhook endpoint is reachable from the UI", () => {
  it("rotates the signing secret", () => {
    expect(SHELL).toContain("API.WEBHOOK_ROTATE_SECRET(");
    expect(SHELL).toContain('method: "POST"');
    expect(SECTION).toContain('label: "Rotate signing secret"');
  });

  it("puts the rotate behind the shared confirmation, not a bare click", () => {
    // Every receiver verifying signatures starts rejecting deliveries the
    // instant this lands, and there is no undo.
    expect(TYPES).toContain('kind: "rotate-webhook-secret"');
    expect(COPY).toContain('case "rotate-webhook-secret":');
    expect(COPY).toContain("destructive: true");
    expect(SHELL).toContain('kind: "rotate-webhook-secret"');
    expect(SECTION).toContain("onRotateWebhookSecret(wh)");
  });

  it("shows the new secret in the same once-only panel as a new webhook", () => {
    // The column stores ciphertext and nothing reads it back, so a secret not
    // captured here is gone. It must not be parked in the webhooks list.
    const rotate = SHELL.slice(
      SHELL.indexOf("async function handleRotateWebhookSecret"),
    ).slice(0, 1200);
    expect(rotate).toContain("setNewSecret(data.secret");
    expect(rotate).not.toContain("setWebhooks(");
  });

  it("lists recent deliveries", () => {
    expect(SHELL).toContain("API.WEBHOOK_DELIVERIES(");
    expect(SECTION).toMatch(/recent deliveries for/);
    expect(SECTION).toContain("<WebhookDeliveriesSheet");
  });

  it("loads the delivery log on demand rather than with the page", () => {
    // Up to 50 rows per webhook, and most visits to this tab are not about
    // debugging one.
    expect(SHELL).toContain("async function handleToggleDeliveries");
    expect(SHELL).toContain("setLoadingDeliveries(true)");
  });

  it("tells a missing response apart from a failing one", () => {
    // http_status is null when the request never got a response at all, which
    // is a different problem from "the endpoint returned 500".
    expect(DISPLAY).toContain("export function deliveryChip");
    expect(DISPLAY).toContain('label: "No response"');
  });

  it("keeps a long delivery log from scrolling the page sideways", () => {
    // The log scrolls inside its own sheet and truncates what does not fit,
    // so nothing in it can widen the page.
    expect(SHEET).toContain("overflow-y-auto");
    expect(SHEET).toContain("truncate");
  });

  it("says in the docs that the UI can do both", () => {
    // The webhooks doc used to send people to the API reference for these two
    // because that was the only place they existed.
    const docs = read("app/docs/webhooks/page.tsx");
    expect(docs).toContain('<DocsUiPath to="profile.developer.webhooks" />');
    expect(docs.replace(/\s+/g, " ")).toContain(
      "rotate its secret and read its delivery history",
    );
  });
});

describe("a shared webhook only offers what the server will accept", () => {
  it("gates the write controls on canWrite, not on being able to see the row", () => {
    // The list mixes the caller's own webhooks with ones a teammate shared
    // into a team. Every write control used to be drawn on all of them, so a
    // viewer-role co-member was offered pause, edit, test, rotate and delete
    // and got a 403 from each. A button that always fails is worse than none.
    expect(SECTION).toContain("const isWritable =");
    // The client mirror of getTeamResourceAccess: owner, or a co-member whose
    // role grants manage_scans, which is exactly what teams.assignable holds.
    expect(SECTION).toMatch(
      /teams\.assignable\.some\(\(t\) => t\.id === wh\.team_id\)/,
    );
  });

  it("keeps rotate-secret to the owner alone", () => {
    // The rotate route is scoped `AND user_id = $2` and answers 404 to anyone
    // else, including a co-member who may edit and pause the same webhook.
    const rotateItem = SECTION.slice(
      SECTION.indexOf('key: "rotate"'),
      SECTION.indexOf("{ separator: true }"),
    );
    expect(rotateItem).toContain("hidden: !isOwner");
  });

  it("leaves the delivery history open to anyone who can see the row", () => {
    // Reading what was delivered is not a write, and the endpoint gates on
    // canRead.
    const item = SECTION.slice(
      SECTION.indexOf('key: "deliveries"'),
      SECTION.indexOf('key: "rotate"'),
    );
    expect(item).toContain("onToggleDeliveries(wh.id)");
    expect(item).not.toContain("!isWritable");
    expect(item).not.toContain("!isOwner");
    // ...and so does the button beside the menu on a wide screen.
    const button = SECTION.slice(
      SECTION.indexOf("onClick={() => onToggleDeliveries(wh.id)}") - 300,
      SECTION.indexOf("onClick={() => onToggleDeliveries(wh.id)}"),
    );
    expect(button).not.toContain("{isWritable && (");
  });

  it("does not hide controls merely because teams are still loading", () => {
    // Until teams resolve only ownership is known, and an owner must never
    // watch their own buttons appear a beat late.
    expect(SECTION).toContain(
      "const isOwner =\n                  currentUserId !== null && wh.user_id === currentUserId;",
    );
  });
});

describe("editing a webhook opens a dialog", () => {
  it("gates the pencil on write access, as the inline editor was", () => {
    const button = SECTION.slice(
      SECTION.lastIndexOf("setEditingWebhook(wh)") - 400,
      SECTION.lastIndexOf("setEditingWebhook(wh)"),
    );
    expect(button).toContain("{isWritable && (");
    const item = SECTION.slice(
      SECTION.indexOf('key: "edit"'),
      SECTION.indexOf('key: "test"'),
    );
    expect(item).toContain("hidden: !isWritable");
    expect(SECTION_SOURCE).toContain(
      'aria-label={t("webhooks.editAria", { name: wh.name })}',
    );
  });

  it("hands the dialog's draft to the shell as one call", () => {
    expect(SECTION).toContain("<WebhookEditDialog");
    expect(SHELL).toContain("onSaveWebhookEdit: handleSaveWebhookEdit");
    expect(SECTION).toContain("onSave(webhook.id, {");
  });
});
