"use client";

import { useId, useState } from "react";
import { FIELD_LIMITS, MAX_FIX_STEPS } from "@/lib/check-research/limits";
import { EditDialog } from "@/components/shared/edit-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { rangesInWords, SEVERITIES, SEVERITY_WORD } from "./format";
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
export function editProblem(fields: EditFields): string | null {
  if (!fields.title) return "The title cannot be empty.";
  if (fields.title.length > LIMITS.title)
    return `The title is over ${LIMITS.title} characters.`;
  if (!fields.description) return "The description cannot be empty.";
  if (fields.description.length > LIMITS.description)
    return `The description is over ${LIMITS.description} characters.`;
  if (!fields.riskImpact) return "The risk cannot be empty.";
  if (fields.riskImpact.length > LIMITS.riskImpact)
    return `The risk is over ${LIMITS.riskImpact} characters.`;
  if (!fields.explanation) return "The explanation cannot be empty.";
  if (fields.explanation.length > LIMITS.explanation)
    return `The explanation is over ${LIMITS.explanation} characters.`;
  if (fields.fixSteps.length === 0) return "Add at least one fix step.";
  if (fields.fixSteps.length > LIMITS.fixSteps)
    return `At most ${LIMITS.fixSteps} fix steps.`;
  if (fields.fixSteps.some((s) => s.length > LIMITS.fixStep))
    return `A fix step is over ${LIMITS.fixStep} characters.`;
  if (fields.references.length > LIMITS.references)
    return `At most ${LIMITS.references} references.`;
  if (
    fields.references.some(
      (r) => !r.startsWith("https://") || r.length > LIMITS.reference,
    )
  ) {
    return "References are https links of at most 500 characters.";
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
  const problem = dirty ? editProblem(fields) : null;

  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Edit check"
      description="Editing runs the gate again. The check cannot be enabled until it passes for this version."
      size="lg"
      dirty={dirty}
      canSave={dirty && problem === null}
      saveLabel="Save and re-run the gate"
      onSave={() => onSave(fields)}
    >
      <div className="space-y-4">
        <div className="space-y-2 rounded-lg border border-border/50 bg-card/50 p-3">
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">Product</dt>
            <dd className="break-words">{check.product}</dd>
            <dt className="text-muted-foreground">CVEs</dt>
            <dd className="break-words">{check.cveIds.join(", ")}</dd>
            <dt className="text-muted-foreground">Affected versions</dt>
            <dd className="break-words">{rangesInWords(d.ranges)}</dd>
          </dl>
          <p className="text-xs text-muted-foreground">
            These are read-only. A range always comes from advisory data: to
            change one, reject this draft and draft it again from the advisory.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input
            id={`${id}-title`}
            value={draft.title}
            maxLength={LIMITS.title}
            onChange={(e) => set("title", e.target.value)}
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-severity`}>Severity</Label>
          <select
            id={`${id}-severity`}
            value={draft.severity}
            onChange={(e) => set("severity", e.target.value as Severity)}
            className="h-10 w-full rounded-md border border-border bg-background px-2 text-base md:text-sm"
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_WORD[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Textarea
            id={`${id}-description`}
            value={draft.description}
            rows={3}
            onChange={(e) => set("description", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-risk`}>Risk</Label>
          <Textarea
            id={`${id}-risk`}
            value={draft.riskImpact}
            rows={3}
            onChange={(e) => set("riskImpact", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-explanation`}>Explanation</Label>
          <Textarea
            id={`${id}-explanation`}
            value={draft.explanation}
            rows={4}
            onChange={(e) => set("explanation", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-fix`}>Fix steps, one per line</Label>
          <Textarea
            id={`${id}-fix`}
            value={draft.fixSteps}
            rows={4}
            onChange={(e) => set("fixSteps", e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-refs`}>
            References, one https link per line
          </Label>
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
