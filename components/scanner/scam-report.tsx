"use client";

import { useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { EditDialog } from "@/components/shared/edit-dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { API, TURNSTILE_ENABLED } from "@/lib/config/client-constants";
import {
  MAX_REPORT_NOTE,
  SCAM_TYPES,
  reportableLink,
  type ReportKind,
} from "@/lib/scanner/scam/report-shared";

/** Mounted only while open, so every opening starts empty. */
function ScamReportDialog({
  kind,
  link,
  returnFocusRef,
  onClose,
  onSent,
}: {
  kind: ReportKind;
  link: string;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSent: () => void;
}) {
  const t = useTranslations("scamCheck.report");
  const isScam = kind === "scam";
  const [type, setType] = useState("");
  const [note, setNote] = useState("");
  const [token, setToken] = useState<string | null>(null);
  // A bot-check token works once, so a failed send mounts a new widget.
  const [attempt, setAttempt] = useState(0);

  async function send(): Promise<string | void> {
    let status = 0;
    try {
      const res = await fetch(API.SCAM_REPORT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          url: link,
          ...(isScam ? { type } : {}),
          note,
          turnstileToken: token,
        }),
      });
      if (res.ok) return onSent();
      status = res.status;
      const body = (await res.json().catch(() => null)) as {
        code?: unknown;
      } | null;
      if (body?.code === "INVALID_REQUEST") return t("invalid");
    } catch {
      // Told below, like any other failure.
    }
    setToken(null);
    setAttempt((n) => n + 1);
    if (status === 429) return t("limited");
    // The bot check is the only other thing this route answers 400 for.
    return status === 400 ? t("captcha") : t("failed");
  }

  return (
    <EditDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(`${kind}.title`)}
      description={t(`${kind}.description`)}
      saveLabel={t("send")}
      savingLabel={t("sending")}
      dirty={type !== "" || note !== ""}
      canSave={(!isScam || type !== "") && (!TURNSTILE_ENABLED || !!token)}
      onSave={send}
      returnFocusRef={returnFocusRef}
    >
      <div>
        <p className="text-sm font-medium text-foreground">{t("link")}</p>
        <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
          {link.replace(/\?$/, "")}
        </p>
      </div>
      {isScam && (
        <div className="space-y-1.5">
          <Label htmlFor="scam-report-type">{t("type")}</Label>
          <select
            id="scam-report-type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            required
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-base shadow-sm focus-visible:outline-hidden focus-visible:border-foreground/35 max-sm:h-11 md:text-sm"
          >
            <option value="" disabled>
              {t("choose")}
            </option>
            {SCAM_TYPES.map((id) => (
              <option key={id} value={id}>
                {t(`types.${id}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="scam-report-note">{t(`${kind}.note`)}</Label>
        <Textarea
          id="scam-report-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={MAX_REPORT_NOTE}
          rows={3}
          aria-describedby="scam-report-note-hint"
        />
        <p id="scam-report-note-hint" className="text-xs text-muted-foreground">
          {t("noteHint", { max: MAX_REPORT_NOTE })}
        </p>
      </div>
      {TURNSTILE_ENABLED && (
        <TurnstileWidget
          key={attempt}
          onVerify={setToken}
          onExpire={() => setToken(null)}
        />
      )}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t("privacy")}
      </p>
    </EditDialog>
  );
}

/**
 * The buttons under a scam check that tell our staff about the link. A report
 * changes nothing by itself, and the thank-you says so.
 */
export function ScamReportActions({
  link,
  kinds,
}: {
  link: string;
  kinds: readonly ReportKind[];
}) {
  const t = useTranslations("scamCheck.report");
  const [open, setOpen] = useState<ReportKind | null>(null);
  const [sent, setSent] = useState(false);
  // Takes the focus once a report is sent: the button that opened the dialog
  // is gone by then.
  const thanks = useRef<HTMLDivElement>(null);
  return (
    <div className="mt-4">
      {sent ? (
        <div ref={thanks} tabIndex={-1} className="outline-hidden">
          <InlineAlert tone="info" live="polite">
            {t("thanks")}
          </InlineAlert>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {kinds.map((kind) => (
            <Button
              key={kind}
              type="button"
              variant="outline"
              size="sm"
              className="h-11 sm:h-8"
              onClick={() => setOpen(kind)}
            >
              {t(`${kind}.button`)}
            </Button>
          ))}
        </div>
      )}
      {open && !sent && (
        <ScamReportDialog
          kind={open}
          returnFocusRef={thanks}
          link={URL.canParse(link) ? reportableLink(new URL(link)) : link}
          onClose={() => setOpen(null)}
          onSent={() => setSent(true)}
        />
      )}
    </div>
  );
}
