"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/ui/use-toast";
import { AlertTriangle, Search, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { InfoHint } from "@/components/shared/info-hint";
import { useConfirm } from "@/components/shared/use-confirm";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { worthFiltering } from "@/components/shared/list-filter-bar";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  PaginationControl,
  usePagination,
} from "@/components/ui/pagination-control";
import { ShareModal } from "@/components/scanner/share-modal";
import { API, APP_NAME } from "@/lib/config/client-constants";
import {
  getQueryParamInt,
  QUERY_CHANGE_EVENT,
  setQueryParam,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import {
  type Share,
  type ShareQuery,
  applyShareQuery,
  getShareUrl,
  SharesFilters,
  SharesStats,
  SharesEmptyState,
  SharesTable,
  SharesDataSkeleton,
  SHARE_QUERY_DEFAULTS,
} from "@/components/shares";

// The history routes take either id; the page addresses a share by the public
// one, so the numeric id is only the row key.
const scanKey = (share: Share): string | number => share.public_id ?? share.id;

export default function SharesPage() {
  const { toast } = useToast();
  const [shares, setShares] = useState<Share[]>([]);
  // Set when the server held back shares past its cap, so the list and its
  // search are not mistaken for every link on file.
  const [truncatedAt, setTruncatedAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<number | null>(null);
  const [togglingPubliclyListed, setTogglingPubliclyListed] = useState<
    number | null
  >(null);
  const { confirm, confirmDialog } = useConfirm();
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useQuerySeededState(
    () => getQueryParamInt("page") ?? 1,
    1,
  );
  const [shareModalOpen, setShareModalOpen] = useState(false);
  // The id, not a copy of the row: a copy went stale the moment the list
  // changed under the open modal, so a report just listed publicly still read
  // as Off in its own switch.
  const [selectedShareId, setSelectedShareId] = useState<number | null>(null);
  const [query, setQuery] = useState<ShareQuery>(SHARE_QUERY_DEFAULTS);

  // A list short enough to read at a glance gets no narrowing DROPDOWNS, so
  // their values are forced back to defaults while they are off screen:
  // revoking a link down to two can never leave a verdict filter running with
  // no visible control to undo it.
  //
  // The search term is deliberately carried through that reset. The search
  // field is always rendered now, so folding it in would give the reader a box
  // that ignores everything typed into it.
  const showFilters = worthFiltering(shares.length);
  const effectiveQuery = showFilters
    ? query
    : { ...SHARE_QUERY_DEFAULTS, search: query.search };
  const filteredShares = applyShareQuery(shares, effectiveQuery);

  const selectedShare = shares.find((s) => s.id === selectedShareId) ?? null;

  const { totalPages, getPage } = usePagination(filteredShares, pageSize);
  // ?page=9 on a 2-page list shows page 2 (getPage already clamps the slice),
  // so the control and the range it prints are clamped to match.
  const displayPage = Math.min(currentPage, totalPages);
  const paginatedShares = getPage(displayPage);

  // page=1 is the implicit default, so it's left out of the URL entirely
  // rather than ever showing up as ?page=1.
  function handlePageChange(page: number) {
    setCurrentPage(page);
    setQueryParam("page", page > 1 ? String(page) : null, { replace: true });
  }

  // Narrowing the list resets the page rather than leaving the reader on a
  // page number the shorter list no longer has. Done here, in the handler,
  // rather than in an effect clamping after the fact: the two are the same
  // user action, and an effect would run a render later with an empty table
  // on screen in between.
  function updateQuery(patch: Partial<ShareQuery>) {
    setQuery((prev) => ({ ...prev, ...patch }));
    handlePageChange(1);
  }

  // Keeps currentPage in sync with browser back/forward on ?page=.
  useEffect(() => {
    const syncPageFromUrl = () => setCurrentPage(getQueryParamInt("page") ?? 1);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === "page") syncPageFromUrl();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onChange);
    window.addEventListener("popstate", syncPageFromUrl);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onChange);
      window.removeEventListener("popstate", syncPageFromUrl);
    };
  }, [setCurrentPage]);

  // A failed load used to fall through to SharesEmptyState, which says there
  // are no share links. For a page whose whole subject is which of your scan
  // reports are reachable by a URL you handed out, "you have none" is the
  // most dangerous thing it could say when the truth is "we could not check".
  async function fetchShares() {
    setLoading(true);
    try {
      const res = await fetch(API.SHARES);
      if (!res.ok) {
        setListError("Couldn't load your share links.");
        return;
      }
      const data = await res.json();
      setListError(null);
      setShares(data.shares || []);
      setTruncatedAt(data.truncated ? data.limit : null);
    } catch (err) {
      console.error("Failed to fetch shares:", err);
      setListError("Couldn't reach the server to load your share links.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: fetchShares' setState calls only fire after its async request resolves, not synchronously in this effect
    fetchShares();
  }, []);

  // Revoking withdraws data someone may be reading, so it asks first. The
  // failure toasts live in revokeShare, so the dialog closes either way.
  function requestRevoke(scanId: number) {
    const share = shares.find((s) => s.id === scanId);
    if (!share) return;
    confirm({
      title: "Revoke this shared link?",
      description: (
        <>
          The link for{" "}
          <span className="font-medium text-foreground">{share.url}</span> stops
          working immediately. Anyone who already has it, including people you
          sent it to, loses access.
        </>
      ),
      confirmLabel: "Revoke link",
      danger: true,
      onConfirm: () => revokeShare(share),
    });
  }

  // Listing a report publicly puts its findings in front of anyone browsing
  // the directory, so it asks first. Unlisting asks too: it is the action
  // someone takes in a hurry, and it is worth saying that the link itself
  // keeps working.
  function confirmTogglePubliclyListed(share: Share) {
    const next = !share.publiclyListed;
    confirm({
      title: next
        ? "List this report in Public Scans?"
        : "Remove this report from Public Scans?",
      description: next
        ? "Anyone browsing the public directory can open it and read its findings."
        : "It stops appearing in the directory. The share link keeps working for anyone who already has it.",
      confirmLabel: next ? "List it publicly" : "Remove from the list",
      danger: next,
      onConfirm: () => togglePubliclyListed(share),
    });
  }

  async function togglePubliclyListed(share: Share) {
    setTogglingPubliclyListed(share.id);
    const next = !share.publiclyListed;
    try {
      const res = await fetch(
        API.HISTORY_SHARE_PUBLICLY_LISTED(scanKey(share)),
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ publiclyListed: next }),
        },
      );
      if (res.ok) {
        setShares((prev) =>
          prev.map((s) =>
            s.id === share.id ? { ...s, publiclyListed: next } : s,
          ),
        );
      } else {
        // Same silent-failure shape as revokeShare: the toggle snapped back
        // with no explanation, so a report the user believed they had just
        // unlisted stayed publicly listed.
        const data = await res.json().catch(() => ({}));
        toast({
          title: next
            ? "Could not list that report publicly"
            : "Could not unlist that report",
          description:
            data.error ||
            "Nothing changed, the report is still exactly as it was. Try again in a moment.",
          variant: "error",
        });
      }
    } catch (err) {
      console.error("Failed to update public listing:", err);
      toast({
        title: "Could not change that report's visibility",
        description:
          "Nothing changed. Check your connection and try the switch again.",
        variant: "error",
      });
    } finally {
      setTogglingPubliclyListed(null);
    }
  }

  // Expiry is written through the same POST the Share action uses: it is
  // idempotent for a scan that already has a live token, so this updates the
  // expiry without minting a new link. `days` is null for "never expires",
  // which the route writes explicitly rather than treating as absent.
  const [updatingExpiry, setUpdatingExpiry] = useState(false);

  async function changeShareExpiry(share: Share, days: number | null) {
    setUpdatingExpiry(true);
    try {
      const res = await fetch(API.HISTORY_SHARE(scanKey(share)), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInDays: days }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: "Could not change when this link expires",
          description:
            data.error ||
            "Nothing changed, the link still expires when it did. Try again in a moment.",
          variant: "error",
        });
        return;
      }
      // Read the expiry back rather than computing it here: the server owns
      // the resolution from a day count to a timestamp.
      const nextExpiresAt = (data.expiresAt ?? null) as string | null;
      setShares((prev) =>
        prev.map((s) =>
          s.id === share.id ? { ...s, expiresAt: nextExpiresAt } : s,
        ),
      );
    } catch (err) {
      console.error("Failed to change share expiry:", err);
      toast({
        title: "Could not change when this link expires",
        description: "Check your connection and try again.",
        variant: "error",
      });
    } finally {
      setUpdatingExpiry(false);
    }
  }

  async function revokeShare(share: Share) {
    setRevoking(share.id);
    try {
      const res = await fetch(API.HISTORY_SHARE(scanKey(share)), {
        method: "DELETE",
      });
      if (res.ok) {
        const updated = shares.filter((s) => s.id !== share.id);
        setShares(updated);
        // Page clamp is a side effect, so it runs OUTSIDE the state updater --
        // updaters must be pure (React can call them twice under StrictMode,
        // which would double-fire handlePageChange's history.replaceState + event).
        // Clamped against what the table will actually SHOW, not against every
        // link on the account: with a filter running, the two differ, and the
        // account-wide count would leave the reader on an empty page.
        const stillShown = worthFiltering(updated.length)
          ? applyShareQuery(updated, query)
          : updated;
        const newTotalPages = Math.max(
          1,
          Math.ceil(stillShown.length / pageSize),
        );
        if (displayPage > newTotalPages) handlePageChange(newTotalPages);
      } else {
        // A non-ok response used to fall out of this `if` and do nothing at
        // all: the spinner stopped, the row stayed, and the user had no way
        // to tell a failed revoke from a successful one. On a control whose
        // whole purpose is withdrawing access to a security report, "looks
        // like it worked" is the worst possible outcome.
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Could not revoke that share link",
          description:
            data.error || "The link is still active. Please try again.",
          variant: "error",
        });
      }
    } catch (err) {
      console.error("Failed to revoke share:", err);
      toast({
        title: "Could not revoke that share link",
        description: "The link is still active. Check your connection.",
        variant: "error",
      });
    } finally {
      setRevoking(null);
    }
  }

  return (
    <AppPageShell className="flex flex-col gap-5">
      {/* Title block carries the one action this page cannot do itself:
          links are minted from a scan in History, so with links already
          in the list the only route back there used to be the empty
          state nobody sees any more.

          It is static text, so it renders on the first frame rather than
          waiting behind a placeholder with the rest of the page. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pb-2 pt-2 sm:pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              Shared reports
            </h1>
            <InfoHint label="About shared reports" size="md">
              Anyone with a link below can read that report without logging in.
              Revoke a link and it stops working immediately. Listing a report
              publicly also puts it in the Public Scans directory.
            </InfoHint>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Anyone with a link below can read that report without logging in.
            Revoke it and it stops working at once.
          </p>
        </div>
        {/* Whether this button belongs here depends on the data, and below sm
            it wraps onto its own line, so it is reserved rather than left out:
            otherwise everything under it moves down when the list lands. */}
        {loading ? (
          <SkeletonBlock
            width={176}
            height={40}
            className="shrink-0 max-sm:w-full"
          />
        ) : (
          shares.length > 0 && (
            <Button
              variant="outline"
              className="shrink-0 gap-2 max-sm:h-11 max-sm:w-full"
              data-primary-action
              asChild
            >
              <Link href="/history">
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share another scan
              </Link>
            </Button>
          )
        )}
      </div>

      {loading ? (
        <SharesDataSkeleton />
      ) : (
        <>
          {shares.length > 0 && <SharesStats shares={shares} />}

          {truncatedAt !== null && (
            <InlineAlert tone="info" live="off">
              Showing your {truncatedAt} most recent share links. Older ones
              still work, but search only covers this list.
            </InlineAlert>
          )}

          {/* Between the strip and the table, the slot /history and /repos
              put it in. Not rendered while the list failed to load: there is
              nothing behind it to narrow. */}
          {/* Rendered whenever there is a list behind it. The search field
              is unconditional and only the dropdowns are gated on length:
              tying both to the same threshold is what removed the search box
              from /repos for an account with exactly three items. Still hidden
              on a load failure, since there is nothing to narrow. */}
          {!listError && (
            <div data-skeleton-section="filters">
              <SharesFilters
                query={query}
                onChange={updateQuery}
                showDropdowns={showFilters}
              />
            </div>
          )}

          {listError ? (
            // rounded-xl, not rounded-md: this fills the page-panel slot, and
            // its sibling in that same slot (SharesEmptyState) is rounded-xl.
            <EmptyState
              icon={AlertTriangle}
              tone="error"
              title={listError}
              description="Any links you created are still live. This page just could not read the list."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-transparent"
                  onClick={fetchShares}
                >
                  Retry
                </Button>
              }
            />
          ) : shares.length === 0 ? (
            <SharesEmptyState />
          ) : filteredShares.length === 0 ? (
            // "You have no share links" and "none of them match this filter"
            // are different claims, and only the second one is true here.
            <EmptyState
              icon={Search}
              size="sm"
              title="No links match those filters"
              description="Search matches on the scanned URL."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => updateQuery(SHARE_QUERY_DEFAULTS)}
                  className="bg-transparent"
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <SharesTable
              shares={paginatedShares}
              revoking={revoking}
              togglingPubliclyListed={togglingPubliclyListed}
              onRevoke={requestRevoke}
              onOpenShareModal={(share) => {
                setSelectedShareId(share.id);
                setShareModalOpen(true);
              }}
              onTogglePubliclyListed={confirmTogglePubliclyListed}
            />
          )}

          {/* Counts what the table is showing. With a filter running, the
              account-wide total would describe a different list. */}
          {!listError && filteredShares.length > 0 && (
            <PaginationControl
              currentPage={displayPage}
              totalPages={totalPages}
              onPageChange={handlePageChange}
              pageSize={pageSize}
              onPageSizeChange={(s) => {
                setPageSize(s);
                handlePageChange(1);
              }}
              totalItems={filteredShares.length}
            />
          )}
        </>
      )}

      {selectedShare && (
        <ShareModal
          open={shareModalOpen}
          onOpenChange={setShareModalOpen}
          shareUrl={getShareUrl(selectedShare.token)}
          title={`${APP_NAME} Scan: ${selectedShare.url}`}
          expiresAt={selectedShare.expiresAt ?? null}
          onExpiryChange={(days) => changeShareExpiry(selectedShare, days)}
          updatingExpiry={updatingExpiry}
          publiclyListed={selectedShare.publiclyListed}
          onPubliclyListedChange={() =>
            confirmTogglePubliclyListed(selectedShare)
          }
          togglingPubliclyListed={togglingPubliclyListed === selectedShare.id}
        />
      )}
      {confirmDialog}
    </AppPageShell>
  );
}
