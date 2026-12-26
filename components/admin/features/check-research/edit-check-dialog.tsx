"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FIELD_LIMITS, MAX_FIX_STEPS } from "@/lib/check-research/limits";
import { EditDialog } from "@/components/shared/edit-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { english, rangesInWords, SEVERITIES } from "./format";
import type { CheckView, EditFields, Severity } from "./types";

const LIMITS = {
  ...FIELD_LIMITS,
  fixSteps: MAX_FIX_STEPS,
  references: 8,
  reference: 500,
} as const;

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

export function editedFields(draft: {
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string;
  severity: Severity;
  references: string;
}): EditFields {
  return {
    title: draft.title.trim(),
    description: draft.description.trim(),
    riskImpact: draft.riskImpact.trim(),
    explanation: draft.explanation.trim(),
    fixSteps: lines(draft.fixSteps),
    severity: draft.severity,
    references: lines(draft.references),
  };
}

/** Why Save is closed, or null when the fields fit what a definition takes. */
export function editProblem(fields: EditFields, t = english): string | null {
  if (!fields.title) return t("edit.titleEmpty");
  if (fields.title.length > LIMITS.title)
    return t("edit.titleLong", { max: LIMITS.title });
  if (!fields.description) return t("edit.descriptionEmpty");
  if (fields.description.length > LIMITS.description)
    return t("edit.descriptionLong", { max: LIMITS.description });
  if (!fields.riskImpact) return t("edit.riskEmpty");
  if (fields.riskImpact.length > LIMITS.riskImpact)
    return t("edit.riskLong", { max: LIMITS.riskImpact });
  if (!fields.explanation) return t("edit.explanationEmpty");
  if (fields.explanation.length > LIMITS.explanation)
    return t("edit.explanationLong", { max: LIMITS.explanation });
  if (fields.fixSteps.length === 0) return t("edit.noSteps");
  if (fields.fixSteps.length > LIMITS.fixSteps)
    return t("edit.tooManySteps", { max: LIMITS.fixSteps });
  if (fields.fixSteps.some((s) => s.length > LIMITS.fixStep))
    return t("edit.stepLong", { max: LIMITS.fixStep });
  if (fields.references.length > LIMITS.references)
    return t("edit.tooManyReferences", { max: LIMITS.references });
  if (
    fields.references.some(
      (r) => !r.startsWith("https://") || r.length > LIMITS.reference,
    )
  ) {
    return t("edit.badReference", { max: LIMITS.reference });
  }
  return null;
}

function same(a: EditFields, b: EditFields): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Edit the prose and the severity of a draft or a check. The product, the
 * CVEs and the ranges are shown and cannot be changed: a range always comes
 * from advisory data, so a wrong one is fixed by rejecting the draft and
 * drafting again from the advisory.
 */
export function EditCheckDialog({
  check,
  onClose,
  onSave,
}: {
  check: CheckView;
  onClose: () => void;
  onSave: (fields: EditFields) => Promise<void>;
}) {
  const t = useTranslations("adminContent.research");
  const d = check.definition;
  const id = useId();
  const [draft, setDraft] = useState({
    title: d.title,
    description: d.description,
    riskImpact: d.riskImpact,
    explanation: d.explanation,
    fixSteps: d.fixSteps.join("\n"),
    severity: d.severity,
    references: d.references.join("\n"),
  });
  const set = <K extends keyof typeof draft>(
    key: K,
    value: (typeof draft)[K],
  ) => setDraft((prev) => ({ ...prev, [key]: value }));

  const fields = editedFields(draft);
  const original = editedFields({
    title: d.title,
    description: d.description,
    riskImpact: d.riskImpact,
    explanation: d.explanation,
    fixSteps: d.fixSteps.join("\n"),
    severity: d.severity,
    references: d.references.join("\n"),
  });
  const dirty = !same(fields, original);
  const problem = dirty ? editProblem(fields, t) : null;

  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("edit.title")}
      description={t("edit.description")}
      size="lg"
      dirty={dirty}
      canSave={dirty && problem === null}
      saveLabel={t("edit.save")}
      onSave={() => onSave(fields)}
    >
      <div className="space-y-4">
        <div className="space-y-2 rounded-lg border border-border/50 bg-card/50 p-3">
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">{t("detail.product")}</dt>
            <dd className="break-words">{check.product}</dd>
            <dt className="text-muted-foreground">{t("detail.cves")}</dt>
            <dd className="break-words">{check.cveIds.join(", ")}</dd>
            <dt className="text-muted-foreground">{t("field.ranges")}</dt>
            <dd className="break-words">{rangesInWords(d.ranges, t)}</dd>
          </dl>
          <p className="text-xs text-muted-foreground">{t("edit.readOnly")}</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`}>{t("field.title")}</Label>
          <Input
            id={`${id}-title`}
            value={draft.title}
            maxLength={LIMITS.title}
            onChange={(e) => set("title", e.target.value)}
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-severity`}>{t("field.severity")}</Label>
          <select
            id={`${id}-severity`}
            value={draft.severity}
            onChange={(e) => set("severity", e.target.value as Severity)}
            className="h-10 w-full rounded-md border border-border bg-background px-2 text-base md:text-sm"
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {t(`severity.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-description`}>{t("field.description")}</Label>
          <Textarea
            id={`${id}-description`}
            value={draft.description}
            rows={3}
            onChange={(e) => set("description", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-risk`}>{t("field.riskImpact")}</Label>
          <Textarea
            id={`${id}-risk`}
            value={draft.riskImpact}
            rows={3}
            onChange={(e) => set("riskImpact", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-explanation`}>{t("field.explanation")}</Label>
          <Textarea
            id={`${id}-explanation`}
            value={draft.explanation}
            rows={4}
            onChange={(e) => set("explanation", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-fix`}>{t("edit.fixStepsLabel")}</Label>
          <Textarea
            id={`${id}-fix`}
            value={draft.fixSteps}
            rows={4}
            onChange={(e) => set("fixSteps", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-refs`}>{t("edit.referencesLabel")}</Label>
          <Textarea
            id={`${id}-refs`}
            value={draft.references}
            rows={3}
            onChange={(e) => set("references", e.target.value)}
          />
        </div>
        {problem && (
          <p role="status" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </div>
    </EditDialog>
  );
}
