"use client";

import { useTranslations } from "next-intl";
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
import { useFormatters } from "@/lib/i18n/hooks";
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

/** What a person should know about a check, each kind in its own alert. */
function Notices({ check }: { check: CheckView }) {
  const t = useTranslations("adminContent.research");
  if (check.status === "superseded") {
    return (
      <InlineAlert tone="info" live="off">
        {supersededText(check, t)}
      </InlineAlert>
    );
  }
  if (check.status === "needs_review") {
    return (
      <InlineAlert tone="warning" title={t("row.needsReview")} live="off">
        {check.notice ?? t("row.notCarried")}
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
  const t = useTranslations("adminContent.research");
  const fmt = useFormatters();
  const [open, setOpen] = useState(false);
  const d = check.definition;
  const gate = gateSummary(check.gate, check.gateCurrent, t);
  const proposalWord =
    check.proposal === "new" ? null : t(`proposal.${check.proposal}`);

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
                {check.targetCheckId
                  ? t("row.proposalTarget", {
                      kind: proposalWord,
                      target: check.targetCheckId,
                    })
                  : proposalWord}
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
            {check.product}: {rangesInWords(d.ranges, t)}
          </p>
          {check.gate && !check.gate.passed && gate.lines.length > 0 && (
            <p className="break-words text-xs text-destructive">
              {gate.lines.length > 1
                ? t("row.moreRefusals", {
                    reason: gate.lines[0],
                    count: gate.lines.length - 1,
                  })
                : gate.lines[0]}
            </p>
          )}
          {check.aiReview && (
            <p className="break-words text-xs text-foreground">
              {t.rich(
                check.aiReview.decision === "turn_on"
                  ? "row.aiTurnOn"
                  : "row.aiLeft",
                {
                  reason: check.aiReview.reason,
                  muted: (chunks) => (
                    <span className="text-muted-foreground">{chunks}</span>
                  ),
                },
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("row.created", {
              date: fmt.dateTime(check.createdAt) ?? "",
            })}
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
            {t("row.review")}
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
  const t = useTranslations("adminContent.research");
  const { confirm, confirmDialog } = useConfirm();
  // What lib/check-research/ai-review.ts will take: the rest needs a person.
  const reviewable = checks.filter(
    (c) => c.proposal === "new" && c.gateCurrent,
  ).length;
  const askAi = () =>
    confirm({
      title: t("drafts.askTitle", { count: reviewable }),
      description: t("drafts.askBody"),
      confirmLabel: t("drafts.askConfirm"),
      onConfirm: onReview,
    });
  return (
    <section
      data-skeleton-section="drafts"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={ClipboardCheck}
        title={t("drafts.title")}
        subtitle={
          checks.length > 0
            ? t("drafts.waiting", { count: checks.length })
            : t("drafts.nothing")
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
              {reviewing ? t("drafts.reviewing") : t("drafts.ask")}
            </Button>
          ) : undefined
        }
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={t("drafts.emptyTitle")}
          description={t("drafts.emptyBody")}
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
      {confirmDialog}
    </section>
  );
}

export function InstanceChecksSection({ checks, onChanged }: SectionProps) {
  const t = useTranslations("adminContent.research");
  return (
    <section
      data-skeleton-section="checks"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={FlaskConical}
        title={t("instance.title")}
        subtitle={t("instance.subtitle")}
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title={t("instance.emptyTitle")}
          description={t("instance.emptyBody")}
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
    </section>
  );
}

export function ProposalsSection({ checks, onChanged }: SectionProps) {
  const t = useTranslations("adminContent.research");
  return (
    <section
      data-skeleton-section="proposals"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={GitPullRequest}
        title={t("proposals.title")}
        subtitle={t("proposals.subtitle")}
      />
      {checks.length === 0 ? (
        <EmptyState
          icon={GitPullRequest}
          title={t("proposals.emptyTitle")}
          description={t("proposals.emptyBody")}
        />
      ) : (
        <CheckList checks={checks} onChanged={onChanged} />
      )}
    </section>
  );
}
