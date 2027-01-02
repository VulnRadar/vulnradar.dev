"use client";

import Link from "next/link";
import {
  Check,
  Clock,
  Copy,
  Filter,
  Gauge,
  ListChecks,
  Lock,
  MessageCircle,
  Percent,
  Timer,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Sparkles,
  type LucideIcon as LucideIconType,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, type CSSProperties, type ReactNode } from "react";
import type { ScanResult } from "@/lib/scanner/types";
import { SITE_GRADE_SUMMARY, type SiteGrade } from "@/lib/scanner/site-grade";
import { setQueryParam, useQueryParam } from "@/lib/ui/url-state";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { shortUrl } from "@/lib/ui/parse-url";
import { tourAnchor } from "@/lib/tour/anchors";
import { ROUTES } from "@/lib/config/client-constants";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { readScanDiff, type ScanDiff } from "./scan-diff";
import { SeverityStrip } from "./severity-strip";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ScoreHint, ScoreHintBody, ScoreHintDocsLink } from "./score-hint";
import { fixFirstLine, fixFirstTitles } from "./fix-first";
import { useCheckText } from "./use-check-text";
import {
  SEVERITY_FILTER_PARAM,
  parseSeverityFilter,
  pressSeverity,
  serializeSeverityFilter,
} from "./severity-filter";
import { describeIncompleteAreas } from "@/lib/scanner/incomplete-labels";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { confidenceLabel, gradeConfidence } from "@/lib/scanner/confidence";
import { StatIcon, type StatTone } from "@/components/shared/stat-icon";
import { useAuth } from "@/components/providers/auth-provider";
import { askAiChatAbout } from "@/lib/ai/chat-bridge";

interface ScanSummaryProps {
  result: ScanResult;
  /** Pass true in DashboardResults to hide the URL/copy row (it has its own) */
  hideHeader?: boolean;
  /**
   * Hide the "Scan duration" stat. host_reputation (the public
   * /host/[hostname] page's data source) never stores a duration, only the
   * findings snapshot, so showing one there would mean fabricating a number
   * rather than reporting it.
   */
  hideDuration?: boolean;
  /**
   * The scan's id as the Compare page takes it (the opaque public id, or the
   * numeric one on the dashboard). Present on the owner's own surfaces, where
   * the "new since last scan" line becomes a link to the comparison.
   */
  compareScanId?: string | number | null;
  /**
   * Makes the severity counts buttons that narrow the findings list (the list
   * reads the same ?fsev= param). Set by ScanResultDetail, where the list sits
   * right below; off where this card stands alone.
   */
  filterFindings?: boolean;
}

/**
 * One rule governs every result surface in the product: the panel that states
 * the verdict is the ONLY tinted panel on the page. Everything under it (the
 * host panels, the findings list, the notes card) is a neutral bg-card box, so
 * the answer is the single thing that reads as coloured before anything else
 * registers. Before this, the verdict was a bg-card box with a 4px rail, i.e.
 * one card among eight identical ones, and a reader had to actually read to
 * find out whether the scan was good news.
 *
 * `tint` is deliberately held at /5. It is painted as an overlay ON TOP of
 * bg-card (see the layering in the JSX below, not as a background of its own)
 * so the panel keeps a solid card base, and /5 is the strongest value that
 * leaves every foreground colour drawn over it above 4.5:1 in BOTH themes.
 * The binding pair is critical-on-card in dark mode, which measures 4.61:1 at
 * /5 and drops under AA at /10.
 */
