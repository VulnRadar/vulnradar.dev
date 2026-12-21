"use client";

import Link from "next/link";
import { Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { ROUTES } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  MIN_CHECKED_ITEMS,
  type ApiQualityGrade,
} from "@/lib/scanner/api-quality/grade";
import { API_QUALITY_DOCS_ANCHOR, type ApiQualityReport } from "./api-quality";

const DOCS_HREF = `${ROUTES.DOCS}/results#${API_QUALITY_DOCS_ANCHOR}`;

/** The same tiers as the security grade's letters, so a B reads as a B on both. */
function gradeClass(grade: ApiQualityGrade): string {
  if (grade === "A") return "text-[hsl(var(--success))]";
  if (grade === "B") return "text-primary";
  if (grade === "C") return "text-[hsl(var(--severity-medium))]";
  return "text-destructive";
}

/** In the panel for pointer and touch; the keyboard's copy sits beside the (i). */
function PanelDocsLink() {
  const t = useTranslations("result");
  return (
    <Link
      href={DOCS_HREF}
      className="mt-2 inline-block rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      {t("apiQualityDocsLink")}
    </Link>
  );
}

function ApiGradeHint() {
  const t = useTranslations("result");
  return (
    <>
      <InfoHint label={t("apiQualityHintLabel")} size="lg" align="start">
        <span className="block font-semibold text-foreground">
          {t("apiQualityHeading")}
        </span>
        <span className="mt-1.5 block">{t("apiQualityHintMeasures")}</span>
        <span className="mt-1.5 block">{t("apiQualityHintScale")}</span>
        <span className="mt-1.5 block">
          {t("apiQualityHintHow", { min: MIN_CHECKED_ITEMS })}
        </span>
        <span className="mt-1.5 block">{t("apiQualityHintNever")}</span>
        <PanelDocsLink />
      </InfoHint>
      {/* The panel above is not focusable, so a keyboard reader gets its
          docs link here, drawn only while it has focus. */}
      <Link
        href={DOCS_HREF}
        className="sr-only rounded-sm focus-visible:not-sr-only focus-visible:ml-1.5 focus-visible:whitespace-nowrap focus-visible:text-xs focus-visible:font-medium focus-visible:text-primary focus-visible:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("apiQualityDocsLink")}
      </Link>
    </>
  );
}

/**
 * The API's own grade, beside the security grade and never part of it: its
 * own section, its own heading, its own letter, and a line that says so. The
 * security grade is the one on badges, shares, the benchmark and the CI gate;
 * this one only describes how well the API is built, so nothing here shares an
 * element, a number or a tint with the verdict above it.
 */
export function ApiQualityGrade({
  report,
  onSeeChecks,
  className,
}: {
  report: ApiQualityReport;
  /** Opens the panel of items. Left out where the panel is not on the page. */
  onSeeChecks?: () => void;
  className?: string;
}) {
  const t = useTranslations("result");
  const { grade } = report;
  return (
    <section
      data-api-quality-grade
      aria-label={t("apiQualityHeading")}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card px-4 py-3",
        className,
      )}
    >
      <span
        data-api-grade-tile
        className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-xl font-bold leading-none"
      >
        {grade ? (
          <>
            <span aria-hidden className={gradeClass(grade)}>
              {grade}
            </span>
            <span className="sr-only">{t("apiQualityGradeSr", { grade })}</span>
          </>
        ) : (
          <>
            <Minus aria-hidden className="size-5 text-muted-foreground" />
            <span className="sr-only">{t("apiQualityNotGraded")}</span>
          </>
        )}
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex items-center gap-1">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("apiQualityHeading")}
          </h2>
          <ApiGradeHint />
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("apiQualitySeparate")}
        </p>
        {!grade && (
          <p data-api-not-graded className="mt-1 text-sm leading-relaxed">
            <span className="font-medium text-foreground">
              {t("apiQualityNotGraded")}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t("apiQualityNotGradedDetail", {
                checked: report.checked,
                total: report.items.length,
                min: MIN_CHECKED_ITEMS,
              })}
            </span>
          </p>
        )}
      </div>
      {onSeeChecks && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={onSeeChecks}
        >
          {t("apiQualitySeeChecks", { count: report.items.length })}
        </Button>
      )}
    </section>
  );
}
