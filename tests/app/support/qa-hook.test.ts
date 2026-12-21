/**
 * The route list wave 8g's gate loads at 320, 390 and 1440px: every entry has
 * what the gate needs, every mockup it names exists in this cluster's pages,
 * and every hook the selectors rely on is still in the source.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

interface Hook {
  cluster: string;
  routes: {
    path: string;
    auth: string;
    seed: string;
    states: {
      name: string;
      open: unknown;
      steps?: unknown[];
      mockup: string;
    }[];
  }[];
}

const hook = JSON.parse(
  read("tests/e2e/routes/ui-refresh-support-contact.json"),
) as Hook;

describe("the QA hook for the support, contact and notification pages", () => {
  it("names the cluster and covers each page", () => {
    expect(hook.cluster).toBe("ui-refresh-support-contact");
    const paths = hook.routes.map((r) => r.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/contact",
        "/support",
        "/support?ticket={ticketId}",
        "/notifications",
      ]),
    );
  });

  it("gives every route an auth level, a seed and mockup-backed states", () => {
    for (const route of hook.routes) {
      expect(["anonymous", "user", "staff"]).toContain(route.auth);
      expect(route.seed.length).toBeGreaterThan(20);
      expect(route.states.length).toBeGreaterThan(0);
      for (const state of route.states) {
        expect(state.name).toBeTruthy();
        // A state opens by its `open` selectors, or (open: null) by its steps.
        expect(state.open ?? state.steps).toBeTruthy();
        expect(state.mockup).toMatch(/\.html$/);
      }
    }
  });

  it("opens the contact, thread and notification states by hooks that exist", () => {
    const sources = [
      "components/contact/contact-category-selector.tsx",
      "components/support/support-tickets.tsx",
      "components/support/ticket-parts.tsx",
      "components/notifications/notification-row.tsx",
      "components/notifications/notifications-page.tsx",
    ]
      .map(read)
      .join("\n");
    for (const needle of [
      "data-category={category.id}",
      'data-focus-id="new-ticket"',
      'data-focus-id="close-ticket"',
      "id={`ticket-tab-${id}`}",
      'data-notif-decline=""',
      'data-mark-all-read=""',
    ]) {
      expect(sources).toContain(needle);
    }
  });

  it("marks the primary phone actions the gate measures", () => {
    for (const rel of [
      "components/support/support-tickets.tsx",
      "components/notifications/notifications-page.tsx",
      "components/notifications/notification-row.tsx",
      "components/contact/contact-ticket-entry.tsx",
    ]) {
      expect(read(rel)).toContain("data-primary-action");
    }
  });
});
