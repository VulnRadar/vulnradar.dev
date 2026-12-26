import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { ListCountHint } from "@/components/shared/list-count-hint";
import { firstPaint } from "@/lib/database/first-paint";
import { visibleRowCount } from "@/lib/database/visible-count";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Alerts and webhooks",
  "/alerts",
);

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const count = await firstPaint(
    "webhooks",
    () => visibleRowCount("webhooks"),
    null,
  );
  return (
    <SectionWords section="alerts">
      <PaintWhole>
        <ListCountHint value={count}>{children}</ListCountHint>
      </PaintWhole>
    </SectionWords>
  );
}
