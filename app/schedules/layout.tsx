import type { Metadata } from "next";
import { ListCountHint } from "@/components/shared/list-count-hint";
import { firstPaint } from "@/lib/database/first-paint";
import { visibleRowCount } from "@/lib/database/visible-count";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Scheduled scans",
  "/schedules",
);

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const count = await firstPaint(
    "scheduled_scans",
    () => visibleRowCount("scheduled_scans"),
    null,
  );
  return <ListCountHint value={count}>{children}</ListCountHint>;
}
