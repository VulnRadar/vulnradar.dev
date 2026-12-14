import { useTranslations } from "next-intl";
import type { PublicScan } from "./public-scans-types";
import { PublicScanRow } from "./public-scan-row";

export function PublicScansTable({ scans }: { scans: PublicScan[] }) {
  const t = useTranslations("publicScans");
  return (
    <div
      data-skeleton-section="table"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="hidden md:grid md:grid-cols-[minmax(0,1fr)_110px_150px_130px] gap-4 border-b border-border bg-muted/30 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <div>{t("colSite")}</div>
        <div>{t("colVerdict")}</div>
        <div>{t("colFindings")}</div>
        <div className="text-right">{t("colScannedBy")}</div>
      </div>
      <div className="divide-y divide-border">
        {scans.map((scan) => (
          <PublicScanRow key={scan.token} scan={scan} />
        ))}
      </div>
    </div>
  );
}
