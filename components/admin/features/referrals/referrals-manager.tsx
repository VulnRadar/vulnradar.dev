"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Gift, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PaginationControl } from "@/components/ui/pagination-control";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { useConfirm } from "@/components/shared/use-confirm";
import { AdminPanelSkeleton, StatusPill } from "@/components/admin/shared";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import { API } from "@/lib/config/client-constants";
import { useQueryParam } from "@/lib/ui/url-state";
import { formatDate } from "@/lib/ui/format-date";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import type {
  ReferralRow,
  ReferralStaffAction,
  ReferralsResponse,
} from "@/lib/admin/referrals-shared";
import {
  confirmCopy,
  formatCents,
  personLabel,
  reasonText,
  stateLabel,
} from "./referral-format";
import { ReferralTotalsList } from "./referral-totals";
import { ReferralDrawer } from "./referral-drawer";
import { ReferralMembers } from "./referral-members";

const LOAD_FAILED = "Couldn't load referrals";

const STATE_FILTERS = [
  { id: "all", label: "All" },
  { id: "signed_up", label: "Signed up" },
  { id: "converted", label: "Converted" },
  { id: "pending_payout", label: "Pending payout" },
  { id: "paid", label: "Paid" },
  { id: "reversed", label: "Reversed" },
  { id: "rejected", label: "Rejected" },
] as const;
type StateFilter = (typeof STATE_FILTERS)[number]["id"];

const HOLD_FILTERS = [
  { id: "any", label: "Any" },
  { id: "held", label: "On hold" },
] as const;
type HoldFilter = (typeof HOLD_FILTERS)[number]["id"];

/** The query the list is fetched with: the URL's filters, nothing else. */
export function referralsQuery(f: {
  state: string;
  hold: string;
  code: string;
  page: number;
}): string {
  const q = new URLSearchParams();
  if (f.state !== "all") q.set("state", f.state);
  if (f.hold === "held") q.set("hold", "1");
  if (f.code) q.set("code", f.code);
  if (f.page > 1) q.set("page", String(f.page));
  const s = q.toString();
  return s ? `?${s}` : "";
}

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body?.error === "string" ? body.error : fallback;
}

/**
 * Admin > Referrals. The program totals, every referral with its reasons and
 * history, and the staff actions (hold, release, reject, reverse, disable
 * code), each behind a confirm that says whose money or link it changes. The
 * filters live in the URL, so a filtered list can be linked to.
 */
