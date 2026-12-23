import type { ReactNode } from "react";
import { InfoHint } from "@/components/shared/info-hint";
import type {
  ReferralTotals,
  ReferralTotalsWindow,
} from "@/lib/admin/referrals-shared";
import { formatCents, reasonText } from "./referral-format";

interface TotalLine {
  key: string;
  label: string;
  hint: ReactNode;
  value: (w: ReferralTotalsWindow) => string;
}

const count = (n: number) => n.toLocaleString("en-US");
const notQualified = (w: ReferralTotalsWindow) =>
  w.notQualified.reduce((n, r) => n + r.count, 0);

/** Each line says how it is counted, because "last 30 days" means a
 *  different date for each one. */
const LINES: TotalLine[] = [
  {
    key: "signups",
    label: "Sign-ups",
    hint: "Accounts created with a referral code, counted on the day the account was created. Link opens that never became an account are not here.",
    value: (w) => count(w.signups),
  },
  {
    key: "not-qualified",
    label: "Did not qualify",
    hint: "Referrals rejected by a program rule or by staff, counted on the day they signed up. The reasons are listed under this line.",
    value: (w) => count(notQualified(w)),
  },
  {
    key: "conversions",
    label: "Paid conversions",
    hint: "Referred accounts that paid a first invoice, counted on the day they paid.",
    value: (w) => count(w.conversions),
  },
  {
    key: "on-hold",
    label: "On hold",
    hint: "Referrals held for staff review right now. Nothing pays out while a row is held. The 30-day column counts the held ones that signed up in the last 30 days.",
    value: (w) => count(w.onHold),
  },
  {
    key: "discount",
    label: "Discount given",
    hint: "The referee discount taken off first invoices, counted on the day the invoice was paid.",
    value: (w) => formatCents(w.discountCents),
  },
  {
    key: "pending",
    label: "Credit pending",
    hint: "Credit waiting out the hold period before it is paid to the referrer, counted on the day the referral qualified.",
    value: (w) => formatCents(w.pendingCents),
  },
  {
    key: "paid",
    label: "Credit paid",
    hint: "Credit added to referrers' Stripe balances, counted on the payout day. Credit later clawed back or expired is still counted here, and again on its own line.",
    value: (w) => formatCents(w.paidCents),
  },
  {
    key: "clawed-back",
    label: "Clawed back",
    hint: "Paid credit taken back because the referee's payment was refunded or disputed, or because staff reversed the referral. Never more than the referrer still had unspent. Counted on the day of the reversal.",
    value: (w) => formatCents(w.clawedBackCents),
  },
  {
    key: "expired",
    label: "Expired",
    hint: "Paid credit removed because the referrer had no subscription invoice before it expired, counted on the expiry day.",
    value: (w) => formatCents(w.expiredCents),
  },
];

/**
 * The program totals as one aligned list, all time beside the last 30 days:
 * plain numbers in the foreground colour, no coloured tiles. The reasons a
 * referral did not qualify sit under their own line, all time first.
 */
export function ReferralTotalsList({ totals }: { totals: ReferralTotals }) {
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
        <caption className="sr-only">Referral program totals</caption>
        <thead>
          <tr className="border-b border-border/50 text-xs text-muted-foreground">
            <th scope="col" className="px-4 py-2.5 text-left font-medium">
              <span className="sr-only">Total</span>
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">
              All time
            </th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">
              Last 30 days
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
                        {reasonText(r.reason)}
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
  return (
    <>
      <tbody>
        <tr data-total={line.key} className="border-t border-border/50">
          <th
            scope="row"
            className="px-4 py-2 text-left font-normal text-muted-foreground"
          >
            <span className="inline-flex items-center">
              {line.label}
              <InfoHint label={`About ${line.label.toLowerCase()}`}>
                {line.hint}
              </InfoHint>
            </span>
          </th>
          <td className="px-4 py-2 text-right font-medium tabular-nums text-foreground">
            {line.value(totals.allTime)}
          </td>
          <td className="px-4 py-2 text-right font-medium tabular-nums text-foreground">
            {line.value(totals.last30Days)}
          </td>
        </tr>
      </tbody>
      {reasons && <tbody data-skeleton-varies="rows">{reasons}</tbody>}
    </>
  );
}
