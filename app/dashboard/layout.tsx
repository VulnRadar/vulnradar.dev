import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { DashboardSeed } from "@/components/dashboard/dashboard-seed";
import { PlanChangeSeed } from "@/components/billing/plan-change-notice";
import { getSession } from "@/lib/auth";
import { seededNotice } from "@/lib/account/plan-change-seed";
import { loadDashboardSeed } from "@/lib/account/dashboard-seed";
import { firstPaint } from "@/lib/database/first-paint";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Dashboard",
  "/dashboard",
);

/** What decides which panels the dashboard shows, so they are in the first
 *  HTML. A miss leaves the browser to fetch them, as it does anyway. */
async function loadFirstPaint() {
  const session = await getSession();
  if (!session) return null;
  const [notice, seed] = await Promise.all([
    seededNotice(session.userId),
    loadDashboardSeed(session.userId),
  ]);
  return { notice, seed };
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const first = await firstPaint("dashboard", loadFirstPaint, null);
  return (
    <SectionWords section="dashboard">
      <PaintWhole>
        <PlanChangeSeed notice={first?.notice ?? null}>
          <DashboardSeed value={first?.seed ?? null}>{children}</DashboardSeed>
        </PlanChangeSeed>
      </PaintWhole>
    </SectionWords>
  );
}
