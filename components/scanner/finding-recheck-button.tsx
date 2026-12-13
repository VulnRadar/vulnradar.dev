"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API } from "@/lib/config/client-constants";
import { useFormatters } from "@/lib/i18n/hooks";
import { useApiErrorMessage } from "@/components/scanner/use-api-error-message";
import { tourAnchor } from "@/lib/tour/anchors";
import { hostOf } from "./watch-site-card";

type RecheckResult =
  | { kind: "gone"; checkedAt: string }
  | { kind: "present"; checkedAt: string }
  | { kind: "error"; message: string };

/**
 * Re-runs the one check behind a finding against the scanned URL and says
 * whether it is still there (POST /scan/finding-recheck). The route owns who
 * may ask, the daily cap and what "gone" means; it marks the finding fixed
 * itself when it is gone, so this only reports that and tells the parent so the
 * triage badge can follow.
 *
 * Rendered for the scan owner and for a teammate with a write role, the two
 * the route accepts, never on shared, public or host pages or for a read-only
 * teammate. A finding that is
 * already fixed gets no button; the answer of the check that just fixed it
 * stays on screen.
 *
 * The status line is mounted before it has anything to say: a live region that
 * appears together with its text is announced unreliably.
 */
export function FindingRecheckButton({
  findingId,
  findingUrl,
  scanId,
  alreadyFixed,
  onFixed,
}: {
  findingId: string;
  findingUrl: string;
  scanId: string | number;
  alreadyFixed: boolean;
  /** Called once the check says the finding is gone and the server has marked it fixed. */
  onFixed?: () => void;
}) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const apiErrorText = useApiErrorMessage();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RecheckResult | null>(null);

  async function recheck() {
    setRunning(true);
    setResult(null);
    try {
      const res = await fetch(API.SCAN_FINDING_RECHECK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId, findingId }),
      });
      const data = (await res.json().catch(() => null)) as {
        stillPresent?: boolean;
        checkedAt?: string;
        error?: string;
        code?: string;
      } | null;
      if (
        !res.ok ||
        typeof data?.stillPresent !== "boolean" ||
        !data.checkedAt
      ) {
        setResult({
          kind: "error",
          message: apiErrorText(data, t("rcFailed")),
        });
        return;
      }
      setResult({
        kind: data.stillPresent ? "present" : "gone",
        checkedAt: data.checkedAt,
      });
      if (!data.stillPresent) onFixed?.();
    } catch {
      setResult({ kind: "error", message: t("rcFailed") });
    } finally {
      setRunning(false);
    }
  }

  const isGone = result?.kind === "gone";
  const isPresent = result?.kind === "present";
  const isError = result?.kind === "error";
  const showButton = !alreadyFixed && !isGone;
  if (!showButton && !result) return null;

  return (
    <div
      {...tourAnchor("findingRecheck")}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3"
    >
      {showButton && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={recheck}
            disabled={running}
            aria-busy={running}
            data-primary-action
            className="h-11 gap-1.5 px-3 text-xs sm:h-8"
          >
            {running ? (
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw aria-hidden className="h-3.5 w-3.5" />
            )}
            {running ? t("rcRechecking") : t("rcRecheck")}
          </Button>
        </div>
      )}
      {/* Mounted empty and filled in: a live region that appears together
          with its text is announced unreliably. Empty, it takes no room. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {running && (
          <InlineAlert tone="info" live="off">
            {t("rcRunning")}
          </InlineAlert>
        )}
        {!running && isGone && (
          <InlineAlert tone="success" live="off">
            <span className="font-medium">
              {t("rcFixed", { host: hostOf(findingUrl) ?? findingUrl })}
            </span>{" "}
            {t("rcFixedHint")}
          </InlineAlert>
        )}
        {!running && isPresent && (
          <InlineAlert tone="warning" live="off">
            {t("rcPresent", {
              time: fmt.time(result.checkedAt) ?? result.checkedAt,
            })}
          </InlineAlert>
        )}
        {!running && isError && (
          <InlineAlert tone="error" live="off">
            {result.message}
          </InlineAlert>
        )}
      </div>
    </div>
  );
}
