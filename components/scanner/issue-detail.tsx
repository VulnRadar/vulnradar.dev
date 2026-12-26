"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleCheck,
  CircleSlash,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  Flag,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { jumpTo } from "@/lib/hooks/use-view-scroll";
import { useFormatters } from "@/lib/i18n/hooks";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EditDialog } from "@/components/shared/edit-dialog";
import { useNow } from "@/lib/ui/clock";
import { dueDateAsLocalDay, isOverdue, toDateInputValue } from "./due-date";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import {
  InstanceCheckLabel,
  isInstanceCheckFinding,
} from "./instance-check-label";
import type { Vulnerability } from "@/lib/scanner/types";
import { cn } from "@/lib/ui/utils";
import { tourAnchor } from "@/lib/tour/anchors";
import {
  useCopyFeedback,
  CopiedAnnouncement,
} from "@/components/shared/copy-feedback";
import { API, APP_NAME, ROUTES } from "@/lib/config/client-constants";
import { checkPageHref } from "@/lib/seo/check-page-href";
import {
  REMEDIATION_BADGE,
  REMEDIATION_STATUSES,
  type OwnerNote,
  type RemediationStatus,
  type FindingRemediation,
} from "@/lib/scanner/remediation";
import {
  toDisplayExcerpts,
  truncateExcerpt,
  EXCERPT_PREVIEW_COUNT,
} from "@/lib/scanner/evidence-excerpts";
import {
  corroborationCount,
  cweRef,
  findingLocationLabel,
  owaspRef,
  type TaxonomyRef,
} from "@/lib/scanner/finding-display";
import { useTeammates, type Teammate } from "./use-teammates";
import { noteFindingClosed } from "./finding-focus";
import { FindingRecheckButton } from "./finding-recheck-button";
import { FindingTranslationToggle } from "./finding-translation-toggle";
import type { FindingTextFields } from "@/lib/i18n/finding-translation";
import { extractCheckId } from "@/lib/scanner/check-id";
import { AiSecondOpinion } from "./ai-second-opinion";
import {
  useSavedVerdict,
  type FeedbackVerdict,
  type SavedVerdict,
} from "./use-saved-verdict";
import { ConfidenceLine } from "./confidence-reasons";
import { InfoHint } from "@/components/shared/info-hint";
import {
  getQueryParam,
  removeQueryParam,
  QUERY_CHANGE_EVENT,
} from "@/lib/ui/url-state";
import { useConfirm } from "@/components/shared/use-confirm";
import { isAiFeedback } from "@/lib/scanner/feedback-source";
import { useCheckText } from "@/components/scanner/use-check-text";

/** Same key results-list.tsx writes when a finding is selected. */
const FINDING_QUERY_PARAM = "finding";

/** The `result` message for a finding category: "information-disclosure" is
 *  issueCategoryInformationDisclosure. */
const categoryKey = (category: string) =>
  `issueCategory${category
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("")}`;

/** The `result` message holding each remediation status's word. */
export const REMEDIATION_LABEL_KEY = {
  open: "remOpen",
  in_progress: "remInProgress",
  fixed: "remFixed",
  accepted_risk: "remAcceptedRisk",
  wont_fix: "remWontFix",
} as const satisfies Record<RemediationStatus, string>;

/** A remediation status as a word in the reader's language. */
export function useRemediationLabel(): (status: RemediationStatus) => string {
  const t = useTranslations("result");
  return (status) => t(REMEDIATION_LABEL_KEY[status]);
}

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

const EVIDENCE_PREVIEW_LINES = 8;

const FEEDBACK_OPTIONS = [
  {
    verdict: "confirmed",
    labelKey: "issueVerdictConfirmed",
    icon: CircleCheck,
  },
  {
    verdict: "false_positive",
    labelKey: "issueVerdictFalsePositive",
    icon: Flag,
  },
  {
    verdict: "not_applicable",
    labelKey: "issueVerdictNotApplicable",
    icon: CircleSlash,
  },
] as const satisfies readonly {
  verdict: FeedbackVerdict;
  labelKey: string;
  icon: typeof Check;
}[];

const AI_SUGGESTION_KEY = {
  false_positive: "issueAiSuggFalsePositive",
  confirmed: "issueAiSuggConfirmed",
  not_applicable: "issueAiSuggNotApplicable",
} as const satisfies Record<FeedbackVerdict, string>;

/**
 * Per-finding feedback: false_positive / confirmed / not_applicable,
 * persisted via the existing app/api/internal/scan/feedback/route.ts (POST +
 * GET) -- the route and its DB table already worked, nothing in the UI
 * called it. Marking a finding false_positive here also feeds Part 1's
 * regression-alert diff (lib/scanner/regression-alert.ts): a suppressed
 * finding never counts as "new" on a later scan.
 *
 * A row the AI verifier wrote is shown as its suggestion, never as a pressed
 * button: only a person's verdict hides a finding (owner decision T2), so a
 * pressed "False positive" over a finding that still counts claims something
 * nothing did. A click saves over that row, which is what makes it the
 * person's.
 *
 * Only rendered when the caller supplies `findingUrl` (the scanned URL),
 * which is why IssueDetail's other call sites (public host page, shared
 * share-token page, demo, GitHub repo scans) don't get this control --
 * feedback requires a signed-in session AND a real scanned URL, neither of
 * which those views have.
 */
