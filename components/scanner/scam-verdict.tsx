"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { InlineAlert } from "@/components/shared/inline-alert";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { API } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import type { ScamCheck } from "@/lib/scanner/scam/verdict";

const TONE = {
  "known-scam": "error",
  "high-risk": "error",
  "be-careful": "warning",
  "no-signs": null,
  "could-not-check": null,
} as const;

/**
 * What the scam check made of a link or a scanned site. The two quiet
 * verdicts are a plain panel and never green: neither is a promise.
 */
export function ScamVerdict({
  check,
  live = "off",
  children,
}: {
  check: ScamCheck;
  /** "assertive" where the verdict is the answer to something just asked. */
  live?: "off" | "assertive";
  /** More about the same link, inside the panel under the lists. */
  children?: ReactNode;
}) {
  const t = useTranslations("scamCheck");
  const tone = TONE[check.verdict];
  const words = (
    <>
      <p
        className={cn(
          "font-semibold tracking-tight text-balance",
          tone === "error" ? "text-lg sm:text-xl" : "text-base",
          tone === null && "text-foreground",
        )}
      >
        {t(`verdict.${check.verdict}.headline`)}
      </p>
      <p
        className={cn(
          "mt-1 text-sm leading-relaxed",
          tone === null && "text-muted-foreground",
        )}
      >
        {t(`verdict.${check.verdict}.body`)}
      </p>
    </>
  );
  return (
    <section
      aria-label={t("title")}
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <h2 className="mb-3 text-base font-semibold tracking-tight text-foreground">
        {t("title")}
      </h2>
      {tone ? (
        <InlineAlert tone={tone} live={live}>
          {words}
        </InlineAlert>
      ) : (
        <div role={live === "off" ? undefined : "status"}>{words}</div>
      )}
      <details
        // The lists explain a warning, so they are open under one. A quiet
        // result keeps them a click away.
        open={tone !== null || live !== "off"}
        className="mt-3"
      >
        <summary
          className={cn(
            "w-fit cursor-pointer rounded-sm py-3 text-sm font-medium text-foreground sm:py-0.5",
            focus.ring,
          )}
        >
          {check.reasons.length > 0 ? t("sawHeading") : t("notHeading")}
        </summary>
        {check.reasons.length > 0 && (
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-foreground">
            {check.reasons.map((r, i) => (
              <li key={i} className="wrap-anywhere">
                {t(`reason.${r.id}`, r.values ?? {})}
              </li>
            ))}
          </ul>
        )}
        {check.reasons.length > 0 && check.notChecked.length > 0 && (
          <p className="mt-3 text-sm font-medium text-foreground">
            {t("notHeading")}
          </p>
        )}
        {check.notChecked.length > 0 && (
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
            {check.notChecked.map((id) => (
              <li key={id}>{t(`notChecked.${id}`)}</li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {t("scope")}
        </p>
      </details>
      {children}
    </section>
  );
}

/** The quiet verdict's own shape: the heading, a line, a sentence, the toggle. */
export function ScamVerdictSkeleton() {
  const t = useTranslations("scamCheck");
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <SkeletonBlock height={24} width={120} className="mb-3" />
        <SkeletonBlock height={24} width={220} />
        <SkeletonBlock className="mt-1 h-[46px] w-full max-w-xl sm:h-[23px]" />
        <SkeletonBlock width={110} className="mt-3 h-11 sm:h-6" />
      </div>
    </SkeletonRegion>
  );
}

/** A saved scan's check, or null when it has none or cannot be read. */
export async function fetchScamCheck(
  scanId: string | number,
): Promise<ScamCheck | null> {
  try {
    const res = await fetch(API.HISTORY_SCAM_CHECK(scanId));
    if (!res.ok) return null;
    return ((await res.json()) as { check: ScamCheck | null }).check;
  } catch {
    return null;
  }
}

/** The check of a scan that just finished. Mount it keyed on the scan. */
export function ScanScamVerdict({ scanId }: { scanId: string }) {
  const [check, setCheck] = useState<ScamCheck | null | undefined>();
  useEffect(() => {
    let gone = false;
    void fetchScamCheck(scanId).then((found) => {
      if (!gone) setCheck(found);
    });
    return () => {
      gone = true;
    };
  }, [scanId]);
  if (check === undefined) return <ScamVerdictSkeleton />;
  return check && <ScamVerdict check={check} />;
}
