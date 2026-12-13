"use client";

import type { ReactNode } from "react";
import Link from "next/link";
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

interface ScoreHintCopy {
  label: string;
  title: string;
  /** One paragraph each. */
  body: string[];
  /** The /docs/results section that explains it in full. */
  anchor: string;
}

export const SCORE_HINT_COPY: Record<ScoreHintKey, ScoreHintCopy> = {
  siteGrade: {
    label: "What does the site grade mean?",
    title: "Site grade",
    body: [
      "One letter for the whole site, A+ to F, worked out from the risk score so the two never disagree. A+ is nothing above informational. 1 to 2 is an A, 3 to 4 a B, 5 to 6 a C, 7 to 8 a D and 9 to 10 an F.",
      "Exploitable findings move it most, and an F needs a critical one the scanner is sure of. Missing headers and other hardening gaps move it less. A finding the scanner is less sure of counts for less. The AI second opinion does not change it. Your own False positive mark does, because it takes the finding out of the count.",
    ],
    anchor: "grade",
  },
  dangerScore: {
    label: "What does the risk score mean?",
    title: "Risk score, 0 to 10",
    body: [
      "How much trouble the findings add up to. 0 to 4 is safe, 5 to 7 is caution and 8 to 10 is unsafe, and the band is decided first: any critical exploitable finding is unsafe, one high exploitable finding is caution. Only an exploitable finding the scanner is sure of decides the band.",
      "Inside the band each finding adds its weight: critical 4, high 2, medium 1, low 0.3. That weight is multiplied by 1.5 for an exploitable finding, 0.6 for a hardening gap and 0.05 for the rest, then counted in full at high confidence, half at medium and a quarter at low. Info findings add nothing. Fix the exploitable ones to move it.",
    ],
    anchor: "danger-score",
  },
  sslGrade: {
    label: "What does the SSL grade mean?",
    title: "SSL/TLS grade",
    body: [
      "A letter for this site's HTTPS setup, in the style of SSL Labs: the TLS protocol version, the certificate's validity and chain, the key strength and the negotiated cipher. Only sites served over HTTPS are graded.",
      "It is separate from the site grade. Renewing an expired certificate, turning off TLS 1.0 and 1.1 or dropping weak ciphers moves it up.",
    ],
    anchor: "grade",
  },
  findingConfidence: {
    label: "What does confidence mean?",
    title: `Confidence, ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX}`,
    body: [
      "How sure the check is that this finding is real. A header that is missing is read straight off the response and scores high. A pattern found in page text is less certain and scores lower.",
      "A check that people often mark as a false positive is discounted by its false positive rate. A finding below high confidence counts for less in the grade and the risk score, and a low one never decides the verdict. An AI second opinion or a re-check can move the number shown on a finding, but never what the grade counts. It also tells you how much to double-check before you act.",
    ],
    anchor: "confidence",
  },
  severityStrip: {
    label: "What do the severity counts mean?",
    title: "Findings by severity",
    body: [
      "Each count is the findings at that level. The bar shows the share of every level above info, because info is not a problem. A zero is shown hollow.",
      "Press a count to show only those findings below, press more to add levels, press the last one again to see everything.",
    ],
    anchor: "severity",
  },
  engineConfidence: {
    label: "What does engine confidence mean?",
    title: "Engine confidence, 50 to 100%",
    body: [
      "How sure the engine is about the whole result. With no findings it is 97%, or 94% if a slow check ran out of time. With findings it blends that base (30%) with the average confidence of the findings (70%), counting critical and high findings most.",
      "More low-confidence findings pull it down. It does not change the grade.",
    ],
    anchor: "confidence",
  },
  dangerTrend: {
    label: "What does the risk score trend show?",
    title: "Risk score over time",
    body: [
      "The risk score of each recent scan of this host, newest on the right. It is the same 0 to 10 scale as on a single result, so a falling line means findings were fixed.",
      "The line is coloured by band: green is safe (0 to 4), amber is caution (5 to 7) and red is unsafe (8 to 10).",
    ],
    anchor: "danger-score",
  },
};

export function docsHrefFor(key: ScoreHintKey): string {
  return `${ROUTES.DOCS}/results#${SCORE_HINT_COPY[key].anchor}`;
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
  const copy = SCORE_HINT_COPY[hint];
  return (
    <>
      {!more && (
        <span className="block font-semibold text-foreground">
          {copy.title}
        </span>
      )}
      {copy.body.slice(more ? 1 : 0).map((p) => (
        <span key={p} className="mt-1.5 block">
          {p}
        </span>
      ))}
      {children}
      <Link
        href={docsHrefFor(hint)}
        className="mt-2 inline-block rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        How grading works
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
  return (
    <Link
      href={docsHrefFor(hint)}
      className="sr-only rounded-sm focus-visible:not-sr-only focus-visible:ml-1.5 focus-visible:whitespace-nowrap focus-visible:text-xs focus-visible:font-medium focus-visible:text-primary focus-visible:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      How grading works
      <span className="sr-only"> for {SCORE_HINT_COPY[hint].title}</span>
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
  return (
    <>
      <InfoHint
        label={SCORE_HINT_COPY[hint].label}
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