export function ReferralsManager() {
  const [state, setState] = useQueryParam<StateFilter>("rstate", "all");
  const [hold, setHold] = useQueryParam<HoldFilter>("rhold", "any");
  const [code, setCode] = useQueryParam<string>("rcode", "");
  const [pageParam, setPageParam] = useQueryParam<string>("rpage", "1");
  const page = Math.max(1, Number.parseInt(pageParam, 10) || 1);

  const [codeDraft, setCodeDraft] = useState(code);
  const [data, setData] = useState<ReferralsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  const query = referralsQuery({ state, hold, code, page });

  // `loading` starts true and only the first answer clears it; after that a
  // filter change or a refresh keeps the list on screen while it reloads.
  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch(`${API.ADMIN_REFERRALS}${query}`);
      if (res.ok) setData(await res.json());
      else setError(await errorText(res, LOAD_FAILED));
    } catch {
      setError(LOAD_FAILED);
    }
    setLoading(false);
    setRefreshing(false);
  }, [query]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch on mount and on a filter change: the first setState is the refreshing flag of a request this effect starts
    load();
  }, [load]);

  // The code box writes to the URL once typing stops, not on every key.
  useEffect(() => {
    const next = codeDraft.trim().toUpperCase();
    if (next === code) return;
    const timer = setTimeout(() => {
      setCode(next || null);
      setPageParam(null);
    }, 400);
    return () => clearTimeout(timer);
  }, [codeDraft, code, setCode, setPageParam]);

  const runAction = useCallback(
    async (action: ReferralStaffAction, row: ReferralRow) => {
      const res = await fetch(API.ADMIN_REFERRAL_ACTION, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, referralId: row.id }),
      });
      if (!res.ok) {
        // Thrown so the confirm dialog stays open with the reason.
        throw new Error(await errorText(res, "That did not go through."));
      }
      const body = await res.json().catch(() => ({}));
      setNotice(
        typeof body?.message === "string" ? body.message : "Referral updated.",
      );
      await load();
    },
    [load],
  );

  const askAction = useCallback(
    (action: ReferralStaffAction, row: ReferralRow) => {
      confirm({
        ...confirmCopy(action, row),
        onConfirm: () => runAction(action, row),
      });
    },
    [confirm, runAction],
  );

  const rows = data?.rows ?? [];
  const openRow = rows.find((r) => r.id === openId) ?? null;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const filtered = state !== "all" || hold === "held" || code !== "";

  return (
    <div className="space-y-4">
      <div
        data-skeleton-section="heading"
        className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Referrals
            </h2>
            <InfoHint
              label="About the referral program"
              size="lg"
              align="start"
            >
              A member shares a code. Whoever signs up with it gets a discount
              on their first invoice, and once that payment has cleared the hold
              period the member gets credit on their next invoice. The amounts,
              hold period and caps are settings under Referrals in Settings.
            </InfoHint>
            {data && !data.programOn && (
              <StatusPill tone="neutral">Program off</StatusPill>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Sign-ups, conversions and credit, who is in the program, and every
            referral with its history.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-2 px-3"
          onClick={() => load()}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-4 w-4", refreshing && "animate-spin")}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </div>

      {notice && (
        <InlineAlert tone="success" live="polite">
          {notice}
        </InlineAlert>
      )}

      {loading ? (
        <AdminPanelSkeleton tab="referrals" bodyOnly />
      ) : !data ? (
        <EmptyState
          tone="error"
          icon={AlertTriangle}
          title={LOAD_FAILED}
          description={`${error ?? "The request failed"}. Nothing below would be true until it loads, so use Retry to ask again.`}
          action={
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => load()}
              disabled={refreshing}
            >
              Retry
            </Button>
          }
        />
      ) : (
        <>
          {error && (
            <InlineAlert tone="error" title="Couldn't refresh">
              {error}. The figures below are from the last load.
            </InlineAlert>
          )}
          {!data.programOn && (
            <InlineAlert tone="info" live="off">
              The program is off, so nobody can join or use a code. Referrals
              already recorded still convert, pay out and reverse as usual.
            </InlineAlert>
          )}
          {!data.canAct && (
            <InlineAlert tone="info" live="off">
              You can read this page. Changing a referral needs the grant
              credits permission.
            </InlineAlert>
          )}

          <ReferralTotalsList totals={data.totals} />

          <ReferralMembers
            onChanged={(message) => {
              setNotice(message);
              void load();
            }}
          />

          <div
            data-skeleton-section="list"
            className="rounded-xl border border-border bg-card"
          >
            <div className="space-y-3 border-b border-border/50 p-4 sm:p-5">
              <FilterChips
                label="Filter by state"
                options={STATE_FILTERS}
                value={state}
                onChange={(next) => {
                  setState(next === "all" ? null : next);
                  setPageParam(null);
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <FilterChips
                  label="Filter by hold"
                  options={HOLD_FILTERS}
                  value={hold}
                  onChange={(next) => {
                    setHold(next === "any" ? null : next);
                    setPageParam(null);
                  }}
                />
                <ListSearchInput
                  value={codeDraft}
                  onChange={setCodeDraft}
                  placeholder="Code, for example ABCD2345"
                  label="Filter by referral code"
                  className="max-w-xs"
                />
              </div>
            </div>

            {rows.length === 0 ? (
              <EmptyState
                icon={Gift}
                variant="inline"
                size="sm"
                title={filtered ? "No referrals match" : "No referrals yet"}
                description={
                  filtered
                    ? "Nothing matches these filters. Clear one to see more."
                    : "A row appears here when someone signs up with a referral code."
                }
                className="m-4 sm:m-5"
              />
            ) : (
              <ul
                data-skeleton-varies="rows"
                className="divide-y divide-border/50"
              >
                {rows.map((row) => (
                  <li key={row.id}>
                    <ReferralListRow
                      row={row}
                      onOpen={() => setOpenId(row.id)}
                    />
                  </li>
                ))}
              </ul>
            )}

            {totalPages > 1 && (
              <div className="border-t border-border/50 p-3">
                <PaginationControl
                  currentPage={page}
                  totalPages={totalPages}
                  totalItems={data.total}
                  onPageChange={(next) =>
                    setPageParam(next > 1 ? String(next) : null)
                  }
                />
              </div>
            )}
          </div>

          <ReferralDrawer
            row={openRow}
            canAct={data.canAct}
            onClose={() => setOpenId(null)}
            onAction={askAction}
          />
        </>
      )}
      {confirmDialog}
    </div>
  );
}

/** One referral in the list: a button that opens the drawer. On a phone the
 *  two lines stack; nothing scrolls sideways. */
function ReferralListRow({
  row,
  onOpen,
}: {
  row: ReferralRow;
  onOpen: () => void;
}) {
  const reason = reasonText(
    row.rejectReason ?? (row.onHold ? row.holdReason : null),
  );
  const amount = row.rewardCents !== null ? formatCents(row.rewardCents) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-qa="referral-row"
      data-state={row.state}
      className={cn(
        "flex w-full min-h-11 flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-muted/40 sm:px-5",
        focus.ring,
      )}
    >
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-mono text-foreground">{row.code}</span>
        <StatusPill
          tone={
            row.state === "rejected" || row.state === "reversed"
              ? "neutral"
              : "info"
          }
        >
          {stateLabel(row.state)}
        </StatusPill>
        {row.onHold && <StatusPill tone="warn">On hold</StatusPill>}
        {amount && (
          <span className="tabular-nums text-foreground">{amount}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {formatDate(row.createdAt)}
        </span>
      </span>
      <span className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
        {personLabel(row.referrer)} referred {personLabel(row.referee)}
        {reason ? `. ${reason}` : ""}
      </span>
    </button>
  );
}
