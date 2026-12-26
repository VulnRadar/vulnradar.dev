"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, MailQuestion, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRelativeAge } from "@/components/admin/features/use-relative-age";
import { Button } from "@/components/ui/button";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EmailLink } from "@/components/shared/email-link";
import { StatusPill, type AdminStatusTone } from "@/components/admin/shared";
import { CATEGORIES } from "@/components/contact/contact-types";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { API } from "@/lib/config/client-constants";
import {
  contactEmailState,
  isPlainMailAddress,
  type ContactEmailTone,
} from "@/lib/support/contact-display";
import type {
  ContactEmailStatus,
  ContactSubmissionRow,
} from "@/lib/support/contact-submissions";
import { InfoHint } from "@/components/shared/info-hint";

type Filter = "all" | ContactEmailStatus;

// "failed" is the reason this view exists: the staff email is only a pointer,
// so one that never arrived is a message nobody knows to come and read.
const FILTERS: Filter[] = ["all", "failed", "pending", "sent"];

const TONE: Record<ContactEmailTone, AdminStatusTone> = {
  ok: "ok",
  crit: "crit",
  warn: "warn",
  info: "info",
};

const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));

/**
 * The contact form's messages, read in the admin panel.
 *
 * Every message from /contact is stored before anything is emailed, and the
 * email to staff carries no message text (it says "New contact submission
 * #123" and links here), so this is where the content is. It also answers the
 * question the pointer email cannot: whether the pointer itself was delivered.
 */
