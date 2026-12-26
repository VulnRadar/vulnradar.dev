"use client";

import { useState } from "react";
import {
  ClipboardCheck,
  FlaskConical,
  GitPullRequest,
  Loader2,
  Sparkles,
} from "lucide-react";
import { AdminPanelHeader, EmptyState } from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { CheckActions } from "./check-actions";
import { CheckDetailDialog } from "./check-detail-dialog";
import { gateSummary, rangesInWords, supersededText } from "./format";
import {
  GateChip,
  GateHint,
  KevChip,
  SeverityChip,
  SeverityHint,
  StatusChip,
} from "./parts";
import type { CheckView } from "./types";

const PROPOSAL_WORD: Record<CheckView["proposal"], string | null> = {
  new: null,
  update: "Update to an existing check",
  retire: "Retires an existing check",
  upstream: "For a built-in check",
};

/** What a person should know about a check, each kind in its own alert. */
function Notices({ check }: { check: CheckView }) {
  if (check.status === "superseded") {
    return (
      <InlineAlert tone="info" live="off">
        {supersededText(check)}
      </InlineAlert>
    );
  }
  if (check.status === "needs_review") {
    return (
      <InlineAlert tone="warning" title="Needs review" live="off">
        {check.notice ?? "The last release could not carry this check over."}
      </InlineAlert>
    );
  }
  if (check.status === "draft" && check.notice) {
    return (
      <InlineAlert tone="info" live="off">
        {check.notice}
      </InlineAlert>
    );
  }
  return null;
}

function CheckRow({
  check,
  onChanged,
}: {
  check: CheckView;
  onChanged: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const d = check.definition;
  const gate = gateSummary(check.gate, check.gateCurrent);
  const proposalWord = PROPOSAL_WORD[check.proposal];

  return (
    <li className="space-y-3 px-4 py-4 sm:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={check.status} />
            <SeverityChip severity={d.severity} />
            {d.kev && <KevChip />}
            <GateChip check={check} />
            {proposalWord && (
              <span className="text-xs text-muted-foreground">
                {proposalWord}
                {check.targetCheckId ? `: ${check.targetCheckId}` : ""}
              </span>
            )}
          </div>
          <p className="break-words text-sm font-medium text-foreground">
            {d.title}
          </p>
          <p className="break-words text-xs text-muted-foreground">
            {check.cveIds.join(", ")}
          </p>
          <p className="break-words text-xs text-muted-foreground">
            {check.product}: {rangesInWords(d.ranges)}
          </p>
          {check.gate && !check.gate.passed && gate.lines.length > 0 && (
            <p className="break-words text-xs text-destructive">
              {gate.lines[0]}
              {gate.lines.length > 1
                ? ` and ${pluralize(gate.lines.length - 1, "more refusal")}`
                : ""}
            </p>
          )}
          {check.aiReview && (
            <p className="break-words text-xs text-foreground">
              {check.aiReview.decision === "turn_on"
                ? "AI review chose to turn this on: "
                : "AI review left this for you: "}
              <span className="text-muted-foreground">
                {check.aiReview.reason}
              </span>
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Created {formatDateTime(check.createdAt)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 px-3"
            onClick={() => setOpen(true)}
          >
            Review
          </Button>
          <CheckActions check={check} onChanged={onChanged} />
        </div>
      </div>
      <Notices check={check} />
      {open && (
        <CheckDetailDialog check={check} onClose={() => setOpen(false)} />
      )}
    </li>
  );
}

function CheckList({
  checks,
  onChanged,
}: {
  checks: CheckView[];
  onChanged: () => void | Promise<void>;
}) {
  return (
    <ul className="divide-y divide-border/50">
      {checks.map((check) => (
        <CheckRow key={check.id} check={check} onChanged={onChanged} />
      ))}
    </ul>
  );
}

interface SectionProps {
  checks: CheckView[];
  onChanged: () => void | Promise<void>;
}

interface DraftsProps extends SectionProps {
  /** False without an AI provider: there is nobody to ask. */
  canAskAi: boolean;
  /** A research run or a review holds the lock. */
  busy: boolean;
  reviewing: boolean;
  /** Starts the review. Throws the refusal into the dialog that asked. */
  onReview: () => Promise<void>;
}

/** Drafts first: they wait on a decision. */
export function DraftsSection({
  checks,
  onChanged,
  canAskAi,
  busy,
  reviewing,
  onReview,
}: DraftsProps) {
  const { confirm, confirmDialog } = useConfirm();
  // What lib/check-research/ai-review.ts will take: the rest needs a person.
  const reviewable = checks.filter(
    (c) => c.proposal === "new" && c.gateCurrent,
  ).length;
  const askAi = () =>
    confirm({
      title: `Ask AI to review ${pluralize(reviewable, "draft")}?`,
      description:
        "The drafts it is sure about are approved and start running in every scan on this server. The rest stay here with its reason. It never edits, rejects or deletes a draft, and you can turn any check off again.",
      confirmLabel: "Review and turn on",
      onConfirm: onReview,
    });
  return (
    <section
      data-skeleton-section="drafts"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={ClipboardCheck}
        title="Drafts to review"
        subtitle={
          checks.length > 0
            ? `${pluralize(checks.length, "draft")} waiting for a decision.`
            : "Nothing is waiting for a decision."
        }
        hint={
          <>
            <SeverityHint />
            <GateHint />
          </>
        }
        actions={
          canAskAi && (reviewable > 0 || reviewing) ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 gap-2 px-3"
              onClick={askAi}
              disabled={busy}
            >
              {reviewing ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles aria-hidden="true" className="h-4 w-4" />
              )}
              {reviewing ? "Reviewing" : "Ask AI to review"}
            </Button>
          ) : undefined
        }
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No drafts to review"
          description="A run drafts a check for each advisory it can prove a version range for. They land here."
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
      {confirmDialog}
    </section>
  );
}

export function InstanceChecksSection({ checks, onChanged }: SectionProps) {
  return (
    <section
      data-skeleton-section="checks"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={FlaskConical}
        title="Instance checks"
        subtitle="Checks added by this server's admins. Only enabled ones run."
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No instance checks yet"
          description="Approve a draft and enable it, and it runs in every scan on this server."
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
    </section>
  );
}

export function ProposalsSection({ checks, onChanged }: SectionProps) {
  return (
    <section
      data-skeleton-section="proposals"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={GitPullRequest}
        title="Proposals for built-in checks"
        subtitle="A built-in check cannot change from here. These are changes worth sending to VulnRadar."
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={GitPullRequest}
          title="No proposals"
          description="When a new advisory changes what a built-in check should say, it is listed here."
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
    </section>
  );
}
