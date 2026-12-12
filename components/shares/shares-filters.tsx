"use client";

import { ArrowUpDown, CircleDot } from "lucide-react";
import { useTranslations } from "next-intl";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import {
  FilterDropdown,
  ListFilterBar,
  ListSearchInput,
} from "@/components/shared/list-filter-bar";
import type { Share } from "./shares-types";

export type ShareStatus = "any" | "safe" | "caution" | "unsafe";
export type ShareSort = "newest" | "oldest" | "expiring";

export interface ShareQuery {
  search: string;
  status: ShareStatus;
  sort: ShareSort;
}

export const SHARE_QUERY_DEFAULTS: ShareQuery = {
  search: "",
  status: "any",
  sort: "newest",
};

// Declaration order is menu order, and the three verdicts are worded exactly
// as the stat strip directly above the row words them.
const STATUS_KEYS = {
  any: "statusAny",
  safe: "statusSafe",
  caution: "statusCaution",
  unsafe: "statusUnsafe",
} as const satisfies Record<ShareStatus, string>;

const SORT_KEYS = {
  newest: "sortNewest",
  oldest: "sortOldest",
  expiring: "sortExpiring",
} as const satisfies Record<ShareSort, string>;

/** A link with no expiry sorts last under "Expiring soonest": it is not
 *  overdue, it is never due. */
const NEVER_EXPIRES = Number.POSITIVE_INFINITY;

function expiresAtMs(share: Share): number {
  return share.expiresAt ? new Date(share.expiresAt).getTime() : NEVER_EXPIRES;
}

export function applyShareQuery(shares: Share[], query: ShareQuery): Share[] {
  const q = query.search.trim().toLowerCase();

  const matched = shares.filter((share) => {
    if (q && !share.url.toLowerCase().includes(q)) return false;
    if (query.status === "any") return true;
    return getSafetyRating(share.findings) === query.status;
  });

  // filter() already handed back a new array, so sorting in place here never
  // reorders the caller's own list.
  return matched.sort((a, b) => {
    if (query.sort === "expiring") return expiresAtMs(a) - expiresAtMs(b);
    const diff =
      new Date(a.scannedAt).getTime() - new Date(b.scannedAt).getTime();
    return query.sort === "oldest" ? diff : -diff;
  });
}

export function SharesFilters({
  query,
  onChange,
  showDropdowns = true,
}: {
  query: ShareQuery;
  onChange: (patch: Partial<ShareQuery>) => void;
  /** Narrowing controls only. The search field is always rendered. */
  showDropdowns?: boolean;
}) {
  const t = useTranslations("shares");
  const labelled = <K extends string>(keys: Record<K, string>) =>
    Object.fromEntries(
      Object.entries<string>(keys).map(([value, key]) => [value, t(key)]),
    ) as Record<K, string>;
  return (
    <ListFilterBar>
      <ListSearchInput
        value={query.search}
        onChange={(search) => onChange({ search })}
        placeholder={t("searchPlaceholder")}
        label={t("searchLabel")}
      />
      {showDropdowns && (
        <div className="flex flex-wrap items-center gap-2">
          <FilterDropdown
            icon={CircleDot}
            label={t("statusLabel")}
            value={query.status}
            labels={labelled(STATUS_KEYS)}
            active={query.status !== SHARE_QUERY_DEFAULTS.status}
            onChange={(status) => onChange({ status })}
          />
          <FilterDropdown
            icon={ArrowUpDown}
            label={t("sortLabel")}
            value={query.sort}
            labels={labelled(SORT_KEYS)}
            active={query.sort !== SHARE_QUERY_DEFAULTS.sort}
            onChange={(sort) => onChange({ sort })}
          />
        </div>
      )}
    </ListFilterBar>
  );
}