export function ContactSubmissionsView() {
  const t = useTranslations("adminContent.contact");
  const tCommon = useTranslations("adminShell.common");
  const ago = useRelativeAge();
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<ContactSubmissionRow[] | null>(null);
  const [counts, setCounts] = useState<Record<
    ContactEmailStatus,
    number
  > | null>(null);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Switching filters while a slower answer to the last one is still in flight
  // must not put that answer's rows under the new filter's chip. Only the
  // latest load may write.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setError(null);
    try {
      const qs = filter === "all" ? "" : `?status=${filter}`;
      const res = await fetch(`${API.ADMIN_CONTACT_SUBMISSIONS}${qs}`);
      if (!res.ok) throw new Error(t("loadFailed"));
      const data = await res.json();
      if (request !== latest.current) return;
      setRows(data.submissions ?? []);
      setNextBefore(data.nextBefore ?? null);
      if (data.counts) setCounts(data.counts);
    } catch (e) {
      if (request !== latest.current) return;
      setError(e instanceof Error ? e.message : t("loadFailed"));
      setRows([]);
    }
  }, [filter, t]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState runs only in load's async continuation
    void load();
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  async function loadMore() {
    if (nextBefore === null || loadingMore) return;
    const request = latest.current;
    setLoadingMore(true);
    setError(null);
    try {
      const params = new URLSearchParams({ before: String(nextBefore) });
      if (filter !== "all") params.set("status", filter);
      const res = await fetch(`${API.ADMIN_CONTACT_SUBMISSIONS}?${params}`);
      if (!res.ok) throw new Error(t("moreFailed"));
      const data = await res.json();
      // The filter changed while this was in flight: it belongs to a list that
      // is no longer on screen.
      if (request !== latest.current) return;
      setRows((prev) => [...(prev ?? []), ...(data.submissions ?? [])]);
      setNextBefore(data.nextBefore ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("moreFailed"));
    } finally {
      setLoadingMore(false);
    }
  }

  function filterCount(key: Filter): number | null {
    if (!counts) return null;
    if (key === "all") {
      return counts.pending + counts.sent + counts.failed;
    }
    return counts[key];
  }

  const failed = counts?.failed ?? 0;

  function categoryLabel(row: ContactSubmissionRow): string {
    // Rows from the marketing-page form that no longer exists.
    if (row.source === "landing") return t("landingForm");
    return CATEGORY_IDS.has(row.category)
      ? t(`category.${row.category}`)
      : row.category;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("heading")}
            </h2>
            <InfoHint label={t("aboutLabel")}>{t("about")}</InfoHint>
          </div>
          {failed > 0 && (
            <p className="max-w-prose text-sm text-muted-foreground">
              {t("failedNote", { count: failed })}
            </p>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-2 px-3"
          onClick={refresh}
          disabled={refreshing}
          aria-label={t("refreshLabel")}
        >
          <RefreshCw
            className={cn("h-4 w-4", refreshing && "animate-spin")}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">{tCommon("refresh")}</span>
        </Button>
      </div>

      <div className="-mx-1 flex gap-1.5 scroll-x-only px-1 pb-1">
        {FILTERS.map((key) => {
          const selected = filter === key;
          const count = filterCount(key);
          const urgent = key === "failed" && (count ?? 0) > 0;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setFilter(key);
                setOpenId(null);
                setRows(null);
              }}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-200 ease-out",
                focus.ring,
                selected
                  ? "border-primary bg-primary/10 text-primary"
                  : urgent
                    ? "border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] hover:bg-[hsl(var(--warning))]/15"
                    : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              {key === "all" ? tCommon("all") : t(`filters.${key}`)}
              {count !== null && (
                <span className="font-mono text-[11px] tabular-nums opacity-70">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && <InlineAlert tone="error">{error}</InlineAlert>}

      <div
        data-skeleton-section="list"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        {rows === null ? (
          <SkeletonRegion label={t("loadingList")}>
            {/* A collapsed row: subject and id on one line, who wrote it, and
                the two-line message preview. */}
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-1 border-b border-border/40 px-4 py-3 last:border-b-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <SkeletonBlock width="50%" height={20} />
                  <SkeletonBlock width={96} height={16} />
                </div>
                <SkeletonBlock width="66%" height={16} />
                <SkeletonBlock width="100%" height={32} />
              </div>
            ))}
          </SkeletonRegion>
        ) : rows.length === 0 ? (
          <EmptyState
            variant="inline"
            size="sm"
            icon={MailQuestion}
            title={t("emptyTitle")}
            description={
              filter === "failed" ? t("emptyFailed") : t("emptyOther")
            }
          />
        ) : (
          <ul>
            {rows.map((row) => {
              const open = openId === row.id;
              const state = contactEmailState(row);
              return (
                <li
                  key={row.id}
                  className="border-b border-border/40 last:border-b-0"
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`contact-message-${row.id}`}
                    onClick={() => setOpenId(open ? null : row.id)}
                    className={cn(
                      "flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors duration-200 ease-out hover:bg-muted/30",
                      "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      open && "bg-primary/5",
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={cn(
                          "truncate text-sm text-foreground",
                          open ? "font-semibold" : "font-medium",
                        )}
                      >
                        {row.subject || t("noSubject")}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        #{row.id}, {ago(row.created_at)}
                        <ChevronDown
                          className={cn(
                            "h-3.5 w-3.5 transition-transform duration-200",
                            open && "rotate-180",
                          )}
                          aria-hidden="true"
                        />
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {row.name}, {row.email}
                    </span>
                    {!open && (
                      <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground/80">
                        {row.message}
                      </span>
                    )}
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <StatusPill tone={TONE[state.tone]}>
                        {t(`emailState.${state.tone}`)}
                      </StatusPill>
                      <span className="text-[11px] text-muted-foreground">
                        {categoryLabel(row)}
                      </span>
                    </span>
                  </button>
                  {open && (
                    <div
                      id={`contact-message-${row.id}`}
                      className="space-y-3 border-t border-border/40 bg-muted/10 px-4 py-3"
                    >
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                        {row.message}
                      </p>
                      {row.email_error && (
                        <InlineAlert tone="error" title={t("whyFailed")}>
                          <p className="mt-0.5 wrap-anywhere font-mono text-[11px] leading-relaxed text-foreground">
                            {row.email_error}
                          </p>
                        </InlineAlert>
                      )}
                      {/* The form accepts any local@domain.tld, which includes
                          mailto syntax (a?cc=...&body=...). Such an address is
                          shown as text and gets no link, so a stranger cannot
                          fill in the draft a staff member replies from. */}
                      {isPlainMailAddress(row.email) ? (
                        <EmailLink
                          address={row.email}
                          subject={`Re: ${row.subject || "your message"}`}
                          className={cn(
                            "-my-1 inline-flex h-8 items-center rounded-sm text-sm text-primary hover:underline",
                            focus.ring,
                          )}
                        >
                          {t("replyByEmail")}
                        </EmailLink>
                      ) : (
                        <p className="wrap-anywhere text-xs text-muted-foreground">
                          {t.rich("noReplyLink", {
                            email: () => (
                              <span className="font-mono">{row.email}</span>
                            ),
                          })}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {nextBefore !== null && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            className="h-9 px-4"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore ? t("loadingMore") : t("loadOlder")}
          </Button>
        </div>
      )}
    </div>
  );
}