const VERDICT = {
  /**
   * Zero findings AND at least one branch that never finished. ScanResult
   * .incomplete's contract (lib/scanner/types.ts) is that a listed area means
   * "not checked", not "checked and clean", and reporting a partial scan as
   * clean is the worst thing this product can do. The findings block below
   * already said so in its empty state; the verdict at the top of the page did
   * not, so a timed-out scan opened with a green shield and the word "Nothing"
   * in 24px type. Which areas were missed is named down there, where the label
   * map for them lives.
   */
  partial: {
    icon: ShieldAlert,
    headline: "verdictPartialHeadline",
    detail: "verdictPartialDetail",
    rail: "bg-[hsl(var(--warning))]",
    text: "text-[hsl(var(--warning))]",
    tint: "bg-[hsl(var(--warning))]/5",
    edge: "border-[hsl(var(--warning))]/30",
    tile: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))]",
  },
  /** Zero findings at all. "safe" below would tell the reader to fix the
   *  hardening recommendations, of which there are none. */
  clean: {
    icon: ShieldCheck,
    headline: "verdictCleanHeadline",
    detail: "verdictCleanDetail",
    rail: "bg-[hsl(var(--success))]",
    text: "text-[hsl(var(--success))]",
    tint: "bg-[hsl(var(--success))]/5",
    edge: "border-[hsl(var(--success))]/30",
    tile: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
  },
  safe: {
    icon: ShieldCheck,
    headline: "verdictSafeHeadline",
    detail: "verdictSafeDetail",
    rail: "bg-[hsl(var(--success))]",
    text: "text-[hsl(var(--success))]",
    tint: "bg-[hsl(var(--success))]/5",
    edge: "border-[hsl(var(--success))]/30",
    tile: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
  },
  caution: {
    icon: ShieldAlert,
    headline: "verdictCautionHeadline",
    detail: "verdictCautionDetail",
    rail: "bg-[hsl(var(--severity-medium))]",
    text: "text-[hsl(var(--severity-medium))]",
    tint: "bg-[hsl(var(--severity-medium))]/5",
    edge: "border-[hsl(var(--severity-medium))]/30",
    tile: "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]",
  },
  unsafe: {
    icon: ShieldX,
    headline: "verdictUnsafeHeadline",
    detail: "verdictUnsafeDetail",
    rail: "bg-[hsl(var(--severity-critical))]",
    text: "text-[hsl(var(--severity-critical))]",
    tint: "bg-[hsl(var(--severity-critical))]/5",
    edge: "border-[hsl(var(--severity-critical))]/30",
    tile: "bg-[hsl(var(--severity-critical))]/10 text-[hsl(var(--severity-critical))]",
  },
} as const;

/**
 * Risk score colour, keyed to the same three tiers the score itself is
 * anchored to: getDangerScore (lib/scanner/safety-rating.ts) caps a "safe"
 * result at 4 and floors "unsafe" at 8, so these boundaries are the tiers
 * rather than a second, independent opinion about what a 6 means.
 */
function riskScoreClass(score: number): string {
  if (score >= 8) return "text-[hsl(var(--severity-critical))]";
  if (score >= 5) return "text-[hsl(var(--severity-medium))]";
  return "text-[hsl(var(--success))]";
}

/** Seeds the floating AI chat with this scan's summary so "Ask about this" continues as a normal conversation there. */
function buildAskPrompt(result: ScanResult, summary: string): string {
  const s = result.summary;
  return `Let's talk about this scan's summary for ${result.url}:\n\n"${summary}"\n\n(danger score ${result.dangerScore ?? "n/a"}/10, ${s.critical} critical / ${s.high} high / ${s.medium} medium / ${s.low} low / ${s.info} info findings)`;
}

/**
 * Kept as-is, and no longer used by this file. Two modals render a stat row
 * with this (components/scanner/ai-verify-result-modal.tsx,
 * components/repos/github-scan-result-modal.tsx) where a coloured icon tile
 * per cell is right: they are small dialogs with nothing else competing. The
 * scan summary moved to the plain `Readout` cell below because six coloured
 * tiles in a row under the verdict were the loudest thing on the page after
 * the verdict itself, and the verdict has to win outright.
 */
