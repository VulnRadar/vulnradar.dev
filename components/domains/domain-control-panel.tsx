"use client";

import { useEffect, useState } from "react";
import {
  Ban,
  ExternalLink,
  EyeOff,
  Link2Off,
  Loader2,
  ShieldOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { Checkbox } from "@/components/ui/checkbox";
import { SeverityPill } from "@/components/history/severity-pill";
import { API, ROUTES, SEVERITY_ORDER } from "@/lib/config/client-constants";
import { formatRelativeTime } from "@/lib/ui/relative-time";
import { formatDate } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { cn } from "@/lib/ui/utils";

/**
 * What a verified domain owner can do about scans of their domain.
 *
 * Verification already unlocked the intrusive capabilities. It said nothing
 * about the scans OTHER accounts run: anyone could point VulnRadar at your
 * site, publish the result, and it appeared on /public-scans and on
 * /host/<your domain> with your findings in it, with no list you could see and
 * nothing you could do. This panel is that list and those controls.
 *
 * The boundary it draws, which the copy states rather than leaves implicit: an
 * owner controls EXPOSURE, not other people's data. Unpublishing takes a scan
 * off the host page and revoking its share link takes it out of the directory,
 * and either way it stays in its own owner's private history.
 * Nothing here deletes another account's record. See
 * lib/domains/owner-control.ts.
 */

interface DomainScan {
  publicId: string;
  url: string;
  scannedAt: string;
  findingsCount: number;
  summary: Record<string, number>;
  isPublic: boolean;
  hasShareLink: boolean;
  isOwnScan: boolean;
}

interface DomainBlock {
  ruleId: number;
  reason: string | null;
  createdAt: string;
  liftable: boolean;
}

type ScanAction = "unpublish" | "revoke-shares";
type PendingAction = "block" | "unblock" | null;

export function DomainControlPanel({
  domainId,
  domain,
  className,
}: {
  domainId: number;
  /** The verified name itself, for the link to its public host page. */
  domain: string;
  /**
   * Container chrome, replacing the default.
   *
   * The default draws this as the expanded lower half of a list row: a top
   * border, a tinted ground and the row's own horizontal padding. That is
   * right where it was born and wrong anywhere else, and on its own page it
   * rendered as a grey slab with a stray border across the top. The panel's
   * contents are unchanged either way; only the box around them moves.
   */
  className?: string;
}) {
  const [scans, setScans] = useState<DomainScan[] | null>(null);
  const [block, setBlock] = useState<DomainBlock | null>(null);
  // Whether `block` is an answer or just the initial null. Without this a
  // failed block request left `block` null, which the card read as "Scanning
  // is allowed": a positive claim about a state nobody had managed to read.
  const [blockKnown, setBlockKnown] = useState(false);
  const [blockLoadFailed, setBlockLoadFailed] = useState(false);
  const [scansLoadFailed, setScansLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<PendingAction>(null);
  const [confirming, setConfirming] = useState<PendingAction>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { confirm, confirmDialog, confirmBusy } = useConfirm();

  // Bumped to re-run the fetch below. The loader lives inside the effect and
  // is re-triggered by a counter rather than being a useCallback the effect
  // depends on: an effect body may not set state synchronously, and the same
  // shape is what components/profile/tabs/developer/domains-section.tsx (the
  // component this panel opens inside) already uses.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const retry = () => {
    setLoading(true);
    reload();
  };
  // A reload after an action that failed keeps the old answers on screen, so
  // say they may be old instead of letting them pass for current.
  const refreshFailed =
    (blockLoadFailed && blockKnown) || (scansLoadFailed && scans !== null);
  const checkingBlock = !blockKnown && (loading || !blockLoadFailed);

  useEffect(() => {
    let cancelled = false;

    // The two requests are independent, so each reports its own failure and a
    // failure keeps whatever the panel already showed: wiping the list to []
    // turned a dropped request into "Nothing published".
    async function loadScans() {
      try {
        const res = await fetch(API.DOMAIN_SCANS(domainId));
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (cancelled) return;
        setScans(Array.isArray(data.scans) ? data.scans : []);
        setScansLoadFailed(false);
      } catch {
        if (!cancelled) setScansLoadFailed(true);
      }
    }

    async function loadBlock() {
      try {
        const res = await fetch(API.DOMAIN_BLOCK(domainId));
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (cancelled) return;
        setBlock(data.block ?? null);
        setBlockKnown(true);
        setBlockLoadFailed(false);
      } catch {
        if (!cancelled) setBlockLoadFailed(true);
      }
    }

    async function load() {
      await Promise.all([loadScans(), loadBlock()]);
      // `loading` starts true and is never set back to it. On the reload
      // after an action the list is already on screen, and flipping to a
      // spinner would replace what the user is reading with a skeleton in
      // order to tell them the thing they just did worked.
      if (!cancelled) setLoading(false);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [domainId, reloadKey]);

  // Derived from the live list, so a row that no longer exists drops out of
  // the selection by itself after a reload.
  const selectedIds = (scans ?? [])
    .filter((s) => selected.has(s.publicId))
    .map((s) => s.publicId);
  const allSelected = !!scans?.length && selectedIds.length === scans.length;
  const toggleOne = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const othersCount = (scans ?? []).filter((s) => !s.isOwnScan).length;

  async function runScanAction(action: ScanAction, ids: string[]) {
    setError(null);
    setNotice(null);
    const res = await fetch(API.DOMAIN_SCANS(domainId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, publicIds: ids }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "That did not go through.");
    setNotice(
      action === "unpublish"
        ? `${pluralize(data.affected ?? 0, "scan")} taken off public pages.`
        : `${pluralize(data.affected ?? 0, "share link")} revoked.`,
    );
    reload();
  }

  function askScanAction(action: ScanAction, ids: string[]) {
    const n = pluralize(ids.length, "scan");
    const keep = `Nothing is deleted: ${ids.length === 1 ? "it stays" : "each stays"} in its owner's private history.`;
    if (action === "unpublish") {
      confirm({
        title: `Take ${n} off public pages?`,
        description: `${n} will come off this domain's host page straight away. A live share link keeps working, so revoke those too if you want it fully gone. ${keep}`,
        confirmLabel: "Take off public pages",
        onConfirm: () => runScanAction(action, ids),
      });
    } else {
      confirm({
        title: `Revoke the share links on ${n}?`,
        description: `Links people may have shared stop working straight away, for everyone holding them, and the scans leave Public Scans. ${keep}`,
        confirmLabel: "Revoke share links",
        danger: true,
        onConfirm: () => runScanAction(action, ids),
      });
    }
  }

  async function toggleBlock(next: "block" | "unblock") {
    setBusy(next);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(API.DOMAIN_BLOCK(domainId), {
        method: next === "block" ? "POST" : "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That did not go through.");
      setBlock(data.block ?? null);
      setBlockKnown(true);
      setBlockLoadFailed(false);
      setNotice(
        next === "block"
          ? "Scanning is switched off for this domain and everything under it."
          : "Scanning is allowed again.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not go through.");
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-4",
        className ?? "border-t border-border bg-muted/20 px-4 py-4",
      )}
    >
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      {refreshFailed && (
        <InlineAlert tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Could not refresh this panel. What is shown may be out of date.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={retry}
            >
              Retry
            </Button>
          </span>
        </InlineAlert>
      )}
      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}

      {/* Blocking first: it is the strongest statement on this panel and the
          one an owner arriving in a hurry is looking for. */}
      <div
        className={cn(
          "rounded-lg border p-3.5",
          block
            ? "border-destructive/30 bg-destructive/5"
            : "border-border bg-card",
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="flex min-w-0 flex-1 items-start gap-2.5 text-sm leading-relaxed">
            <LeadingIcon
              icon={block ? ShieldOff : Ban}
              line="relaxed"
              className={block ? "text-destructive" : "text-muted-foreground"}
            />
            <span className="min-w-0">
              <span className="block font-medium text-foreground">
                {!blockKnown
                  ? checkingBlock
                    ? "Checking whether scanning is switched off"
                    : "Could not check whether scanning is switched off"
                  : block
                    ? "Scanning is switched off for this domain"
                    : "Scanning is allowed"}
              </span>
              <span className="block text-muted-foreground">
                {!blockKnown
                  ? checkingBlock
                    ? "The block switch stays locked until we know."
                    : "Scanning may or may not be blocked right now. Try again before changing it."
                  : block
                    ? block.liftable
                      ? "Nobody can scan this domain or any host under it. You put this in place, so you can lift it."
                      : "This block was put in place by staff, so it cannot be lifted here."
                    : "Anyone can run a scan against this domain. Switching it off refuses every scan of it, from every account, including yours."}
              </span>
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {!blockKnown && !checkingBlock && (
              <Button
                size="sm"
                variant="outline"
                className="h-9 gap-1.5"
                onClick={retry}
              >
                Retry
              </Button>
            )}
            {(!blockKnown || !block || block.liftable) && (
              <Button
                size="sm"
                variant={block ? "outline" : "destructive"}
                className="h-9 shrink-0 gap-1.5"
                disabled={busy !== null || !blockKnown}
                onClick={() => setConfirming(block ? "unblock" : "block")}
              >
                {busy === "block" || busy === "unblock" ? (
                  <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Ban aria-hidden className="h-3.5 w-3.5" />
                )}
                {block ? "Allow scanning" : "Block scanning"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* The list */}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Scans anyone can see
            </h4>
            <InfoHint label="About scans anyone can see" size="lg">
              <span className="block">
                Every scan of this domain that someone who is not signed in can
                already read: published ones, and ones behind an unlisted share
                link. Unpublishing one removes it from this domain&rsquo;s host
                page.
              </span>
              <span className="mt-2 block">
                A live share link keeps working, and that link is what lists a
                scan on Public Scans, so revoke it too. Either way the scan
                stays in its own owner&rsquo;s private history: this controls
                who can see a scan of your domain, not whether someone else may
                keep their own record of work they did.
              </span>
            </InfoHint>
          </div>
          {scans && scans.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                disabled={confirmBusy || selectedIds.length === 0}
                onClick={() => askScanAction("unpublish", selectedIds)}
              >
                <EyeOff aria-hidden className="h-3.5 w-3.5" />
                Take off public pages
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                disabled={confirmBusy || selectedIds.length === 0}
                onClick={() => askScanAction("revoke-shares", selectedIds)}
              >
                <Link2Off aria-hidden className="h-3.5 w-3.5" />
                Revoke share links
              </Button>
            </div>
          )}
        </div>

        <p className="mb-3 max-w-prose text-xs leading-relaxed text-muted-foreground">
          You choose which scans of your domain anyone can see. The person who
          ran a scan keeps their private copy, and you can only withdraw a scan
          from view, never publish one.
        </p>

        {scans && scans.length > 0 && (
          <div className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
            <label className="-ml-1 flex h-8 cursor-pointer items-center gap-2 rounded-md px-1">
              <Checkbox
                checked={allSelected}
                onCheckedChange={(on) =>
                  setSelected(
                    on ? new Set(scans.map((s) => s.publicId)) : new Set(),
                  )
                }
              />
              Select all
            </label>
            <span aria-live="polite">
              {pluralize(selectedIds.length, "scan")} selected
            </span>
          </div>
        )}

        {othersCount > 0 && (
          <p className="mb-3 max-w-prose text-xs leading-relaxed text-muted-foreground">
            {pluralize(othersCount, "was", "were")} run by another account.
          </p>
        )}

        {scans === null && loading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            Loading scans of this domain
          </p>
        ) : scans === null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
            <span>
              Could not load scans of this domain, so we cannot say whether any
              are public.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={retry}
            >
              Retry
            </Button>
          </div>
        ) : scans.length === 0 ? (
          <p className="rounded-lg border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
            Nothing published. No scan of this domain is readable by anyone who
            is not signed in.
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="divide-y divide-border/60">
              {scans.map((scan) => (
                <div
                  key={scan.publicId}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5"
                >
                  <label className="-ml-2 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center">
                    <Checkbox
                      aria-label={`Select ${scan.url.replace(/^https?:\/\//, "")}, scanned ${formatDate(scan.scannedAt)}`}
                      checked={selected.has(scan.publicId)}
                      onCheckedChange={(on) =>
                        toggleOne(scan.publicId, on === true)
                      }
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <p
                      title={scan.url}
                      className="truncate font-mono text-xs text-foreground"
                    >
                      {scan.url.replace(/^https?:\/\//, "")}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>{formatRelativeTime(scan.scannedAt)}</span>
                      <span aria-hidden>&middot;</span>
                      <span>{pluralize(scan.findingsCount, "finding")}</span>
                      {!scan.isOwnScan && (
                        <>
                          <span aria-hidden>&middot;</span>
                          {/* Never a name or an email: that the scan exists is
                              already public, who ran it is not. */}
                          <span>another account</span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {SEVERITY_ORDER.map((s) => (
                      <SeverityPill
                        key={s}
                        severity={s}
                        count={scan.summary[s] ?? 0}
                      />
                    ))}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {scan.isOwnScan && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Your scan
                      </span>
                    )}
                    {scan.isPublic && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Public on host page
                      </span>
                    )}
                    {scan.hasShareLink && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Share link
                      </span>
                    )}
                    {scan.hasShareLink && scan.isPublic && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Listed on public scans
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {scan.isPublic && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs"
                        disabled={confirmBusy}
                        onClick={() =>
                          askScanAction("unpublish", [scan.publicId])
                        }
                      >
                        Take off
                      </Button>
                    )}
                    {scan.hasShareLink && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs"
                        disabled={confirmBusy}
                        onClick={() =>
                          askScanAction("revoke-shares", [scan.publicId])
                        }
                      >
                        Revoke link
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {scans && scans.length > 0 && (
          <a
            href={ROUTES.HOST(domain)}
            className="mt-2 inline-flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            See the public host page for this domain
            <ExternalLink aria-hidden className="h-3 w-3" />
          </a>
        )}
      </div>

      {confirmDialog}

      <ConfirmDialog
        open={confirming === "block"}
        onCancel={() => setConfirming(null)}
        title="Switch scanning off for this domain?"
        description="Every scan of this domain and of any host beneath it will be refused, from every account, including your own. Existing results are untouched. You can switch it back on here at any time."
        confirmLabel="Block scanning"
        danger
        onConfirm={() => toggleBlock("block")}
      />

      <ConfirmDialog
        open={confirming === "unblock"}
        onCancel={() => setConfirming(null)}
        title="Allow scanning of this domain again?"
        description="Anyone will be able to run a scan against this domain and publish the result."
        confirmLabel="Allow scanning"
        onConfirm={() => toggleBlock("unblock")}
      />
    </div>
  );
}
