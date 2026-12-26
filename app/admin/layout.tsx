import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { AdminSeed } from "@/components/admin/admin-seed";
import { readHealth } from "@/lib/admin/health";
import { loadRevenueShape } from "@/lib/admin/revenue/first-paint";
import { loadUserCount } from "@/lib/admin/user-count";
import { loadAuditShape } from "@/lib/audit/first-paint";
import { requireStaff } from "@/lib/auth/authorization";
import { requestSearch } from "@/lib/api/request-search";
import { firstPaint } from "@/lib/database/first-paint";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata("Admin", "/admin", {
  isSectionRoot: true,
});

async function loadHealth() {
  const staff = await requireStaff();
  return staff ? readHealth(staff.role) : null;
}

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const search = await requestSearch();
  const tab = search.get("tab");
  const health =
    tab === null || tab === "overview"
      ? await firstPaint("health", loadHealth, null)
      : null;
  const revenue =
    tab === "billing-overview"
      ? await firstPaint("revenue", loadRevenueShape, null)
      : null;
  const users =
    tab === "users" ? await firstPaint("users", loadUserCount, null) : null;
  // Only the unfiltered log: with a filter in the URL its first page is another.
  const audit =
    tab === "audit" && search.size === 1
      ? await firstPaint("audit", loadAuditShape, null)
      : null;
  return (
    <SectionWords section="admin">
      <PaintWhole>
        <AdminSeed value={{ health, revenue, users, audit }}>
          {children}
        </AdminSeed>
      </PaintWhole>
    </SectionWords>
  );
}