export function Stat({
  label,
  value,
  icon,
  tone = "muted",
}: {
  label: string;
  value: string;
  icon: LucideIconType;
  tone?: StatTone;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-32 items-center gap-2.5 px-3 py-2 sm:px-4">
      <StatIcon icon={icon} tone={tone} size="sm" />
      <div className="flex min-w-0 flex-col gap-0.5">
        {/* The value keeps `truncate`: a git ref is unbounded user data and one
            unbreakable token, so it has to be allowed to clip. */}
        <span className="truncate text-sm font-semibold tabular-nums text-foreground">
          {value}
        </span>
        {/* The label does not. These are strings we wrote ("Possible false
            positive", "Ran out of time"), so clipping them destroys meaning and
            buys nothing: the cell could just be sized to fit. At basis-24 the
            longest of them needed about 120px and had 72px, so it rendered as
            "Possible fals...". It wraps to a second line instead, and the row
            is items-stretch so the neighbours follow the taller cell. */}
        <span className="text-[11px] leading-snug text-muted-foreground">
          {label}
        </span>
      </div>
    </div>
  );
}

/**
 * Tier colors for a letter grade: A/A+ green, B blue (brand), C amber, D/F
 * red. Shared by the SSL grade and the whole-site grade so the same letter
 * never reads as two different tiers on one page.
 */
export function letterGradeValueClass(grade: string): string {
  const g = grade.toUpperCase();
  if (g === "A+" || g === "A") return "text-[hsl(var(--success))]";
  if (g === "B") return "text-primary";
  if (g === "C") return "text-[hsl(var(--severity-medium))]";
  return "text-destructive";
}

/**
 * One reading in the card's bottom row: a small coloured icon inline before
 * the number, the label under it, and the (i) beside the label. No box of its
 * own: the row draws the hairlines between cells.
 */
function Reading({
  label,
  value,
  icon: Icon,
  iconClass,
  hint,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIconType;
  iconClass: string;
  hint?: ReactNode;
}) {
  return (
    <div className="min-w-0 border-l border-t border-border/50 px-3 py-3 sm:px-4">
      <div className="flex items-center gap-1.5">
        <Icon aria-hidden className={cn("size-4 shrink-0", iconClass)} />
        <span className="truncate text-base font-medium tabular-nums text-foreground">
          {value}
        </span>
      </div>
      <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
        <span>{label}</span>
        {hint}
      </div>
    </div>
  );
}

/** Readings per row: two on a phone, then one row up to six across. */
function readingColumns(count: number): CSSProperties {
  return {
    "--cols": Math.max(count, 1),
    "--sm-cols": count >= 6 ? 3 : Math.max(count, 1),
  } as CSSProperties;
}

/** Whole-site letter-grade table: the A+ to F scale every free peer grades on,
 * and what the README badge prints. Read from the stored result rather than
 * recomputed, so the badge, the public host report and the scan record all
 * state the same letter (see lib/scanner/site-grade.ts). */
const SITE_GRADE_SUMMARY_KEY = {
  "A+": "siteGradeSummaryAPlus",
  A: "siteGradeSummaryA",
  B: "siteGradeSummaryB",
  C: "siteGradeSummaryC",
  D: "siteGradeSummaryD",
  F: "siteGradeSummaryF",
} as const satisfies Record<SiteGrade, string>;

function SiteGradeHint() {
  const t = useTranslations("result");
  return (
    <>
      {/* Pinned to the tile's top-right corner, where a reader looks for
          "what does this letter mean", instead of hanging under the tile. */}
      <span className="absolute -right-3 -top-3">
        <InfoHint label={t("siteGradeHelp")} size="lg" align="start">
          <span className="block font-semibold text-foreground">
            {t("siteGrade")}
          </span>
          <span className="mt-1 block">{t("siteGradeBody")}</span>
          <span className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1">
            {(Object.keys(SITE_GRADE_SUMMARY_KEY) as SiteGrade[]).map(
              (letter) => (
                <Fragment key={letter}>
                  <span
                    className={cn(
                      "font-semibold",
                      letterGradeValueClass(letter),
                    )}
                  >
                    {letter}
                  </span>
                  <span>{t(SITE_GRADE_SUMMARY_KEY[letter])}</span>
                </Fragment>
              ),
            )}
          </span>
          <ScoreHintBody hint="siteGrade" more />
        </InfoHint>
      </span>
      <ScoreHintDocsLink hint="siteGrade" />
    </>
  );
}

