import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { SchedulesSeed } from "@/components/profile/tabs/developer/schedules-seed";
import { getSession } from "@/lib/auth";
import { firstPaint } from "@/lib/database/first-paint";
import { listSchedules } from "@/lib/scanner/list-schedules";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Scheduled scans",
  "/schedules",
);

async function loadSchedules() {
  const session = await getSession();
  return session ? listSchedules(session.userId) : null;
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const schedules = await firstPaint("scheduled_scans", loadSchedules, null);
  return (
    <SectionWords section="schedules">
      <PaintWhole>
        <SchedulesSeed value={schedules}>{children}</SchedulesSeed>
      </PaintWhole>
    </SectionWords>
  );
}
