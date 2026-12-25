"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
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
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { useQueryParam } from "@/lib/ui/url-state";
import { isReferralCode } from "@/lib/referrals/states";
import type {
  ReferralMember,
  ReferralMembersResponse,
} from "@/lib/admin/referrals-shared";
import { formatCents, personHref } from "./referral-format";

const LOAD_FAILED = "Couldn't load the members";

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
  return (
    <div className="flex flex-col gap-3 border-b border-border/50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold tracking-tight text-foreground">
          Members
        </h3>
        <InfoHint label="About members" align="start">
          Everyone who joined the program, including those nobody has signed up
          with yet. Joining is up to them, because it means accepting the
          program terms. After that you can swap their code for one you choose.
        </InfoHint>
      </div>
      <ListSearchInput
        value={search}
        onChange={onSearch}
        placeholder="Email, name or code"
        label="Search members"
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
      } else setError(await errorText(res, LOAD_FAILED));
    } catch {
      setError(LOAD_FAILED);
    }
  }, [search, page]);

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
          {error}.{" "}
          <button
            type="button"
            onClick={() => load()}
            className="rounded-sm underline underline-offset-4"
          >
            Try again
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
          title={search ? "No members match" : "Nobody has joined yet"}
          description={
            search
              ? "Search by part of an email or name, or by a whole code."
              : "People appear here as soon as they join from their profile."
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
                        {m.status === "left" ? "Left" : "Code off"}
                      </StatusPill>
                    )}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {`${m.name ? `${m.name}. ` : ""}Joined ${formatDate(m.joinedAt)}. ${pluralize(m.signups, "sign-up")}, ${m.conversions} paid, ${formatCents(m.earnedCents)} earned`}
                </p>
              </div>
              {m.status === "active" && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0"
                  disabled={!data.canAct}
                  aria-label={`Change code of ${m.email}`}
                  onClick={() => setEditing(m)}
                >
                  Change code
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
  const [code, setCode] = useState(member.code);
  const next = code.trim().toUpperCase();

  async function save() {
    const res = await fetch(API.ADMIN_REFERRAL_MEMBERS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: member.userId, code: next }),
    });
    if (!res.ok) return errorText(res, "The code could not be changed.");
    const body = await res.json().catch(() => ({}));
    onSaved(typeof body?.message === "string" ? body.message : "Code changed.");
  }

  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Change referral code"
      description={`${member.code} and its link stop working as soon as you save. ${member.email} is not emailed, so tell them the new one.`}
      dirty={next !== member.code}
      canSave={next !== member.code && isReferralCode(next)}
      saveLabel="Change code"
      onSave={save}
    >
      <Label htmlFor="referral-code">New code</Label>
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
        4 to 16 letters and digits, for example WELCOME20.
      </p>
    </EditDialog>
  );
}
