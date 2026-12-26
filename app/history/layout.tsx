import { PaintWhole } from "@/components/providers/paint-whole";
import { SectionWords } from "@/components/providers/section-words";
import type { Metadata } from "next";
import { ScanShapeSeed } from "@/components/history/scan-shape-seed";
import { requestSearch } from "@/lib/api/request-search";
import { firstPaint } from "@/lib/database/first-paint";
import { loadScanShape } from "@/lib/history/scan-shape";
import { privatePageMetadata } from "@/lib/seo/metadata";

// noindex: this page requires a session, so a crawled copy is just the login
// redirect. Keeping it out of the index also saves crawl budget for the
// public pages that can actually rank.
export const metadata: Metadata = privatePageMetadata(
  "Scan History",
  "/history",
);

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const id = (await requestSearch()).get("scan");
  const shape = await firstPaint("scan", () => loadScanShape(id), null);
  return (
    <SectionWords section="history">
      <PaintWhole>
        <ScanShapeSeed value={shape}>{children}</ScanShapeSeed>
      </PaintWhole>
    </SectionWords>
  );
}