export function FindingFeedback({
  findingId,
  findingUrl,
  scanHistoryId,
  saved,
  onVerdictChanged,
}: {
  findingId: string;
  findingUrl: string;
  scanHistoryId?: string | number | null;
  /** The saved verdict, shared with the AI second opinion (useSavedVerdict). */
  saved: SavedVerdict;
  /** Called after a verdict is saved successfully. The server already
   *  recalculates and persists the scan's summary/dangerScore excluding
   *  false_positive-marked findings (lib/scanner/recompute-scan-score.ts);
   *  nothing previously told the currently-open view to pick that up, so
   *  the on-screen risk score looked unchanged until the scan was
   *  reopened. Callers should refetch/patch their scan state here. */
  onVerdictChanged?: () => void;
}) {
  const t = useTranslations("result");
  const { row, loaded, loadFailed } = saved;
  const verdict = row && !isAiFeedback(row) ? row.verdict : null;
  const aiSuggestion = row && isAiFeedback(row) ? row.verdict : null;
  const [saving, setSaving] = useState<FeedbackVerdict | null>(null);
  const [error, setError] = useState(false);

  async function submit(next: FeedbackVerdict) {
    setSaving(next);
    setError(false);
    try {
      const res = await fetch(API.SCAN_FEEDBACK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          findingId,
          findingUrl,
          // The route resolves the scan from either the public id or the
          // numeric one and checks the caller owns it before recording
          // anything, so whichever id the view holds is sent as it is.
          scanHistoryId: scanHistoryId ?? undefined,
          verdict: next,
        }),
      });
      if (!res.ok) throw new Error("Failed to save feedback");
      saved.setRow({ verdict: next, notes: null, source: "human" });
      onVerdictChanged?.();
    } catch {
      setError(true);
    } finally {
      setSaving(null);
    }
  }

  // Drawn before the saved verdict is in, buttons off: arriving late it
  // pushed the two cards under it down the column.
  return (
    <section
      {...tourAnchor("findingTriage")}
      aria-label={t("issueMarkTitle")}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <h2 className="text-base font-semibold tracking-tight text-foreground">
        {t("issueMarkTitle")}
      </h2>
      <div className="flex flex-wrap gap-1.5">
        {FEEDBACK_OPTIONS.map(({ verdict: v, labelKey, icon: Icon }) => (
          <button
            key={v}
            type="button"
            onClick={() => submit(v)}
            disabled={!loaded || saving !== null}
            // Undefined, not false, while the stored verdict could not be
            // read: aria-pressed="false" asserts "not marked", which is the
            // thing we do not know.
            aria-pressed={loadFailed ? undefined : verdict === v}
            className={cn(
              "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-60 sm:min-h-8",
              verdict === v
                ? "border-primary/30 bg-primary/10 text-primary"
                : "border-border/60 text-muted-foreground hover:border-border hover:text-foreground",
              FOCUS_RING,
            )}
          >
            <Icon aria-hidden className="h-3.5 w-3.5" />
            {saving === v ? t("issueSaving") : t(labelKey)}
          </button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("issueMarkHint")}
      </p>
      {aiSuggestion && (
        <p className="w-full text-xs text-muted-foreground">
          {t(AI_SUGGESTION_KEY[aiSuggestion])}
        </p>
      )}
      {error && (
        <span className="text-xs text-[hsl(var(--severity-high))]">
          {t("issueSaveFailed")}
        </span>
      )}
    </section>
  );
}

/** The three free-text details a status other than Open can carry, as the
 *  dialog's fields hold them (dueAt is a `YYYY-MM-DD` date input value). */
export interface RemediationDetailsDraft {
  note: string;
  notePublic: boolean;
  assignee: string;
  dueAt: string;
}

/** The POST body for a status plus its details. One builder for the status
 *  chips and the details dialog, so the two can never send different shapes.
 *  A cleared field is sent as null: the route keeps the stored value of a
 *  field the body leaves out, so omitting it would leave the old note in
 *  place while the dialog showed it gone. */
export function remediationDetailsBody(
  findingId: string,
  findingUrl: string,
  status: RemediationStatus,
  draft: RemediationDetailsDraft,
) {
  return {
    findingId,
    findingUrl,
    status,
    note: draft.note.trim() || null,
    notePublic: draft.notePublic && draft.note.trim() !== "",
    assignee: draft.assignee.trim() || null,
    dueAt: draft.dueAt || null,
  };
}

/** What the row holds once that body has saved. */
export function savedRemediation(
  status: RemediationStatus,
  draft: RemediationDetailsDraft,
): FindingRemediation {
  return {
    status,
    note: draft.note.trim() || null,
    notePublic: draft.notePublic && draft.note.trim() !== "",
    assignee: draft.assignee.trim() || null,
    dueAt: draft.dueAt || null,
  };
}

export function remediationDraftDirty(
  draft: RemediationDetailsDraft,
  saved: RemediationDetailsDraft,
): boolean {
  return (
    draft.note !== saved.note ||
    draft.notePublic !== saved.notePublic ||
    draft.assignee !== saved.assignee ||
    draft.dueAt !== saved.dueAt
  );
}

/** Saves the details under the finding's current status. Resolves to the
 *  saved row, or null when the request failed or did not reach the server. */
export async function postRemediationDetails(
  findingId: string,
  findingUrl: string,
  status: RemediationStatus,
  draft: RemediationDetailsDraft,
): Promise<FindingRemediation | null> {
  try {
    const res = await fetch(API.SCAN_REMEDIATION, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        remediationDetailsBody(findingId, findingUrl, status, draft),
      ),
    });
    return res.ok ? savedRemediation(status, draft) : null;
  } catch {
    return null;
  }
}

/** Longer than this, or more lines, and a note starts folded. */
const NOTE_FOLD_CHARS = 220;
const NOTE_FOLD_LINES = 4;

/** A tracking note. A long one shows its first lines and a More... button. */
export function NoteText({ text }: { text: string }) {
  const t = useTranslations("result");
  const [open, setOpen] = useState(false);
  const long =
    text.length > NOTE_FOLD_CHARS || text.split("\n").length > NOTE_FOLD_LINES;
  return (
    <>
      <p
        className={cn(
          "whitespace-pre-wrap wrap-anywhere text-foreground",
          long && !open && "line-clamp-4",
        )}
      >
        {text}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "-mb-1 inline-flex min-h-11 items-center rounded-sm text-xs font-medium text-primary hover:underline sm:min-h-6",
            FOCUS_RING,
          )}
        >
          {open ? t("excerptShowLess") : t("remNoteMore")}
        </button>
      )}
    </>
  );
}

/** What the scan's owner decided about this finding, for everyone else. */
function OwnerNoteCard({ note }: { note: OwnerNote }) {
  const t = useTranslations("result");
  const remediationLabel = useRemediationLabel();
  return (
    <section
      aria-label={t("remOwnerNoteTitle")}
      className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("remOwnerNoteTitle")}
        </h2>
        <span
          className={cn(
            "inline-flex items-center rounded-md border px-2 py-0.5 font-medium",
            REMEDIATION_BADGE[note.status].className,
          )}
        >
          {remediationLabel(note.status)}
        </span>
      </div>
      <div>
        <NoteText text={note.note} />
      </div>
    </section>
  );
}