function SslGradeHint() {
  const t = useTranslations("result");
  return (
    <>
      <InfoHint label={t("sslGradeHelp")} size="lg" align="end">
        <span className="block font-semibold text-foreground">
          {t("sslGradeTitle")}
        </span>
        <span className="mt-1 block">{t("sslGradeBody")}</span>
        <span className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1">
          <span className="font-semibold text-[hsl(var(--success))]">
            A+ / A
          </span>
          <span>{t("sslTierStrong")}</span>
          <span className="font-semibold text-primary">B</span>
          <span>{t("sslTierSolid")}</span>
          <span className="font-semibold text-[hsl(var(--severity-medium))]">
            C
          </span>
          <span>{t("sslTierDated")}</span>
          <span className="font-semibold text-destructive">D / F</span>
          <span>{t("sslTierWeak")}</span>
        </span>
        <ScoreHintBody hint="sslGrade" more />
      </InfoHint>
      <ScoreHintDocsLink hint="sslGrade" />
    </>
  );
}

/** What a rule id's first letter says about the grade it opens. */
const RULE_OPENS: Record<string, SiteGrade> = {
  F: "D",
  C: "C",
  B: "B",
  A: "A",
  P: "A+",
};

/** The broken rules between this grade and the next, or why there is no grade. */
function GradeNextStep({ result }: { result: ScanResult }) {
  const t = useTranslations("result");
  const { gradeRules, siteGrade } = result;
  // A grade from before the rules names none.
  if (!gradeRules || (siteGrade && gradeRules.broken.length === 0)) return null;
  const step = gradeRules.broken[0]?.[0];
  return (
    <p
      data-grade-next
      className="text-[13.5px] leading-relaxed text-muted-foreground sm:text-sm"
    >
      {siteGrade
        ? t("gradeNextStep", {
            grade: RULE_OPENS[step],
            rules: gradeRules.broken
              .filter((id) => id[0] === step && t.has(`gradeRule${id}`))
              .map((id) => t(`gradeRule${id}`))
              .join("; "),
          })
        : t("gradeNone")}{" "}
      <Link
        href={ROUTES.BASELINE}
        className={cn("text-primary underline underline-offset-4", focus.ring)}
      >
        {t("gradeRulesLink")}
      </Link>
    </p>
  );
}

/**
 * The grade, or the verdict's own glyph when the scan carries no grade. The
 * letter is what a reader takes in first, and its tint is the verdict's, so a
 * reader who cannot tell green from amber from red still gets the letter and
 * the headline.
 */
function GradeTile({
  grade,
  verdict,
}: {
  grade?: SiteGrade;
  verdict: (typeof VERDICT)[keyof typeof VERDICT];
}) {
  const t = useTranslations("result");
  const VerdictIcon = verdict.icon;
  return (
    <div className="relative flex flex-col items-center gap-0.5">
      <span
        data-grade-tile
        title={grade ? SITE_GRADE_SUMMARY[grade] : undefined}
        className={cn(
          "flex h-[52px] w-[52px] items-center justify-center rounded-lg text-[28px] font-bold leading-none sm:h-16 sm:w-16 sm:text-[34px]",
          verdict.tile,
        )}
      >
        {grade ? (
          <>
            <span aria-hidden>{grade}</span>
            <span className="sr-only">
              {t("siteGrade")} {grade}
            </span>
          </>
        ) : (
          <VerdictIcon aria-hidden className="h-7 w-7" />
        )}
      </span>
      {grade && <SiteGradeHint />}
    </div>
  );
}

