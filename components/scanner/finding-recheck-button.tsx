"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API } from "@/lib/config/client-constants";
import { formatTime } from "@/lib/ui/format-date";
import { tourAnchor } from "@/lib/tour/anchors";
import { hostOf } from "./watch-site-card";

type RecheckResult =
  | { kind: "gone"; checkedAt: string }
  | { kind: "present"; checkedAt: string }
  | { kind: "error"; message: string };

const RECHECK_FAILED = "The re-check could not be completed. Try again.";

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
      } | null;
      if (
        !res.ok ||
        typeof data?.stillPresent !== "boolean" ||
        !data.checkedAt
      ) {
        setResult({ kind: "error", message: data?.error || RECHECK_FAILED });
        return;
      }
      setResult({
        kind: data.stillPresent ? "present" : "gone",
        checkedAt: data.checkedAt,
      });
      if (!data.stillPresent) onFixed?.();
    } catch {
      setResult({ kind: "error", message: RECHECK_FAILED });
    } finally {
      setRunning(false);
    }
  }

  const showButton = !alreadyFixed && result?.kind !== "gone";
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
            {running ? "Re-checking..." : "Re-check this finding"}
          </Button>
        </div>
      )}
      {/* Mounted empty and filled in: a live region that appears together
          with its text is announced unreliably. Empty, it takes no room. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {running && (
          <InlineAlert tone="info" live="off">
            Running this check again on the live site.
          </InlineAlert>
        )}
        {!running && result?.kind === "gone" && (
          <InlineAlert tone="success" live="off">
            <span className="font-medium">
              Fixed. This check no longer finds it on{" "}
              {hostOf(findingUrl) ?? findingUrl}. Marked as fixed.
            </span>{" "}
            Run a full scan to update the grade.
          </InlineAlert>
        )}
        {!running && result?.kind === "present" && (
          <InlineAlert tone="warning" live="off">
            {`Still present as of ${formatTime(result.checkedAt)}.`} If you just
            deployed a fix, a CDN may still be serving the old response.
          </InlineAlert>
        )}
        {!running && result?.kind === "error" && (
          <InlineAlert tone="error" live="off">
            {result.message}
          </InlineAlert>
        )}
      </div>
    </div>
  );
}