/**
 * The owner's per-finding remediation lifecycle: Open / In progress / Fixed
 * / Accepted risk / Won't fix, plus an optional note and free-text assignee,
 * saved via app/api/internal/scan/remediation/route.ts. Distinct from
 * FindingFeedback above: that records whether the finding is accurate (and
 * feeds the global confidence model); THIS records what the user has done
 * about it, and persists across rescans of the same target because it is
 * keyed on the stable finding_id (see lib/scanner/remediation.ts).
 *
 * Same gating as FindingFeedback: only rendered when the caller supplies
 * `findingUrl` (the owner's own authenticated scan), so the public host
 * page and shared share-token page never show it.
 *
 * The status chips stay one click: picking one of five is a choice, not a
 * form. The details are an edit of something saved, so the card shows them
 * read-only and they change in RemediationDetailsDialog.
 */
export function RemediationControl({
  findingId,
  findingUrl,
  initial,
  onChanged,
}: {
  findingId: string;
  findingUrl: string;
  /** Server-attached current status for this finding, if any. */
  initial?: FindingRemediation;
  /** Called after a status/note change saves, so the list badge can update
   *  in-session without a refetch. `null` means reset to the implicit
   *  "open" default (the row was cleared). */
  onChanged?: (
    findingId: string,
    remediation: FindingRemediation | null,
  ) => void;
}) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const remediationLabel = useRemediationLabel();
  const [status, setStatus] = useState<RemediationStatus>(
    initial?.status ?? "open",
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [notePublic, setNotePublic] = useState(initial?.notePublic ?? false);
  const [assignee, setAssignee] = useState(initial?.assignee ?? "");
  const [dueAt, setDueAt] = useState(toDateInputValue(initial?.dueAt));
  // False until the mount-time GET below settles. The details dialog seeds
  // its draft when it opens, and opening it before the fresher values arrive
  // would seed it from the stale server-attached ones and then save those
  // over whatever another tab had written.
  const [loaded, setLoaded] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [saving, setSaving] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  const [error, setError] = useState(false);
  const teammates = useTeammates();
  const now = useNow();

  // Freshest value wins: seed from the server-attached status, then confirm
  // against the API on mount (it may have changed in another tab/session).
  useEffect(() => {
    let cancelled = false;
    fetch(
      `${API.SCAN_REMEDIATION}?url=${encodeURIComponent(findingUrl)}&findingId=${encodeURIComponent(findingId)}`,
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            remediation?: {
              status: RemediationStatus;
              note: string | null;
              note_public?: boolean;
              assignee: string | null;
              due_at: string | null;
            }[];
          } | null,
        ) => {
          if (cancelled || !data?.remediation?.length) return;
          const row = data.remediation[0];
          setStatus(row.status);
          setNote(row.note ?? "");
          setNotePublic(row.note_public ?? false);
          setAssignee(row.assignee ?? "");
          setDueAt(toDateInputValue(row.due_at));
        },
      )
      .catch(() => {
        /* best-effort preload; the control still works without it */
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [findingId, findingUrl]);

  async function save(
    nextStatus: RemediationStatus,
    opts: RemediationDetailsDraft,
  ) {
    setSaving(true);
    setError(false);
    try {
      if (nextStatus === "open") {
        const res = await fetch(
          `${API.SCAN_REMEDIATION}?url=${encodeURIComponent(findingUrl)}&findingId=${encodeURIComponent(findingId)}`,
          { method: "DELETE" },
        );
        if (!res.ok) throw new Error("Failed to clear status");
        onChanged?.(findingId, null);
      } else {
        const res = await fetch(API.SCAN_REMEDIATION, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            remediationDetailsBody(findingId, findingUrl, nextStatus, opts),
          ),
        });
        if (!res.ok) throw new Error("Failed to save remediation status");
        onChanged?.(findingId, savedRemediation(nextStatus, opts));
      }
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function selectStatus(next: RemediationStatus) {
    // Back to Open is the one status that DELETES: the server drops the whole
    // remediation row, so the note, the assignee and the due date go with it.
    // Every other transition just relabels. Only the deleting one asks, and
    // only when there is something to lose.
    const wouldDiscard = next === "open" && (note || assignee || dueAt);
    if (wouldDiscard) {
      confirm({
        title: t("remClearTitle"),
        description: t("remClearBody"),
        confirmLabel: t("remClearConfirm"),
        danger: true,
        onConfirm: async () => {
          setStatus(next);
          await save(next, { note, notePublic, assignee, dueAt });
        },
      });
      return;
    }
    setStatus(next);
    await save(next, { note, notePublic, assignee, dueAt });
  }

  async function saveDetails(
    draft: RemediationDetailsDraft,
  ): Promise<string | null> {
    const saved = await postRemediationDetails(
      findingId,
      findingUrl,
      status,
      draft,
    );
    if (!saved) return t("issueDetailsSaveFailed");
    setNote(saved.note ?? "");
    setNotePublic(saved.notePublic ?? false);
    setAssignee(saved.assignee ?? "");
    setDueAt(saved.dueAt ?? "");
    setError(false);
    onChanged?.(findingId, saved);
    return null;
  }

  const hasDetails = Boolean(note || assignee || dueAt);
  const tracked = status !== "open";

  // rounded-xl, matching the FindingFeedback card directly above it: both are
  // panels on the radius ladder, and the two now render as a pair.
  //
  // a11y (SC 1.4.3): this used to be bg-primary/5, and the selected status
  // chip inside it was bg-primary/15 text-primary. Composited, that put the
  // 12px chip label on roughly 19% primary, where --primary-text measures
  // 4.01:1 in light mode: an AA failure on the control that records what you
  // are doing about a finding. bg-card here and /10 on the chip (the value
  // FindingFeedback already uses) measures 4.78:1. It also settles the rule
  // the rest of this page now follows: the severity-tinted header is the only
  // toned surface, and everything under it is a neutral card.
  return (
    <section
      aria-label={t("remTrackingTitle")}
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("remTrackingTitle")}
        </h2>
        <InfoHint label={t("remTrackingAbout")} size="md" align="start">
          {t("remTrackingHint")}
        </InfoHint>
        {isOverdue(dueAt, status, new Date(now)) && (
          <span className="ml-2 inline-flex items-center rounded-md border border-[hsl(var(--severity-high))]/30 bg-[hsl(var(--severity-high))]/10 px-2 py-0.5 text-[11px] font-medium text-[hsl(var(--severity-high))]">
            {t("remOverdue")}
          </span>
        )}
      </div>
      <div
        role="group"
        aria-label={t("remStatusGroup")}
        className="flex flex-wrap gap-1.5"
      >
        {REMEDIATION_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => selectStatus(s)}
            disabled={saving}
            aria-pressed={status === s}
            className={cn(
              "inline-flex min-h-11 items-center rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-60 sm:min-h-8",
              status === s
                ? "border-primary/30 bg-primary/10 text-primary"
                : "border-border/60 bg-background text-muted-foreground hover:border-border hover:text-foreground",
              FOCUS_RING,
            )}
          >
            {remediationLabel(s)}
          </button>
        ))}
      </div>

      {tracked && (
        <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 lg:flex-col">
          {hasDetails ? (
            <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              {note && (
                <>
                  <dt className="text-muted-foreground">{t("remNote")}</dt>
                  <dd className="min-w-0">
                    <NoteText text={note} />
                    {notePublic && (
                      <p className="mt-1 flex items-center gap-1.5 text-muted-foreground">
                        <Eye aria-hidden className="h-3.5 w-3.5 shrink-0" />
                        {t("remNoteIsPublic")}
                      </p>
                    )}
                  </dd>
                </>
              )}
              {assignee && (
                <>
                  <dt className="text-muted-foreground">{t("remAssignee")}</dt>
                  <dd className="min-w-0 break-words text-foreground">
                    {assignee}
                  </dd>
                </>
              )}
              {dueAt && (
                <>
                  <dt className="text-muted-foreground">{t("remDue")}</dt>
                  <dd className="min-w-0 text-foreground">
                    {fmt.date(dueDateAsLocalDay(dueAt)) ?? dueAt}
                  </dd>
                </>
              )}
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">{t("remNoDetails")}</p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditingDetails(true)}
            disabled={!loaded || saving}
            className={cn(
              "h-11 sm:h-7 shrink-0 self-start px-2.5 text-xs",
              FOCUS_RING,
            )}
          >
            {hasDetails ? t("remEditDetails") : t("remAddDetails")}
          </Button>
        </div>
      )}

      {error && (
        <span className="text-xs text-[hsl(var(--severity-high))]">
          {t("issueSaveFailed")}
        </span>
      )}
      {editingDetails && (
        <RemediationDetailsDialog
          status={status}
          initial={{ note, notePublic, assignee, dueAt }}
          teammates={teammates}
          onSave={saveDetails}
          onClose={() => setEditingDetails(false)}
        />
      )}
      {confirmDialog}
    </section>
  );
}

