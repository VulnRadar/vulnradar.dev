import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { InfoHint } from "@/components/shared/info-hint";
import type {
  ReferralTotals,
  ReferralTotalsWindow,
} from "@/lib/admin/referrals-shared";
import { formatCents, reasonText } from "./referral-format";

interface TotalLine {
  /** Also the message key under "totals.lines". */
  key: string;
  value: (w: ReferralTotalsWindow, count: (n: number) => string) => string;
}

const notQualified = (w: ReferralTotalsWindow) =>
  w.notQualified.reduce((n, r) => n + r.count, 0);

/** Each line's hint says how it is counted, because "last 30 days" means a
 *  different date for each one. */
const LINES: TotalLine[] = [
  { key: "signups", value: (w, count) => count(w.signups) },
  { key: "not-qualified", value: (w, count) => count(notQualified(w)) },
  { key: "conversions", value: (w, count) => count(w.conversions) },
  { key: "on-hold", value: (w, count) => count(w.onHold) },
  { key: "discount", value: (w) => formatCents(w.discountCents) },
  { key: "pending", value: (w) => formatCents(w.pendingCents) },
  { key: "paid", value: (w) => formatCents(w.paidCents) },
  { key: "clawed-back", value: (w) => formatCents(w.clawedBackCents) },
  { key: "expired", value: (w) => formatCents(w.expiredCents) },
];

/** A count in the reader's digits. */
function useCount() {
  const fmt = useFormatters();
  return (n: number) => fmt.number(n) ?? "0";
}

/**
 * The program totals as one aligned list, all time beside the last 30 days:
 * plain numbers in the foreground colour, no coloured tiles. The reasons a
 * referral did not qualify sit under their own line, all time first.
 */
export function ReferralTotalsList({ totals }: { totals: ReferralTotals }) {
  const t = useTranslations("adminContent.referrals");
  const count = useCount();
  const reasons = totals.allTime.notQualified;
  const recent = new Map(
    totals.last30Days.notQualified.map((r) => [r.reason, r.count]),
  );
  return (
    <div
      data-skeleton-section="totals"
      className="relative overflow-x-auto rounded-xl border border-border bg-card"
    >
      <table className="w-full text-sm">
        <caption className="sr-only">{t("totals.caption")}</caption>
        <thead>
          <tr className="border-b border-border/50 text-xs text-muted-foreground">
            <th scope="col" className="px-4 py-2.5 text-left font-medium">
              <span className="sr-only">{t("totals.total")}</span>
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">
              {t("totals.allTime")}
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">
              {t("totals.last30Days")}
            </th>
          </tr>
        </thead>
        {LINES.map((line) => (
          <TotalRow
            key={line.key}
            line={line}
            totals={totals}
            reasons={
              line.key === "not-qualified" && reasons.length > 0
                ? reasons.map((r) => (
                    <tr
                      key={r.reason}
                      data-reason={r.reason}
                      className="text-xs text-muted-foreground"
                    >
                      <th
                        scope="row"
                        className="py-1 pl-8 pr-4 text-left font-normal"
                      >
                        {reasonText(r.reason, t)}
                      </th>
                      <td className="px-4 py-1 text-right tabular-nums">
                        {count(r.count)}
                      </td>
                      <td className="px-4 py-1 text-right tabular-nums">
                        {count(recent.get(r.reason) ?? 0)}
                      </td>
                    </tr>
                  ))
                : null
            }
          />
        ))}
      </table>
    </div>
  );
}

function TotalRow({
  line,
  totals,
  reasons,
}: {
  line: TotalLine;
  totals: ReferralTotals;
  reasons: ReactNode;
}) {
  const t = useTranslations("adminContent.referrals.totals.lines");
  const count = useCount();
  return (
    <>
      <tbody>
        <tr data-total={line.key} className="border-t border-border/50">
          <th
            scope="row"
            className="px-4 py-2 text-left font-normal text-muted-foreground"
          >
            <span className="inline-flex items-center">
              {t(`${line.key}.label`)}
              <InfoHint label={t(`${line.key}.about`)}>
                {t(`${line.key}.hint`)}
              </InfoHint>
            </span>
          </th>
          <td className="px-4 py-2 text-right font-medium tabular-nums text-foreground">
            {line.value(totals.allTime, count)}
          </td>
          <td className="px-4 py-2 text-right font-medium tabular-nums text-foreground">
            {line.value(totals.last30Days, count)}
          </td>
        </tr>
      </tbody>
      {reasons && <tbody data-skeleton-varies="rows">{reasons}</tbody>}
    </>
  );
}
