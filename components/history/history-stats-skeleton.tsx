import { useTranslations } from "next-intl";
import { StatStripSkeleton } from "@/components/shared/stat-strip";

/** The four tiles of HistoryStats, so the filters below do not move. */
export function HistoryStatsSkeleton() {
  const th = useTranslations("history");
  return (
    <div data-skeleton-section="stats">
      <StatStripSkeleton
        items={[
          { label: th("statsHosts", { count: 2 }) },
          { label: th("statsClean") },
          { label: th("statsFindings") },
          { label: th("statsFindingsTotal") },
        ]}
      />
    </div>
  );
}
