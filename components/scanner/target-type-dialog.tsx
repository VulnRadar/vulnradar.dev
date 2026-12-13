"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EditDialog, KEEP_OPEN } from "@/components/shared/edit-dialog";
import { API, ROUTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import {
  TARGET_TYPES,
  readTargetTypeChange,
  type TargetType,
  type TargetTypeChange,
} from "./target-type";
import { useTargetTypeName } from "./use-target-type-name";

export interface TargetTypeDialogProps {
  scanId: string | number;
  /** The scanned URL, so "Scan again" can put it back in the scan form. */
  url?: string;
  /** The type the scan has now, or null when it was never classified. */
  current: TargetType | null;
  /** What the classifier answered, marked in the list. */
  detected: TargetType | null;
  onOpenChange: (open: boolean) => void;
  onChanged?: (change: TargetTypeChange) => void;
}

/**
 * Change what kind of target a finished scan was. The grade is worked out
 * again server-side from the findings it already has, so nothing is scanned.
 * Categories the old type skipped never ran though, so when there are any the
 * dialog stays open after the save and says so, with a way to scan again.
 */
export function TargetTypeDialog({
  scanId,
  url,
  current,
  detected,
  onOpenChange,
  onChanged,
}: TargetTypeDialogProps) {
  const t = useTranslations("result");
  const name = useTargetTypeName();
  const router = useRouter();
  const saved = current ?? detected ?? "website";
  const [draft, setDraft] = useState<TargetType>(saved);
  const [done, setDone] = useState<TargetTypeChange | null>(null);

  async function save() {
    let res: Response;
    try {
      res = await fetch(API.HISTORY_TARGET_TYPE(scanId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetType: draft }),
      });
    } catch {
      return t("targetTypeSaveUnreachable");
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message = (body as { error?: unknown } | null)?.error;
      return typeof message === "string" && message.trim()
        ? message
        : t("targetTypeSaveFailed");
    }
    const change = readTargetTypeChange(body, draft);
    onChanged?.(change);
    if (change.skippedCategories.length === 0) return;
    setDone(change);
    return KEEP_OPEN;
  }

  function scanAgain(type: TargetType) {
    // Only fills the form in: the person presses Scan. A one-time grant would
    // start it by itself, but the grant carries no target type yet.
    const params = new URLSearchParams({ type });
    if (url) params.set("scan", url);
    router.push(`${ROUTES.DASHBOARD}?${params.toString()}`);
  }

  return (
    <EditDialog
      open
      onOpenChange={onOpenChange}
      title={t("targetTypeDialogTitle")}
      description={t("targetTypeDialogBody")}
      saveLabel={t("targetTypeSave")}
      savingLabel={t("targetTypeSaving")}
      cancelLabel={done ? t("targetTypeClose") : undefined}
      dirty={!done && draft !== saved}
      canSave={!done && draft !== current}
      onSave={save}
    >
      {done ? (
        <div className="space-y-3 text-sm" data-target-type-saved>
          <p className="font-medium text-foreground">
            {t("targetTypeSaved", { type: name(done.type) })}
          </p>
          <p className="text-muted-foreground">
            {t("targetTypeSkippedNote", {
              count: done.skippedCategories.length,
              names: done.skippedCategories.join(", "),
              type: name(done.type),
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => scanAgain(done.type)}
          >
            {t("targetTypeScanAgain", { type: name(done.type) })}
          </Button>
        </div>
      ) : (
        <fieldset className="m-0 min-w-0 space-y-1.5 border-0 p-0">
          <legend className="sr-only">{t("targetTypeHeading")}</legend>
          {TARGET_TYPES.map((type) => (
            <label
              key={type}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border px-3 text-sm transition-colors hover:bg-muted/40 sm:min-h-9",
                "has-[:checked]:border-foreground/35 has-[:checked]:bg-muted/50",
              )}
            >
              <input
                type="radio"
                name="target-type"
                value={type}
                checked={draft === type}
                onChange={() => setDraft(type)}
                className={cn("h-4 w-4 accent-primary", focus.ring)}
              />
              <span className="min-w-0 flex-1 text-foreground">
                {name(type)}
              </span>
              {detected === type && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t("targetTypeDetected")}
                </span>
              )}
            </label>
          ))}
        </fieldset>
      )}
    </EditDialog>
  );
}
