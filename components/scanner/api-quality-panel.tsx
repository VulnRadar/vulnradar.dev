"use client";

import Link from "next/link";
import {
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import type { ActiveProbeId } from "@/lib/scanner/active-probe-catalog";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { useCheckText } from "./use-check-text";
import {
  API_QUALITY_PANEL_ID,
  needsActiveProbes,
  type ApiQualityItem,
  type ApiQualityReport,
} from "./api-quality";
import type { ApiQualityStatus } from "@/lib/scanner/api-quality/grade";

/**
 * Every state is an icon and a word. The tint helps, but a reader who cannot
 * tell green from amber from red still gets "Pass", "Warning" or "Fail".
 */
const STATE: Record<
  ApiQualityStatus,
  { icon: LucideIcon; tone: string; word: string }
> = {
  pass: {
    icon: CircleCheck,
    tone: "text-[hsl(var(--success))]",
    word: "apiQualityStatePass",
  },
  warn: {
    icon: TriangleAlert,
    tone: "text-[hsl(var(--warning))]",
    word: "apiQualityStateWarn",
  },
  fail: {
    icon: CircleX,
    tone: "text-destructive",
    word: "apiQualityStateFail",
  },
  not_checked: {
    icon: CircleDashed,
    tone: "text-muted-foreground",
    word: "apiQualityStateNotChecked",
  },
  not_applicable: {
    icon: CircleMinus,
    tone: "text-muted-foreground",
    word: "apiQualityStateNotApplicable",
  },
};

/** The probe that answers each active item, named as the scan form's active_probes. */
const PROBE_FOR_ITEM: Readonly<Record<string, ActiveProbeId>> = {
  "api-quality-methods": "api-methods",
  "api-quality-graphql-depth": "graphql-depth",
  "api-quality-graphql-introspection": "graphql",
};

const WHY_LINK = cn(
  "-my-1.5 inline-block rounded-sm py-1.5 font-medium text-primary underline-offset-2 hover:underline",
  focus.ring,
);

function Why({ item, url }: { item: ApiQualityItem; url?: string }) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  if (item.state !== "not_checked" && item.state !== "not_applicable") {
    return null;
  }
  // The reason comes from the scanner; the one a person can act on is the
  // active-probe gate, so it is worded here. Two of these probes are not rows
  // in the scan form yet, so the form is opened with the item's probe already
  // named; a domain that is not verified yet is verified first.
  const probe = PROBE_FOR_ITEM[item.id];
  if (item.state === "not_checked" && needsActiveProbes(item.reason)) {
    const query = new URLSearchParams({
      ...(url ? { url } : {}),
      ...(probe ? { active_probes: probe } : {}),
    });
    return (
      <p
        data-api-item-why
        className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
      >
        <span>{t("apiQualityNeedsProbes")}</span>
        {probe && (
          <Link
            href={`${ROUTES.DASHBOARD}?${query.toString()}`}
            className={WHY_LINK}
          >
            {t("apiQualityScanWithProbe")}
          </Link>
        )}
        <Link href={ROUTES.ATTACK_SURFACE} className={WHY_LINK}>
          {t("apiQualityVerifyDomain")}
        </Link>
      </p>
    );
  }
  return (
    <p data-api-item-why className="text-xs text-muted-foreground">
      {(item.reason && checkText(item.reason)) ||
        (item.state === "not_checked"
          ? t("apiQualityNotCheckedNoReason")
          : t("apiQualityNotApplicableNoReason"))}
    </p>
  );
}

function Fix({ item }: { item: ApiQualityItem }) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  if (item.state !== "warn" && item.state !== "fail") return null;
  if (!item.explanation && item.fixSteps.length === 0) return null;
  return (
    <details data-api-item-fix className="group mt-1">
      <summary
        className={cn(
          "-my-1 flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded-sm py-1 text-xs font-medium text-foreground [&::-webkit-details-marker]:hidden",
          focus.ring,
        )}
      >
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        {t("apiQualityHowToFix")}
      </summary>
      <div className="mt-1.5 space-y-2 border-l border-border/50 pl-3 text-xs leading-relaxed text-muted-foreground">
        {item.explanation && <p>{checkText(item.explanation)}</p>}
        {item.fixSteps.length > 0 && (
          <ol className="list-decimal space-y-1 pl-4">
            {item.fixSteps.map((step, i) => (
              <li key={`${i}:${step}`}>{checkText(step)}</li>
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

function ItemRow({ item, url }: { item: ApiQualityItem; url?: string }) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  const state = STATE[item.state];
  const Icon = state.icon;
  return (
    <li
      data-api-item={item.id}
      data-state={item.state}
      className="flex min-w-0 flex-col gap-1 px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <span
          data-api-item-state
          className={cn(
            "inline-flex min-w-24 shrink-0 items-center gap-1.5 text-xs font-medium",
            state.tone,
          )}
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          {t(state.word)}
        </span>
        <h3 className="min-w-0 text-balance text-sm font-medium text-foreground">
          {checkText(item.title)}
        </h3>
      </div>
      {item.evidence.length > 0 && (
        <ul
          data-api-item-evidence
          aria-label={t("apiQualityEvidence")}
          className="min-w-0 space-y-0.5 text-xs leading-relaxed text-muted-foreground"
        >
          {item.evidence.map((line, i) => (
            <li key={`${i}:${line}`} className="break-words">
              {checkText(line)}
            </li>
          ))}
        </ul>
      )}
      <Why item={item} url={url} />
      <Fix item={item} />
    </li>
  );
}

/**
 * The API quality report: one row per item, after the findings and never among
 * them. The evidence lines come from the scanned API's own responses, so they
 * go in as text, never markup. Nothing here counts toward the security grade,
 * the totals or the filters, and the panel says so.
 */
export function ApiQualityPanel({
  report,
  url,
  className,
}: {
  report: ApiQualityReport;
  /** The scanned address, so a not-checked item can offer a scan with its probe. */
  url?: string;
  className?: string;
}) {
  const t = useTranslations("result");
  return (
    <section
      id={API_QUALITY_PANEL_ID}
      data-api-quality-panel
      aria-labelledby={`${API_QUALITY_PANEL_ID}-title`}
      className={cn(
        "min-w-0 overflow-clip rounded-xl border border-border bg-card",
        className,
      )}
    >
      <div className="px-4 pb-3 pt-4">
        <h2
          id={`${API_QUALITY_PANEL_ID}-title`}
          className="text-base font-semibold tracking-tight text-foreground"
        >
          {t("apiQualityHeading")}
        </h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          {t("apiQualityPanelNote")}{" "}
          {t("apiQualityChecked", {
            checked: report.checked,
            total: report.items.length,
          })}
        </p>
      </div>
      <ul className="divide-y divide-border/50 border-t border-border/50">
        {report.items.map((item) => (
          <ItemRow key={item.id} item={item} url={url} />
        ))}
      </ul>
    </section>
  );
}
