"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { ROUTES } from "@/lib/config/client-constants";
import { CONFIDENCE_MAX, CONFIDENCE_MIN } from "@/lib/scanner/confidence";

/**
 * The (i) beside every score and grade on a result: what it measures, the
 * scale, how it is worked out, what moves it, and the docs section that
 * explains grading in full. Every line below was checked against the scoring
 * code (lib/scanner/safety-rating.ts, site-grade.ts, adaptive-confidence.ts),
 * so a number in here is a number the engine uses.
 *
 * The AI verdict and a re-check move the confidence a finding shows and never
 * the grade: the verifier reads text the scanned site wrote, and the site
 * answers the re-check (see the T2 note in safety-rating.ts). A person's own
 * "False positive" mark does reach the grade.
 */

export type ScoreHintKey =
  | "siteGrade"
  | "dangerScore"
  | "sslGrade"
  | "findingConfidence"
  | "severityStrip"
  | "engineConfidence"
  | "dangerTrend";

/** The /docs/results section that explains each hint in full. */
export const SCORE_HINT_ANCHOR: Record<ScoreHintKey, string> = {
  siteGrade: "grade",
  dangerScore: "danger-score",
  sslGrade: "grade",
  findingConfidence: "confidence",
  severityStrip: "severity",
  engineConfidence: "confidence",
  dangerTrend: "danger-score",
};

/** Every hint is two paragraphs: hint<Key>Body1 and Body2 in `result`. */
const BODY_KEYS = ["Body1", "Body2"] as const;

const hintKey = (hint: ScoreHintKey, part: string) =>
  `hint${hint[0].toUpperCase()}${hint.slice(1)}${part}`;

/** The only title with a number in it, and the number is the engine's. */
const HINT_VALUES = { min: CONFIDENCE_MIN, max: CONFIDENCE_MAX };

export function docsHrefFor(key: ScoreHintKey): string {
  return `${ROUTES.DOCS}/results#${SCORE_HINT_ANCHOR[key]}`;
}

/**
 * The panel text: title, the paragraphs, the table or notes a call site adds,
 * and the docs link as the last line. `more` leaves out the title and the
 * first paragraph, for the two hints (site grade, SSL grade) whose opening is
 * already translated and printed by the caller. The link here is for pointer
 * and touch: InfoHint's panel is not focusable, so a keyboard reader gets the
 * same page from ScoreHintDocsLink, which sits beside the (i).
 */
export function ScoreHintBody({
  hint,
  children,
  more = false,
}: {
  hint: ScoreHintKey;
  children?: ReactNode;
  more?: boolean;
}) {
  const t = useTranslations("result");
  return (
    <>
      {!more && (
        <span className="block font-semibold text-foreground">
          {t(hintKey(hint, "Title"), HINT_VALUES)}
        </span>
      )}
      {BODY_KEYS.slice(more ? 1 : 0).map((n) => (
        <span key={n} className="mt-1.5 block">
          {t(hintKey(hint, n))}
        </span>
      ))}
      {children}
      <Link
        href={docsHrefFor(hint)}
        className="mt-2 inline-block rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("howGradingWorks")}
      </Link>
    </>
  );
}

/**
 * The keyboard way to the docs section the panel links to. Invisible until it
 * takes focus, then drawn as a link beside the (i), so a keyboard or screen
 * reader user is never left with a hint whose only link they cannot reach.
 */
export function ScoreHintDocsLink({ hint }: { hint: ScoreHintKey }) {
  const t = useTranslations("result");
  return (
    <Link
      href={docsHrefFor(hint)}
      aria-label={t("howGradingWorksFor", {
        title: t(hintKey(hint, "Title"), HINT_VALUES),
      })}
      className="sr-only rounded-sm focus-visible:not-sr-only focus-visible:ml-1.5 focus-visible:whitespace-nowrap focus-visible:text-xs focus-visible:font-medium focus-visible:text-primary focus-visible:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {t("howGradingWorks")}
    </Link>
  );
}

/** The (i) with its panel: ScoreHintBody inside an InfoHint. */
export function ScoreHint({
  hint,
  children,
  className,
  align = "start",
}: {
  hint: ScoreHintKey;
  children?: ReactNode;
  className?: string;
  align?: "start" | "center" | "end";
}) {
  const t = useTranslations("result");
  return (
    <>
      <InfoHint
        label={t(hintKey(hint, "Label"))}
        size="lg"
        align={align}
        className={className}
      >
        <ScoreHintBody hint={hint}>{children}</ScoreHintBody>
      </InfoHint>
      <ScoreHintDocsLink hint={hint} />
    </>
  );
}