/**
 * "3 new, 5 fixed since Oct 12", under the verdict. The question after every
 * rescan is what changed, and the diff was already computed for the alert
 * email; this is where it is shown. A link to the comparison when the caller
 * knows this scan's id, plain text otherwise.
 */
function ScanDiffLine({
  diff,
  compareScanId,
}: {
  diff: ScanDiff;
  compareScanId?: string | number | null;
}) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const date = fmt.date(diff.previousScannedAt);
  const values = {
    newCount: diff.newIds.length,
    fixedCount: diff.fixedIds.length,
  };
  const text = date
    ? t("diffSince", { ...values, date })
    : t("diffSinceEarlier", values);
  if (compareScanId === null || compareScanId === undefined) {
    return <p className="text-sm text-muted-foreground">{text}</p>;
  }
  return (
    <p className="text-sm">
      <Link
        href={`${ROUTES.COMPARE}?b=${encodeURIComponent(String(compareScanId))}`}
        className="-my-1 inline-block rounded-sm py-1 text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {text}
      </Link>
    </p>
  );
}

/**
 * How many findings are high, medium and low confidence, for the engine
 * confidence hint. Counted on the confidence the grade reads, because the hint
 * says how the grade leans and the AI verdict and a re-check never move it.
 */
function confidenceSpread(findings: ScanResult["findings"]) {
  const spread = { total: findings.length, high: 0, medium: 0, low: 0 };
  for (const f of findings) spread[confidenceLabel(gradeConfidence(f))]++;
  return spread;
}

