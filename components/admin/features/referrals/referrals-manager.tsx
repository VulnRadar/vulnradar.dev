"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Gift, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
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

const STATE_FILTERS = [
  "all",
  "signed_up",
  "converted",
  "pending_payout",
  "paid",
  "reversed",
  "rejected",
] as const;
type StateFilter = (typeof STATE_FILTERS)[number];

const HOLD_FILTERS = ["any", "held"] as const;
type HoldFilter = (typeof HOLD_FILTERS)[number];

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
  const t = useTranslations("adminContent.referrals");
  const tCommon = useTranslations("adminShell.common");
  const loadFailed = t("manager.loadFailed");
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
      else setError(await errorText(res, loadFailed));
    } catch {
      setError(loadFailed);
    }
    setLoading(false);
    setRefreshing(false);
  }, [query, loadFailed]);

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
        throw new Error(await errorText(res, t("manager.actionFailed")));
      }
      const body = await res.json().catch(() => ({}));
      setNotice(
        typeof body?.message === "string" ? body.message : t("manager.updated"),
      );
      await load();
    },
    [load, t],
  );

  const askAction = useCallback(
    (action: ReferralStaffAction, row: ReferralRow) => {
      confirm({
        ...confirmCopy(action, row, t),
        onConfirm: () => runAction(action, row),
      });
    },
    [confirm, runAction, t],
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
              {t("manager.title")}
            </h2>
            <InfoHint label={t("manager.about")} size="lg" align="start">
              {t("manager.aboutHint")}
            </InfoHint>
            {data && !data.programOn && (
              <StatusPill tone="neutral">{t("manager.programOff")}</StatusPill>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{t("manager.intro")}</p>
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
          {tCommon("refresh")}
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
          title={loadFailed}
          description={t("manager.failedBody", {
            error: error ?? t("manager.requestFailed"),
          })}
          action={
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => load()}
              disabled={refreshing}
            >
              {tCommon("retry")}
            </Button>
          }
        />
      ) : (
        <>
          {error && (
            <InlineAlert tone="error" title={t("manager.refreshFailed")}>
              {t("manager.stale", { error })}
            </InlineAlert>
          )}
          {!data.programOn && (
            <InlineAlert tone="info" live="off">
              {t("manager.offNote")}
            </InlineAlert>
          )}
          {!data.canAct && (
            <InlineAlert tone="info" live="off">
              {t("manager.readOnly")}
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
                label={t("manager.filterState")}
                options={STATE_FILTERS.map((id) => ({
                  id,
                  label: id === "all" ? tCommon("all") : t(`state.${id}`),
                }))}
                value={state}
                onChange={(next) => {
                  setState(next === "all" ? null : next);
                  setPageParam(null);
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                <FilterChips
                  label={t("manager.filterHold")}
                  options={HOLD_FILTERS.map((id) => ({
                    id,
                    label: id === "any" ? t("manager.any") : t("onHold"),
                  }))}
                  value={hold}
                  onChange={(next) => {
                    setHold(next === "any" ? null : next);
                    setPageParam(null);
                  }}
                />
                <ListSearchInput
                  value={codeDraft}
                  onChange={setCodeDraft}
                  placeholder={t("manager.codePlaceholder")}
                  label={t("manager.codeLabel")}
                  className="max-w-xs"
                />
              </div>
            </div>

            {rows.length === 0 ? (
              <EmptyState
                icon={Gift}
                variant="inline"
                size="sm"
                title={filtered ? t("manager.noMatch") : t("manager.none")}
                description={
                  filtered ? t("manager.noMatchHint") : t("manager.noneHint")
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
  const t = useTranslations("adminContent.referrals");
  const fmt = useFormatters();
  const reason = reasonText(
    row.rejectReason ?? (row.onHold ? row.holdReason : null),
    t,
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
          {stateLabel(row.state, t)}
        </StatusPill>
        {row.onHold && <StatusPill tone="warn">{t("onHold")}</StatusPill>}
        {amount && (
          <span className="tabular-nums text-foreground">{amount}</span>
        )}
        <span className="text-xs text-muted-foreground">
          {fmt.date(row.createdAt) ?? t("unknownDate")}
        </span>
      </span>
      <span className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
        {t(reason ? "manager.referredReason" : "manager.referred", {
          referrer: personLabel(row.referrer, t),
          referee: personLabel(row.referee, t),
          reason: reason ?? "",
        })}
      </span>
    </button>
  );
}
