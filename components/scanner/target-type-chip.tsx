"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { ROUTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import type { ResultTarget, TargetTypeChange } from "./target-type";
import { useTargetTypeName } from "./use-target-type-name";
import { TargetTypeDialog } from "./target-type-dialog";

export interface TargetTypeChipProps {
  target: ResultTarget;
  /** The scan's id. Only a viewer who may edit the scan gets one, and only
   *  then is "Change type" offered: a shared or public view is read-only. */
  scanId?: string | number;
  url?: string;
  /** Called once the new type is saved, so the page can load the new grade. */
  onChanged?: (change: TargetTypeChange) => void;
  className?: string;
}

/**
 * The scan's target type as a result header shows it: the type in words, how
 * sure the classifier was when it was not sure, whether the person chose it,
 * and the evidence behind an (i). The evidence lines come from the scanned
 * host's own responses, so they go in as text, never markup.
 */
export function TargetTypeChip({
  target,
  scanId,
  url,
  onChanged,
  className,
}: TargetTypeChipProps) {
  const t = useTranslations("result");
  const name = useTargetTypeName();
  const [changing, setChanging] = useState(false);

  const typeName = name(target.type);
  const sure = target.setByUser || target.confidence === "high";
  const label = sure
    ? typeName
    : t("targetTypeWithConfidence", {
        type: typeName,
        level:
          target.confidence === "medium"
            ? t("targetTypeConfidenceMedium")
            : t("targetTypeConfidenceLow"),
      });

  return (
    <div
      data-target-type
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-5",
        className,
      )}
    >
      <span className="text-muted-foreground">{t("targetTypeHeading")}</span>
      <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground">
        {label}
      </span>
      {target.setByUser && (
        <span className="text-xs text-muted-foreground">
          {/* A shared or public view is somebody else reading it. */}
          {scanId !== undefined
            ? t("targetTypeYouSet")
            : t("targetTypeChosenByScanner")}
        </span>
      )}
      <InfoHint label={t("targetTypeHintLabel")} size="lg">
        <p>{t("targetTypeHintBody")}</p>
        {target.evidence.length > 0 && (
          <>
            <p className="mt-2 font-medium text-foreground">
              {t("targetTypeEvidenceHeading")}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {target.evidence.map((line, i) => (
                <li key={`${i}:${line}`}>{line}</li>
              ))}
            </ul>
          </>
        )}
      </InfoHint>
      <Link
        href={`${ROUTES.DOCS}/results#target-type`}
        className={cn(
          "-my-1.5 rounded-sm py-1.5 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline",
          focus.ring,
        )}
      >
        {t("targetTypeDocsLink")}
      </Link>
      {scanId !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => setChanging(true)}
        >
          {t("targetTypeChange")}
        </Button>
      )}
      {changing && scanId !== undefined && (
        <TargetTypeDialog
          scanId={scanId}
          url={url}
          current={target.type}
          detected={target.detected}
          onOpenChange={setChanging}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
