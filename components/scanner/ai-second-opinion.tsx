"use client";

import { useRef, useState } from "react";
import { RefreshCw, Sparkles, Flag, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import { apiDelete, apiPost } from "@/lib/api/client";
import {
  VERDICT_BANDS,
  verdictScale,
  type VerdictBand,
} from "@/lib/ai/verdict-scale";
import { API } from "@/lib/config/client-constants";
import { DISAGREE_NOTE, isAiFeedback } from "@/lib/scanner/feedback-source";
import type { Vulnerability } from "@/lib/scanner/types";
import { formatDateTime } from "@/lib/ui/format-date";
import { cn } from "@/lib/ui/utils";
import type { SavedVerdict } from "./use-saved-verdict";

type AiFields = Pick<
  Vulnerability,
  | "aiVerdict"
  | "aiConfidence"
  | "aiReason"
  | "aiChecks"
  | "aiModel"
  | "aiCheckedAt"
>;

const BAND_KEY = {
  likely_fp: "aiOpinionBandLikelyFp",
  needs_human: "aiOpinionBandNeedsHuman",
  likely_real: "aiOpinionBandLikelyReal",
} as const satisfies Record<VerdictBand, string>;

const KIND_KEY = {
  probe: "aiOpinionKindProbe",
  body: "aiOpinionKindBody",
  header: "aiOpinionKindHeader",
  scanner_saw: "aiOpinionKindScannerSaw",
} as const;

/** What a person's disagreement records: the opposite of the band it pushes against. */
const DISAGREE_WITH = {
  likely_fp: "confirmed",
  likely_real: "false_positive",
} as const;

type Disagreement = (typeof DISAGREE_WITH)[keyof typeof DISAGREE_WITH];

/**
 * The AI second opinion on a finding: a verdict on a 0 to 100 scale, the
 * lines it says it checked, who gave it and when. Tagged "Not the scanner"
 * because the verdict can move the confidence shown on the finding (it is an
 * `ai` factor in that score's reasons) but never the grade, which reads
 * the evidence only (owner decision T2: the verifier reads text the scanned
 * site wrote).
 *
 * Everything in `aiReason` and `aiChecks` is model output derived from the
 * target's page, so it is rendered as text and nothing else.
 *
 * Undo takes the Disagree back. Whether there is one to take back comes from
 * the saved verdict "Mark this result" shows too (`saved`), so a Disagree
 * from an earlier visit shows pressed, and a mark in either panel shows in
 * the other.
 *
 * Re-run and Disagree need a signed-in owner of this scan, which is what
 * `findingUrl` and `scanHistoryId` stand for; without them the panel is a
 * read-only record, like the rest of the owner's triage controls.
 */
export function AiSecondOpinion({
  issue,
  findingUrl,
  scanHistoryId,
  saved,
  onVerdictChanged,
}: {
  issue: AiFields & Pick<Vulnerability, "id">;
  findingUrl?: string;
  scanHistoryId?: string | number | null;
  saved: SavedVerdict;
  onVerdictChanged?: () => void;
}) {
  const t = useTranslations("result");
  const { confirm, confirmDialog } = useConfirm();
  const [fresh, setFresh] = useState<AiFields | null>(null);
  const [rerunning, setRerunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [undoFailed, setUndoFailed] = useState(false);
  const disagreeButton = useRef<HTMLButtonElement>(null);

  const row = saved.row;
  const disagreed =
    row && !isAiFeedback(row) && row.notes === DISAGREE_NOTE
      ? (row.verdict as Disagreement)
      : null;

  const ai = fresh ?? issue;
  if (!ai.aiVerdict) return null;

  const scale = verdictScale(ai.aiVerdict, ai.aiConfidence ?? 0);
  const checks = ai.aiChecks ?? [];
  const who = [
    ai.aiModel,
    ai.aiCheckedAt ? formatDateTime(ai.aiCheckedAt) : null,
  ]
    .filter(Boolean)
    .join(", ");
  const canAct = !!findingUrl && scanHistoryId != null && scanHistoryId !== "";
  const against =
    scale.band === "needs_human" ? null : DISAGREE_WITH[scale.band];

  async function rerun() {
    if (!canAct) return;
    setRerunning(true);
    setFailed(false);
    try {
      const data = await apiPost<{ findings?: Vulnerability[] }>(
        API.SCAN_VERIFY,
        { scanId: scanHistoryId, findingId: issue.id },
      );
      const next = data.findings?.find((f) => f.id === issue.id);
      if (!next?.aiVerdict) throw new Error("no verdict");
      setFresh(next);
    } catch {
      setFailed(true);
    } finally {
      setRerunning(false);
    }
  }

  async function record(verdict: Disagreement) {
    await apiPost(API.SCAN_FEEDBACK, {
      findingId: issue.id,
      findingUrl,
      scanHistoryId,
      verdict,
      notes: DISAGREE_NOTE,
    });
    saved.setRow({ verdict, notes: DISAGREE_NOTE, source: "human" });
    onVerdictChanged?.();
  }

  async function undo() {
    if (!canAct) return;
    setUndoing(true);
    setUndoFailed(false);
    try {
      const query = new URLSearchParams({
        findingId: issue.id,
        url: findingUrl!,
        scanHistoryId: String(scanHistoryId),
      });
      await apiDelete(`${API.SCAN_FEEDBACK}?${query}`);
      saved.setRow(null);
      onVerdictChanged?.();
      // The Undo button is gone; keep keyboard focus on the control it gave back.
      requestAnimationFrame(() => disagreeButton.current?.focus());
    } catch {
      setUndoFailed(true);
    } finally {
      setUndoing(false);
    }
  }

  function disagree() {
    if (!against || disagreed) return;
    setFailed(false);
    if (against === "false_positive") {
      confirm({
        title: t("aiOpinionConfirmTitle"),
        description: t("aiOpinionConfirmBody"),
        confirmLabel: t("aiOpinionConfirmLabel"),
        danger: true,
        onConfirm: () => record("false_positive"),
      });
      return;
    }
    record(against).catch(() => setFailed(true));
  }

  return (
    <section
      aria-label={t("aiOpinionTitle")}
      className="flex flex-col gap-3 rounded-xl border border-dashed border-muted-foreground/45 bg-transparent p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-primary" />
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("aiOpinionTitle")}
        </h2>
        <span className="ml-auto rounded-md border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          {t("aiOpinionTag")}
        </span>
      </div>

      <div>
        <div className="flex items-baseline justify-between gap-2.5">
          <span className="text-[17px] font-semibold tracking-tight text-foreground">
            {t(BAND_KEY[scale.band])}
          </span>
          <span className="font-mono text-[13px] text-muted-foreground">
            {t("aiOpinionScore", { score: scale.score })}
          </span>
        </div>
        <div aria-hidden className="relative mt-2 h-1 rounded-full bg-muted">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-foreground/55"
            style={{ width: `${scale.score}%` }}
          />
        </div>
        <div
          aria-hidden
          className="mt-1 flex justify-between gap-2 text-[11.5px] text-muted-foreground"
        >
          {VERDICT_BANDS.map((b) => (
            <span key={b.band}>{t(BAND_KEY[b.band])}</span>
          ))}
        </div>
      </div>

      {ai.aiReason && (
        <p className="text-sm leading-relaxed text-foreground">{ai.aiReason}</p>
      )}

      {checks.length > 0 && (
        <ol aria-label={t("aiOpinionChecked")} className="flex flex-col gap-2">
          {checks.map((check, i) => (
            <li key={i} className="flex gap-2.5 text-[13px] leading-snug">
              <span className="w-3 shrink-0 font-mono text-[11.5px] tabular-nums text-muted-foreground">
                {i + 1}
              </span>
              <span className="min-w-0">
                {check.text}
                {check.evidence && (
                  <span className="ml-1 inline-block whitespace-nowrap rounded-md bg-muted px-1.5 font-mono text-[11px] text-muted-foreground">
                    {t("aiOpinionCite", {
                      kind: t(KIND_KEY[check.evidence.kind]),
                      ref: check.evidence.ref,
                    })}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}

      {who && <p className="text-xs text-muted-foreground">{who}</p>}

      {canAct && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            disabled={rerunning}
            onClick={rerun}
          >
            <RefreshCw
              aria-hidden
              className={cn("h-3.5 w-3.5", rerunning && "animate-spin")}
            />
            {rerunning ? t("aiOpinionRerunning") : t("aiOpinionRerun")}
          </Button>
          {(against || disagreed) && (
            <Button
              ref={disagreeButton}
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              aria-pressed={disagreed !== null}
              disabled={disagreed !== null}
              onClick={disagree}
            >
              <Flag aria-hidden className="h-3.5 w-3.5" />
              {disagreed ? t("aiOpinionDisagreed") : t("aiOpinionDisagree")}
            </Button>
          )}
          {disagreed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5"
              disabled={undoing}
              onClick={undo}
            >
              <Undo2 aria-hidden className="h-3.5 w-3.5" />
              {undoing ? t("aiOpinionUndoing") : t("aiOpinionUndo")}
            </Button>
          )}
        </div>
      )}

      {disagreed && (
        <p className="mt-0.5 text-xs text-muted-foreground" role="status">
          {disagreed === "confirmed"
            ? t("aiOpinionDisagreedConfirmed")
            : t("aiOpinionDisagreedFalsePositive")}
        </p>
      )}
      {undoFailed && <InlineAlert>{t("aiOpinionUndoFailed")}</InlineAlert>}
      {failed && (
        <p className="text-xs text-[hsl(var(--severity-high))]" role="alert">
          {t("aiOpinionFailed")}
        </p>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("aiOpinionFine")}
      </p>
      {confirmDialog}
    </section>
  );
}
