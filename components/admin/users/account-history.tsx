"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { History } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { ActionBadge } from "@/components/admin/shared";
import { ActorGlyph } from "@/components/admin/audit/audit-actor";
import { EmptyState } from "@/components/shared/empty-state";
import { useActionSentence } from "@/components/admin/audit/use-audit-words";
import { useFormatters } from "@/lib/i18n/hooks";
import { useDates } from "./panel-text";
import type { AuditEntry } from "@/components/admin/types";
import { API, ROUTES } from "@/lib/config/client-constants";

/** Enough to see the last few things staff did, not a second audit log. */
const HISTORY_ROWS = 8;

/**
 * Everything that has happened on this account, newest first: what staff
 * did to it, and what the system, an outside service or the account itself
 * did (a failed payment, a deactivated schedule, a new API key). A system or
 * integration row carries a glyph where a person would carry an avatar.
 *
 * "What has staff done to this account" had no answer in the panel: the audit
 * log filtered the ten rows on the page it happened to be showing. The server
 * filters the whole log by account (actor or target), so this asks it. The
 * entry that opening this panel wrote (a view of the account record) is in the
 * list, which is correct: it is something staff did to the account.
 *
 * Rendered only for a role holding VIEW_AUDIT_LOG, the grant the audit-log route
 * enforces.
 */
export function AccountHistory({ userId }: { userId: number }) {
  const t = useTranslations("adminPeople");
  const actionSentence = useActionSentence();
  const fmt = useFormatters();
  const dates = useDates();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setEntries(null);
      setFailed(false);
      try {
        const res = await fetch(
          `${API.ADMIN}/audit-log?userId=${userId}&limit=${HISTORY_ROWS}`,
        );
        if (cancelled) return;
        if (!res.ok) {
          setFailed(true);
          return;
        }
        const data = (await res.json()) as {
          logs?: AuditEntry[];
          total?: number;
        };
        setEntries(Array.isArray(data.logs) ? data.logs : []);
        setTotal(Number(data.total) || 0);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <Card id="account-history">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-primary" aria-hidden="true" />
          <p className="text-sm font-medium">{t("users.history.title")}</p>
          <Badge variant="secondary" className="text-[11px] h-5 ml-auto">
            {fmt.number(total)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-0">
        {failed ? (
          <EmptyState
            icon={History}
            tone="error"
            variant="inline"
            size="sm"
            title={t("users.history.loadFailed")}
          />
        ) : entries === null ? (
          // One row per entry the list asks for: a 20px action badge, the
          // sentence and the age, in a px-2 py-2.5 row with a hairline.
          <SkeletonRegion label={t("users.history.loading")}>
            <div data-skeleton-section="list" className="flex flex-col">
              {Array.from({ length: HISTORY_ROWS }).map((_, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 border-b border-border/50 px-2 py-2.5 last:border-0"
                >
                  <SkeletonBlock width={72} height={20} />
                  <SkeletonBlock width="60%" height={16} className="flex-1" />
                  <SkeletonBlock width={48} height={16} />
                </div>
              ))}
            </div>
          </SkeletonRegion>
        ) : entries.length === 0 ? (
          <EmptyState
            icon={History}
            variant="inline"
            size="sm"
            title={t("users.history.empty")}
          />
        ) : (
          <>
            <ul data-skeleton-section="list" className="flex flex-col">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center gap-3 border-b border-border/50 px-2 py-2.5 last:border-0"
                >
                  {(entry.actor_kind === "system" ||
                    entry.actor_kind === "integration") && (
                    <ActorGlyph kind={entry.actor_kind} size="sm" />
                  )}
                  <ActionBadge action={entry.action} />
                  <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {actionSentence(entry)}
                  </p>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {dates.ago(entry.created_at)}
                  </span>
                </li>
              ))}
            </ul>
            {total > entries.length && (
              // userId is the audit tab's "involving this account" filter,
              // actor or target, the same one this panel's count comes from.
              <a
                href={`${ROUTES.ADMIN}?tab=audit&userId=${userId}`}
                className="mt-2 inline-block rounded-sm px-2 py-1.5 text-xs text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("users.history.seeAll")}
              </a>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
