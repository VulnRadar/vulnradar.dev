/**
 * Where the two new pages are reached from: the More sheet on a phone, the
 * avatar menu from sm up (one body, two containers), and the bell panel. The
 * header keeps the bell itself.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("entry points", () => {
  const more = read("components/shared/more-sheet.tsx");

  it("lists Support and Notifications in the body the More sheet and the avatar menu share", () => {
    // The labels are common catalog keys now; the English is checked there.
    expect(more).toContain('{ href: ROUTES.SUPPORT, text: "moreSupport"');
    expect(more).toContain(
      '{ href: ROUTES.NOTIFICATIONS, text: "moreNotifications"',
    );
    expect(CATALOG.en.common.moreSupport).toBe("Support");
    expect(CATALOG.en.common.moreNotifications).toBe("Notifications");
    // One list, mapped inside AccountBody, which both containers render.
    expect(more.match(/SUPPORT_DESTINATIONS\.map/g)).toHaveLength(1);
    expect(more).toContain('<AccountBody layout="grid"');
    expect(more).toContain('<AccountBody layout="list"');
  });

  it("keeps the bell in the header, which now opens the panel that links to the page", () => {
    expect(read("components/scanner/header.tsx")).toContain(
      "<NotificationBell />",
    );
    const bell = read("components/shared/notification-center.tsx");
    expect(bell).toContain("href={ROUTES.NOTIFICATIONS}");
    expect(bell).toContain('t("bell.seeAll")');
    expect(bell).toContain("BottomSheet");
  });

  it("links Support to Notifications, and sends old /contact ticket links on to /support", () => {
    expect(read("components/support/support-header.tsx")).toContain(
      "ROUTES.NOTIFICATIONS",
    );
    expect(read("app/contact/page.tsx")).toContain(
      "router.replace(`${ROUTES.SUPPORT}?ticket=${ticketId}`)",
    );
  });
});
