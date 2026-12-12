import { useTranslations } from "next-intl";
import type { Share } from "./shares-types";
import { SharesRow } from "./shares-row";

interface SharesTableProps {
  shares: Share[];
  revoking: number | null;
  togglingPubliclyListed: number | null;
  onRevoke: (id: number) => void;
  onOpenShareModal: (share: Share) => void;
  onTogglePubliclyListed: (share: Share) => void;
}

export function SharesTable({
  shares,
  revoking,
  togglingPubliclyListed,
  onRevoke,
  onOpenShareModal,
  onTogglePubliclyListed,
}: SharesTableProps) {
  const t = useTranslations("shares");
  return (
    <div
      data-skeleton-section="table"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      {/* Column heads, from sm up. Same tracks as SharesRow: the grade tile
          column has no head, and Verdict and Scanned drop out between sm and
          lg (the verdict moves under the report), so the report column keeps room at 640px
          (tests/components/shared/list-table-breakpoints.test.ts). */}
      <div className="hidden grid-cols-[36px_minmax(0,1fr)_130px_76px] gap-3 border-b border-border px-4 py-2 text-xs text-muted-foreground sm:grid lg:grid-cols-[36px_minmax(0,1fr)_190px_110px_150px_76px]">
        <span aria-hidden />
        <span>{t("colReport")}</span>
        <span className="hidden lg:block">{t("colVerdict")}</span>
        <span className="hidden lg:block">{t("colScanned")}</span>
        <span>{t("colExpires")}</span>
        <span className="sr-only">{t("colActions")}</span>
      </div>

      <div className="divide-y divide-border">
        {shares.map((share) => (
          <SharesRow
            key={share.id}
            share={share}
            revoking={revoking === share.id}
            togglingPubliclyListed={togglingPubliclyListed === share.id}
            onRevoke={onRevoke}
            onOpenShareModal={onOpenShareModal}
            onTogglePubliclyListed={onTogglePubliclyListed}
          />
        ))}
      </div>
    </div>
  );
}