/**
 * The note, assignee and due date of one finding's tracking, saved under its
 * current status. Mounted only while open and seeded from the control's
 * state, which the mount-time GET has already refreshed.
 */
export function RemediationDetailsDialog({
  status,
  initial,
  teammates,
  onSave,
  onClose,
}: {
  status: RemediationStatus;
  initial: RemediationDetailsDraft;
  teammates: Teammate[];
  onSave: (draft: RemediationDetailsDraft) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTranslations("result");
  const remediationLabel = useRemediationLabel();
  const [note, setNote] = useState(initial.note);
  const [notePublic, setNotePublic] = useState(initial.notePublic);
  const [assignee, setAssignee] = useState(initial.assignee);
  const [dueAt, setDueAt] = useState(initial.dueAt);
  const noteFieldId = useId();
  const assigneeFieldId = useId();
  const dueFieldId = useId();
  const assigneeListId = useId();
  const publicFieldId = useId();
  const draft = { note, notePublic, assignee, dueAt };

  return (
    <EditDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("remDialogTitle")}
      description={t("remDialogDesc", { status: remediationLabel(status) })}
      saveLabel={t("remDialogSave")}
      size="md"
      dirty={remediationDraftDirty(draft, initial)}
      onSave={() => onSave(draft)}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={noteFieldId}>{t("remNoteLabel")}</Label>
          <Textarea
            id={noteFieldId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={2000}
            placeholder={t("remNotePlaceholder")}
            autoFocus
            className="resize-y"
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <Label htmlFor={publicFieldId}>{t("remNotePublic")}</Label>
            <p
              id={`${publicFieldId}-hint`}
              className="mt-1 text-xs text-muted-foreground"
            >
              {t("remNotePublicHint")}
            </p>
          </div>
          <Switch
            id={publicFieldId}
            aria-describedby={`${publicFieldId}-hint`}
            checked={notePublic && note.trim() !== ""}
            disabled={note.trim() === ""}
            onCheckedChange={setNotePublic}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={assigneeFieldId}>{t("remAssigneeLabel")}</Label>
            <Input
              id={assigneeFieldId}
              // A teammate picker with a free-text fallback: the datalist
              // suggests people you share a team with, but you can still type
              // any name. Solo users (no teammates) just get the free field.
              list={teammates.length > 0 ? assigneeListId : undefined}
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              maxLength={120}
              autoComplete="off"
              placeholder={
                teammates.length > 0
                  ? t("remAssigneePick")
                  : t("remAssigneeType")
              }
            />
            {teammates.length > 0 && (
              <datalist id={assigneeListId}>
                {teammates.map((mate) => (
                  // A datalist option's value is the text it shows.
                  // oxlint-disable-next-line jsx-a11y/control-has-associated-label
                  <option key={mate.id} value={mate.name || mate.email} />
                ))}
              </datalist>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={dueFieldId}>{t("remDueLabel")}</Label>
            <Input
              id={dueFieldId}
              type="date"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
            />
          </div>
        </div>
      </div>
    </EditDialog>
  );
}

interface IssueDetailProps {
  issue: Vulnerability;
  onBack: () => void;
  /** The scanned URL this finding came from. Also doubles as the
   *  scan_finding_feedback lookup key (see FindingFeedback above) -- pass
   *  this only from an authenticated view of the caller's own scan. */
  findingUrl?: string;
  /** The scanned URL for a viewer who may re-check findings but is not the
   *  owner (a teammate with a write role). The re-check route accepts them,
   *  the triage cards do not, so this enables the re-check alone. */
  recheckUrl?: string;
  scanHistoryId?: string | number | null;
  /** Forwarded to FindingFeedback -- see its own doc comment. */
  onVerdictChanged?: () => void;
  /** Forwarded to RemediationControl: called after the owner changes this
   *  finding's remediation status, so the caller can update the list badge
   *  in-session. `null` means the status was cleared back to open. */
  onRemediationChanged?: (
    findingId: string,
    remediation: FindingRemediation | null,
  ) => void;
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const t = useTranslations("result");
  const { copied, copy } = useCopyFeedback();

  return (
    <div
      {...tourAnchor("findingFix")}
      className="overflow-hidden rounded-xl border border-border bg-muted/40"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <Terminal aria-hidden className="h-3 w-3" />
          {language}
        </span>
        <span className="inline-flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className={cn("h-7 gap-1.5 px-2 text-xs", FOCUS_RING)}
            onClick={() => copy(code)}
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                {t("copied")}
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                {t("copy")}
              </>
            )}
          </Button>
          <CopiedAnnouncement copied={copied} noun={t("codeNoun")} />
        </span>
      </div>
      <pre className="overflow-x-auto p-3 text-[13px] leading-relaxed">
        <code className="font-mono text-foreground">{code}</code>
      </pre>
    </div>
  );
}

/**
 * The verbatim proof behind the free-text evidence above it: the actual
 * Set-Cookie, the actual script src, the actual line of markup, with the
 * response line number where the check knows it.
 *
 * Every check has produced these since the engine rewrite and nothing
 * rendered them, so README's promise of "the header, the certificate field,
 * or the response body fragment that triggered it, not just a rule name" was
 * shipped to the AI verifier and to nobody else.
 *
 * The values are fragments of a scanned third party's page, so:
 * toDisplayExcerpts strips the characters that can hide or reorder
 * themselves, every value reaches the DOM as a React text child (never as
 * markup), the long ones are cut to a preview with an explicit control to see
 * the rest, and each sits in its own overflow-x container so one 400-character
 * line scrolls instead of widening the page.
 */
function EvidenceExcerpts({ excerpts }: { excerpts: unknown }) {
  const t = useTranslations("result");
  const items = useMemo(() => toDisplayExcerpts(excerpts), [excerpts]);
  const [openValues, setOpenValues] = useState<Set<number>>(new Set());
  const [showAll, setShowAll] = useState(false);

  if (items.length === 0) return null;

  const overflows = items.length > EXCERPT_PREVIEW_COUNT;
  const visible =
    showAll || !overflows ? items : items.slice(0, EXCERPT_PREVIEW_COUNT);

  function toggleValue(index: number) {
    setOpenValues((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  return (
    <div className="border-t border-border">
      <div className="flex items-center justify-between gap-2 bg-muted/40 px-4 py-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t("excerptsTitle")}
        </h3>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {t("excerptCount", { count: items.length })}
        </span>
      </div>
      <ul className="flex flex-col gap-3 px-4 py-3">
        {visible.map((ex, i) => {
          const { preview, truncated } = truncateExcerpt(ex.value);
          const open = openValues.has(i);
          return (
            <li key={i} className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-[11px] font-medium text-foreground">
                  {ex.label}
                </span>
                {ex.line !== undefined && (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {t("excerptLine", { line: ex.line })}
                  </span>
                )}
              </div>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-muted/40 px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-foreground">
                {open || !truncated ? ex.value : `${preview}...`}
              </pre>
              {truncated && (
                <button
                  type="button"
                  onClick={() => toggleValue(i)}
                  aria-expanded={open}
                  className={cn(
                    "mt-1 rounded-sm text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground",
                    FOCUS_RING,
                  )}
                >
                  {open
                    ? t("excerptShowLess")
                    : t("excerptShowFull", { count: ex.value.length })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {overflows && (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          aria-expanded={showAll}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 border-t border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground",
            FOCUS_RING,
          )}
        >
          <ChevronDown
            aria-hidden
            className={cn(
              "h-3.5 w-3.5 transition-transform",
              showAll && "rotate-180",
            )}
          />
          {showAll
            ? t("excerptCollapse")
            : t("excerptShowAll", { count: items.length })}
        </button>
      )}
    </div>
  );
}

function Evidence({
  evidence,
  excerpts,
}: {
  evidence: string;
  excerpts?: unknown;
}) {
  const t = useTranslations("result");
  const panelId = useId();
  const lines = useMemo(
    () => evidence.split("\n").filter((l) => l.length > 0),
    [evidence],
  );
  const [expanded, setExpanded] = useState(false);
  const overflows = lines.length > EVIDENCE_PREVIEW_LINES;
  const visible =
    expanded || !overflows ? lines : lines.slice(0, EVIDENCE_PREVIEW_LINES);

  return (
    <div
      {...tourAnchor("findingEvidence")}
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("evidenceTitle")}
        </h2>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {t("evidenceLines", { count: lines.length })}
        </span>
      </div>
      <div id={panelId} className="overflow-x-auto px-4 py-3">
        <ul className="flex min-w-0 flex-col gap-1">
          {visible.map((line, i) => (
            <li
              key={i}
              className="whitespace-pre-wrap wrap-anywhere font-mono text-[13px] leading-relaxed text-foreground"
            >
              {line}
            </li>
          ))}
        </ul>
      </div>
      {overflows && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 border-t border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground",
            FOCUS_RING,
          )}
        >
          <ChevronDown
            aria-hidden
            className={cn(
              "h-3.5 w-3.5 transition-transform",
              expanded && "rotate-180",
            )}
          />
          {expanded
            ? t("evidenceCollapse")
            : t("evidenceShowAll", { count: lines.length })}
        </button>
      )}
      <EvidenceExcerpts excerpts={excerpts} />
    </div>
  );
}

export function IssueDetail({
  issue,
  onBack,
  findingUrl,
  recheckUrl,
  scanHistoryId,
  onVerdictChanged,
  onRemediationChanged,
}: IssueDetailProps) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  const fmt = useFormatters();
  const severityLabel = useSeverityLabel();
  const [activeTab, setActiveTab] = useState(0);
  // The finding a re-check just marked fixed. The triage card below keeps its
  // own state, so it is remounted (it reads the saved row on mount) for that
  // finding rather than told what the server wrote. Only the key follows this:
  // the status it shows comes from the saved row, so a later reopen is not
  // overridden by a stale "fixed" here.
  const [recheckedFixedId, setRecheckedFixedId] = useState<string | null>(null);
  // The on-demand translation of the check's own text, for a reader whose
  // language is not English. Tied to the finding it was fetched for, so moving
  // to the next finding shows that one in English until asked.
  const [translation, setTranslation] = useState<{
    id: string;
    fields: FindingTextFields;
  } | null>(null);
  const shown = translation?.id === issue.id ? translation.fields : null;
  const title = shown?.title ?? checkText(issue.title);
  const description = shown?.description ?? checkText(issue.description);
  const explanation = shown?.explanation ?? issue.explanation;
  const riskImpact = shown?.riskImpact ?? issue.riskImpact;
  const fixSteps = shown?.fixSteps ?? issue.fixSteps;
  const recheckedFixed = recheckedFixedId === issue.id;
  const saved = useSavedVerdict(issue.id, findingUrl);
  // This component explicitly supports `issue` changing while mounted (see
  // the effect keyed on issue.id below, and the finding-derived keys Evidence
  // and RemediationControl were given for the same reason), but activeTab was
  // never reset. Going from a finding with three code examples with tab 2
  // open to one with a single example read issue.codeExamples[2].code and
  // threw, taking out the whole view. Clamping is enough and it also
  // survives a findings array being replaced in place.
  const exampleTab = Math.min(
    activeTab,
    Math.max(0, issue.codeExamples.length - 1),
  );
  const tone = SEVERITY_TONE[issue.severity] ?? SEVERITY_TONE.info;
  const categoryMessage = categoryKey(issue.category);
  const category = t.has(categoryMessage) ? t(categoryMessage) : issue.category;
  const cwe = cweRef(issue.cwe);
  const owasp = owaspRef(issue.owasp);
  const corroborationOthers = corroborationCount(issue.alsoReportedBy);
  const locationLabel = findingLocationLabel(issue.location);
  const guideHref = checkPageHref(issue.id);

  const handleBack = useCallback(() => {
    removeQueryParam(FINDING_QUERY_PARAM);
    onBack();
  }, [onBack]);

  // Opening a finding swaps the list for this detail view in place, so the
  // window keeps whatever scroll position the list happened to be at
  // (often mid-page) instead of landing at the top of the new content.
  //
  // Focus goes to the title for the same reason: the row that was activated
  // has just been unmounted, which leaves focus on <body>, and a screen reader
  // is given no sign that the content changed. The title is also this view's
  // h1 (see below), so it is where a reader expects to land.
  const rootRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    jumpTo(0);
    titleRef.current?.focus({ preventScroll: true });
  }, [issue.id]);

  // While a crawl runs, its progress and page list sit above this, and the top
  // of the page shows nothing of the finding on a phone.
  useEffect(() => {
    const root = rootRef.current;
    if (root && root.getBoundingClientRect().top > window.innerHeight / 2)
      root.scrollIntoView({ block: "start", behavior: "instant" });
  }, [issue.id]);

  // Lets the list that replaces this view put focus back on the row that
  // opened it (see finding-focus.ts).
  useEffect(() => noteFindingClosed, []);

  // Deep-linkable selection, other half of results-list.tsx: if the
  // ?finding= param stops matching this issue (browser back/forward, or
  // it's cleared some other way) while this detail view is still mounted,
  // fall back to the list instead of silently drifting out of sync with
  // the URL.
  //
  // An effect event, so the listener outlives a render. Callers pass onBack
  // inline, and on Back the router's own popstate listener renders the page
  // first: as an effect dependency, that took this listener off in the middle
  // of the event it was waiting for, and Back left the finding on screen.
  const syncFromUrl = useEffectEvent(() => {
    if (getQueryParam(FINDING_QUERY_PARAM) !== issue.id) onBack();
  });
  useEffect(() => {
    const onPopState = () => syncFromUrl();
    const onQueryChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === FINDING_QUERY_PARAM) syncFromUrl();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onQueryChange);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onQueryChange);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  return (
    <article ref={rootRef} className="flex flex-col gap-4">
      <button
        type="button"
        onClick={handleBack}
        className={cn(
          "group inline-flex w-fit items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          FOCUS_RING,
        )}
      >
        <ArrowLeft aria-hidden className="h-4 w-4" />
        {t("issueBack")}
      </button>

      {/* Header. Same rule the scan verdict follows: the one panel that states
          what the page is ABOUT carries the tone, and every panel below it is a
          neutral card. Rail, tinted edge and a tint overlay over the card base,
          so severity registers before a word of it is read. Info is untinted on
          purpose (SEVERITY_TONE.panel is empty there): it is not a problem. */}
      <header
        className={cn(
          "relative overflow-hidden rounded-xl border bg-card",
          tone.emphasis === "quiet" ? "border-border" : tone.border,
        )}
      >
        <span
          aria-hidden
          className={cn("pointer-events-none absolute inset-0", tone.panel)}
        />
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 left-0 w-1",
            tone.solid,
            tone.emphasis === "quiet" && "opacity-40",
          )}
        />
        <div className="relative flex flex-col gap-3 py-4 pl-5 pr-4 sm:py-5 sm:pl-6 sm:pr-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span
              className={cn(
                "text-xs font-semibold uppercase tracking-wide",
                tone.text,
              )}
            >
              {severityLabel(issue.severity)}
            </span>
            <span aria-hidden className="h-3 w-px bg-border" />
            <span className="text-xs text-muted-foreground">{category}</span>
            {issue.confidence != null && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <ConfidenceLine
                  finding={{ ...issue, confidence: issue.confidence }}
                />
              </>
            )}
            {isInstanceCheckFinding(issue.id) && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <InstanceCheckLabel findingId={issue.id} hint />
              </>
            )}
            {issue.inKev && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <span className="text-xs font-semibold text-[hsl(var(--severity-critical))]">
                  {t("issueKev")}
                </span>
              </>
            )}
            {issue.epssScore != null && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t("issueEpss", {
                    percent:
                      fmt.number(issue.epssScore * 100, {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      }) ?? "",
                  })}
                </span>
              </>
            )}
            {/* The scanner computes a CVSS 3.1 base score from the vector for
                every finding that has one, and it was rendered nowhere in the
                product: the score sat in the API response and the SARIF export
                only. It belongs next to the other two exploitability signals,
                since together they are what tells a reader what to fix first.
                The vector is the title so the derivation stays inspectable. */}
            {issue.cvssScore != null && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <span
                  className="text-xs tabular-nums text-muted-foreground"
                  title={issue.cvssVector}
                >
                  {t("issueCvss", {
                    score:
                      fmt.number(issue.cvssScore, {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      }) ?? "",
                  })}
                </span>
              </>
            )}
            {/* Corroboration. dedupe.ts folds checks that agreed on the same
                underlying issue into one finding and records which ones in
                alsoReportedBy, and nothing read it: three checks agreeing
                collapsed into a finding that read weaker than one a single
                check raised, because the merge left no trace on screen. */}
            {corroborationOthers > 0 && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <span
                  className="text-xs text-muted-foreground"
                  title={issue.alsoReportedBy?.join(", ")}
                >
                  {t("issueCorroboration", { count: corroborationOthers })}
                </span>
              </>
            )}
            {/* A crawl reports each problem once and lists where it occurs
                (lib/scanner/crawl-merge.ts). Without the count on screen a
                finding seen on thirty pages reads exactly like one seen on
                the homepage alone. */}
            {issue.affectedPages && issue.affectedPages.length > 1 && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <span
                  className="text-xs text-muted-foreground"
                  title={issue.affectedPages.slice(0, 20).join(", ")}
                >
                  {t("issueOnPages", { count: issue.affectedPages.length })}
                </span>
              </>
            )}
            {/* CWE and OWASP are hand-authored on 721 of the check
                definitions and were readable only by opening a SARIF or CSV
                export. Linked, because a bare "CWE-79" is a lookup the
                reader should not have to do by hand. */}
            {cwe && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <TaxonomyChip
                  taxonomy={cwe}
                  title={t("issueCweTitle", { label: cwe.label })}
                />
              </>
            )}
            {owasp && (
              <>
                <span aria-hidden className="h-3 w-px bg-border" />
                <TaxonomyChip
                  taxonomy={owasp}
                  title={t("issueOwaspTitle", { name: owasp.name })}
                />
              </>
            )}
          </div>
          {/* The view's h1. A finding replaces the whole report, including
              the scanned URL's h1, so the outline used to start at an h2.
              tabIndex={-1} makes it the place focus lands when this opens. */}
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <h1
              ref={titleRef}
              tabIndex={-1}
              className={cn(
                "min-w-0 flex-1 rounded-sm text-xl font-semibold leading-tight tracking-tight text-foreground sm:text-2xl",
                FOCUS_RING,
              )}
            >
              {title}
            </h1>
            <FindingTranslationToggle
              key={issue.id}
              checkId={extractCheckId(issue.id)}
              onFieldsChange={(fields) =>
                setTranslation(fields ? { id: issue.id, fields } : null)
              }
            />
          </div>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
          {issue.detectionMethod && (
            <p className="font-mono text-[11px] text-muted-foreground">
              {issue.cveIds && issue.cveIds.length > 0
                ? t("issueDetectedByCves", {
                    method: issue.detectionMethod,
                    cves: issue.cveIds.join(", "),
                  })
                : t("issueDetectedBy", { method: issue.detectionMethod })}
            </p>
          )}
          {!issue.detectionMethod &&
            issue.cveIds &&
            issue.cveIds.length > 0 && (
              <p className="font-mono text-[11px] text-muted-foreground">
                {issue.cveIds.join(", ")}
              </p>
            )}
          {/* Where in the source it is. Repo scans (lib/scanner/github-repo-scan.ts
              and lib/ai/review-source.ts) have always recorded a file, and
              sometimes a line, and only the CSV and SARIF exports read it: on
              screen a repo finding said "Hardcoded API key" and left the reader
              to find the file themselves. The path comes from a third party's
              repository, so it is stripped and bounded before it is printed,
              and it is printed as text. */}
          {locationLabel && (
            <p className="flex items-start gap-1.5 font-mono text-[11px] text-muted-foreground">
              {/* items-start, not items-center: wrap-anywhere below guarantees a
                  long path wraps, and centring parked the file icon halfway
                  down a three-line path. */}
              {/* The icon-lead utility on a WRAPPER, not on the svg: it works
                  by way of a ::before pseudo-element, and a replaced element
                  like an svg does not render one. */}
              <span aria-hidden className="icon-lead text-[11px]">
                <FileCode2 className="h-3 w-3" />
              </span>
              <span className="min-w-0 wrap-anywhere">{locationLabel}</span>
            </p>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-6 lg:[grid-template-areas:'ev_side'_'rest_side']">
        <div className="min-w-0 lg:[grid-area:ev]">
          {/* Keyed on the finding, like RemediationControl below: without it the
          panel's expand state (which lines are shown, which excerpt values
          are open) survives a move to the next finding and applies itself to
          content it was never about.

          The key is NAMESPACED, and that prefix is load-bearing. These two
          are siblings in one static child list, and a bare `issue.id` on both
          made them collide: the `{issue.aiVerdict && ...}` slot above is null on any
          finding the AI verifier has not run, a null slot drops React out of
          its positional fast path, and the slow path builds its lookup as
          `map.set(fiber.key, fiber)`. One key for two siblings means one
          entry, RemediationControl overwrote Evidence in it, and on every
          re-render Evidence matched the wrong fiber, was mounted fresh, and
          its old fiber -- no longer in the map -- was never queued for
          deletion. The result was a new "What the scanner saw" panel stacked
          under the last one on every triage click, with no warning, since
          React only reports duplicate keys in development. */}
          <Evidence
            key={`evidence:${issue.id}`}
            evidence={issue.evidence}
            excerpts={issue.evidenceExcerpts}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:[grid-area:side]">
          {/* Triage sits beside the evidence on a wide screen and directly under it
          on a phone, never at the bottom of the page. Both cards are actions
          about the finding, not a footnote to it: by this point the reader has
          the severity, the description and the raw evidence, which is
          everything needed to say "that is real" or "I am on it", and none of
          it requires first reading the fix guide. Feedback (is this finding
          correct?) comes before remediation tracking (what am I doing about
          it?), which is the order the two cards' own copy assumes. */}
          {findingUrl && (
            <FindingFeedback
              key={`feedback:${issue.id}`}
              findingId={issue.id}
              findingUrl={findingUrl}
              scanHistoryId={scanHistoryId}
              saved={saved}
              onVerdictChanged={onVerdictChanged}
            />
          )}

          {(findingUrl ?? recheckUrl) &&
            scanHistoryId != null &&
            scanHistoryId !== "" && (
              <FindingRecheckButton
                key={`recheck:${issue.id}`}
                findingId={issue.id}
                findingUrl={(findingUrl ?? recheckUrl) as string}
                scanId={scanHistoryId}
                alreadyFixed={issue.remediation?.status === "fixed"}
                onFixed={() => {
                  setRecheckedFixedId(issue.id);
                  onRemediationChanged?.(issue.id, { status: "fixed" });
                }}
              />
            )}

          {issue.ownerNote && (
            <OwnerNoteCard
              key={`owner-note:${issue.id}`}
              note={issue.ownerNote}
            />
          )}

          {findingUrl && (
            <RemediationControl
              key={`remediation:${issue.id}:${recheckedFixed ? "fixed" : "saved"}`}
              findingId={issue.id}
              findingUrl={findingUrl}
              initial={issue.remediation}
              onChanged={onRemediationChanged}
            />
          )}

          {issue.aiVerdict && (
            <AiSecondOpinion
              key={`ai:${issue.id}`}
              issue={issue}
              findingUrl={findingUrl}
              scanHistoryId={scanHistoryId}
              saved={saved}
              onVerdictChanged={onVerdictChanged}
            />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:[grid-area:rest]">
          {/* Why it matters: prose with the risk pulled out, not another icon card. */}
          <section className="grid grid-cols-1 gap-6 rounded-xl border border-border bg-card p-4 sm:p-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="flex flex-col gap-2">
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {t("issueMeans")}
              </h2>
              <p className="text-sm leading-relaxed text-foreground">
                {explanation}
              </p>
            </div>
            <div
              className={cn(
                "flex flex-col gap-2 rounded-md border-l-2 bg-muted/40 py-3 pl-4 pr-3",
                tone.border,
              )}
            >
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                {t("issueUnfixed")}
              </h2>
              <p className="text-sm leading-relaxed text-foreground">
                {riskImpact}
              </p>
            </div>
          </section>

          {/* Fix: the reason anyone opened this page. Numbered prose, no badges. */}
          <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold text-foreground">
              {t("issueHowToFix")}
            </h2>
            <ol className="flex flex-col gap-3">
              {fixSteps.map((step, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="shrink-0 pt-px font-mono text-xs tabular-nums text-muted-foreground">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="leading-relaxed text-foreground">
                    {step}
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
              {guideHref && (
                <Link
                  href={guideHref}
                  className={cn(
                    "inline-flex min-h-6 items-center gap-1 text-xs text-primary hover:underline",
                    FOCUS_RING,
                  )}
                >
                  {t("issueGuide")}
                  <ArrowRight aria-hidden className="h-3 w-3" />
                </Link>
              )}
              <Link
                href={ROUTES.CHECKS}
                className={cn(
                  "inline-flex min-h-6 items-center gap-1 text-xs text-primary hover:underline",
                  FOCUS_RING,
                )}
              >
                {t("issueBrowseGuides", { app: APP_NAME })}
                <ArrowRight aria-hidden className="h-3 w-3" />
              </Link>
            </div>
          </section>

          {issue.codeExamples.length > 0 && (
            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {t("issueExample")}
                </h2>
                {/* A group of toggle buttons, not a tablist: role="tab" promises
                a matching role="tabpanel" with aria-controls and arrow-key
                navigation, none of which this control has, so the promise
                only misled a screen reader ("tab, 1 of 3" governing nothing).
                aria-pressed says what these buttons really do. */}
                {issue.codeExamples.length > 1 && (
                  <div
                    role="group"
                    aria-label={t("issueExamplesAria")}
                    className="flex gap-1 scroll-x-only rounded-md bg-muted p-1"
                  >
                    {issue.codeExamples.map((example, i) => (
                      <button
                        key={i}
                        type="button"
                        aria-pressed={exampleTab === i}
                        onClick={() => setActiveTab(i)}
                        className={cn(
                          // Geometry matched to components/ui/tabs.tsx, the
                          // segmented-control primitive, at its dense size: same
                          // rounded-sm pill raised on bg-background, so the two
                          // segmented controls in the product read as one idiom
                          // even though this one is a toggle group rather than a
                          // tablist (see the comment above).
                          "shrink-0 whitespace-nowrap rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                          exampleTab === i
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                          FOCUS_RING,
                        )}
                      >
                        {example.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <CodeBlock
                code={issue.codeExamples[exampleTab].code}
                language={issue.codeExamples[exampleTab].language}
              />
            </section>
          )}

          {issue.references && issue.references.length > 0 && (
            <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/50 pt-4">
              <span className="text-xs text-muted-foreground">
                {t("issueReadMore")}
              </span>
              {issue.references.map((ref, i) => (
                <a
                  key={i}
                  href={ref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    "-my-0.5 inline-flex items-center gap-1.5 rounded-sm py-0.5 text-sm text-primary hover:underline",
                    FOCUS_RING,
                  )}
                >
                  {safeHostname(ref)}
                  <ExternalLink aria-hidden className="h-3 w-3" />
                </a>
              ))}
            </footer>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * One taxonomy id in the metadata row: CWE-79, A03:2021.
 *
 * A link when the id parsed into a canonical reference page and plain text
 * when it did not, so a finding stored with a malformed tag by some older
 * engine still prints its id rather than pointing at a made-up URL.
 */
function TaxonomyChip({
  taxonomy,
  title,
}: {
  taxonomy: TaxonomyRef;
  title: string;
}) {
  if (!taxonomy.url) {
    return (
      <span className="text-xs text-muted-foreground" title={title}>
        {taxonomy.label}
      </span>
    );
  }
  return (
    <a
      href={taxonomy.url}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={cn(
        "-my-1 rounded-sm py-1 text-xs text-muted-foreground underline decoration-dotted underline-offset-2 transition-colors hover:text-primary hover:decoration-solid",
        FOCUS_RING,
      )}
    >
      {taxonomy.label}
    </a>
  );
}

function safeHostname(ref: string) {
  try {
    return new URL(ref).hostname.replace(/^www\./, "");
  } catch {
    return ref;
  }
}
