/**
 * /notifications is a signed-in page of its own: not public, kept out of the
 * index, and built on the app shell.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTES } from "@/lib/config/client-constants";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("the Notifications page", () => {
  it("has a route constant, and is not a public path, so the middleware guards it", () => {
    expect(ROUTES.NOTIFICATIONS).toBe("/notifications");
    expect(
      PUBLIC_PATHS.some(
        (p) =>
          p === ROUTES.NOTIFICATIONS ||
          ROUTES.NOTIFICATIONS.startsWith(`${p}/`),
      ),
    ).toBe(false);
  });

  it("renders the list inside the app shell", () => {
    const page = read("app/notifications/page.tsx");
    expect(page).toContain("AppPageShell");
    expect(page).toContain("<NotificationsPage />");
  });

  it("is noindex", () => {
    expect(read("app/notifications/layout.tsx")).toContain(
      'privatePageMetadata(\n  "Notifications",\n  "/notifications",\n)',
    );
  });

  it("has a loading state with the same header as the page", () => {
    const loading = read("app/notifications/loading.tsx");
    expect(loading).toContain("NotificationsHeader");
    expect(loading).toContain("NotificationsPageSkeleton");
  });
});
