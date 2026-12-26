import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { NotificationSeed } from "@/components/notifications/notification-seed";
import { firstPaint } from "@/lib/database/first-paint";
import { loadNotificationShape } from "@/lib/notifications/first-paint";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Notifications",
  "/notifications",
);

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const shape = await firstPaint("notifications", loadNotificationShape, null);
  return (
    <SectionWords section="notifications">
      <PaintWhole>
        <NotificationSeed value={shape}>{children}</NotificationSeed>
      </PaintWhole>
    </SectionWords>
  );
}
