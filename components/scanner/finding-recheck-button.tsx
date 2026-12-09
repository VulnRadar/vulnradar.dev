"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { API } from "@/lib/config/client-constants";
import { formatTime } from "@/lib/ui/format-date";
import { tourAnchor } from "@/lib/tour/anchors";

type RecheckResult =
  | { kind: "gone"; checkedAt: string }
  | { kind: "present"; checkedAt: string }
  | { kind: "error"; message: string };

const RECHECK_FAILED = "The re-check could not be completed. Try again.";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

/**
 * Re-runs the one check behind a finding against the scanned URL and says
 * whether it is still there (POST /scan/finding-recheck). The route owns who
 * may ask, the daily cap and what "gone" means; it marks the finding fixed
 * itself when it is gone, so this only reports that and tells the parent so the
 * triage badge can follow.
 *
 * Rendered only where IssueDetail already shows the triage cards (the scan
 * owner's own view), never on shared, public or host pages. A finding that is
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
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-4 py-3"
    >
      {showButton && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={recheck}
          disabled={running}
          aria-busy={running}
          className="h-11 gap-1.5 px-2.5 text-xs sm:h-7"
        >
          {running ? (
            <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
          )}
          {running ? "Re-checking..." : "Re-check this finding"}
        </Button>
      )}
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground",
          result?.kind === "error" && "text-[hsl(var(--severity-high))]",
        )}
      >
        {running && "Running this check again on the live site."}
        {!running && result?.kind === "gone" && (
          <>
            <span className="font-medium text-foreground">
              Fixed. This check no longer finds it on {hostOf(findingUrl)}.
              Marked as fixed.
            </span>{" "}
            Run a full scan to update the grade.
          </>
        )}
        {!running &&
          result?.kind === "present" &&
          `Still present as of ${formatTime(result.checkedAt)}.`}
        {!running && result?.kind === "error" && result.message}
      </div>
    </div>
  );
}
