"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PaginationControl } from "@/components/ui/pagination-control";
import { EditDialog } from "@/components/shared/edit-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { AdminLink, StatusPill } from "@/components/admin/shared";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { API } from "@/lib/config/client-constants";
import { useQueryParam } from "@/lib/ui/url-state";
import { isReferralCode } from "@/lib/referrals/states";
import type {
  ReferralMember,
  ReferralMembersResponse,
} from "@/lib/admin/referrals-shared";
import { formatCents, personHref } from "./referral-format";

async function errorText(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body?.error === "string" ? body.error : fallback;
}

/** The panel's heading and search, which its loading picture draws too. */
export function MembersHeader({
  search,
  onSearch,
}: {
  search: string;
  onSearch: (value: string) => void;
}) {
  const t = useTranslations("adminContent.referrals.members");
  return (
    <div className="flex flex-col gap-3 border-b border-border/50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold tracking-tight text-foreground">
          {t("title")}
        </h3>
        <InfoHint label={t("about")} align="start">
          {t("hint")}
        </InfoHint>
      </div>
      <ListSearchInput
        value={search}
        onChange={onSearch}
        placeholder={t("searchPlaceholder")}
        label={t("searchLabel")}
        className="sm:max-w-xs"
      />
    </div>
  );
}

/** The lines of one member, as bones, for the first load. */
export function MemberRowBones() {
  return (
    <div data-skeleton-varies="rows" className="divide-y divide-border/50">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-0.5 px-4 py-3 sm:px-5">
          <SkeletonBlock width="50%" className="h-11 sm:h-5" />
          <SkeletonBlock width="70%" height={16} />
        </div>
      ))}
    </div>
  );
}

/**
 * Admin > Referrals, who is in the program. Its own request, so searching
 * members does not reload the totals and the referrals under it.
 */
export function ReferralMembers({
  onChanged,
}: {
  onChanged: (message: string) => void;
}) {
  const t = useTranslations("adminContent.referrals");
  const fmt = useFormatters();
  const [search, setSearch] = useQueryParam<string>("rmember", "");
  const [draft, setDraft] = useState(search);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReferralMembersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ReferralMember | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (search) q.set("q", search);
    if (page > 1) q.set("page", String(page));
    try {
      const res = await fetch(`${API.ADMIN_REFERRAL_MEMBERS}?${q}`);
      if (res.ok) {
        setData(await res.json());
        setError(null);
      } else setError(await errorText(res, t("members.loadFailed")));
    } catch {
      setError(t("members.loadFailed"));
    }
  }, [search, page, t]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch on mount and on a search or page change; every setState follows the answer
    load();
  }, [load]);

  useEffect(() => {
    const next = draft.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next || null);
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [draft, search, setSearch]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <div
      data-skeleton-section="members"
      className="rounded-xl border border-border bg-card"
    >
      <MembersHeader search={draft} onSearch={setDraft} />
      {error && (
        <InlineAlert tone="error" className="m-4 sm:m-5">
          {t("sentence", { error })}{" "}
          <button
            type="button"
            onClick={() => load()}
            className="rounded-sm underline underline-offset-4"
          >
            {t("members.tryAgain")}
          </button>
        </InlineAlert>
      )}
      {!data ? (
        !error && <MemberRowBones />
      ) : data.rows.length === 0 ? (
        <EmptyState
          icon={Users}
          variant="inline"
          size="sm"
          title={search ? t("members.noMatch") : t("members.none")}
          description={
            search ? t("members.noMatchHint") : t("members.noneHint")
          }
          className="m-4 sm:m-5"
        />
      ) : (
        <ul data-skeleton-varies="rows" className="divide-y divide-border/50">
          {data.rows.map((m) => (
            <li
              key={m.userId}
              data-qa="referral-member"
              className="flex items-center gap-3 px-4 py-3 sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-col items-start gap-x-2 gap-y-1 text-sm sm:flex-row sm:items-center">
                  <AdminLink
                    href={personHref({ id: m.userId, email: m.email })!}
                    className="-my-1 inline-block wrap-anywhere rounded-sm py-1 font-medium text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {m.email}
                  </AdminLink>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-muted-foreground">
                      {m.code}
                    </span>
                    {m.status !== "active" && (
                      <StatusPill tone="neutral" className="-my-1">
                        {m.status === "left"
                          ? t("members.left")
                          : t("members.codeOff")}
                      </StatusPill>
                    )}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t(m.name ? "members.metaNamed" : "members.meta", {
                    name: m.name ?? "",
                    date: fmt.date(m.joinedAt) ?? t("unknownDate"),
                    signups: Number(m.signups),
                    conversions: String(m.conversions),
                    earned: formatCents(m.earnedCents),
                  })}
                </p>
              </div>
              {m.status === "active" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0"
                  disabled={!data.canAct}
                  aria-label={t("members.changeCodeOf", { email: m.email })}
                  onClick={() => setEditing(m)}
                >
                  {t("members.changeCode")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && totalPages > 1 && (
        <div className="border-t border-border/50 p-3">
          <PaginationControl
            currentPage={page}
            totalPages={totalPages}
            totalItems={data.total}
            onPageChange={setPage}
          />
        </div>
      )}
      {editing && (
        <CodeDialog
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            onChanged(message);
            void load();
          }}
        />
      )}
    </div>
  );
}

function CodeDialog({
  member,
  onClose,
  onSaved,
}: {
  member: ReferralMember;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const t = useTranslations("adminContent.referrals.members");
  const [code, setCode] = useState(member.code);
  const next = code.trim().toUpperCase();

  async function save() {
    const res = await fetch(API.ADMIN_REFERRAL_MEMBERS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: member.userId, code: next }),
    });
    if (!res.ok) return errorText(res, t("changeFailed"));
    const body = await res.json().catch(() => ({}));
    onSaved(typeof body?.message === "string" ? body.message : t("changed"));
  }

  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("dialogTitle")}
      description={t("dialogBody", {
        code: member.code,
        email: member.email,
      })}
      dirty={next !== member.code}
      canSave={next !== member.code && isReferralCode(next)}
      saveLabel={t("changeCode")}
      onSave={save}
    >
      <Label htmlFor="referral-code">{t("newCode")}</Label>
      <Input
        id="referral-code"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        maxLength={16}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="mt-1.5 font-mono"
        aria-describedby="referral-code-rule"
        autoFocus
      />
      <p
        id="referral-code-rule"
        className="mt-1.5 text-xs text-muted-foreground"
      >
        {t("codeRule")}
      </p>
    </EditDialog>
  );
}
