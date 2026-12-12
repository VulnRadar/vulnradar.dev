"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  confidenceLabel,
  gradeConfidence,
  youFactor,
  type ConfidenceLabel,
} from "@/lib/scanner/confidence";
import type { Vulnerability } from "@/lib/scanner/types";
import { cn } from "@/lib/ui/utils";
import { ScoreHintDocsLink, docsHrefFor } from "./score-hint";

type ConfidenceFinding = Pick<
  Vulnerability,
  "confidence" | "confidenceFactors" | "suppressed"
>;

const LABEL_KEY = {
  high: "confidenceHigh",
  medium: "confidenceMedium",
  low: "confidenceLow",
} as const satisfies Record<ConfidenceLabel, string>;

const GRADE_KEY = {
  high: "confidenceGradeHigh",
  medium: "confidenceGradeMedium",
  low: "confidenceGradeLow",
} as const satisfies Record<ConfidenceLabel, string>;

/** The evidence factor is the baseline, so it shows no plus or minus. */
const showsEffect = (f: { source: string; effect: number }) =>
  f.source !== "evidence" && f.effect !== 0;

/**
 * The factors behind a finding's confidence, in plain words, each with what it
 * added or took off, then one line on what that means for the grade.
 *
 * The reasons are text the scanner wrote from what a site sent back, so they
 * render as text and never as markup. The grade line follows gradeConfidence,
 * not the shown number: a re-check or an AI verdict moves what is shown and
 * never what the grade counts (owner decision T2).
 *
 * The reader's own false-positive mark is added here, at render time, and never
 * stored: `suppressed` is read onto the finding for the person who made the
 * mark, and teammates read the same stored row.
 */
export function ConfidenceReasons({ finding }: { finding: ConfidenceFinding }) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const stored = finding.confidenceFactors ?? [];
  const you = stored.some((f) => f.source === "you")
    ? null
    : youFactor(finding);
  const factors = you ? [...stored, you] : stored;
  const gradeLabel = confidenceLabel(gradeConfidence(finding));

  return (
    <>
      <span className="block font-semibold text-foreground">
        {t("confidenceReasonsTitle")}
      </span>
      {factors.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {factors.map((f, i) => (
            <li key={`${f.source}-${i}`} className="flex gap-2">
              <span className="min-w-0 flex-1">{f.reason}</span>
              {showsEffect(f) && (
                <span
                  className={cn(
                    "shrink-0 font-mono tabular-nums",
                    f.effect < 0
                      ? "text-[hsl(var(--severity-medium))]"
                      : "text-foreground",
                  )}
                >
                  {fmt.number(f.effect, { signDisplay: "exceptZero" })}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <span className="mt-1.5 block">{t("confidenceNoBreakdown")}</span>
      )}
      <span className="mt-1.5 block font-medium text-foreground">
        {t(GRADE_KEY[gradeLabel])}
      </span>
      <Link
        href={docsHrefFor("findingConfidence")}
        className="mt-2 inline-block rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("confidenceDocsLink")}
      </Link>
    </>
  );
}

/**
 * "High confidence, 96" and the (i) that opens its reasons. The label comes
 * from confidenceLabel, so the thresholds are the engine's and no number is
 * typed here.
 */
export function ConfidenceLine({
  finding,
}: {
  finding: ConfidenceFinding & { confidence: number };
}) {
  const t = useTranslations("result");
  const label = confidenceLabel(finding.confidence);
  return (
    <>
      <span className="text-xs tabular-nums text-muted-foreground">
        {t("confidenceLine", {
          label: t(LABEL_KEY[label]),
          score: finding.confidence,
        })}
      </span>
      <InfoHint label={t("confidenceHelp")} size="lg">
        <ConfidenceReasons finding={finding} />
      </InfoHint>
      <ScoreHintDocsLink hint="findingConfidence" />
    </>
  );
}

/**
 * The small tag on a list row for a finding that is not high confidence. The
 * caller decides when to render it, so the common case mounts nothing at all.
 */
export function ConfidenceChip({
  label,
}: {
  label: Exclude<ConfidenceLabel, "high">;
}) {
  const t = useTranslations("result");
  return (
    <span className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
      {t(LABEL_KEY[label])}
    </span>
  );
}
