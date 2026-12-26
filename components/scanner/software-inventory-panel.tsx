"use client";

import { useId, useState } from "react";
import { ChevronDown, Boxes } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import type {
  SoftwareInventoryEntry,
  SoftwareInventorySummary,
} from "@/lib/scanner/software-inventory";
import type { SoftwareCategory } from "@/lib/scanner/inventory/types";
import type { TargetType } from "@/lib/scanner/types";
import { InfoHint } from "@/components/shared/info-hint";
import { cn } from "@/lib/ui/utils";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import { TechIcon } from "./tech-icon";

interface SoftwareInventoryPanelProps {
  softwareInventory?: SoftwareInventorySummary | null;
  /** The scan's target type: an API answer has no page to fingerprint. */
  targetType?: TargetType;
}

const API_TYPES: ReadonlySet<TargetType> = new Set([
  "rest-api",
  "graphql",
  "openapi-api",
  "grpc-web",
]);

/**
 * "Software inventory" panel: the components the scan fingerprinted for this
 * host (lib/scanner/software-inventory.ts), each with its category, source,
 * and -- for a version-bearing, catalogued item -- a CVE verdict from
 * version-to-CVE correlation. Read-only and collapsible, mirroring the
 * threat-intel / port-scan panels. A version with known CVEs also raises a
 * real finding in the list above; this panel is the structured "what is this
 * host running" companion.
 *
 * Renders nothing when there is no inventory, exactly like the DNS / port /
 * threat-intel panels do when their capture was absent.
 */