export function ScanSummary({
  result,
  hideHeader,
  hideDuration,
  compareScanId,
  filterFindings = false,
}: ScanSummaryProps) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const now = useNow();
  const { me } = useAuth();
  const isLoggedIn = !!me?.userId;
  const { copied, copy } = useCopyFeedback();
  const [sevParam] = useQueryParam(SEVERITY_FILTER_PARAM, "");
  const diff = readScanDiff(result);
  const scanDate = new Date(result.scannedAt);
  const scannedAgo = fmt.relativeTime(scanDate, now) ?? "";
  const total = result.summary.total;
  const incompleteAreas = describeIncompleteAreas(result.incomplete);
  const incomplete = incompleteAreas.length > 0;
  // getSafetyRating answers "how dangerous", which for an empty findings list
  // is "safe" -- and the safe copy then tells the reader to get round to the
  // hardening recommendations, of which there are none. A scan with nothing in
  // it is its own verdict and the best result this product returns, unless
  // parts of it never ran, in which case it is not a result at all yet.
  const verdict = result.limited
    ? VERDICT[result.limited.verdict]
    : total === 0
      ? incomplete
        ? VERDICT.partial
        : VERDICT.clean
      : VERDICT[getSafetyRating(result.findings)];
  const aiSummary = result.aiSummary;
  const checkText = useCheckText();
  const fixFirst = fixFirstLine(
    fixFirstTitles(result.findings).map(checkText),
    t,
  );

  const counts = {
    critical: result.summary.critical || 0,
    high: result.summary.high || 0,
    medium: result.summary.medium || 0,
    low: result.summary.low || 0,
    info: result.summary.info || 0,
  };

  const readings: ReactNode[] = [];
  if (result.dangerScore !== undefined) {
    readings.push(
      <Reading
        key="risk"
        label={t("riskScore")}
        icon={Gauge}
        iconClass={riskScoreClass(result.dangerScore)}
        value={`${result.dangerScore}/10`}
        hint={<ScoreHint hint="dangerScore" align="end" />}
      />,
    );
  }
  if (result.sslGrade) {
    readings.push(
      <Reading
        key="ssl"
        label={t("sslGrade")}
        icon={Lock}
        iconClass={letterGradeValueClass(result.sslGrade)}
        value={result.sslGrade}
        hint={<SslGradeHint />}
      />,
    );
  }
  if (result.engineConfidence !== undefined) {
    readings.push(
      <Reading
        key="confidence"
        label={t("confidence")}
        icon={Percent}
        iconClass="text-[hsl(var(--chart-4))]"
        value={fmt.percent(result.engineConfidence / 100) ?? ""}
        hint={
          <ScoreHint hint="engineConfidence" align="end">
            {result.findings.length > 0 && (
              <span className="mt-1.5 block">
                {t(
                  "confidenceSummaryCounts",
                  confidenceSpread(result.findings),
                )}
              </span>
            )}
          </ScoreHint>
        }
      />,
    );
  }
  // A clean scan already says how many checks ran, in the verdict's body.
  if (total > 0 && result.checksRun !== undefined && result.checksRun > 0) {
    readings.push(
      <Reading
        key="checks"
        label={t("checksRun")}
        icon={ListChecks}
        iconClass="text-primary"
        value={fmt.number(result.checksRun) ?? ""}
      />,
    );
  }
  if (!hideDuration) {
    readings.push(
      <Reading
        key="duration"
        label={t("duration")}
        icon={Timer}
        iconClass="text-muted-foreground"
        value={
          fmt.number(result.duration / 1000, {
            style: "unit",
            unit: "second",
            unitDisplay: "narrow",
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          }) ?? ""
        }
      />,
    );
  }
  if (result.scanners) {
    readings.push(
      <Reading
        key="scope"
        label={t("scope")}
        icon={Filter}
        iconClass="text-muted-foreground"
        value={t("scopeCount", { count: result.scanners.length })}
      />,
    );
  }
  if (scannedAgo) {
    readings.push(
      <Reading
        key="scanned"
        label={t("scanned")}
        icon={Clock}
        iconClass="text-muted-foreground"
        value={
          <span title={fmt.dateTime(result.scannedAt) ?? undefined}>
            {scannedAgo}
          </span>
        }
      />,
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
          <button
            type="button"
            onClick={() => copy(result.url)}
            className="group flex min-w-0 items-center gap-2 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("copyUrl")}
          >
            <span className="truncate font-mono text-sm text-foreground group-hover:text-primary transition-colors">
              {shortUrl(result.url)}
            </span>
            {copied ? (
              <Check
                aria-hidden
                className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--success))]"
              />
            ) : (
              <Copy
                aria-hidden
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            )}
          </button>
          <CopiedAnnouncement copied={copied} noun="scanned URL" />
          <span className="shrink-0 text-xs text-muted-foreground">
            {scannedAgo}
          </span>
        </div>
      )}

      {/* One card. Top: the grade, what it means and what to fix first on the
          left, the findings count with its severity bar and legend on the
          right. Bottom: one row of readings between hairlines. The panel is
          neutral; the grade tile carries the verdict's colour, so the answer
          is still the one coloured thing before anything is read. */}
      <section
        {...tourAnchor("scanVerdict")}
        aria-label={t("verdict")}
        data-skeleton-section="verdict"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid gap-5 p-4 sm:px-[22px] sm:py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:gap-8">
          <div className="flex min-w-0 items-start gap-4">
            <GradeTile grade={result.siteGrade} verdict={verdict} />
            <div className="flex min-w-0 flex-col gap-1">
              <h2
                className={cn(
                  "text-balance text-base font-semibold leading-snug tracking-tight sm:text-lg",
                  verdict.text,
                )}
              >
                {t(verdict.headline)}
              </h2>
              <p className="max-w-prose text-[13.5px] leading-relaxed text-muted-foreground sm:text-sm">
                {t(result.limited ? "limitedVerdictDetail" : verdict.detail)}
              </p>
              {total === 0 &&
                !result.limited &&
                result.checksRun !== undefined &&
                result.checksRun > 0 && (
                  <p className="text-[13.5px] leading-relaxed text-muted-foreground sm:text-sm">
                    {t.rich("checksRanCount", {
                      count: result.checksRun,
                      n: (chunks) => (
                        <span className="font-semibold tabular-nums text-[hsl(var(--success))]">
                          {chunks}
                        </span>
                      ),
                    })}{" "}
                    {t("noneFired")}
                  </p>
                )}
              {fixFirst && (
                <p
                  data-fix-first
                  className="text-[13.5px] font-medium leading-relaxed text-foreground sm:text-sm"
                >
                  {fixFirst}
                </p>
              )}
              <GradeNextStep result={result} />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            <p data-findings-count className="m-0 leading-none">
              {t.rich("findingsHeading", {
                count: total,
                n: (chunks) => (
                  <span className="text-3xl font-semibold tabular-nums text-foreground">
                    {chunks}
                  </span>
                ),
                w: (chunks) => (
                  <span className="text-sm text-muted-foreground">
                    {chunks}
                  </span>
                ),
              })}
            </p>
            <SeverityStrip
              {...tourAnchor("scanSeverity")}
              counts={counts}
              infoInBar
              hint={<ScoreHint hint="severityStrip" align="end" />}
              filter={
                filterFindings
                  ? {
                      active: parseSeverityFilter(sevParam),
                      onPress: (severity) =>
                        setQueryParam(
                          SEVERITY_FILTER_PARAM,
                          serializeSeverityFilter(
                            pressSeverity(
                              parseSeverityFilter(sevParam),
                              severity,
                            ),
                          ),
                          { replace: true },
                        ),
                    }
                  : undefined
              }
            />
          </div>
        </div>

        {readings.length > 0 && (
          <div
            {...tourAnchor("scanReadouts")}
            className="overflow-hidden border-t border-border/50"
          >
            <div
              style={readingColumns(readings.length)}
              className={cn(
                "-ml-px -mt-px grid grid-cols-2 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-[repeat(var(--sm-cols),minmax(0,1fr))] lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))]",
                // Seven readings are 3+3+1 at the middle width: the odd one spans.
                readings.length > 6 &&
                  "sm:max-lg:[&>:last-child:nth-child(3n+1)]:col-span-3",
              )}
            >
              {readings}
            </div>
          </div>
        )}
        {diff && (
          <div className="border-t border-border/50 px-4 py-3 sm:px-[22px]">
            <ScanDiffLine diff={diff} compareScanId={compareScanId} />
          </div>
        )}
      </section>

      {/* A scan that found things AND did not finish is still a partial scan.
          It names the missing areas (the same names as the empty state in
          scan-result-detail, from the same map) because the reader with a
          partial result and something in it was the one reader never told which
          area was missing. */}
      {incomplete && total > 0 && (
        <InlineAlert tone="warning" live="polite">
          {t("incompleteWarning", { areas: incompleteAreas.join(", ") })}
        </InlineAlert>
      )}

      {/* The AI's read of the scan, marked as such: the one brand-blue EDGE on
          the page, so it is never mistaken for something the deterministic
          engine measured. Deliberately not tinted: text-primary on a
          bg-primary/5 panel measures 4.41:1 in light mode, under AA for a 12px
          label. On bg-card the same label is 5.15:1. */}
      {aiSummary && (
        <div className="rounded-xl border border-primary/25 bg-card px-4 py-3.5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold tracking-tight text-primary">
              <Sparkles aria-hidden className="h-3.5 w-3.5" />
              {t("aiSummary")}
            </h3>
            {isLoggedIn && (
              <button
                type="button"
                onClick={() =>
                  askAiChatAbout(buildAskPrompt(result, aiSummary))
                }
                className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                <MessageCircle aria-hidden className="h-3.5 w-3.5" />
                {t("askAboutThis")}
              </button>
            )}
          </div>
          <p className="text-sm leading-relaxed text-foreground/90">
            {aiSummary}
          </p>
        </div>
      )}
    </div>
  );
}
