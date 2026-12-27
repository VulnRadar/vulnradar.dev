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
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { Checkbox } from "@/components/ui/checkbox";
import { SeverityPill } from "@/components/history/severity-pill";
import { API, ROUTES, SEVERITY_ORDER } from "@/lib/config/client-constants";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { cn } from "@/lib/ui/utils";
import { shortUrl } from "@/lib/ui/parse-url";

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
  listed: boolean;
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
  const t = useTranslations("domains");
  const fmt = useFormatters();
  const now = useNow();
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
    if (!res.ok) throw new Error(data.error || t("actionFailed"));
    setNotice(
      action === "unpublish"
        ? t("noticeUnpublished", { count: data.affected ?? 0 })
        : t("noticeRevoked", { count: data.affected ?? 0 }),
    );
    reload();
  }

  function askScanAction(action: ScanAction, ids: string[]) {
    const count = ids.length;
    const keep = t(count === 1 ? "keepOne" : "keepMany");
    if (action === "unpublish") {
      confirm({
        title: t("unpublishTitle", { count }),
        description: t("unpublishBody", { count, keep }),
        confirmLabel: t("unpublishConfirm"),
        onConfirm: () => runScanAction(action, ids),
      });
    } else {
      confirm({
        title: t("revokeTitle", { count }),
        description: t("revokeBody", { keep }),
        confirmLabel: t("revokeConfirm"),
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
      if (!res.ok) throw new Error(data.error || t("actionFailed"));
      setBlock(data.block ?? null);
      setBlockKnown(true);
      setBlockLoadFailed(false);
      setNotice(next === "block" ? t("blockedToast") : t("allowedToast"));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("actionFailed"));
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
            <span>{t("refreshFailed")}</span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={retry}
            >
              {t("retry")}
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
                    ? t("blockChecking")
                    : t("blockCheckFailed")
                  : block
                    ? t("blockedTitle")
                    : t("allowedTitle")}
              </span>
              <span className="block text-muted-foreground">
                {!blockKnown
                  ? checkingBlock
                    ? t("blockCheckingBody")
                    : t("blockCheckFailedBody")
                  : block
                    ? block.liftable
                      ? t("blockedLiftable")
                      : t("blockedStaff")
                    : t("allowedBody")}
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
                {t("retry")}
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
                {block ? t("allowScanning") : t("blockScanning")}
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
              {t("listHeading")}
            </h4>
            <InfoHint label={t("listAbout")} size="lg">
              <span className="block">{t("listAboutOne")}</span>
              <span className="mt-2 block">{t("listAboutTwo")}</span>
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
                {t("listTakeOff")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                disabled={confirmBusy || selectedIds.length === 0}
                onClick={() => askScanAction("revoke-shares", selectedIds)}
              >
                <Link2Off aria-hidden className="h-3.5 w-3.5" />
                {t("listRevokeLinks")}
              </Button>
            </div>
          )}
        </div>

        <p className="mb-3 max-w-prose text-xs leading-relaxed text-muted-foreground">
          {t("listIntro")}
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
              {t("selectAll")}
            </label>
            <span aria-live="polite">
              {t("selectedCount", { count: selectedIds.length })}
            </span>
          </div>
        )}

        {othersCount > 0 && (
          <p className="mb-3 max-w-prose text-xs leading-relaxed text-muted-foreground">
            {t("othersRun", { count: othersCount })}
          </p>
        )}

        {scans === null && loading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            {t("loadingScans")}
          </p>
        ) : scans === null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
            <span>{t("scansLoadFailed")}</span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={retry}
            >
              {t("retry")}
            </Button>
          </div>
        ) : scans.length === 0 ? (
          <p className="rounded-lg border border-border bg-card px-3.5 py-3 text-sm text-muted-foreground">
            {t("emptyScans")}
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
                      aria-label={t("selectRow", {
                        url: shortUrl(scan.url),
                        date: fmt.date(scan.scannedAt) ?? "",
                      })}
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
                      {shortUrl(scan.url)}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>{fmt.relativeTime(scan.scannedAt, now) ?? ""}</span>
                      <span aria-hidden>&middot;</span>
                      <span>
                        {t("findingsCount", { count: scan.findingsCount })}
                      </span>
                      {!scan.isOwnScan && (
                        <>
                          <span aria-hidden>&middot;</span>
                          {/* Never a name or an email: that the scan exists is
                              already public, who ran it is not. */}
                          <span>{t("anotherAccount")}</span>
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
                        {t("tagOwn")}
                      </span>
                    )}
                    {scan.isPublic && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {t("tagPublic")}
                      </span>
                    )}
                    {scan.hasShareLink && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {t("tagShare")}
                      </span>
                    )}
                    {scan.listed && (
                      <span className="rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {t("tagListed")}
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
                        {t("rowTakeOff")}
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
                        {t("rowRevokeLink")}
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
            {t("seeHostPage")}
            <ExternalLink aria-hidden className="h-3 w-3" />
          </a>
        )}
      </div>

      {confirmDialog}

      <ConfirmDialog
        open={confirming === "block"}
        onCancel={() => setConfirming(null)}
        title={t("blockConfirmTitle")}
        description={t("blockConfirmBody")}
        confirmLabel={t("blockScanning")}
        danger
        onConfirm={() => toggleBlock("block")}
      />

      <ConfirmDialog
        open={confirming === "unblock"}
        onCancel={() => setConfirming(null)}
        title={t("allowConfirmTitle")}
        description={t("allowConfirmBody")}
        confirmLabel={t("allowScanning")}
        onConfirm={() => toggleBlock("unblock")}
      />
    </div>
  );
}