export function SoftwareInventoryPanel({
  softwareInventory,
  targetType,
}: SoftwareInventoryPanelProps) {
  const t = useTranslations("result");
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);

  if (!softwareInventory || softwareInventory.items.length === 0) return null;

  const { items, itemCount, vulnerableCount } = softwareInventory;
  const headline =
    vulnerableCount > 0
      ? t("swHeadlineVulnerable", { count: vulnerableCount })
      : t("swHeadlineDetected", { count: itemCount });

  return (
    <div className="overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Boxes aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        {/* The component count is hidden below sm: with everything else
            shrink-0 and the card overflow-hidden, the header measured about
            363px against the ~343 available on a 375px phone whenever
            vulnerableCount > 0, so the headline and the chevron were clipped
            away entirely and the panel looked like it had nothing to expand.
            The count is the least load-bearing of the three and it is repeated
            inside the panel body.

            The title used to carry `truncate` as the other half of that fix,
            which traded one clipped thing for another: "Software inventory" is
            our own label, so at 320px it rendered as "Software invento...".
            The row wraps now and the title wraps with it, so the width is
            found rather than taken out of the heading. */}
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
          {t("swTitle")}
        </span>
        <span
          className={cn(
            "shrink-0 text-xs font-medium",
            vulnerableCount > 0
              ? "text-[hsl(var(--severity-high))]"
              : "text-muted-foreground",
          )}
        >
          {headline}
        </span>
        <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @xl:inline">
          {t("swComponentCount", { count: itemCount })}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>

      {expanded && (
        <div id={panelId} className="border-t border-border">
          <div className="sticky top-0 flex items-center gap-2 bg-muted/40 px-4 py-1.5 backdrop-blur-sm">
            {/* min-w-0 + truncate: a hostname is one unbreakable token, so
                without them a long host pushed the summary line beside it out
                of the card, which is overflow-hidden. Matches the same bar in
                components/scanner/dns-records-panel.tsx. */}
            <span className="min-w-0 truncate font-mono text-[11px] font-semibold uppercase tracking-wide text-primary">
              {softwareInventory.host}
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {vulnerableCount > 0
                ? t("swSummaryVulnerable", { count: vulnerableCount })
                : t("swSummaryClean")}
            </span>
            <InfoHint
              label={t("swAbout")}
              size="lg"
              align="end"
              className="ml-auto"
            >
              <span className="block">{t("swAboutBody1")}</span>
              <span className="mt-2 block">{t("swAboutBody2")}</span>
            </InfoHint>
          </div>

          <div className="divide-y divide-border/50">
            {items.map((item) => (
              <InventoryRow
                key={`${item.name}@${item.version ?? ""}`}
                item={item}
              />
            ))}
          </div>
          {/* A scan of /api/v3/openapi.json listed only Cloudflare and read as
              missing detection: an API answer has headers and no page. */}
          {targetType && API_TYPES.has(targetType) && (
            <p className="border-t border-border/50 px-4 py-2 text-[11px] text-muted-foreground">
              {t("swApiNote")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Detections the engine scored from 60 up to, but not including, 90 are shown
 * with a "likely" tag; 90 and above are shown plain. These are the engine's
 * DISPLAY_FLOOR and CERTAIN_CONFIDENCE, copied rather than imported so the
 * engine does not ride into the client bundle; the label test pins them equal.
 * Stored rows from before the engine carry no confidence and are never "likely".
 */
export const LIKELY_MIN = 60;
export const LIKELY_BELOW = 90;

export function isLikely(confidence: number | undefined): boolean {
  return (
    confidence !== undefined &&
    confidence >= LIKELY_MIN &&
    confidence < LIKELY_BELOW
  );
}

function InventoryRow({
  item,
}: {
  item: SoftwareInventoryEntry & { confidence?: number };
}) {
  const t = useTranslations("result");
  const severityLabel = useSeverityLabel();
  const vulnerable = item.cveStatus === "vulnerable" && item.cve;
  const isClean = item.cveStatus === "clean";
  const isUnchecked = item.cveStatus === "unknown";
  const sourceLine = `${item.source}${
    vulnerable && item.cve!.cveIds.length > 0
      ? `: ${item.cve!.cveIds.slice(0, 6).join(", ")}${
          item.cve!.count > item.cve!.cveIds.slice(0, 6).length ? ", ..." : ""
        } (${item.cve!.source})`
      : ""
  }`;
  return (
    <div className="flex items-start gap-2.5 px-4 py-2">
      {/* Real brand icon for the detected technology; the red CVE badge below
          carries the vulnerable signal that used to be a shield icon here.
          TechIcon isn't a LucideIcon, so it gets the bare icon-lead utility
          (see leading-icon.tsx) rather than the <LeadingIcon> wrapper, with
          the row's own text-xs alongside it since the line size can't be
          inherited from a class this component doesn't own. */}
      <span aria-hidden className="icon-lead text-xs">
        <TechIcon name={item.name} className="h-4 w-4 shrink-0" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-xs font-medium text-foreground">
            {item.name}
          </span>
          {item.version && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {item.version}
            </span>
          )}
          <span className="rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {item.category in CATEGORY_KEY
              ? t(CATEGORY_KEY[item.category])
              : item.category}
          </span>
          {isLikely(item.confidence) && (
            <span className="text-[10px] font-medium text-muted-foreground">
              {t("swLikely")}
            </span>
          )}
          {vulnerable && (
            <span
              className={cn(
                "rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium",
                SEVERITY_TONE[item.cve!.severity].surface,
                SEVERITY_TONE[item.cve!.severity].border,
                SEVERITY_TONE[item.cve!.severity].text,
              )}
            >
              {t("swCveBadge", {
                count: item.cve!.count,
                severity: severityLabel(item.cve!.severity),
              })}
            </span>
          )}
          {isClean && (
            <span className="text-[10px] font-medium text-[hsl(var(--success))]">
              {t("swNoKnownCves")}
            </span>
          )}
          {isUnchecked && (
            <span className="text-[10px] font-medium text-muted-foreground">
              {t("swNotChecked")}
            </span>
          )}
        </div>
        <p
          className="mt-0.5 truncate text-[11px] text-muted-foreground"
          title={sourceLine}
        >
          {sourceLine}
        </p>
      </div>
    </div>
  );
}

/** The `result` message holding each category's word. */
export const CATEGORY_KEY = {
  server: "swCategoryServer",
  language: "swCategoryLanguage",
  runtime: "swCategoryRuntime",
  framework: "swCategoryFramework",
  cms: "swCategoryCms",
  cdn: "swCategoryCdn",
  library: "swCategoryLibrary",
  panel: "swCategoryPanel",
  ecommerce: "swCategoryEcommerce",
  application: "swCategoryApplication",
} as const satisfies Record<SoftwareCategory, string>;
